import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';
import { runtime } from '../core/runtime.js';
import { transaction } from '../db/index.js';
import { getLinkByGamertag } from '../db/repositories/links.js';
import { getKitClaim, recordKitClaim } from '../db/repositories/kit-claims.js';
import { claimRewardDeliveryKey, hasRewardDeliveryKey, releaseRewardDeliveryKey } from '../db/repositories/reward-delivery.js';
import { addItem, consumeItem } from '../db/repositories/inventory.js';
import { balances, credit, debit } from './economy-service.js';
import { createLogger } from '../core/logger.js';
import { ValidationError } from '../core/errors.js';
import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import { sendLogged } from './delivery-log.js';
import { interceptAstroBotAdminScope } from './admin-scope.js';
import { partnerKitExpired, partnerKitRemainingMinutes } from './partner-board.js';
import { chatTriggerKey, quickChatPhrase } from '../utils/chat-text.js';

const log = createLogger('kits');

/** In-game emote choices for a kit bind. */
export const KIT_EMOTES = Object.freeze([
  { id: 'wave', label: 'Wave' },
  { id: 'point', label: 'Point' },
  { id: 'thumbs-up', label: 'Thumbs Up' },
  { id: 'clap', label: 'Clap' },
]);

export const EMOTE_BIND_ACCESS = Object.freeze([
  { id: 'everyone', label: 'Everyone', description: 'Any linked player may use this bind' },
  { id: 'vip', label: 'VIP only', description: 'Members with the marketplace VIP role' },
  { id: 'role', label: 'Role only', description: 'Members with the selected Discord role' },
  { id: 'role_or_vip', label: 'Role or VIP', description: 'Selected role or VIP role' },
]);

export function kitEmoteLabel(id) {
  return KIT_EMOTES.find((entry) => entry.id === String(id ?? '').toLowerCase())?.label ?? null;
}

export function emoteBindAccessLabel(bind) {
  if (!bind) return 'Everyone';
  const access = EMOTE_BIND_ACCESS.find((entry) => entry.id === bind.access)?.label ?? 'Everyone';
  if (bind.access === 'role' || bind.access === 'role_or_vip') {
    return bind.roleId ? `${access} (<@&${bind.roleId}>)` : access;
  }
  return access;
}

/** Checks whether a Discord member passes an emote bind's role/VIP gate. */
export function emoteBindAllows(bind, member, settings) {
  if (!bind) return true;
  const access = bind.access ?? 'everyone';
  if (access === 'everyone') return true;
  const vipRoleId = settings?.marketplace?.vip?.roleId
    ? String(Array.isArray(settings.marketplace.vip.roleId) ? settings.marketplace.vip.roleId[0] : settings.marketplace.vip.roleId)
    : null;
  const isVip = Boolean(vipRoleId && member?.roles?.cache?.has?.(vipRoleId));
  const hasRole = Boolean(bind.roleId && member?.roles?.cache?.has?.(bind.roleId));
  if (access === 'vip') return isVip;
  if (access === 'role') return hasRole;
  if (access === 'role_or_vip') return hasRole || isVip;
  return false;
}

/**
 * Delivers a registered kit: charges the price, records inventory and fires the
 * RCON command (queued as inventory when the server is offline).
 */
export async function provideKit({
  guildId,
  userId,
  kit,
  gamertag = null,
  connection = null,
  dedupeKey = null,
  actorId = null,
  actorMember = null,
  actorGrants = null,
  actorIsOwner = null,
  actorIsStaff = null,
  guild = null,
  client = null,
  source = 'AstroBot Command',
  skipAdminScope = false,
}) {
  // A retry after a crash finds the key and stops before any new work.
  if (dedupeKey && hasRewardDeliveryKey(dedupeKey)) {
    return { delivered: false, queued: false, duplicate: true };
  }

  // Admin Scope runs before any charge, inventory row or RCON command.
  if (!skipAdminScope) {
    const scope = await interceptAstroBotAdminScope({
      guildId,
      actorId,
      actorMember,
      actorGrants,
      actorIsOwner,
      actorIsStaff,
      guild,
      client: client ?? runtime.client ?? null,
      kind: 'kit',
      kitName: kit?.name ?? null,
      kit,
      quantity: 1,
      recipientId: userId,
      recipientGamertag: gamertag,
      connection: connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null,
      source,
    });
    if (scope.blocked) {
      throw new ValidationError(
        `Admin Scope blocked kit **${kit?.name ?? 'Unknown'}**: unauthorized restricted kit. Case ${scope.caseId}.`,
      );
    }
  }
  if (partnerKitExpired(kit)) throw new Error('The partnership for this kit has ended.');
  const remaining = partnerKitRemainingMinutes(guildId, userId, kit);
  if (remaining > 0) {
    throw new Error(`Play ${remaining} more minute(s) on the partner server to unlock this kit.`);
  }

  const price = Math.max(0, Number(kit.price) || 0);

  if (dedupeKey) {
    // The key and the item commit together, so a crash cannot leave a paid key
    // without the kit, or a second kit behind the same key.
    transaction(() => {
      if (!claimRewardDeliveryKey(dedupeKey)) throw new Error('This reward was already paid.');
      if (price > 0) {
        const account = balances(guildId, userId);
        if (account.wallet < price) throw new Error('Insufficient funds for that kit.');
        debit({ guildId, userId, amount: price, kind: 'kit_purchase' });
      }
      addItem({ guildId, userId, itemKey: `kit:${kit.name}`, quantity: 1, metadata: { price } });
    });
  } else {
    if (price > 0) {
      const account = balances(guildId, userId);
      if (account.wallet < price) throw new Error('Insufficient funds for that kit.');
      debit({ guildId, userId, amount: price, kind: 'kit_purchase' });
    }

    addItem({ guildId, userId, itemKey: `kit:${kit.name}`, quantity: 1, metadata: { price } });
  }

  // Console Edition gifts kits by in-game name, so a player without a link is
  // queued instead of being sent an id the server cannot resolve.
  const target = connection ?? runtime.rconManager?.connectionFor(guildId);
  if (!target || !gamertag) return { delivered: false, queued: true };

  const command = buildKitCommand({ kitName: kit.name, gamertag, template: kit.rconCommand });

  try {
    const result = await sendLogged(
      { guildId, userId, kind: 'kit', target: gamertag, command, label: `kit ${kit.name}` },
      target,
    );
    if (result.status === 'failed') {
      log.warn(`Kit delivery refused for ${userId}: ${result.reply}`);
      // The console rejected the gift, so return the coins and drop the copy.
      if (price > 0) credit({ guildId, userId, amount: price, kind: 'kit_refund', respectCap: false });
      consumeItem({ guildId, userId, itemKey: `kit:${kit.name}`, quantity: 1 });
      // Nothing was delivered, so free the key and let a retry try again.
      if (dedupeKey) releaseRewardDeliveryKey(dedupeKey);
      return { delivered: false, queued: false, refused: true, refunded: price };
    }
    return { delivered: true, queued: false, confirmed: result.status === 'confirmed' };
  } catch (error) {
    log.warn(`Kit delivery failed for ${userId}`, error);
    return { delivered: false, queued: true };
  }
}

/**
 * Console Edition gifts a single kit with `kit givetoplayer "<kit>" "<player>"`
 * (kit name first). {user}, {steamid}, {kit} and {name} are supported so owners
 * can point a kit at a custom command.
 */
export function buildKitCommand({ kitName, gamertag = null, template = null }) {
  const target = String(gamertag ?? '').replaceAll('"', '').trim();
  const name = String(kitName ?? '').replaceAll('"', '').trim();
  const source = String(template ?? '').trim() || 'kit givetoplayer "{kit}" "{user}"';

  return source
    .replaceAll('{user}', target)
    .replaceAll('{steamid}', target)
    .replaceAll('{kit}', name)
    .replaceAll('{name}', name)
    .trim();
}

export function kitsFor(guildId) {
  return getGuildSettings(guildId).misc.kits ?? [];
}

/** The kit names the Rust server reports. Used by the kit panel picker. */
export async function serverKitNames({ connection }) {
  if (!connection?.connected) throw new Error('The Rust server is not connected right now.');
  return parseKitList(await connection.request('kit list', 8000));
}

/** Default console command. The bot builds it, so an owner never types one. */
export const DEFAULT_KIT_COMMAND = 'kit givetoplayer "{kit}" "{user}"';

// In-game chat colours: purple for a claim, green for a cooldown with the time
// in red. The tags are stripped for Discord, which has no colour markup.
// The console uses `<color=#RRGGBB>...</color>` rich text tags.
export const DEFAULT_CLAIM_MESSAGE = '<color=#A855F7>Kit {kit} is yours. Have fun!</color>';
export const DEFAULT_COOLDOWN_MESSAGE =
  '<color=#22C55E>Kit {kit} is on cooldown. Try again in</color> <color=#EF4444>{time}</color>';

export function stripChatColors(text) {
  return String(text ?? '')
    .replace(/<#[0-9a-f]{6}>/gi, '')
    .replace(/<\/?(?:b|i|color)(?:=[^>]*)?>/gi, '');
}

/** Per-kit cooldown in milliseconds. 0 and a missing value both mean none. */
export function kitCooldownMs(kit) {
  return Math.max(0, Number(kit?.cooldownMinutes) || 0) * 60_000;
}

/**
 * Returns the kit list with one kit renamed. The game name and the AstroBot
 * name must stay the same, so a clash or a bad name is refused here.
 */
export function renameKitInList(kits, from, to) {
  const oldName = String(from ?? '').trim();
  const newName = String(to ?? '')
    .replaceAll('"', '')
    .replaceAll(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  if (!newName) throw new ValidationError('Type the new kit name.');
  if (newName.length < 2) throw new ValidationError('A kit name needs at least 2 characters.');
  const index = kits.findIndex((kit) => String(kit.name).toLowerCase() === oldName.toLowerCase());
  if (index === -1) throw new ValidationError(`Kit **${oldName}** is not registered.`);
  if (newName.toLowerCase() === oldName.toLowerCase()) return { kits, name: oldName, changed: false };
  if (kits.some((kit, position) => position !== index && String(kit.name).toLowerCase() === newName.toLowerCase())) {
    throw new ValidationError(`A kit named **${newName}** already exists.`);
  }
  return {
    kits: kits.map((kit, position) => (position === index ? { ...kit, name: newName } : kit)),
    name: newName,
    changed: true,
  };
}

/**
 * Points every shop product and login-streak milestone at the new kit name, so
 * a rename cannot leave a reward that calls a kit the game no longer has.
 */
export function renameKitReferences({ guildId, from, to }) {
  const settings = getGuildSettings(guildId);
  const same = (value) => String(value ?? '').toLowerCase() === String(from ?? '').toLowerCase();
  let changed = 0;

  const products = settings.shop?.products ?? [];
  const nextProducts = products.map((product) => (same(product.kit) ? { ...product, kit: to } : product));
  if (nextProducts.some((product, index) => product !== products[index])) {
    patchGuildSetting(guildId, 'shop.products', nextProducts);
    changed += 1;
  }

  const milestones = settings.streak?.login?.milestones ?? [];
  const nextMilestones = milestones.map((milestone) => (same(milestone.kit) ? { ...milestone, kit: to } : milestone));
  if (nextMilestones.some((milestone, index) => milestone !== milestones[index])) {
    patchGuildSetting(guildId, 'streak.login.milestones', nextMilestones);
    changed += 1;
  }

  // Daily login rewards also give a kit by name.
  const rewards = settings.streak?.rewards ?? [];
  const nextRewards = rewards.map((reward) => (same(reward.kit) ? { ...reward, kit: to } : reward));
  if (nextRewards.some((reward, index) => reward !== rewards[index])) {
    patchGuildSetting(guildId, 'streak.rewards', nextRewards);
    changed += 1;
  }

  return changed;
}

/** "25 min" or "2 h 5 min". Rounds up, so a short wait never reads as 0. */
export function kitCooldownText(ms) {
  const minutes = Math.max(1, Math.ceil(Number(ms) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** Fills the small set of placeholders in an owner-written kit message. */
export function kitMessage(template, values = {}) {
  const source = String(template ?? '').trim();
  if (!source) return '';
  return source
    .replaceAll('{kit}', String(values.kit ?? ''))
    .replaceAll('{user}', String(values.user ?? ''))
    .replaceAll('{time}', String(values.time ?? ''))
    .replaceAll('{price}', String(values.price ?? ''))
    .trim();
}

/** A bind and a chat line compare on case, spacing, tags and Quick Chat tokens. */
export function normalizeBind(value) {
  const phrase = quickChatPhrase(value).replace(/[.!?]+$/g, '').trim();
  // Keep leading `!` chat words distinct, but share the rest of the chat key.
  if (phrase.startsWith('!')) return phrase.replaceAll(/\s+/g, ' ').toLowerCase();
  return chatTriggerKey(phrase);
}

/** True when a chat line matches a kit bind. */
export function bindMatches(bind, message) {
  const target = normalizeBind(bind);
  const text = normalizeBind(message);
  return Boolean(target && text && target === text);
}

/** Every chat phrase a kit owns: bind, emote label and emote combo. */
export function kitChatTriggers(kit) {
  const name = kit?.name ?? 'kit';
  const triggers = [];
  if (kit?.bind) triggers.push({ label: `Kit ${name} bind`, phrase: String(kit.bind) });
  const emoteLabel = kit?.emoteBind ? kitEmoteLabel(kit.emoteBind.emote) : null;
  if (emoteLabel) triggers.push({ label: `Kit ${name} emote`, phrase: emoteLabel });
  if (kit?.emoteBind?.combo) triggers.push({ label: `Kit ${name} emote combo`, phrase: String(kit.emoteBind.combo) });
  return triggers;
}

export function kitChatTriggersForGuild(kits) {
  return (kits ?? []).flatMap((kit) => kitChatTriggers(kit));
}

/** The kit whose quick-chat or emote bind matches a chat line, or null. */
export function findKitByBind(kits, message) {
  if (!normalizeBind(message)) return null;
  return (kits ?? []).find((kit) => kitChatTriggers(kit).some((entry) => bindMatches(entry.phrase, message))) ?? null;
}

/** Shared server cooldown for a kit, in milliseconds. 0 means none. */
export function serverCooldownMs(kit) {
  return Math.max(0, Number(kit?.serverCooldownMinutes) || 0) * 60_000;
}

// One timer per guild and kit: the whole server waits after any claim. Times
// are saved, so a bot restart does not clear a shared wait.
const serverClaims = new Map();
let serverClaimsLoaded = false;
const KIT_COOLDOWN_KEEP_MS = 30 * 24 * 60 * 60_000;

function cooldownsFile() {
  if (process.env.KIT_COOLDOWNS_FILE) return path.resolve(process.env.KIT_COOLDOWNS_FILE);
  return path.join(path.dirname(path.resolve(env.databasePath)), 'kit-cooldowns.json');
}

/** Reads the saved shared wait once. Old rows are dropped. */
export function loadServerClaims() {
  if (serverClaimsLoaded) return serverClaims;
  serverClaimsLoaded = true;
  try {
    const rows = JSON.parse(fs.readFileSync(cooldownsFile(), 'utf8'))?.claims ?? {};
    const cutoff = Date.now() - KIT_COOLDOWN_KEEP_MS;
    for (const [key, at] of Object.entries(rows)) {
      if (Number(at) > cutoff) serverClaims.set(key, Number(at));
    }
  } catch {
    // No file yet: no saved wait.
  }
  return serverClaims;
}

function saveServerClaims() {
  try {
    fs.writeFileSync(cooldownsFile(), JSON.stringify({ claims: Object.fromEntries(serverClaims) }));
  } catch (error) {
    log.warn('Could not save kit cooldowns', error);
  }
}

/** Shared wait left for this kit, in milliseconds. */
export function serverCooldownLeft(guildId, kit, windowMs = serverCooldownMs(kit), now = Date.now()) {
  if (!windowMs || windowMs <= 0) return 0;
  loadServerClaims();
  const key = `${guildId}:${String(kit?.name ?? kit ?? '').toLowerCase()}`;
  const at = Number(serverClaims.get(key) ?? 0);
  return at ? Math.max(0, windowMs - (now - at)) : 0;
}

/** Clears every saved shared wait for one guild. Used by the admin cooldown reset. */
export function clearServerClaims(guildId) {
  loadServerClaims();
  const prefix = `${guildId}:`;
  let removed = 0;
  for (const key of [...serverClaims.keys()]) {
    if (!key.startsWith(prefix)) continue;
    serverClaims.delete(key);
    removed += 1;
  }
  if (removed > 0) saveServerClaims();
  return removed;
}

/** Moves a saved shared wait to a new kit name, so a rename keeps the wait. */
export function renameServerClaim(guildId, from, to) {
  loadServerClaims();
  const fromKey = `${guildId}:${String(from ?? '').toLowerCase()}`;
  const toKey = `${guildId}:${String(to ?? '').toLowerCase()}`;
  const at = Number(serverClaims.get(fromKey) ?? 0);
  if (!at) return;
  serverClaims.set(toKey, Math.max(Number(serverClaims.get(toKey) ?? 0), at));
  serverClaims.delete(fromKey);
  saveServerClaims();
}

/** The kit plugin reply words that mean the edit did not happen. */
export const KIT_EDIT_FAILURE = /cannot|failed|not found|does not exist|already exist|error|invalid|unknown/i;

/** True when a `kit edit` reply says the console rejected the change. */
export function kitEditFailed(reply) {
  const text = String(reply ?? '').trim();
  return text.length > 0 && KIT_EDIT_FAILURE.test(text);
}

/** Starts the shared wait for this kit and saves it. */
export function markServerClaim(guildId, kit, now = Date.now()) {
  loadServerClaims();
  serverClaims.set(`${guildId}:${String(kit?.name ?? kit ?? '').toLowerCase()}`, now);
  saveServerClaims();
}

/**
 * Claims a kit when a linked player types its bind in game chat.
 * Rust Console has no player console, so the bind is a chat word such as
 * `!starter`. The reply goes to game chat with `say`, like the link check.
 */
export async function claimKitFromChat(options) {
  const { claimKitFromChatUnified } = await import('./action-engine.js');
  return claimKitFromChatUnified(options);
}

/** Reads the names from a `kit list` reply, dropping the plugin header. */
export function parseKitList(reply) {
  return String(reply ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^\[/.test(line) && !/^kit list$/i.test(line))
    .filter((line) => !/^(error|unknown|cannot|invalid|usage)\b/i.test(line))
    .filter((line) => line.length <= 40)
    .filter((line, index, all) => all.findIndex((name) => name.toLowerCase() === line.toLowerCase()) === index);
}

/** Reads item contents from a `kit info <name>` reply. */
export function parseKitInfo(reply) {
  const items = [];
  for (const rawLine of String(reply ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    const match = /^ID:\s*\[\d+\]\s+Shortname:\s*([a-z0-9_.-]+)\s+Amount:\s*\[(\d+)\]\s+Condition:\s*\[[0-9.]+\]\s+Container:\s*\[([a-z]+)\]/i.exec(line);
    if (!match) continue;
    const shortname = match[1].trim().toLowerCase();
    const amount = Math.max(1, Math.trunc(Number(match[2]) || 1));
    const containerRaw = match[3].trim().toLowerCase();
    const container = ['wear', 'belt', 'main'].includes(containerRaw) ? containerRaw : 'main';
    if (!shortname) continue;
    items.push({ container, shortname, amount, name: shortname, skin: 0 });
  }
  return items;
}

async function readKitContents(connection, name) {
  const safeName = String(name ?? '').replaceAll('"', '').trim();
  if (!safeName) return [];
  try {
    const reply = await connection.request(`kit info "${safeName}"`, 8000);
    return parseKitInfo(reply);
  } catch {
    return [];
  }
}

/**
 * Syncs kit names and item contents from the Rust server into `misc.kits`.
 * Existing kits keep their price, command, roles and binds while their items
 * are refreshed from `kit info` so Smart Kit Guard can inspect them.
 */
export async function syncKitsFromServer({ guildId, connection, actorId = null }) {
  if (!connection?.connected) throw new Error('The Rust server is not connected right now.');
  const reply = await connection.request('kit list', 8000);
  const names = parseKitList(reply);
  const existing = kitsFor(guildId);
  const byName = new Map(existing.map((kit) => [String(kit.name).toLowerCase(), kit]));
  const next = [...existing];
  const added = [];
  const updated = [];
  for (const name of names) {
    const key = name.toLowerCase();
    const items = await readKitContents(connection, name);
    const current = byName.get(key);
    if (!current) {
      const entry = {
        name,
        price: 0,
        rconCommand: 'kit givetoplayer "{kit}" "{user}"',
        roleId: null,
        items,
        source: 'server-sync',
        syncedAt: Date.now(),
      };
      byName.set(key, entry);
      next.push(entry);
      added.push(name);
      continue;
    }
    const before = JSON.stringify(current.items ?? []);
    const after = JSON.stringify(items);
    if (before === after) continue;
    const nextEntry = { ...current, items, syncedAt: Date.now() };
    const index = next.findIndex((kit) => String(kit.name).toLowerCase() === key);
    if (index >= 0) next[index] = nextEntry;
    updated.push(name);
  }
  if (added.length > 0 || updated.length > 0) {
    patchGuildSetting(guildId, 'misc.kits', next, { actorId });
  }
  return { added, updated, names, total: next.length };
}
