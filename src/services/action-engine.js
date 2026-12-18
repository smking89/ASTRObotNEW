import { runtime } from '../core/runtime.js';
import { createLogger } from '../core/logger.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { getLink, getLinkByGamertag } from '../db/repositories/links.js';
import { getTeamForUser, listMembers } from '../db/repositories/teams.js';
import { getHome } from '../db/repositories/homes.js';
import { getKitClaim, recordKitClaim } from '../db/repositories/kit-claims.js';
import {
  clearDarSession,
  cooldownRemaining,
  createSummonRequest,
  getDarSession,
  getSummonRequest,
  resolveSummonRequest,
  saveDarSession,
  setCooldown,
} from '../db/repositories/unified-actions.js';
import {
  DEFAULT_CLAIM_MESSAGE,
  DEFAULT_COOLDOWN_MESSAGE,
  emoteBindAccessLabel,
  emoteBindAllows,
  findKitByBind,
  kitCooldownMs,
  kitCooldownText,
  kitMessage,
  markServerClaim,
  provideKit,
  serverCooldownLeft,
  stripChatColors,
} from './kit-service.js';
import {
  dialARideTriggerPhrases,
  findDialARideReplyVehicle,
  findDialARideVehicle,
  normalizeDialARideConfig,
  normalizeQuickChatReply,
} from '../config/dial-a-ride.js';
import { matchesAnyChatPhrase } from '../utils/chat-text.js';
import { homeSlotLimit } from './home-slots.js';
import { buildEntitySpawnCommand } from '../config/entities.js';
import { buildItemCommand } from './rust-items.js';
import { buildTeleportCommand } from './zones/portal-domes.js';
import { fetchOnlinePlayers, findOnlinePlayer } from './link-service.js';
import { positionForGamertag, positionForUser, serverPrintPos } from './player-pose.js';
import { combatLockFor } from './combat-service.js';
import { formatCoins } from '../utils/format.js';
import {
  featureRoleIds,
  featureRoleGate,
  memberCanBypassGates,
  memberHasAnyRole,
  normalizeRoleIds,
  teleportRoleGate,
} from './role-gate-service.js';

const log = createLogger('actions');

export const CHAT_CLAIM_GAP_MS = 10_000;
const chatClaims = new Map();
const activeWarmups = new Set();
const MOVE_TOLERANCE = 1.5;

function poseMoved(first, second) {
  return ['x', 'y', 'z'].some((axis) => Math.abs(Number(second?.[axis]) - Number(first?.[axis])) > MOVE_TOLERANCE);
}

const round = (value) => Math.round(Number(value) * 100) / 100;

/** Always asks `server.printpos` first and falls back to the position tracker. */
async function livePosition({ guildId, connection, gamertag = null, userId = null }) {
  if (gamertag) {
    try {
      const printed = await serverPrintPos({ connection, gamertag });
      if (printed) return printed;
    } catch {
      // Fall through to the online/cached position lookup.
    }
  }
  if (userId) {
    const pose = await positionForUser({ guildId, userId, connection });
    return pose.position;
  }
  if (gamertag) {
    const pose = await positionForGamertag({ guildId, connection, gamertag });
    return pose.position;
  }
  throw new Error('A player position is needed.');
}

function cleanGamertag(value) {
  return String(value ?? '').replaceAll('"', "'").trim();
}

function memberHasRole(member, roleId) {
  if (!member || !roleId) return false;
  const values = Array.isArray(roleId) ? roleId : [roleId];
  const cache = member.roles?.cache;
  if (cache?.has) return values.some((id) => cache.has(String(id)));
  if (Array.isArray(member.roles)) return values.some((id) => member.roles.includes(String(id)));
  return false;
}

function isVipMember(member, settings) {
  if (!member) return false;
  const raw = settings?.teleports?.vipRoleId ?? settings?.marketplace?.vip?.roleId ?? null;
  const roleId = Array.isArray(raw) ? raw[0] : raw;
  if (!roleId) return false;
  return memberHasRole(member, roleId);
}

async function resolveMember({ guildId, userId, client = null, member = null }) {
  if (member) return member;
  const targetClient = client ?? runtime.client;
  const guild = targetClient?.guilds?.cache?.get?.(String(guildId)) ?? null;
  const cached = guild?.members?.cache?.get?.(String(userId)) ?? null;
  if (cached) return cached;
  if (!guild?.members?.fetch) return null;
  try {
    return await guild.members.fetch(String(userId));
  } catch {
    return null;
  }
}

function accessAllowed(value, member, settings) {
  if (value === undefined || value === null) return true;
  if (value === true) return true;
  if (value === false) return false;
  const normalized = String(value).toLowerCase();
  if (['on', 'true', 'enabled', 'everyone', 'all', 'yes'].includes(normalized)) return true;
  if (['off', 'false', 'disabled', 'none', 'no'].includes(normalized)) return false;
  if (['vip', 'vip_only', 'vip-only'].includes(normalized)) return isVipMember(member, settings);
  return true;
}

export function sendGameSay(connection, message, { global = true, sleep = null } = {}) {
  if (!connection || typeof connection.request !== 'function') return Promise.resolve(false);
  const safe = String(message ?? '')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{FE0F}]/gu, '')
    .replaceAll('"', "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
  if (!safe) return Promise.resolve(false);
  const command = `${global ? 'global.say' : 'say'} ${safe}`;
  const send = async () => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const reply = String((await connection.request(command, 5000)) ?? '');
        // Rust Console allows one public chat message every 3 seconds and
        // rejects extras with this reply instead of throwing.
        const wait = /please wait:?\s*(\d+)\s+second/i.exec(reply);
        if (!wait) return true;
        if (attempt === 1) return false;
        const waitMs = Math.max(1000, Number(wait[1]) * 1000 + 150);
        await (typeof sleep === 'function' ? sleep(waitMs) : new Promise((resolve) => setTimeout(resolve, waitMs)));
      } catch (error) {
        log.warn(`Game say failed: ${error.message}`);
        return false;
      }
    }
    return false;
  };
  return send();
}

function teleportAccessMessage(value) {
  const normalized = String(value ?? 'on').toLowerCase();
  if (value === false || ['off', 'false', 'disabled', 'none', 'no'].includes(normalized)) {
    return 'That teleport feature is turned off on this server.';
  }
  return 'That teleport feature is VIP only.';
}

function combatBlocked({ guildId, userId, feature, settings, now }) {
  const lock = combatLockFor({ guildId, userId, feature, settings, now });
  if (!lock) return null;
  return {
    ok: false,
    reason: 'combat-lock',
    seconds: lock.seconds,
    left: lock.left,
    message: lock.message,
  };
}

function cooldownBlocked({ guildId, userId, key, ms, now, label = 'This action' }) {
  if (!(ms > 0)) return null;
  const left = cooldownRemaining(guildId, userId, key, now);
  if (left <= 0) return null;
  const seconds = Math.max(1, Math.ceil(left / 1000));
  return {
    ok: false,
    reason: 'cooldown',
    left,
    seconds,
    message: `⏳ ${label} cooldown: wait ${seconds}s.`,
  };
}

function startCooldown({ guildId, userId, key, ms, now }) {
  if (!(ms > 0)) return null;
  return setCooldown({ guildId, userId, actionKey: key, expiresAt: Number(now) + Number(ms), now });
}

/* ------------------------------------------------------------------ */
/* Kit claim                                                          */
/* ------------------------------------------------------------------ */

/**
 * Claims a registered kit from Discord or in-game chat through one path.
 * Both surfaces read and write the same per-kit cooldown and Combat Lock.
 */
export async function executeKitClaim({
  guildId,
  userId = null,
  gamertag = null,
  kit = null,
  kitId = null,
  connection = null,
  source = 'discord',
  member = null,
  client = null,
  now = Date.now(),
}) {
  const settings = getGuildSettings(guildId);
  const kits = Array.isArray(settings.misc?.kits) ? settings.misc.kits : [];
  const resolvedKit =
    typeof kit === 'object' && kit
      ? kit
      : kits.find((entry) => entry.name === kit || entry.name === kitId) ?? null;
  if (!resolvedKit) {
    return { ok: false, reason: 'no-kit', claimed: false, message: 'That kit no longer exists.' };
  }

  let link = userId ? getLink(guildId, userId) : null;
  if (!link && gamertag) link = getLinkByGamertag(guildId, gamertag);
  if (!link?.user_id) {
    return {
      ok: false,
      reason: 'no-link',
      claimed: false,
      message: 'Link your console account with `/link` before claiming kits.',
    };
  }

  const targetUserId = String(link.user_id);
  const targetGamertag = cleanGamertag(gamertag || link.gamertag);
  const memberObj = await resolveMember({ guildId, userId: targetUserId, client, member });

  if (resolvedKit.emoteBind) {
    if (!emoteBindAllows(resolvedKit.emoteBind, memberObj, settings)) {
      return {
        ok: false,
        reason: 'no-role',
        claimed: false,
        message: `This kit bind needs ${emoteBindAccessLabel(resolvedKit.emoteBind)}.`,
      };
    }
  } else if (resolvedKit.roleId && !memberHasRole(memberObj, resolvedKit.roleId)) {
    return {
      ok: false,
      reason: 'no-role',
      claimed: false,
      message: `You do not have the role required for kit **${resolvedKit.name}**.`,
    };
  }

  const locked = combatBlocked({ guildId, userId: targetUserId, feature: 'kits', settings, now });
  if (locked) return { ...locked, claimed: false };

  const cooldownMs = kitCooldownMs(resolvedKit);
  if (cooldownMs > 0) {
    const last = getKitClaim(guildId, targetUserId, resolvedKit.name);
    const legacyLeft = last ? cooldownMs - (Number(now) - Number(last.last_claimed_at)) : 0;
    const sharedLeft = cooldownRemaining(guildId, targetUserId, `kit:${resolvedKit.name}`, now);
    const left = Math.max(legacyLeft, sharedLeft);
    if (left > 0) {
      const displayUser = source === 'ingame' ? targetGamertag : `<@${targetUserId}>`;
      const rawText = kitMessage(resolvedKit.cooldownMessage || DEFAULT_COOLDOWN_MESSAGE, {
        kit: resolvedKit.name,
        user: displayUser,
        time: kitCooldownText(left),
      });
      const seconds = Math.max(1, Math.ceil(left / 1000));
      const text = stripChatColors(rawText);
      return {
        ok: false,
        reason: 'cooldown',
        claimed: false,
        left,
        seconds,
        message: `${text} (${seconds}s)`,
        legacyMessage: `${source === 'ingame' ? rawText : text} (${seconds}s)`,
      };
    }
  }

  const sharedLeft = serverCooldownLeft(guildId, resolvedKit);
  if (sharedLeft > 0) {
    const displayUser = source === 'ingame' ? targetGamertag : `<@${targetUserId}>`;
    const rawText = kitMessage(resolvedKit.cooldownMessage || DEFAULT_COOLDOWN_MESSAGE, {
      kit: resolvedKit.name,
      user: displayUser,
      time: kitCooldownText(sharedLeft),
    });
    const seconds = Math.max(1, Math.ceil(sharedLeft / 1000));
    const text = stripChatColors(rawText);
    return {
      ok: false,
      reason: 'server-cooldown',
      claimed: false,
      left: sharedLeft,
      seconds,
      message: `${text} (${seconds}s)`,
      legacyMessage: `${source === 'ingame' ? rawText : text} (${seconds}s)`,
    };
  }

  const conn = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;
  let delivery;
  try {
    delivery = await provideKit({
      guildId,
      userId: targetUserId,
      kit: resolvedKit,
      gamertag: targetGamertag || null,
      connection: conn,
      actorId: targetUserId,
      actorMember: memberObj,
      guild: memberObj?.guild ?? null,
      client,
      source: 'AstroBot Command',
    });
  } catch (error) {
    return {
      ok: false,
      reason: 'error',
      claimed: false,
      message: error.message || 'The kit could not be delivered.',
    };
  }

  if (delivery.refused) {
    return {
      ok: false,
      reason: 'refused',
      claimed: false,
      delivery,
      result: delivery,
      message: `The server refused kit **${resolvedKit.name}**, so ${resolvedKit.price ? `${formatCoins(resolvedKit.price)} was` : 'your purchase was'} refunded. Ask staff to check the kit command.`,
    };
  }

  if (delivery.delivered || delivery.queued) {
    recordKitClaim({ guildId, userId: targetUserId, kitKey: resolvedKit.name, at: now });
    if (cooldownMs > 0) {
      setCooldown({
        guildId,
        userId: targetUserId,
        actionKey: `kit:${resolvedKit.name}`,
        expiresAt: Number(now) + cooldownMs,
        now,
      });
    }
    markServerClaim(guildId, resolvedKit, now);

    if (resolvedKit.partnerRoleId && memberObj) {
      const member = await resolveMember({ guildId, userId: targetUserId, client, member: memberObj });
      if (member && !memberHasRole(member, resolvedKit.partnerRoleId)) {
        await member.roles?.add?.(resolvedKit.partnerRoleId, 'Partner kit unlocked').catch(() => null);
      }
    }
  }

  const displayUser = source === 'ingame' ? targetGamertag : `<@${targetUserId}>`;
  const rawClaimMessage = kitMessage(resolvedKit.claimMessage || DEFAULT_CLAIM_MESSAGE, {
    kit: resolvedKit.name,
    user: displayUser,
    price: resolvedKit.price ? formatCoins(resolvedKit.price) : 'free',
  });
  const claimMessage = source === 'ingame' ? rawClaimMessage : stripChatColors(rawClaimMessage);
  const message =
    delivery.delivered || delivery.queued
      ? source === 'ingame'
        ? claimMessage
        : `Kit **${resolvedKit.name}** delivered${resolvedKit.price ? ` for ${formatCoins(resolvedKit.price)}` : ''}${delivery.queued ? ' (queued until the server is online)' : delivery.confirmed ? '' : ' (sent, not confirmed by the server)'}.`
      : `Kit **${resolvedKit.name}** was not delivered.`;

  return {
    ok: Boolean(delivery.delivered || delivery.queued),
    claimed: Boolean(delivery.delivered || delivery.queued),
    reason: delivery.delivered || delivery.queued ? null : 'not-delivered',
    kit: resolvedKit.name,
    delivery,
    result: delivery,
    claimMessage,
    message,
  };
}

/** Chat bind wrapper kept in kit-service for existing callers and tests. */
export async function claimKitFromChatUnified({ guildId, gamertag, message, connection, client = null, now = Date.now() }) {
  const kit = findKitByBind(getGuildSettings(guildId).misc.kits ?? [], message);
  if (!kit) return null;
  if (!gamertag) return { claimed: false, reason: 'no-player' };

  const spamKey = `${guildId}:${String(gamertag).toLowerCase()}:${String(kit.name).toLowerCase()}`;
  if (Number(now) - Number(chatClaims.get(spamKey) ?? 0) < CHAT_CLAIM_GAP_MS) {
    return { claimed: false, reason: 'busy' };
  }
  chatClaims.set(spamKey, Number(now));

  const legacySay = (line) => {
    if (!connection?.connected) return;
    const safe = String(line).replaceAll('"', "'").replace(/\s+/g, ' ').slice(0, 220);
    sendGameSay(connection, safe, { global: true }).catch((error) => log.warn(`Kit bind say failed: ${error.message}`));
  };

  const result = await executeKitClaim({
    guildId,
    gamertag,
    kit,
    connection,
    source: 'ingame',
    client,
    now,
  });

  if (result.reason === 'no-link') {
    legacySay(`${gamertag}: link your console account on Discord before claiming kits.`);
    return { claimed: false, reason: 'no-link' };
  }
  if (result.reason === 'no-role') {
    legacySay(
      kit.emoteBind
        ? `${gamertag}: this kit bind needs ${emoteBindAccessLabel(kit.emoteBind)}.`
        : `${gamertag}: you do not have the role for kit ${kit.name}.`,
    );
    return { claimed: false, reason: 'no-role' };
  }
  if (result.reason === 'combat-lock') {
    await sendGameSay(connection, result.message, { global: true });
    return { claimed: false, reason: 'combat-lock', left: result.left, message: result.message };
  }
  if (result.reason === 'cooldown' || result.reason === 'server-cooldown') {
    await sendGameSay(connection, result.legacyMessage ?? result.message, { global: true });
    return { claimed: false, reason: result.reason, left: result.left };
  }
  if (result.reason === 'refused') {
    legacySay(`${gamertag}: the server refused kit ${kit.name}. Ask staff.`);
    return { claimed: false, reason: 'refused' };
  }
  if (result.reason === 'error') {
    legacySay(`${gamertag}: ${result.message}`);
    return { claimed: false, reason: 'refused' };
  }

  if (result.claimMessage && result.delivery?.delivered === true && result.delivery?.confirmed !== false) {
    legacySay(result.claimMessage);
  }
  return { claimed: true, result: result.delivery };
}

/* ------------------------------------------------------------------ */
/* Teleport                                                           */
/* ------------------------------------------------------------------ */

function teleportAccessKey(action) {
  if (action === 'team-tp') return 'teamTp';
  if (action === 'team-summon') return 'teamSummon';
  return 'tpHome';
}

function teleportCooldownKey(action) {
  if (action === 'team-tp') return 'tp:team';
  if (action === 'team-summon') return 'tp:summon';
  return 'tp:home';
}

function teleportCooldownMs(settings, action) {
  const cfg = settings.teleports ?? {};
  const raw = action === 'team-tp' || action === 'team-summon' ? cfg.teamCooldownSeconds ?? 60 : cfg.cooldownSeconds ?? 60;
  return Math.max(0, Number(raw) || 0) * 1000;
}

function sameTeam(guildId, userId, targetUserId) {
  const team = getTeamForUser(guildId, userId);
  if (!team) return { ok: false, team: null, message: 'Join a registered team before using team teleports.' };
  const members = listMembers(team.id);
  if (!members.some((member) => String(member.user_id) === String(targetUserId))) {
    return { ok: false, team, message: 'That player is not a linked teammate on your team.' };
  }
  return { ok: true, team, message: null };
}

/**
 * One teleport path for TP Home, team teleport and team summon. Discord and
 * in-game triggers share the same config, cooldown and Combat Lock row.
 */
export async function executeTeleport({
  guildId,
  userId = null,
  gamertag = null,
  action = 'home',
  targetUserId = null,
  slot = null,
  connection = null,
  source = 'discord',
  member = null,
  client = null,
  now = Date.now(),
  sleep = null,
}) {
  const waitForWarmup =
    typeof sleep === 'function' ? sleep : (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const settings = getGuildSettings(guildId);
  const cfg = settings.teleports ?? {};
  const conn = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;

  let link = userId ? getLink(guildId, userId) : null;
  if (!link && gamertag) link = getLinkByGamertag(guildId, gamertag);
  if (!link?.user_id) {
    return { ok: false, reason: 'no-link', message: 'Link your console account with `/link` first.' };
  }
  const actorId = String(link.user_id);
  const actorGamertag = cleanGamertag(gamertag || link.gamertag);

  const accessValue = cfg[teleportAccessKey(action)] ?? 'on';
  if (!['on', 'vip'].includes(String(accessValue).toLowerCase()) && accessValue !== true) {
    return { ok: false, reason: 'disabled', message: teleportAccessMessage(accessValue) };
  }
  const needsMember = String(accessValue).toLowerCase() === 'vip' || teleportRoleGate(settings, action, null).roleIds.length > 0;
  const memberObj = needsMember ? await resolveMember({ guildId, userId: actorId, client, member }) : null;
  if (String(accessValue).toLowerCase() === 'vip') {
    if (!isVipMember(memberObj, settings)) {
      return { ok: false, reason: 'vip-only', message: teleportAccessMessage('vip') };
    }
  }
  if (needsMember && !memberCanBypassGates(memberObj)) {
    const roleGate = teleportRoleGate(settings, action, memberObj);
    if (!roleGate.allowed) {
      return {
        ok: false,
        reason: 'role-gate',
        message: `This teleport needs one of these roles: ${roleGate.roleIds.map((id) => `<@&${id}>`).join(', ')}.`,
      };
    }
  }

  let targetLink = null;
  if (action === 'team-tp' || action === 'team-summon') {
    if (!targetUserId) {
      return { ok: false, reason: 'no-target', message: 'Pick a linked online teammate first.' };
    }
    if (String(targetUserId) === actorId) {
      return { ok: false, reason: 'self', message: 'Pick a teammate other than yourself.' };
    }
    const teamCheck = sameTeam(guildId, actorId, targetUserId);
    if (!teamCheck.ok) return { ok: false, reason: 'team', message: teamCheck.message };
    targetLink = getLink(guildId, targetUserId);
    if (!targetLink?.gamertag) {
      return { ok: false, reason: 'no-target-link', message: 'That teammate has not linked a console account.' };
    }
  }

  const locked = combatBlocked({ guildId, userId: actorId, feature: 'teleports', settings, now });
  if (locked) return locked;
  if (action === 'team-summon' && targetUserId) {
    const targetLocked = combatBlocked({
      guildId,
      userId: String(targetUserId),
      feature: 'teleports',
      settings,
      now,
    });
    if (targetLocked) return targetLocked;
  }

  const cooldownMs = teleportCooldownMs(settings, action);
  const cdKey = teleportCooldownKey(action);
  const cooldownLabel = action === 'home' ? 'TP Home' : action === 'team-tp' ? 'Team TP' : 'Team Summon';
  const cooling = cooldownBlocked({
    guildId,
    userId: actorId,
    key: cdKey,
    ms: cooldownMs,
    now,
    label: cooldownLabel,
  });
  if (cooling) return cooling;

  if (!conn?.connected && typeof conn?.request !== 'function') {
    return { ok: false, reason: 'offline', message: 'The Rust server is not connected right now.' };
  }

  let destination = null;
  let movedGamertag = actorGamertag;

  if (action === 'home') {
    const slotProvided = slot !== null && slot !== undefined && slot !== '';
    const slotNumber = slotProvided ? Math.max(1, Math.trunc(Number(slot) || 1)) : null;
    const memberObj = await resolveMember({ guildId, userId: actorId, client, member });
    const limit = homeSlotLimit(settings, memberObj);
    if (slotNumber !== null && slotNumber > limit) {
      return {
        ok: false,
        reason: 'slot-limit',
        message: `Your role allows ${limit} home slot${limit === 1 ? '' : 's'}. Pick a slot up to ${limit}.`,
      };
    }
    const home = slotNumber === null ? getHome(guildId, actorId) : getHome(guildId, actorId, slotNumber);
    if (home && Number(home.slot) > limit) {
      return {
        ok: false,
        reason: 'slot-limit',
        message: `Your role allows ${limit} home slot${limit === 1 ? '' : 's'}. Pick a slot up to ${limit}.`,
      };
    }
    if (!home) {
      return {
        ok: false,
        reason: 'no-home',
        message: slotNumber === null
          ? 'You have no home yet. Press **Gather POS** while standing at your home.'
          : `You have no home saved in slot ${slotNumber}. Press **Gather POS** there first.`,
      };
    }
    destination = { x: Number(home.x), y: Number(home.y), z: Number(home.z) };
  } else if (action === 'team-tp') {
    try {
      destination = await livePosition({
        guildId,
        connection: conn,
        gamertag: targetLink.gamertag,
        userId: targetUserId,
      });
    } catch (error) {
      return { ok: false, reason: 'no-position', message: error.message };
    }
  } else if (action === 'team-summon') {
    try {
      destination = await livePosition({
        guildId,
        connection: conn,
        gamertag: actorGamertag,
        userId: actorId,
      });
      movedGamertag = cleanGamertag(targetLink.gamertag);
    } catch (error) {
      return { ok: false, reason: 'no-position', message: error.message };
    }
  }

  const warmupSeconds = Math.max(0, Number(cfg.warmupSeconds) || 0);
  let effectiveNow = Number(now);
  if (warmupSeconds > 0) {
    const movedUserId = action === 'team-summon' && targetUserId ? String(targetUserId) : actorId;
    const warmupKey = `${guildId}:${movedUserId}`;
    if (activeWarmups.has(warmupKey)) {
      return { ok: false, reason: 'warmup', message: 'A teleport is already warming up. Wait for it to finish.' };
    }
    activeWarmups.add(warmupKey);
    try {
      let startPose = null;
      try {
        startPose = await livePosition({
          guildId,
          connection: conn,
          gamertag: movedGamertag,
          userId: movedUserId,
        });
      } catch {
        // Movement checks need a live server position. Skip only that check when printpos is unavailable.
      }
      await sendGameSay(
        conn,
        `Teleporting ${movedGamertag} in ${warmupSeconds}s. Stay still.`,
        { global: true },
      );
      await waitForWarmup(warmupSeconds * 1000);
      effectiveNow += warmupSeconds * 1000;
      const relocked = combatBlocked({ guildId, userId: actorId, feature: 'teleports', settings, now: effectiveNow });
      if (relocked) {
        return { ...relocked, reason: 'combat-lock-warmup', message: `Teleport cancelled: ${relocked.message}` };
      }
      if (action === 'team-summon' && targetUserId) {
        const targetRelocked = combatBlocked({
          guildId,
          userId: String(targetUserId),
          feature: 'teleports',
          settings,
          now: effectiveNow,
        });
        if (targetRelocked) {
          return { ...targetRelocked, reason: 'combat-lock-warmup', message: `Teleport cancelled: ${targetRelocked.message}` };
        }
      }
      const recooling = cooldownBlocked({
        guildId,
        userId: actorId,
        key: cdKey,
        ms: cooldownMs,
        now: effectiveNow,
        label: cooldownLabel,
      });
      if (recooling) return recooling;
      if (!conn?.connected && typeof conn?.request !== 'function') {
        return { ok: false, reason: 'offline', message: 'The Rust server is not connected right now.' };
      }
      if (startPose) {
        let endPose = null;
        try {
          endPose = await livePosition({
            guildId,
            connection: conn,
            gamertag: movedGamertag,
            userId: movedUserId,
          });
        } catch {
          // Treat a failed second read as unknown, not as movement.
        }
        if (endPose && poseMoved(startPose, endPose)) {
          return { ok: false, reason: 'moved', message: 'Teleport cancelled: the player moved. Stay still during the warmup.' };
        }
      }
    } finally {
      activeWarmups.delete(warmupKey);
    }
  }

  const command = buildTeleportCommand({ gamertag: movedGamertag, ...destination });
  let reply;
  try {
    reply = await conn.request(command, 8000);
  } catch (error) {
    return { ok: false, reason: 'rcon', message: `The server refused the teleport: ${error.message}` };
  }
  if (/cannot|failed|not found|error|invalid|unknown/i.test(String(reply ?? ''))) {
    return { ok: false, reason: 'refused', message: `The server refused the teleport: ${reply}` };
  }

  startCooldown({ guildId, userId: actorId, key: cdKey, ms: cooldownMs, now: effectiveNow });

  const label = action === 'home' ? 'home' : action === 'team-tp' ? 'to your teammate' : 'to your position';
  return {
    ok: true,
    action,
    gamertag: movedGamertag,
    destination,
    command,
    warmupSeconds,
    message:
      action === 'team-summon'
        ? `Teleported **${movedGamertag}** to your position.`
        : `Teleported **${movedGamertag}** ${label}.`,
  };
}

/* ------------------------------------------------------------------ */
/* Team summon prompts                                                */
/* ------------------------------------------------------------------ */

export async function createTeamSummonRequest({
  guildId,
  fromUserId,
  toUserId,
  connection = null,
  client = null,
  member = null,
  now = Date.now(),
}) {
  const settings = getGuildSettings(guildId);
  const cfg = settings.teleports ?? {};
  if (String(fromUserId) === String(toUserId)) {
    return { ok: false, reason: 'self', message: 'Pick a teammate other than yourself.' };
  }

  const accessValue = cfg.teamSummon ?? 'on';
  if (!['on', 'vip'].includes(String(accessValue).toLowerCase()) && accessValue !== true) {
    return { ok: false, reason: 'disabled', message: teleportAccessMessage(accessValue) };
  }
  const needsMember = String(accessValue).toLowerCase() === 'vip' || teleportRoleGate(settings, 'team-summon', null).roleIds.length > 0;
  const memberObj = needsMember ? await resolveMember({ guildId, userId: fromUserId, client, member }) : null;
  if (String(accessValue).toLowerCase() === 'vip') {
    if (!isVipMember(memberObj, settings)) {
      return { ok: false, reason: 'vip-only', message: teleportAccessMessage('vip') };
    }
  }
  if (needsMember && !memberCanBypassGates(memberObj)) {
    const roleGate = teleportRoleGate(settings, 'team-summon', memberObj);
    if (!roleGate.allowed) {
      return {
        ok: false,
        reason: 'role-gate',
        message: `Team Summon needs one of these roles: ${roleGate.roleIds.map((id) => `<@&${id}>`).join(', ')}.`,
      };
    }
  }

  const teamCheck = sameTeam(guildId, fromUserId, toUserId);
  if (!teamCheck.ok) return { ok: false, reason: 'team', message: teamCheck.message };
  const fromLink = getLink(guildId, fromUserId);
  const toLink = getLink(guildId, toUserId);
  if (!fromLink?.gamertag) {
    return { ok: false, reason: 'no-link', message: 'Link your console account with `/link` first.' };
  }
  if (!toLink?.gamertag) {
    return { ok: false, reason: 'no-target-link', message: 'That teammate has not linked a console account.' };
  }

  const locked = combatBlocked({ guildId, userId: String(fromUserId), feature: 'teleports', settings, now });
  if (locked) return locked;
  const cooling = cooldownBlocked({
    guildId,
    userId: String(fromUserId),
    key: 'tp:summon',
    ms: teleportCooldownMs(settings, 'team-summon'),
    now,
    label: 'Team Summon',
  });
  if (cooling) return cooling;

  const ttlSeconds = Math.max(15, Number(cfg.summonPromptSeconds) || 60);
  const request = createSummonRequest({
    guildId,
    fromUserId: String(fromUserId),
    toUserId: String(toUserId),
    expiresAt: Number(now) + ttlSeconds * 1000,
    now,
  });
  return {
    ok: true,
    request,
    fromGamertag: fromLink.gamertag,
    toGamertag: toLink.gamertag,
    teamName: teamCheck.team.name,
    promptSeconds: ttlSeconds,
    message: `Summon request sent to **${toLink.gamertag}**. They have ${ttlSeconds}s to accept.`,
  };
}

export async function acceptTeamSummonRequest({
  guildId,
  requestId,
  userId,
  connection = null,
  client = null,
  now = Date.now(),
  sleep = null,
}) {
  const request = getSummonRequest(requestId);
  if (!request) return { ok: false, reason: 'missing', message: 'That summon request no longer exists.' };
  if (String(request.guild_id) !== String(guildId) || String(request.to_user_id) !== String(userId)) {
    return { ok: false, reason: 'forbidden', message: 'Only the summoned teammate can answer this request.' };
  }
  if (request.status !== 'pending') {
    return { ok: false, reason: 'resolved', message: `That summon was already ${request.status}.` };
  }
  if (Number(request.expires_at) <= Number(now)) {
    resolveSummonRequest(request.id, 'expired', now);
    return { ok: false, reason: 'expired', message: 'That summon request has expired.' };
  }

  const result = await executeTeleport({
    guildId,
    action: 'team-summon',
    userId: request.from_user_id,
    targetUserId: request.to_user_id,
    connection,
    client,
    source: 'discord',
    now,
    sleep,
  });
  if (result.ok) resolveSummonRequest(request.id, 'accepted', now);
  return result;
}

export function declineTeamSummonRequest({ guildId, requestId, userId, now = Date.now() }) {
  const request = getSummonRequest(requestId);
  if (!request) return { ok: false, reason: 'missing', message: 'That summon request no longer exists.' };
  if (String(request.guild_id) !== String(guildId) || String(request.to_user_id) !== String(userId)) {
    return { ok: false, reason: 'forbidden', message: 'Only the summoned teammate can answer this request.' };
  }
  if (request.status !== 'pending') {
    return { ok: false, reason: 'resolved', message: `That summon was already ${request.status}.` };
  }
  resolveSummonRequest(request.id, 'declined', now);
  return { ok: true, request, message: 'Summon declined.' };
}

/* ------------------------------------------------------------------ */
/* Dial-A-Ride                                                        */
/* ------------------------------------------------------------------ */

function vehicleRoles(cfg, vehicle) {
  if (Array.isArray(vehicle.roleIds) && vehicle.roleIds.length > 0) return vehicle.roleIds;
  if (vehicle.category === 'rider') return cfg.ridersList;
  if (vehicle.category === 'pilot') return cfg.pilotsList;
  return cfg.driversList;
}

function vehicleRoleAllowed(vehicle, cfg, member) {
  const roles = vehicleRoles(cfg, vehicle);
  return memberHasAnyRole(member, roles);
}

/** True when a member may use this vehicle, including the global Dial-A-Ride role gate. */
export function dialARideVehicleAllowed(cfg, vehicle, member, settings = null) {
  if (settings) {
    const globalRoles = featureRoleIds(settings, 'dialARide');
    if (globalRoles.length > 0 && !memberCanBypassGates(member) && !memberHasAnyRole(member, globalRoles)) {
      return false;
    }
  }
  return vehicleRoleAllowed(vehicle, cfg, member);
}

export function dialARideVehicleList(cfg, { enabledOnly = true } = {}) {
  return cfg.vehicles.filter((vehicle) => !enabledOnly || vehicle.enabled !== false);
}

/**
 * Spawns a Dial-A-Ride vehicle south of the player's live position and grants
 * configured fuel/gear. Shared by Discord `/claim` and in-game Quick Chat.
 */
export async function executeDialARide({
  guildId,
  userId = null,
  gamertag = null,
  vehicleId = null,
  connection = null,
  source = 'discord',
  member = null,
  client = null,
  now = Date.now(),
}) {
  const settings = getGuildSettings(guildId);
  const cfg = normalizeDialARideConfig(settings);

  if (!cfg.enabled) {
    return { ok: false, reason: 'disabled', message: 'Dial-A-Ride is turned off on this server.' };
  }
  const vehicle = findDialARideVehicle(cfg, vehicleId);
  if (!vehicle || vehicle.enabled === false) {
    return { ok: false, reason: 'no-vehicle', message: 'That vehicle is not available for Dial-A-Ride.' };
  }

  let link = userId ? getLink(guildId, userId) : null;
  if (!link && gamertag) link = getLinkByGamertag(guildId, gamertag);
  if (!link?.user_id) {
    return {
      ok: false,
      reason: 'no-link',
      message: 'Link your console account with `/link` before using Dial-A-Ride.',
    };
  }
  const targetUserId = String(link.user_id);
  const targetGamertag = cleanGamertag(gamertag || link.gamertag);

  const memberObj = await resolveMember({ guildId, userId: targetUserId, client, member });
  const globalGate = featureRoleGate(settings, 'dialARide', memberObj, { bypass: memberCanBypassGates(memberObj) });
  if (!globalGate.allowed) {
    return {
      ok: false,
      reason: 'no-role',
      message: `Dial-A-Ride needs one of these roles: ${globalGate.roleIds.map((id) => `<@&${id}>`).join(', ')}.`,
    };
  }
  if (!vehicleRoleAllowed(vehicle, cfg, memberObj)) {
    const roleIds = normalizeRoleIds(vehicleRoles(cfg, vehicle));
    return {
      ok: false,
      reason: 'no-role',
      message: roleIds.length
        ? `You do not have a role for **${vehicle.name}**: ${roleIds.map((id) => `<@&${id}>`).join(', ')}.`
        : `You do not have the required role for **${vehicle.name}**.`,
    };
  }

  const locked = combatBlocked({ guildId, userId: targetUserId, feature: 'dar', settings, now });
  if (locked) return locked;

  const cooldownMs = Math.max(0, Number(vehicle.cooldownSeconds ?? cfg.cooldownSeconds) || 0) * 1000;
  const cooldownKey = `dar:${vehicle.id}`;
  const cooling = cooldownBlocked({
    guildId,
    userId: targetUserId,
    key: cooldownKey,
    ms: cooldownMs,
    now,
    label: vehicle.name,
  });
  if (cooling) return cooling;

  const conn = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;
  if (!conn?.connected && typeof conn?.request !== 'function') {
    return { ok: false, reason: 'offline', message: 'The Rust server is not connected right now.' };
  }

  let live;
  try {
    live = await livePosition({
      guildId,
      connection: conn,
      gamertag: targetGamertag,
      userId: targetUserId,
    });
  } catch (error) {
    return { ok: false, reason: 'no-position', message: error.message };
  }

  const spawnPosition = {
    x: Number(live.x),
    y: Number(live.y),
    z: Number(live.z) - Number(cfg.spawnDistance),
  };
  const spawnCommand = buildEntitySpawnCommand({
    shortname: vehicle.shortname,
    ...spawnPosition,
  });

  let spawnReply = '';
  try {
    spawnReply = await conn.request(spawnCommand, 8000);
  } catch (error) {
    return { ok: false, reason: 'rcon', message: `The server refused the spawn: ${error.message}` };
  }
  if (/not found|unknown entity|invalid|could not|couldn'?t|refused/i.test(String(spawnReply ?? ''))) {
    return { ok: false, reason: 'refused', message: `The server refused to spawn **${vehicle.name}**: ${String(spawnReply).slice(0, 150)}` };
  }

  const grants = [];
  const fuelAmount = Math.max(0, Number(vehicle.fuelAmount ?? cfg.fuelAmount) || 0);
  if (vehicle.needsFuel && vehicle.giveFuel !== false && fuelAmount > 0) {
    grants.push({ shortname: 'lowgradefuel', quantity: fuelAmount });
  }
  const rocketAmount = Math.max(0, Math.trunc(Number(vehicle.rocketAmount) || 0));
  if (vehicle.canUseRockets && vehicle.giveRockets && vehicle.rocketItem && rocketAmount > 0) {
    grants.push({ shortname: String(vehicle.rocketItem), quantity: rocketAmount });
  }
  for (const item of vehicle.items ?? []) {
    const quantity = Math.max(0, Math.trunc(Number(item?.quantity ?? 0)));
    if (item?.shortname && quantity > 0) grants.push({ shortname: String(item.shortname), quantity });
  }

  const grantCommands = [];
  const grantFailures = [];
  const template = settings.shop?.itemCommand;
  for (const grant of grants) {
    const command = buildItemCommand({
      gamertag: targetGamertag,
      shortname: grant.shortname,
      name: grant.shortname,
      quantity: grant.quantity,
      template,
    });
    grantCommands.push(command);
    try {
      const reply = await conn.request(command, 8000);
      if (/not found|unknown|invalid|could not|couldn'?t|refused|error/i.test(String(reply ?? ''))) {
        grantFailures.push(`${grant.shortname}: ${String(reply).slice(0, 80)}`);
      }
    } catch (error) {
      grantFailures.push(`${grant.shortname}: ${error.message}`);
    }
  }

  startCooldown({ guildId, userId: targetUserId, key: cooldownKey, ms: cooldownMs, now });

  const grantText = grants.length > 0 ? ` + ${grants.map((grant) => `${grant.shortname} ×${grant.quantity}`).join(', ')}` : '';
  const failureText = grantFailures.length > 0 ? ` Some extras failed: ${grantFailures.join('; ')}.` : '';
  return {
    ok: true,
    vehicle: vehicle.id,
    vehicleName: vehicle.name,
    shortname: vehicle.shortname,
    position: spawnPosition,
    spawnCommand,
    grants,
    grantCommands,
    grantFailures,
    message: `🚗 **${vehicle.name}** spawned south of you (${round(spawnPosition.x)}, ${round(spawnPosition.y)}, ${round(spawnPosition.z)})${grantText}.${failureText}`,
  };
}

/** Starts the 15-second in-game Dial-A-Ride session and broadcasts the keys. */
export async function startDialARideSession({
  guildId,
  gamertag,
  userId = null,
  connection = null,
  client = null,
  now = Date.now(),
}) {
  const settings = getGuildSettings(guildId);
  const cfg = normalizeDialARideConfig(settings);
  if (!cfg.enabled) {
    return { ok: false, reason: 'disabled', message: 'Dial-A-Ride is turned off on this server.' };
  }
  let link = userId ? getLink(guildId, userId) : null;
  if (!link && gamertag) link = getLinkByGamertag(guildId, gamertag);
  if (!link?.user_id) {
    return {
      ok: false,
      reason: 'no-link',
      message: 'Link your console account with `/link` before using Dial-A-Ride.',
    };
  }
  const targetUserId = String(link.user_id);
  const memberObj = await resolveMember({ guildId, userId: targetUserId, client });
  const globalGate = featureRoleGate(settings, 'dialARide', memberObj, { bypass: memberCanBypassGates(memberObj) });
  if (!globalGate.allowed) {
    return {
      ok: false,
      reason: 'no-role',
      message: `Dial-A-Ride needs one of these roles: ${globalGate.roleIds.map((id) => `<@&${id}>`).join(', ')}.`,
    };
  }
  const locked = combatBlocked({ guildId, userId: targetUserId, feature: 'dar', settings, now });
  if (locked) return locked;

  const vehicles = dialARideVehicleList(cfg, { enabledOnly: true }).filter((vehicle) =>
    vehicleRoleAllowed(vehicle, cfg, memberObj),
  );
  if (vehicles.length === 0) {
    return { ok: false, reason: 'no-vehicles', message: 'No Dial-A-Ride vehicles are available for your roles right now.' };
  }

  saveDarSession({
    guildId,
    userId: targetUserId,
    expiresAt: Number(now) + cfg.sessionSeconds * 1000,
    now,
  });
  const keys = vehicles.map((vehicle) => `${vehicle.quickChat}=${vehicle.name}`).join(', ');
  let message = `Dial-A-Ride (${cfg.sessionSeconds}s): ${keys}. Reply with matching Quick Chat.`;
  if (message.length > 220) message = `Dial-A-Ride (${cfg.sessionSeconds}s): ${keys}. Reply QC.`;
  if (message.length > 220) {
    const shortKeys = vehicles.map((vehicle) => `${vehicle.quickChat}=${String(vehicle.name).slice(0, 12)}`).join(' | ');
    message = `Dial-A-Ride (${cfg.sessionSeconds}s): ${shortKeys}. Reply QC.`;
  }
  const said = await sendGameSay(connection, message, { global: true });
  return {
    ok: true,
    started: true,
    userId: targetUserId,
    expiresAt: Number(now) + cfg.sessionSeconds * 1000,
    vehicles,
    message,
    said,
  };
}

export async function handleDialARideQuickChat({
  guildId,
  gamertag,
  message,
  connection = null,
  client = null,
  now = Date.now(),
}) {
  if (!gamertag || !message) return null;
  const settings = getGuildSettings(guildId);
  const cfg = normalizeDialARideConfig(settings);
  if (!cfg.enabled) return null;
  const link = getLinkByGamertag(guildId, gamertag);
  if (!link?.user_id) return null;

  if (matchesAnyChatPhrase(message, dialARideTriggerPhrases(cfg))) {
    const started = await startDialARideSession({ guildId, gamertag, userId: link.user_id, connection, client, now });
    if (!started.ok && started.message) await sendGameSay(connection, started.message, { global: true });
    return started;
  }

  const session = getDarSession(guildId, link.user_id, now);
  if (!session) return null;

  const vehicle = findDialARideReplyVehicle(cfg, message);
  if (!vehicle) return null;

  clearDarSession(guildId, link.user_id);
  const result = await executeDialARide({
    guildId,
    userId: link.user_id,
    gamertag,
    vehicleId: vehicle.id,
    connection,
    source: 'ingame',
    client,
    now,
  });
  await sendGameSay(connection, result.message, { global: true });
  return result;
}

/* ------------------------------------------------------------------ */
/* In-game Quick Chat router                                          */
/* ------------------------------------------------------------------ */

/**
 * Handles the in-game teleport and Dial-A-Ride quick chat triggers. Returns
 * null when the line is ordinary chat.
 */
export async function handleUnifiedChat({ guildId, gamertag, message, connection = null, client = null, now = Date.now() }) {
  if (!guildId || !gamertag || !message) return null;
  const text = String(message).trim();
  const normalized = normalizeQuickChatReply(text);

  if (/^(?:tp\s*home|go\s*home|!home|i'?m going home)$/i.test(normalized)) {
    const link = getLinkByGamertag(guildId, gamertag);
    const result = await executeTeleport({
      guildId,
      gamertag,
      userId: link?.user_id ?? null,
      action: 'home',
      connection,
      source: 'ingame',
      client,
      now,
    });
    if (result.message) await sendGameSay(connection, result.message, { global: true });
    return result;
  }

  const teamTp = /^(?:!tpto|tp\s+to|!tp)\s+(.+)$/i.exec(text);
  if (teamTp) {
    const link = getLinkByGamertag(guildId, gamertag);
    const target = getLinkByGamertag(guildId, teamTp[1].trim());
    if (!target?.user_id) {
      await sendGameSay(connection, `${gamertag}: that teammate has not linked a console account.`, { global: true });
      return { ok: false, reason: 'no-target' };
    }
    const result = await executeTeleport({
      guildId,
      gamertag,
      userId: link?.user_id ?? null,
      action: 'team-tp',
      targetUserId: target.user_id,
      connection,
      source: 'ingame',
      client,
      now,
    });
    if (result.message) await sendGameSay(connection, result.message, { global: true });
    return result;
  }

  const summon = /^!summon\s+(.+)$/i.exec(text);
  if (summon) {
    const link = getLinkByGamertag(guildId, gamertag);
    const target = getLinkByGamertag(guildId, summon[1].trim());
    if (!link?.user_id) {
      await sendGameSay(connection, `${gamertag}: link your console account on Discord first.`, { global: true });
      return { ok: false, reason: 'no-link' };
    }
    if (!target?.user_id) {
      await sendGameSay(connection, `${gamertag}: that teammate has not linked a console account.`, { global: true });
      return { ok: false, reason: 'no-target' };
    }
    const result = await createTeamSummonRequest({
      guildId,
      fromUserId: link.user_id,
      toUserId: target.user_id,
      connection,
      client,
      now,
    });
    if (result.ok) {
      await sendGameSay(
        connection,
        `${gamertag}: summon request sent to ${result.toGamertag}. Ask them to open /player-panel in Discord to accept.`,
        { global: true },
      );
    } else if (result.message) {
      await sendGameSay(connection, result.message, { global: true });
    }
    return result;
  }

  return handleDialARideQuickChat({ guildId, gamertag, message: text, connection, client, now });
}

/* ------------------------------------------------------------------ */
/* Teammate list for the Discord panel                                */
/* ------------------------------------------------------------------ */

export async function listLinkedOnlineTeammates({ guildId, userId, connection = null }) {
  const team = getTeamForUser(guildId, userId);
  if (!team) return { team: null, teammates: [] };
  const rows = listMembers(team.id)
    .filter((member) => String(member.user_id) !== String(userId))
    .map((member) => ({ member, link: getLink(guildId, member.user_id) }))
    .filter((entry) => entry.link?.gamertag);

  if (!connection?.connected && typeof connection?.request !== 'function') {
    return { team, teammates: [], offline: true };
  }

  let players = [];
  try {
    players = await fetchOnlinePlayers(connection);
  } catch {
    return { team, teammates: [], offline: true };
  }

  const teammates = [];
  for (const entry of rows) {
    const online = findOnlinePlayer(players, entry.link.gamertag);
    if (!online) continue;
    teammates.push({
      userId: String(entry.member.user_id),
      gamertag: online.name,
      rank: entry.member.rank,
    });
    if (teammates.length >= 25) break;
  }
  return { team, teammates, offline: false };
}
