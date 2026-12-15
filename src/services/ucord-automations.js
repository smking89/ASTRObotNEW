import { getGuildSettings } from '../db/repositories/guilds.js';
import { getPlayerStat } from '../db/repositories/ucord-stats.js';
import { worldEventCounts } from '../db/repositories/ucord-intel.js';
import { claimAutomationCooldown, claimAutomationRun, recordAutomationSend } from '../db/repositories/ucord-automations.js';
import { createLogger } from '../core/logger.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { formatNumber, truncate } from '../utils/format.js';
import { normalizeStructureName } from './template-builder.js';
import { getStatsChannelName } from '../db/repositories/player-stats.js';
import { isStatsChannel } from './stats-channels.js';

const log = createLogger('ucord:automations');

function isKnownStatsChannelId(id) {
  if (!id) return false;
  try {
    return Boolean(getStatsChannelName(String(id)));
  } catch {
    return false;
  }
}

/**
 * Phase 8: a small per-guild rule runner fed by confirmed UCORD events.
 *
 * A rule fires only when the owner enabled it and a target channel exists.
 * Every run claims (guild, rule, event) first, so a replayed line cannot send
 * twice, and a per-server cooldown caps the loud rules. The runner never builds
 * or sends an RCON command; names and event text only appear inside an embed.
 */

export const KILLSTREAK_MILESTONES = Object.freeze([5, 10, 15]);

/** Fixed catalogue. A rule id is internal, never user supplied. */
export const UCORD_AUTOMATION_RULES = Object.freeze([
  {
    id: 'killstreak',
    label: 'Killstreak announcements',
    short: 'Killstreak',
    trigger: 'player_kill',
    fallbackChannel: 'killfeed',
    // A guild often has no channel id in its settings. These names are the
    // last resort, so a rule can still find a real channel.
    channelNames: [/killfeed/i, /pvp.?feed/i],
    channelHints: ['killfeed', 'pvp-feed'],
    cooldownMs: 0,
    enabled: false,
    // The streak scope: this wipe by default, or the all-time count.
    layer: 'wipe',
    layers: ['wipe', 'lifetime'],
    milestones: [5, 10, 15],
    help: 'Posts at the kill milestones (5, 10 and 15 by default). One post per kill line. The streak counts this wipe by default.',
  },
  {
    id: 'raidDamage',
    label: 'Raid damage alerts',
    short: 'Raid',
    trigger: 'raid_damage',
    fallbackChannel: 'raids',
    // Raid alerts are on by default. An enabled rule with no channel is
    // silent, so it also uses the killfeed channel until staff pick one.
    fallbackChannels: ['raids', 'killfeed'],
    channelNames: [/raid.?alerts?/i, /^raids?$/i, /killfeed/i],
    channelHints: ['raid-alerts', 'raids', 'killfeed'],
    cooldownMs: 5 * 60_000,
    enabled: true,
    help: 'One alert per server every 5 minutes. Uses #raids, then the killfeed channel, until you pick one. Damage and grid show only when the console prints them.',
  },
  {
    id: 'worldEvent',
    label: 'World event alerts',
    short: 'World',
    trigger: 'world_event',
    fallbackChannel: 'telemetry',
    channelNames: [/telemetry/i, /server.?status/i, /pvp.?feed/i],
    channelHints: ['telemetry', 'server-status', 'pvp-feed'],
    cooldownMs: 60_000,
    enabled: false,
    help: 'Chinook, Cargo, Patrol Helicopter, Bradley and other PvE lines the console prints.',
  },
  {
    id: 'serverDisconnect',
    label: 'RCON disconnect alerts',
    short: 'Disconnect',
    trigger: 'server_disconnect',
    fallbackChannel: 'modLog',
    channelNames: [/mod.?log/i, /^logs?$/i, /server.?status/i],
    channelHints: ['mod-log', 'logs', 'server-status'],
    cooldownMs: 60_000,
    enabled: false,
    help: 'Posts when a server loses its RCON connection.',
  },
  {
    id: 'serverReconnect',
    label: 'RCON reconnect alerts',
    short: 'Reconnect',
    trigger: 'server_reconnect',
    fallbackChannel: 'modLog',
    channelNames: [/mod.?log/i, /^logs?$/i, /server.?status/i],
    channelHints: ['mod-log', 'logs', 'server-status'],
    cooldownMs: 60_000,
    enabled: false,
    help: 'Posts when a server answers again after a drop. No uptime is assumed.',
  },
]);

export function automationRule(ruleId) {
  return UCORD_AUTOMATION_RULES.find((rule) => rule.id === ruleId) ?? null;
}

/**
 * Stored rule state merged over the defaults. A null `channelId` means "use
 * the guild's usual channel for this kind of alert", shown in the panel.
 */
export function automationConfig(settings) {
  const stored = settings?.ucord?.automations ?? {};
  const config = {};
  for (const rule of UCORD_AUTOMATION_RULES) {
    const value = stored[rule.id] ?? {};
    const chain = rule.fallbackChannels ?? [rule.fallbackChannel];
    const storedChannelId = value.channelId && !isKnownStatsChannelId(value.channelId) ? value.channelId : null;
    const fallback = chain.map((key) => settings?.channels?.[key]).find((id) => id && !isKnownStatsChannelId(id)) ?? null;
    const entry = {
      enabled: value.enabled ?? rule.enabled,
      channelId: storedChannelId,
      channel: storedChannelId ?? fallback,
      // `none` on an enabled rule means it cannot post. Panels and the live
      // check say so, instead of showing a green rule that stays silent.
      channelSource: storedChannelId ? 'rule' : fallback ? 'default' : 'none',
    };
    if (rule.layers) entry.layer = rule.layers.includes(value.layer) ? value.layer : rule.layer;
    if (rule.milestones) entry.milestones = normalizeMilestones(value.milestones ?? rule.milestones);
    config[rule.id] = entry;
  }
  return config;
}

/**
 * Where a rule will post: `ready`, `name` (looks for a channel by name) or
 * `silent` (no channel at all). The panel and the live check share this, so
 * they never disagree.
 */
export function automationChannelState(rule, state, { auto = null } = {}) {
  if (state?.channel || auto) return 'ready';
  return rule?.channelHints?.length ? 'name' : 'silent';
}

/** The channel text for a panel or a terminal. Same words in both places. */
export function automationChannelLabel(rule, state, { auto = null } = {}) {
  if (state?.channel) {
    return state.channelId ? `<#${state.channelId}>` : `<#${state.channel}> (default)`;
  }
  if (auto) return `<#${auto.id}> (by name)`;
  if (rule?.channelHints?.length) {
    return `no channel set · looks for ${rule.channelHints.map((name) => `#${name}`).join(' or ')}`;
  }
  return '⚠ no channel, so it stays silent';
}

/**
 * Kill milestones as a short sorted list. Bad input falls back to the default,
 * so a corrupt settings row can never stop the rule.
 */
export function normalizeMilestones(list) {
  const values = (Array.isArray(list) ? list : [])
    .map((value) => Math.trunc(Number(value)))
    .filter((value) => Number.isFinite(value) && value >= 1 && value <= 100);
  const unique = [...new Set(values)].sort((a, b) => a - b).slice(0, 10);
  return unique.length ? unique : [...KILLSTREAK_MILESTONES];
}

/**
 * The channel a rule posts in, in order: the picked channel, the guild
 * channel for that kind of alert, then a channel found by name.
 *
 * Returns `{ channel, id, source }`. `source` is `rule`, `default`, `name` or
 * `none`, so a panel can say where the alert will go.
 */
export async function resolveAutomationChannel({ client = null, guildId, ruleId, config = null }) {
  const rule = automationRule(ruleId);
  if (!rule || !guildId) return { channel: null, id: null, source: 'none' };

  const state = config ?? automationConfig(getGuildSettings(guildId))[rule.id];
  if (state?.channel) {
    const channel = await Promise.resolve(client?.channels?.fetch?.(String(state.channel))).catch(() => null);
    if (channel && isStatsChannel(channel)) {
      log.warn(`automation ${rule.id} in ${guildId}: channel ${channel.id} is a view-only stats channel`);
    } else {
      return channel?.send ? { channel, id: String(state.channel), source: state.channelSource } : { channel: null, id: null, source: 'none' };
    }
  }

  // No id anywhere: look for a channel with a known name in this guild.
  const guild = await Promise.resolve(client?.guilds?.fetch?.(String(guildId))).catch(() => null);
  const byName = (channels) => {
    if (!channels?.find) return null;
    for (const pattern of rule.channelNames ?? []) {
      const found = channels.find(
        (channel) =>
          channel?.isTextBased?.() &&
          !isStatsChannel(channel) &&
          pattern.test(normalizeStructureName(channel.name)),
      );
      if (found) return found;
    }
    return null;
  };

  const cached = byName(guild?.channels?.cache);
  if (cached) return { channel: cached, id: String(cached.id), source: 'name' };

  // A cold cache has no channels yet. Ask once, then look again.
  const fetched = await Promise.resolve(guild?.channels?.fetch?.()).catch(() => null);
  const found = byName(fetched);
  if (found) return { channel: found, id: String(found.id), source: 'name' };
  return { channel: null, id: null, source: 'none' };
}

/** One sample embed for the panel's test button. It stores nothing. */
export function automationTestEmbed(ruleId) {
  const rule = automationRule(ruleId);
  if (!rule) return null;
  return buildEmbed({
    title: `🔔 Test: ${rule.label}`,
    description: `This is a test alert for **${rule.label}**. No game event happened, and nothing was stored.`,
    fields: [{ name: 'What it posts', value: rule.help }],
    color: COLORS.info,
    footer: 'Test only · no RCON event',
  });
}

const safeName = (value, max = 64) => {
  const text = String(value ?? '').replaceAll('`', "'").trim();
  return text ? truncate(text, max) : null;
};

function killstreakEmbed(event, streak) {
  const player = safeName(event.playerName) ?? 'A player';
  return buildEmbed({
    title: '🔥 Killstreak',
    description: `**${player}** is on a **${streak} kill** streak.`,
    color: COLORS.warning,
    footer: 'Confirmed RCON kill line',
  });
}

function raidEmbed(event) {
  const payload = event.payload ?? {};
  const attacker = safeName(event.playerName);
  const owner = safeName(event.targetPlayerName);
  const damage = payload.damage != null && Number.isFinite(Number(payload.damage)) ? Number(payload.damage) : null;

  const description = [
    attacker
      ? owner
        ? `**${attacker}** damaged a structure owned by **${owner}**.`
        : `**${attacker}** damaged a structure. The console did not name the owner.`
      : owner
        ? `A structure owned by **${owner}** took damage. The console did not name the attacker.`
        : 'The console printed structure damage.',
    payload.ownerOnline === false
      ? '\n**Inferred:** the structure owner was offline when the damage line appeared. This is a risk note, not a confirmed raid outcome.'
      : null,
  ]
    .filter(Boolean)
    .join('');

  const fields = [];
  if (damage !== null) fields.push({ name: 'Damage', value: formatNumber(damage), inline: true });
  if (payload.structure) fields.push({ name: 'Structure', value: truncate(String(payload.structure), 100), inline: true });
  if (payload.grid) fields.push({ name: 'Grid', value: truncate(String(payload.grid), 40), inline: true });

  return buildEmbed({
    title: '🧨 Raid alert',
    description,
    fields,
    color: COLORS.danger,
    footer: damage === null ? 'Confirmed RCON damage line · the console printed no amount' : 'Confirmed RCON damage line',
  });
}

function worldEventEmbed(event) {
  const subject = safeName(event.payload?.subject, 100);
  // The counter is for the server that printed the line, not every server in
  // the guild, so the "on this server" label is true.
  const counts = worldEventCounts(event.guildId, { serverId: event.serverId });
  return buildEmbed({
    title: '🌍 World event',
    description: subject
      ? `**${subject}** was printed by the console.`
      : 'The console printed world event activity without a name.',
    fields: [{ name: 'Seen on this server', value: formatNumber(counts.total), inline: true }],
    color: COLORS.info,
    footer: 'Confirmed RCON PvE line',
  });
}

/**
 * Sends one rule once. Guards run in order: enabled, channel, duplicate,
 * cooldown. A disabled or unconfigured rule never burns the dedupe row.
 */
export async function runUcordAutomation({
  guildId,
  ruleId,
  eventId,
  scope = '',
  embed,
  client = null,
  now = Date.now(),
}) {
  const rule = automationRule(ruleId);
  if (!rule) return 'unknown rule';
  if (!guildId || !eventId) return 'missing id';

  let settings;
  try {
    settings = getGuildSettings(guildId);
  } catch (error) {
    log.warn(`automation settings failed for ${guildId}: ${error.message}`);
    return 'error';
  }

  const config = automationConfig(settings)[rule.id];
  if (!config?.enabled) return 'disabled';
  // The channel is resolved below: a picked id, a guild default, or a channel
  // found by name. A guild with no channel ids can still get its alerts.

  if (!claimAutomationRun({ guildId, ruleId: rule.id, eventId, now })) return 'duplicate';
  if (rule.cooldownMs > 0 && !claimAutomationCooldown({ guildId, ruleId: rule.id, scope, now, cooldownMs: rule.cooldownMs })) {
    return 'cooldown';
  }

  if (!client?.channels?.fetch) return 'no client';
  const resolved = await resolveAutomationChannel({ client, guildId, ruleId: rule.id, config });
  if (!resolved.channel) return 'missing channel';
  if (isStatsChannel(resolved.channel)) return 'stats-readonly';

  try {
    await resolved.channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
  } catch (error) {
    log.warn(`automation ${rule.id} send failed in ${guildId}: ${error.message}`);
    return 'error';
  }
  // Only a real send counts. A test alert never reaches this line.
  recordAutomationSend({ guildId, ruleId: rule.id, at: now });
  return 'sent';
}

/**
 * Runs every automation a confirmed UCORD event can trigger. Never throws.
 * Returns the outcome of the matching rule, or null.
 */
export async function handleUcordAutomations(event, { client = null, now = Date.now() } = {}) {
  if (!event?.guildId || !event?.eventId) return null;
  if (event.verification !== 'confirmed') return null;

  try {
    if (event.type === 'player_kill') {
      if (event.payload?.npc === true) return null;
      // The staff panel picks the scope and the milestones.
      const config = automationConfig(getGuildSettings(event.guildId)).killstreak;
      const stat = getPlayerStat(event.guildId, event.playerName, { layer: config.layer });
      const streak = Number(stat?.streak ?? 0);
      if (!config.milestones.includes(streak)) return null;
      return await runUcordAutomation({
        guildId: event.guildId,
        ruleId: 'killstreak',
        eventId: event.eventId,
        scope: event.serverId ?? '',
        embed: killstreakEmbed(event, streak),
        client,
        now,
      });
    }

    if (event.type === 'raid_damage') {
      return await runUcordAutomation({
        guildId: event.guildId,
        ruleId: 'raidDamage',
        eventId: event.eventId,
        scope: event.serverId ?? '',
        embed: raidEmbed(event),
        client,
        now,
      });
    }

    if (event.type === 'world_event') {
      return await runUcordAutomation({
        guildId: event.guildId,
        ruleId: 'worldEvent',
        eventId: event.eventId,
        scope: event.serverId ?? '',
        embed: worldEventEmbed(event),
        client,
        now,
      });
    }

    return null;
  } catch (error) {
    log.warn(`automation failed for ${event.type}: ${error.message}`);
    return 'error';
  }
}

/**
 * RCON connection state alerts. `previous` is read before the new status row is
 * written, so a first boot with no history never looks like a reconnect.
 */
export async function handleServerStatusAutomation({
  guildId,
  serverId,
  serverLabel = 'Server',
  status,
  at = Date.now(),
  client = null,
  now = Date.now(),
}) {
  if (!guildId || !serverId) return null;
  const ruleId = status === 'offline' ? 'serverDisconnect' : 'serverReconnect';
  const label = safeName(serverLabel, 60) ?? 'Server';
  const when = Math.floor(Number(at) / 1000);
  const embed =
    status === 'offline'
      ? buildEmbed({
          title: '🔴 RCON disconnected',
          description: `**${label}** stopped answering at <t:${when}:f>. No uptime figure is assumed.`,
          color: COLORS.danger,
          footer: 'Confirmed RCON connection state change',
        })
      : buildEmbed({
          title: '🟢 RCON reconnected',
          description: `**${label}** answered again at <t:${when}:f>. The console may have restarted. No uptime figure is assumed.`,
          color: COLORS.success,
          footer: 'Confirmed RCON connection state change',
        });

  try {
    return await runUcordAutomation({
      guildId,
      ruleId,
      eventId: `status:${serverId}:${status}:${Number(at) || now}`,
      scope: String(serverId),
      embed,
      client,
      now,
    });
  } catch (error) {
    log.warn(`server status automation failed for ${serverId}: ${error.message}`);
    return 'error';
  }
}
