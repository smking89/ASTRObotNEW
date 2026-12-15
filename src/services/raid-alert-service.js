import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { createLogger } from '../core/logger.js';
import { getDb, transaction } from '../db/index.js';
import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import { getLink, getLinkByGamertag } from '../db/repositories/links.js';
import { getTeamForUser } from '../db/repositories/teams.js';
import { buildEmbed } from '../ui/embeds.js';
import { gridRef } from '../utils/format.js';
import { fetchOnlinePlayers } from './link-service.js';
import { normalizeChatText } from './rcon/parser.js';
import { serverPrintPos, positionForUser } from './player-pose.js';
import { trackedPosition } from './position-tracker.js';
import { buildItemCommand } from './rust-items.js';

const log = createLogger('raid-alerts');

export const RESERVED_RF_FREQUENCIES = Object.freeze([4765, 4768]);
// "Follow me" belongs to Dial-A-Ride Attack Heli, so panic must not also fire.
export const PANIC_PHRASES = Object.freeze(["I'm sorry!", 'Sorry']);
const POLL_TICK_MS = 5_000;
const lastRfPollAt = new Map();
const lastRadarPollAt = new Map();
export const RAID_KIT_ITEMS = Object.freeze([
  'battery.small',
  'electric.seismicsensor',
  'electric.rf.broadcaster',
  'wiretool',
]);

export const DEFAULT_RAID_CONFIG = Object.freeze({
  rfCooldownMinutes: 10,
  radarCooldownMinutes: 10,
  panicCooldownMinutes: 5,
  kitCooldownMinutes: 30,
  lingerRadiusM: 40,
  lingerChecks: 3,
  rfPollSeconds: 30,
  positionPollSeconds: 45,
});

function parseJson(raw, fallback = {}) {
  if (!raw) return { ...fallback };
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : { ...fallback };
  } catch {
    return { ...fallback };
  }
}

function hydrateProfile(row) {
  if (!row) return null;
  const hasBase =
    row.base_x !== null &&
    row.base_x !== undefined &&
    Number.isFinite(Number(row.base_x)) &&
    Number.isFinite(Number(row.base_y)) &&
    Number.isFinite(Number(row.base_z));
  return {
    guildId: String(row.guild_id),
    userId: String(row.user_id),
    rfCode: row.rf_code === null || row.rf_code === undefined ? null : Number(row.rf_code),
    rfEnabled: Boolean(row.rf_enabled),
    base: hasBase ? { x: Number(row.base_x), y: Number(row.base_y), z: Number(row.base_z) } : null,
    baseSetAt: Number(row.base_set_at) || 0,
    panicEnabled: Boolean(row.panic_enabled),
    panicPhrase: row.panic_phrase ?? "I'm sorry!",
    kitLastClaim: Number(row.kit_last_claim) || 0,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function cleanGamertag(value) {
  return String(value ?? '').replaceAll('"', '').trim();
}

function distance3d(a, b) {
  if (!a || !b) return Number.POSITIVE_INFINITY;
  const dx = Number(a.x) - Number(b.x);
  const dy = Number(a.y) - Number(b.y);
  const dz = Number(a.z) - Number(b.z);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export function getRaidAlertConfig(guildId) {
  const raw = getGuildSettings(guildId)?.raidAlerts ?? {};
  return {
    rfCooldownMinutes: Math.max(0, Math.trunc(Number(raw.rfCooldownMinutes) || 0)),
    radarCooldownMinutes: Math.max(0, Math.trunc(Number(raw.radarCooldownMinutes) || 0)),
    panicCooldownMinutes: Math.max(0, Math.trunc(Number(raw.panicCooldownMinutes) || 0)),
    kitCooldownMinutes: Math.max(0, Math.trunc(Number(raw.kitCooldownMinutes) || 0)),
    lingerRadiusM: Math.max(5, Number(raw.lingerRadiusM) || DEFAULT_RAID_CONFIG.lingerRadiusM),
    lingerChecks: Math.max(1, Math.trunc(Number(raw.lingerChecks) || DEFAULT_RAID_CONFIG.lingerChecks)),
    rfPollSeconds: Math.max(5, Number(raw.rfPollSeconds) || DEFAULT_RAID_CONFIG.rfPollSeconds),
    positionPollSeconds: Math.max(5, Number(raw.positionPollSeconds) || DEFAULT_RAID_CONFIG.positionPollSeconds),
  };
}

export function updateRaidAlertConfig(guildId, patch = {}, now = Date.now()) {
  const current = getRaidAlertConfig(guildId);
  const next = {
    rfCooldownMinutes: Math.max(0, Math.trunc(Number(patch.rfCooldownMinutes ?? current.rfCooldownMinutes) || 0)),
    radarCooldownMinutes: Math.max(0, Math.trunc(Number(patch.radarCooldownMinutes ?? current.radarCooldownMinutes) || 0)),
    panicCooldownMinutes: Math.max(0, Math.trunc(Number(patch.panicCooldownMinutes ?? current.panicCooldownMinutes) || 0)),
    kitCooldownMinutes: Math.max(0, Math.trunc(Number(patch.kitCooldownMinutes ?? current.kitCooldownMinutes) || 0)),
    lingerRadiusM: Math.max(5, Number(patch.lingerRadiusM ?? current.lingerRadiusM) || DEFAULT_RAID_CONFIG.lingerRadiusM),
    lingerChecks: Math.max(1, Math.trunc(Number(patch.lingerChecks ?? current.lingerChecks) || DEFAULT_RAID_CONFIG.lingerChecks)),
    rfPollSeconds: Math.max(5, Number(patch.rfPollSeconds ?? current.rfPollSeconds) || DEFAULT_RAID_CONFIG.rfPollSeconds),
    positionPollSeconds: Math.max(
      5,
      Number(patch.positionPollSeconds ?? current.positionPollSeconds) || DEFAULT_RAID_CONFIG.positionPollSeconds,
    ),
  };
  patchGuildSetting(guildId, 'raidAlerts', next, { actorId: null });
  return getRaidAlertConfig(guildId);
}

function ensureProfileRow(guildId, userId, now = Date.now()) {
  getDb()
    .prepare(
      `INSERT OR IGNORE INTO raid_alert_profiles
        (guild_id, user_id, rf_enabled, panic_enabled, panic_phrase, kit_last_claim, created_at, updated_at)
       VALUES (?, ?, 0, 1, 'I''m sorry!', 0, ?, ?)`,
    )
    .run(String(guildId), String(userId), Number(now), Number(now));
  return hydrateProfile(
    getDb().prepare('SELECT * FROM raid_alert_profiles WHERE guild_id = ? AND user_id = ?').get(String(guildId), String(userId)),
  );
}

export function getRaidProfile(guildId, userId) {
  return hydrateProfile(
    getDb()
      .prepare('SELECT * FROM raid_alert_profiles WHERE guild_id = ? AND user_id = ?')
      .get(String(guildId), String(userId)) ?? null,
  );
}

export function listRaidProfiles(guildId) {
  return getDb()
    .prepare('SELECT * FROM raid_alert_profiles WHERE guild_id = ? ORDER BY created_at ASC')
    .all(String(guildId))
    .map(hydrateProfile);
}

/** Reserved frequencies: monuments plus frequencies configured by server events. */
export function reservedRfFrequencies(guildId) {
  const reserved = new Set(RESERVED_RF_FREQUENCIES);
  const rows = getDb().prepare('SELECT options FROM custom_event_configs WHERE guild_id = ?').all(String(guildId));
  for (const row of rows) {
    const options = parseJson(row.options, {});
    for (const key of ['openRfFrequency', 'closeRfFrequency']) {
      const value = Math.trunc(Number(options[key]) || 0);
      if (value > 0) reserved.add(value);
    }
  }
  return reserved;
}

/** Random 4-digit RF code, unique in this guild and not reserved. */
export function generateRfCode(guildId, { random = Math.random } = {}) {
  const reserved = reservedRfFrequencies(guildId);
  for (const row of getDb().prepare('SELECT rf_code FROM raid_alert_profiles WHERE guild_id = ? AND rf_code IS NOT NULL').all(String(guildId))) {
    reserved.add(Number(row.rf_code));
  }
  for (let attempt = 0; attempt < 5000; attempt += 1) {
    const code = Math.floor(1000 + random() * 9000);
    if (!reserved.has(code)) return code;
  }
  for (let code = 1000; code <= 9999; code += 1) {
    if (!reserved.has(code)) return code;
  }
  throw new ValidationError('No free 4-digit RF frequency is left on this server.');
}

/** Assigns the unique RF code and toggles RF monitoring. */
export function linkRfAlert({ guildId, userId, now = Date.now(), random = Math.random } = {}) {
  const current = ensureProfileRow(guildId, userId, now);
  let next;
  let action;
  if (current.rfCode) {
    next = !current.rfEnabled;
    action = next ? 'enabled' : 'disabled';
    getDb()
      .prepare('UPDATE raid_alert_profiles SET rf_enabled = ?, updated_at = ? WHERE guild_id = ? AND user_id = ?')
      .run(next ? 1 : 0, Number(now), String(guildId), String(userId));
  } else {
    const code = generateRfCode(guildId, { random });
    action = 'linked';
    getDb()
      .prepare('UPDATE raid_alert_profiles SET rf_code = ?, rf_enabled = 1, updated_at = ? WHERE guild_id = ? AND user_id = ?')
      .run(code, Number(now), String(guildId), String(userId));
  }
  const profile = getRaidProfile(guildId, userId);
  return {
    action,
    profile,
    rfCode: profile.rfCode,
    rfEnabled: profile.rfEnabled,
    message:
      action === 'linked'
        ? `RF raid alert linked. Your code is **${profile.rfCode}**. Set that frequency on your RF Broadcaster.`
        : action === 'enabled'
          ? `RF monitoring is on for frequency **${profile.rfCode}**.`
          : `RF monitoring is off for frequency **${profile.rfCode}**.`,
  };
}

export function setBaseRadar({ guildId, userId, connection, now = Date.now() } = {}) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  ensureProfileRow(guildId, userId, now);
  return positionForUser({ guildId, userId, connection })
    .then((pose) => {
      getDb()
        .prepare(
          'UPDATE raid_alert_profiles SET base_x = ?, base_y = ?, base_z = ?, base_set_at = ?, updated_at = ? WHERE guild_id = ? AND user_id = ?',
        )
        .run(Number(pose.position.x), Number(pose.position.y), Number(pose.position.z), Number(now), Number(now), String(guildId), String(userId));
      getDb().prepare('DELETE FROM raid_alert_linger WHERE guild_id = ? AND owner_user_id = ?').run(String(guildId), String(userId));
      return {
        profile: getRaidProfile(guildId, userId),
        position: pose.position,
        gamertag: pose.gamertag,
        source: pose.source,
        message: `Base radar set at (${Math.round(pose.position.x)}, ${Math.round(pose.position.y)}, ${Math.round(pose.position.z)}) for **${pose.gamertag}**.`,
      };
    });
}

export function parseTrustedIds(input) {
  const raw = Array.isArray(input) ? input : String(input ?? '').split(/[\s,;]+/);
  const ids = [];
  for (const item of raw) {
    const text = String(item ?? '').trim();
    const mentions = text.match(/\d{17,20}/g) ?? [];
    for (const id of mentions) {
      if (!ids.includes(id)) ids.push(id);
    }
  }
  return ids.slice(0, 25);
}

export function listTrustedIds(guildId, userId) {
  return getDb()
    .prepare('SELECT trusted_user_id FROM raid_alert_trust WHERE guild_id = ? AND user_id = ? ORDER BY created_at ASC')
    .all(String(guildId), String(userId))
    .map((row) => String(row.trusted_user_id));
}

export function setTrustedPlayers({ guildId, userId, userIds = [], now = Date.now() } = {}) {
  ensureProfileRow(guildId, userId, now);
  const ids = parseTrustedIds(userIds).filter((id) => id !== String(userId)).slice(0, 25);
  transaction((db) => {
    db.prepare('DELETE FROM raid_alert_trust WHERE guild_id = ? AND user_id = ?').run(String(guildId), String(userId));
    for (const id of ids) {
      db.prepare('INSERT OR IGNORE INTO raid_alert_trust (guild_id, user_id, trusted_user_id, created_at) VALUES (?, ?, ?, ?)').run(
        String(guildId),
        String(userId),
        id,
        Number(now),
      );
    }
  });
  return ids;
}

export function togglePanic({ guildId, userId, now = Date.now() } = {}) {
  const current = ensureProfileRow(guildId, userId, now);
  const next = !current.panicEnabled;
  getDb()
    .prepare('UPDATE raid_alert_profiles SET panic_enabled = ?, updated_at = ? WHERE guild_id = ? AND user_id = ?')
    .run(next ? 1 : 0, Number(now), String(guildId), String(userId));
  return {
    enabled: next,
    profile: getRaidProfile(guildId, userId),
    message: next
      ? `Panic Button is on. Use Quick Chat **"I'm sorry!"** in game to ping your team.`
      : 'Panic Button is off.',
  };
}

/** Spawns the plug-and-play 2-wire raid kit, through the 200ms RCON queue. */
export async function claimRaidKit({ guildId, userId, connection, now = Date.now() } = {}) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const link = getLink(guildId, userId);
  if (!link?.gamertag) throw new ValidationError('Link your console account with `/link` first.');
  const profile = ensureProfileRow(guildId, userId, now);
  const config = getRaidAlertConfig(guildId);
  const cooldownMs = config.kitCooldownMinutes * 60_000;
  if (profile.kitLastClaim > 0 && now - profile.kitLastClaim < cooldownMs) {
    const left = Math.ceil((cooldownMs - (now - profile.kitLastClaim)) / 60_000);
    throw new ValidationError(`The raid kit is on cooldown. Try again in **${left} min**.`);
  }
  const gamertag = cleanGamertag(link.gamertag);
  let delivered = 0;
  const failures = [];
  const commands = [];
  for (const shortname of RAID_KIT_ITEMS) {
    const command = buildItemCommand({ gamertag, shortname, quantity: 1 });
    commands.push(command);
    try {
      const reply = String((await connection.request(command, 6000)) ?? '');
      if (/unknown|not found|invalid|error|could not|couldn't|refused/i.test(reply)) {
        failures.push({ shortname, command, reply: reply.slice(0, 160) });
      } else {
        delivered += 1;
      }
    } catch (error) {
      failures.push({ shortname, command, reply: error.message });
    }
  }
  if (delivered > 0) {
    getDb()
      .prepare('UPDATE raid_alert_profiles SET kit_last_claim = ?, updated_at = ? WHERE guild_id = ? AND user_id = ?')
      .run(Number(now), Number(now), String(guildId), String(userId));
  }
  const nextClaimAt = delivered > 0 ? Number(now) + cooldownMs : 0;
  return {
    ok: delivered === RAID_KIT_ITEMS.length,
    delivered,
    total: RAID_KIT_ITEMS.length,
    items: RAID_KIT_ITEMS,
    commands,
    failures,
    gamertag,
    nextClaimAt,
    message:
      delivered === RAID_KIT_ITEMS.length
        ? `Delivered the 2-wire raid kit to **${gamertag}**: small battery, seismic sensor, RF broadcaster and wire tool.`
        : `Delivered ${delivered}/${RAID_KIT_ITEMS.length} raid kit item(s) to **${gamertag}**. ${failures[0]?.reply ?? ''}`.trim(),
  };
}

export function cooldownRemaining(guildId, userId, kind, now = Date.now()) {
  const row = getDb()
    .prepare('SELECT expires_at FROM raid_alert_cooldowns WHERE guild_id = ? AND user_id = ? AND kind = ?')
    .get(String(guildId), String(userId), String(kind));
  return row ? Math.max(0, Number(row.expires_at) - Number(now)) : 0;
}

export function setRaidCooldown(guildId, userId, kind, minutes, now = Date.now()) {
  const until = Number(now) + Math.max(0, Number(minutes) || 0) * 60_000;
  if (until <= now) return null;
  getDb()
    .prepare(
      `INSERT INTO raid_alert_cooldowns (guild_id, user_id, kind, expires_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, user_id, kind) DO UPDATE SET
         expires_at = MAX(raid_alert_cooldowns.expires_at, excluded.expires_at),
         updated_at = excluded.updated_at`,
    )
    .run(String(guildId), String(userId), String(kind), until, Number(now));
  return until;
}

/**
 * Extracts active RF frequencies from `rf.listboardcaster` or a JSON reply.
 * Real console output looks like:
 *   Broadcasters:
 *   [4821 MHz] Position: (1421.11, 8.84, 1099.44), Range: 30
 *   Total: 1
 * Only the bracketed frequency or a labelled frequency counts; positions and
 * ranges can contain 4-digit numbers and must never trigger an alert.
 */
export function parseActiveRfFrequencies(reply) {
  const active = new Set();
  const addFrequency = (raw) => {
    const value = Number(raw);
    if (Number.isInteger(value) && value >= 1 && value <= 9999) active.add(value);
  };
  const text = String(reply ?? '').trim();
  if (!text) return active;
  try {
    const parsed = JSON.parse(text);
    const rootIsNumberList = Array.isArray(parsed) && parsed.every((entry) => typeof entry === 'number' || typeof entry === 'string');
    const walk = (value, activeContext = rootIsNumberList) => {
      if (value === null || value === undefined) return;
      if (typeof value === 'number') {
        if (activeContext) addFrequency(value);
        return;
      }
      if (typeof value === 'string') {
        if (activeContext) addFrequency(value);
        return;
      }
      if (Array.isArray(value)) {
        for (const entry of value) walk(entry, activeContext);
        return;
      }
      if (typeof value === 'object') {
        // An explicit false means the frequency is idle, even if it is listed.
        if (value.active === false || value.broadcasting === false || value.transmitting === false) return;
        const rawFrequency = value.frequency ?? value.freq ?? null;
        if (rawFrequency !== null && rawFrequency !== undefined) {
          if (activeContext || value.active === true || value.broadcasting === true || value.active === undefined) {
            addFrequency(rawFrequency);
          }
        }
        for (const [childKey, childValue] of Object.entries(value)) {
          if (/^(frequency|freq|active|broadcasting|transmitting)$/i.test(childKey)) continue;
          walk(childValue, activeContext || /broadcast|active|transmit|freq|\brf\b/i.test(childKey));
        }
      }
    };
    walk(parsed, rootIsNumberList);
    if (active.size > 0) return active;
  } catch {
    // Plain text reply; handled below.
  }
  for (const line of text.split(/\r?\n/)) {
    if (/\b(?:inactive|off|disabled|stopped|idle|false|total:)\b/i.test(line)) continue;
    // Rust Console: `[4821 MHz] Position: (...), Range: 30`.
    for (const match of line.matchAll(/\[(\d{1,4})\s*mhz\]/gi)) addFrequency(match[1]);
    const label = /(?:frequency|freq)\s*[:=]\s*(\d{1,4})\b/i.exec(line);
    if (label) addFrequency(label[1]);
    const broadcasting = /\bbroadcast(?:ing)?\s+(?:on\s+)?(\d{1,4})\b/i.exec(line);
    if (broadcasting) addFrequency(broadcasting[1]);
    // Other RCE builds print the frequency first: `4821: Position ...`.
    const leading = /^(\d{1,4})\s*(?:mhz)?\s*[:|-]/i.exec(line.trim());
    if (leading) addFrequency(leading[1]);
  }
  return active;
}

export async function probeActiveRfFrequencies(connection, { codes = [] } = {}) {
  if (typeof connection?.rfProbe === 'function') {
    const probed = await connection.rfProbe(codes);
    const values = probed instanceof Set ? [...probed] : Array.isArray(probed) ? probed : probed ? [probed] : [];
    return new Set(values.map(Number).filter((value) => Number.isFinite(value)));
  }
  if (!connection?.request) return new Set();
  try {
    // Official RCE command. `rf.status` and `rf.frequencies` do not exist and
    // time out on a live server.
    const reply = await connection.request('rf.listboardcaster', 4000);
    const active = parseActiveRfFrequencies(reply);
    if (codes.length > 0) {
      const wanted = new Set(codes.map(Number));
      for (const frequency of [...active]) if (!wanted.has(frequency)) active.delete(frequency);
    }
    return active;
  } catch (error) {
    log.debug(`rf.listboardcaster poll failed: ${error.message}`);
    return new Set();
  }
}

async function resolveRaidChannel(client, guildId, preferredId = null) {
  const settings = getGuildSettings(guildId);
  const sameGuild = (channel) => channel && (!channel.guildId || String(channel.guildId) === String(guildId));
  const guild = client?.guilds?.cache?.get?.(String(guildId));
  const caches = [guild?.channels?.cache, client?.channels?.cache].filter(Boolean);
  const namePattern = /raid[-_ ]?alerts?|^raids?$/i;
  const findNamed = () => {
    for (const cache of caches) {
      for (const channel of cache.values()) {
        if (sameGuild(channel) && namePattern.test(String(channel.name ?? ''))) return channel;
      }
    }
    return null;
  };
  const configuredId = settings?.channels?.raids || null;
  if (!configuredId) {
    const named = findNamed();
    if (named) return named;
  }
  const channelId = configuredId || preferredId || null;
  if (!channelId) return null;
  for (const cache of caches) {
    const cached = cache.get(String(channelId));
    if (sameGuild(cached)) return cached;
  }
  if (!client?.channels?.fetch) return null;
  const fetched = await client.channels.fetch(String(channelId)).catch(() => null);
  return sameGuild(fetched) ? fetched : null;
}

async function sendRaidAlert({
  client,
  guildId,
  ownerId,
  kind,
  title,
  description,
  fields = [],
  pingRoleId = null,
  channelId = null,
  mentionOwner = true,
  color = COLORS.warning,
}) {
  const embed = buildEmbed({
    title,
    description,
    color: kind === 'panic' ? COLORS.danger : color,
    fields: [{ name: 'Trigger', value: title, inline: true }, ...fields],
    footer: 'AstroBot · Raid Alert',
  });
  let dmSent = false;
  let channelSent = false;
  try {
    const user = client?.users?.cache?.get?.(String(ownerId)) ?? (await client?.users?.fetch?.(String(ownerId)));
    if (user?.send) {
      await user.send({ embeds: [embed] });
      dmSent = true;
    }
  } catch (error) {
    log.debug(`Raid alert DM skipped for ${ownerId}: ${error.message}`);
  }
  try {
    const channel = await resolveRaidChannel(client, guildId, channelId);
    if (channel?.send) {
      const mentions = [];
      if (pingRoleId) mentions.push(`<@&${pingRoleId}>`);
      if (mentionOwner && ownerId) mentions.push(`<@${ownerId}>`);
      await channel.send({
        content: mentions.length > 0 ? mentions.join(' ') : undefined,
        embeds: [embed],
        allowedMentions: {
          users: mentionOwner && ownerId ? [String(ownerId)] : [],
          roles: pingRoleId ? [String(pingRoleId)] : [],
        },
      });
      channelSent = true;
    }
  } catch (error) {
    log.debug(`Raid alert channel skipped for ${guildId}: ${error.message}`);
  }
  return { dmSent, channelSent };
}

/** RF poll: a broadcasting linked frequency sends RF Signal alerts. */
export async function pollRfAlerts({ client = null, rconManager = null, now = Date.now(), probe = null, respectIntervals = false } = {}) {
  const alerts = [];
  const guilds = getDb()
    .prepare('SELECT DISTINCT guild_id FROM raid_alert_profiles WHERE rf_enabled = 1 AND rf_code IS NOT NULL')
    .all()
    .map((row) => String(row.guild_id));
  for (const guildId of guilds) {
    const profiles = listRaidProfiles(guildId).filter((profile) => profile.rfEnabled && profile.rfCode);
    if (profiles.length === 0) continue;
    const config = getRaidAlertConfig(guildId);
    if (respectIntervals) {
      const last = lastRfPollAt.get(guildId) ?? 0;
      if (last > 0 && now - last < config.rfPollSeconds * 1000) continue;
    }
    const connection = rconManager?.connectionFor?.(guildId) ?? null;
    if (!connection?.connected && !connection?.rfProbe) continue;
    const codes = profiles.map((profile) => profile.rfCode);
    let active;
    try {
      active = typeof probe === 'function' ? await probe(connection, codes) : await probeActiveRfFrequencies(connection, { codes });
      if (Array.isArray(active)) active = new Set(active.map(Number));
      if (!(active instanceof Set)) active = new Set();
    } catch (error) {
      log.debug(`RF poll failed for ${guildId}: ${error.message}`);
      continue;
    }
    lastRfPollAt.set(guildId, now);
    for (const profile of profiles) {
      if (!active.has(Number(profile.rfCode))) continue;
      if (cooldownRemaining(guildId, profile.userId, 'rf', now) > 0) continue;
      const link = getLink(guildId, profile.userId);
      const gamertag = link?.gamertag ?? 'Linked player';
      const team = getTeamForUser(guildId, profile.userId);
      const sent = await sendRaidAlert({
        client,
        guildId,
        ownerId: profile.userId,
        kind: 'rf',
        title: 'RF Signal',
        description: `RF frequency **${profile.rfCode}** is broadcasting. A raid may be under way at **${gamertag}**'s base.`,
        fields: [
          { name: 'Frequency', value: `\`${profile.rfCode}\``, inline: true },
          { name: 'Player', value: gamertag, inline: true },
          { name: 'Cooldown', value: `${config.rfCooldownMinutes} min`, inline: true },
        ],
        pingRoleId: team?.role_id ?? null,
        channelId: team?.raid_channel_id ?? null,
      });
      setRaidCooldown(guildId, profile.userId, 'rf', config.rfCooldownMinutes, now);
      alerts.push({ kind: 'rf', guildId, userId: profile.userId, rfCode: profile.rfCode, gamertag, ...sent });
    }
  }
  return alerts;
}

/** Gets all online players and their positions through RCON playerlist / printpos. */
export async function onlinePlayerPositions({ guildId, connection, maxPrintPos = 30 } = {}) {
  if (!connection?.connected) return null;
  let players = [];
  try {
    players = await fetchOnlinePlayers(connection, 5000);
  } catch (error) {
    log.debug(`Player list poll failed for ${guildId}: ${error.message}`);
    return null;
  }
  const results = [];
  let printCount = 0;
  for (const player of players) {
    let position = player.position ?? null;
    if (!position) {
      const cached = trackedPosition(guildId, player.name);
      if (cached) position = { x: cached.x, y: cached.y, z: cached.z };
    }
    if (!position && printCount < maxPrintPos) {
      printCount += 1;
      position = await serverPrintPos({ connection, gamertag: player.name, serverId: player.serverId }).catch(() => null);
    }
    if (!position || !Number.isFinite(Number(position.x)) || !Number.isFinite(Number(position.y)) || !Number.isFinite(Number(position.z))) {
      continue;
    }
    const link = getLinkByGamertag(guildId, player.name);
    results.push({
      name: player.name,
      position: { x: Number(position.x), y: Number(position.y), z: Number(position.z) },
      userId: link?.user_id ? String(link.user_id) : null,
    });
  }
  return results;
}

/**
 * Linger radar: consecutive checks by a non-trusted player inside the saved
 * radius send the Perimeter Radar alert to the base owner.
 */
export async function pollRaidRadar({ client = null, rconManager = null, now = Date.now(), snapshot = null, respectIntervals = false } = {}) {
  const alerts = [];
  const guilds = getDb()
    .prepare('SELECT DISTINCT guild_id FROM raid_alert_profiles WHERE base_x IS NOT NULL')
    .all()
    .map((row) => String(row.guild_id));
  const db = getDb();
  for (const guildId of guilds) {
    const bases = listRaidProfiles(guildId).filter((profile) => profile.base);
    if (bases.length === 0) continue;
    const config = getRaidAlertConfig(guildId);
    if (respectIntervals) {
      const last = lastRadarPollAt.get(guildId) ?? 0;
      if (last > 0 && now - last < config.positionPollSeconds * 1000) continue;
    }
    const connection = rconManager?.connectionFor?.(guildId) ?? null;
    if (!connection?.connected && typeof snapshot !== 'function') continue;
    let positions;
    try {
      positions = typeof snapshot === 'function' ? await snapshot({ guildId, connection, now }) : await onlinePlayerPositions({ guildId, connection });
    } catch (error) {
      log.debug(`Position snapshot failed for ${guildId}: ${error.message}`);
      continue;
    }
    // A failed poll is not an empty server: keep the current linger streaks.
    if (!Array.isArray(positions)) continue;
    lastRadarPollAt.set(guildId, now);
    const radius = config.lingerRadiusM;
    const checksNeeded = config.lingerChecks;

    for (const owner of bases) {
      const ownerLink = getLink(guildId, owner.userId);
      const ownerName = ownerLink?.gamertag ? normalizeChatText(ownerLink.gamertag) : null;
      const trusted = new Set(listTrustedIds(guildId, owner.userId));
      const seenNames = new Set();
      for (const player of positions) {
        const keyName = cleanGamertag(player.name);
        if (!keyName) continue;
        const normalized = normalizeChatText(keyName);
        if (ownerName && normalized === ownerName) continue;
        if (player.userId && (String(player.userId) === owner.userId || trusted.has(String(player.userId)))) continue;
        const playerLink = player.userId ? null : getLinkByGamertag(guildId, keyName);
        if (playerLink?.user_id && (String(playerLink.user_id) === owner.userId || trusted.has(String(playerLink.user_id)))) continue;
        seenNames.add(keyName);
        const meters = distance3d(player.position, owner.base);
        if (meters > radius) {
          db.prepare('DELETE FROM raid_alert_linger WHERE guild_id = ? AND owner_user_id = ? AND player_name = ?').run(
            guildId,
            owner.userId,
            keyName,
          );
          continue;
        }
        const existing = db
          .prepare('SELECT * FROM raid_alert_linger WHERE guild_id = ? AND owner_user_id = ? AND player_name = ?')
          .get(guildId, owner.userId, keyName);
        const streak = Number(existing?.streak ?? 0) + 1;
        db.prepare(
          `INSERT INTO raid_alert_linger (guild_id, owner_user_id, player_name, streak, last_seen_at, last_alert_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(guild_id, owner_user_id, player_name) DO UPDATE SET
             streak = excluded.streak,
             last_seen_at = excluded.last_seen_at`,
        ).run(guildId, owner.userId, keyName, streak, Number(now), Number(existing?.last_alert_at ?? 0));
        if (streak < checksNeeded) continue;
        if (cooldownRemaining(guildId, owner.userId, 'radar', now) > 0) continue;
        const team = getTeamForUser(guildId, owner.userId);
        const sent = await sendRaidAlert({
          client,
          guildId,
          ownerId: owner.userId,
          kind: 'radar',
          title: 'Perimeter Radar',
          description: `Radar Alert: Enemy player ${keyName} is lingering outside your base!`,
          fields: [
            { name: 'Player', value: keyName, inline: true },
            { name: 'Distance', value: `${Math.round(meters)} m`, inline: true },
            { name: 'Consecutive checks', value: `${streak}`, inline: true },
            {
              name: 'Base',
              value: `(${Math.round(owner.base.x)}, ${Math.round(owner.base.y)}, ${Math.round(owner.base.z)}) · grid ${gridRef(owner.base.x, owner.base.z)}`,
              inline: false,
            },
          ],
          pingRoleId: team?.role_id ?? null,
          channelId: team?.raid_channel_id ?? null,
        });
        db.prepare(
          'UPDATE raid_alert_linger SET last_alert_at = ? WHERE guild_id = ? AND owner_user_id = ? AND player_name = ?',
        ).run(Number(now), guildId, owner.userId, keyName);
        setRaidCooldown(guildId, owner.userId, 'radar', config.radarCooldownMinutes, now);
        alerts.push({ kind: 'radar', guildId, userId: owner.userId, player: keyName, distance: meters, streak, ...sent });
      }
      // A player who is offline or left the area no longer counts toward a streak.
      const stale = db
        .prepare('SELECT player_name FROM raid_alert_linger WHERE guild_id = ? AND owner_user_id = ?')
        .all(guildId, owner.userId);
      for (const row of stale) {
        if (!seenNames.has(row.player_name)) {
          db.prepare('DELETE FROM raid_alert_linger WHERE guild_id = ? AND owner_user_id = ? AND player_name = ?').run(
            guildId,
            owner.userId,
            row.player_name,
          );
        }
      }
    }
  }
  return alerts;
}

/** Panic Button: linked player Quick Chat pings their team role with grid coords. */
export async function handleRaidAlertChat({ guildId, gamertag, message, client = null, connection = null, now = Date.now() } = {}) {
  if (!guildId || !gamertag || !message) return null;
  const text = normalizeChatText(String(message ?? '').replace(/^\s*\[qc\]\s*/i, ''));
  if (!text) return null;
  const matched = PANIC_PHRASES.some((phrase) => normalizeChatText(phrase) === text);
  if (!matched) return null;
  const link = getLinkByGamertag(guildId, gamertag);
  if (!link?.user_id) return { action: 'panic', ignored: 'no-link' };
  const profile = getRaidProfile(guildId, link.user_id);
  if (!profile?.panicEnabled) return { action: 'panic', ignored: 'panic-off', userId: String(link.user_id) };
  const remaining = cooldownRemaining(guildId, link.user_id, 'panic', now);
  if (remaining > 0) return { action: 'panic', ignored: 'cooldown', remainingMs: remaining };
  let position = null;
  const cached = trackedPosition(guildId, gamertag);
  if (cached) position = { x: cached.x, y: cached.y, z: cached.z };
  if (!position && connection?.connected) {
    try {
      const { positionForGamertag } = await import('./player-pose.js');
      const pose = await positionForGamertag({ guildId, connection, gamertag });
      position = pose.position;
    } catch (error) {
      log.debug(`Panic position lookup failed for ${gamertag}: ${error.message}`);
    }
  }
  const grid = position ? gridRef(position.x, position.z) : '--';
  const team = getTeamForUser(guildId, link.user_id);
  const roleId = team?.role_id ?? null;
  const config = getRaidAlertConfig(guildId);
  const sent = await sendRaidAlert({
    client,
    guildId,
    ownerId: link.user_id,
    kind: 'panic',
    title: 'Panic Button',
    description: `**${gamertag}** pressed the Panic Button and needs backup${team?.name ? ` for **${team.name}**` : ''}.`,
    fields: [
      { name: 'Player', value: gamertag, inline: true },
      { name: 'Grid', value: `**${grid}**`, inline: true },
      {
        name: 'Coordinates',
        value: position ? `(${Math.round(position.x)}, ${Math.round(position.y)}, ${Math.round(position.z)})` : 'Position not available',
        inline: false,
      },
      { name: 'Team', value: team?.name ? `${team.name}${roleId ? ` · <@&${roleId}>` : ''}` : 'No team role set', inline: true },
    ],
    pingRoleId: roleId,
    channelId: team?.raid_channel_id ?? null,
    mentionOwner: !roleId,
  });
  setRaidCooldown(guildId, link.user_id, 'panic', config.panicCooldownMinutes, now);
  return { action: 'panic', alerted: true, userId: String(link.user_id), gamertag, grid, position, team, roleId, ...sent };
}

/** Starts the RF and radar ticks. Each guild's saved poll interval sets its cadence. */
export function startRaidAlertLoops({ client = null, rconManager = null, now = () => Date.now() } = {}) {
  let rfBusy = false;
  let radarBusy = false;
  const rfTick = async () => {
    if (rfBusy) return;
    rfBusy = true;
    try {
      await pollRfAlerts({ client, rconManager, now: now(), respectIntervals: true });
    } catch (error) {
      log.warn(`RF raid alert tick failed: ${error.message}`);
    } finally {
      rfBusy = false;
    }
  };
  const radarTick = async () => {
    if (radarBusy) return;
    radarBusy = true;
    try {
      await pollRaidRadar({ client, rconManager, now: now(), respectIntervals: true });
    } catch (error) {
      log.warn(`Radar raid alert tick failed: ${error.message}`);
    } finally {
      radarBusy = false;
    }
  };
  // Tick often and let each guild's saved poll interval decide when to poll.
  const rfTimer = setInterval(rfTick, POLL_TICK_MS);
  rfTimer.unref?.();
  const radarTimer = setInterval(radarTick, POLL_TICK_MS);
  radarTimer.unref?.();
  return () => {
    clearInterval(rfTimer);
    clearInterval(radarTimer);
  };
}
