import { COLORS } from '../config/constants.js';
import { buildEntitySpawnCommand } from '../config/entities.js';
import { ValidationError } from '../core/errors.js';
import { createLogger } from '../core/logger.js';
import { runtime } from '../core/runtime.js';
import { getDb } from '../db/index.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { getLink } from '../db/repositories/links.js';
import { addPlayerStat } from '../db/repositories/players.js';
import { buildEmbed } from '../ui/embeds.js';
import { formatCoins, relativeTimestamp } from '../utils/format.js';
import { uniqueId } from '../utils/random.js';
import { sendGameSay } from './action-engine.js';
import { credit } from './economy-service.js';
import { recordEventWin } from './history-service.js';
import { positionForUser } from './player-pose.js';
import {
  activeTheBoothRound,
  endTheBoothRound,
  readTheBooth,
  startTheBoothRound,
  theBoothProblems,
} from './the-booth-service.js';
import { buildTeleportCommand } from './zones/portal-domes.js';

const log = createLogger('custom-events');

export const CUSTOM_EVENT_DEFS = Object.freeze({
  node_pyramid: Object.freeze({
    id: 'node_pyramid',
    label: 'Node Pyramid',
    emoji: '🔺',
    description: 'Spawn a pyramid of stone, metal and sulphur nodes for players to farm.',
    points: Object.freeze([{ key: 'center', label: 'Center' }]),
  }),
  bridge_building: Object.freeze({
    id: 'bridge_building',
    label: 'Bridge Building',
    emoji: '🌉',
    description: 'Teleport players to the start. The first player to reach the finish point wins.',
    points: Object.freeze([
      { key: 'start', label: 'Start' },
      { key: 'finish', label: 'Finish' },
    ]),
  }),
  gun_game: Object.freeze({
    id: 'gun_game',
    label: 'Gun Game',
    emoji: '🔫',
    description: 'Gather players in the arena for a Gun Game round.',
    points: Object.freeze([{ key: 'center', label: 'Arena' }]),
  }),
  docked_cargo: Object.freeze({
    id: 'docked_cargo',
    label: 'Docked Cargo',
    emoji: '🚢',
    description: 'Spawn a cargo ship at the dock point and gather players for the loot fight.',
    points: Object.freeze([{ key: 'center', label: 'Dock' }]),
  }),
  booth: Object.freeze({
    id: 'booth',
    label: 'The Booth',
    emoji: '🎲',
    description: 'The colour booth game. Step into a booth for a loot kit or death.',
    points: Object.freeze([]),
    booth: true,
  }),
});

export const CUSTOM_EVENT_TYPES = Object.freeze(Object.keys(CUSTOM_EVENT_DEFS));
const POINT_COLUMNS = Object.freeze({
  center: ['center_x', 'center_y', 'center_z'],
  start: ['start_x', 'start_y', 'start_z'],
  finish: ['finish_x', 'finish_y', 'finish_z'],
});
const DEFAULT_NODE_LAYERS = 3;
const DEFAULT_NODE_SPACING = 4;
const NODE_LAYER_HEIGHT = 2.5;
const STAND_OFFSET = 0.75;

const clampNumber = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
};
const round = (value) => Math.round(Number(value) * 100) / 100;

function parseOptions(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return { ...raw };
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function eventDef(type) {
  return CUSTOM_EVENT_DEFS[String(type ?? '')] ?? null;
}

export function normalizeEventConfig(row, type) {
  const source = row ?? {};
  const point = (prefix) => {
    const x = source[`${prefix}_x`];
    const y = source[`${prefix}_y`];
    const z = source[`${prefix}_z`];
    if (x == null || y == null || z == null) return null;
    const pointValue = { x: Number(x), y: Number(y), z: Number(z) };
    return Object.values(pointValue).every(Number.isFinite) ? pointValue : null;
  };
  return {
    guildId: String(source.guild_id ?? source.guildId ?? ''),
    type: String(type ?? source.event_type ?? ''),
    enabled: source.enabled === undefined ? true : Boolean(source.enabled),
    prize: Math.max(0, Math.trunc(Number(source.prize) || 0)),
    durationMinutes: Math.max(1, Math.min(720, Math.trunc(Number(source.duration_minutes ?? source.durationMinutes) || 30))),
    radius: Math.max(1, Math.min(100, Number(source.radius) || 10)),
    channelId: source.channel_id ? String(source.channel_id) : null,
    center: point('center'),
    start: point('start'),
    finish: point('finish'),
    options: parseOptions(source.options),
    updatedAt: Number(source.updated_at ?? source.updatedAt) || 0,
  };
}

export function getCustomEventConfig(guildId, type) {
  const row = getDb()
    .prepare('SELECT * FROM custom_event_configs WHERE guild_id = ? AND event_type = ?')
    .get(String(guildId), String(type));
  return normalizeEventConfig(row, type);
}

export function listCustomEventConfigs(guildId) {
  const rows = getDb().prepare('SELECT * FROM custom_event_configs WHERE guild_id = ?').all(String(guildId));
  const byType = new Map(rows.map((row) => [row.event_type, row]));
  return CUSTOM_EVENT_TYPES.map((type) => normalizeEventConfig(byType.get(type), type));
}

export function saveCustomEventConfig(guildId, type, patch = {}) {
  if (!eventDef(type)) throw new ValidationError('Unknown event type.');
  const current = getCustomEventConfig(guildId, type);
  const next = normalizeEventConfig(
    {
      guild_id: guildId,
      event_type: type,
      enabled: patch.enabled ?? current.enabled,
      prize: patch.prize ?? current.prize,
      duration_minutes: patch.durationMinutes ?? current.durationMinutes,
      radius: patch.radius ?? current.radius,
      channel_id: patch.channelId === undefined ? current.channelId : patch.channelId,
      center_x: (patch.center !== undefined ? patch.center : current.center)?.x ?? null,
      center_y: (patch.center !== undefined ? patch.center : current.center)?.y ?? null,
      center_z: (patch.center !== undefined ? patch.center : current.center)?.z ?? null,
      start_x: (patch.start !== undefined ? patch.start : current.start)?.x ?? null,
      start_y: (patch.start !== undefined ? patch.start : current.start)?.y ?? null,
      start_z: (patch.start !== undefined ? patch.start : current.start)?.z ?? null,
      finish_x: (patch.finish !== undefined ? patch.finish : current.finish)?.x ?? null,
      finish_y: (patch.finish !== undefined ? patch.finish : current.finish)?.y ?? null,
      finish_z: (patch.finish !== undefined ? patch.finish : current.finish)?.z ?? null,
      options: patch.options ?? current.options,
      updated_at: Date.now(),
    },
    type,
  );

  getDb()
    .prepare(
      `INSERT INTO custom_event_configs
        (guild_id, event_type, enabled, prize, duration_minutes, radius, channel_id,
         center_x, center_y, center_z, start_x, start_y, start_z, finish_x, finish_y, finish_z, options, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, event_type) DO UPDATE SET
         enabled = excluded.enabled,
         prize = excluded.prize,
         duration_minutes = excluded.duration_minutes,
         radius = excluded.radius,
         channel_id = excluded.channel_id,
         center_x = excluded.center_x, center_y = excluded.center_y, center_z = excluded.center_z,
         start_x = excluded.start_x, start_y = excluded.start_y, start_z = excluded.start_z,
         finish_x = excluded.finish_x, finish_y = excluded.finish_y, finish_z = excluded.finish_z,
         options = excluded.options,
         updated_at = excluded.updated_at`,
    )
    .run(
      String(guildId),
      String(type),
      next.enabled ? 1 : 0,
      next.prize,
      next.durationMinutes,
      next.radius,
      next.channelId,
      next.center?.x ?? null,
      next.center?.y ?? null,
      next.center?.z ?? null,
      next.start?.x ?? null,
      next.start?.y ?? null,
      next.start?.z ?? null,
      next.finish?.x ?? null,
      next.finish?.y ?? null,
      next.finish?.z ?? null,
      JSON.stringify(next.options ?? {}),
      Date.now(),
    );
  return next;
}

export function saveEventPoint({ guildId, type, point, x, y, z }) {
  const def = eventDef(type);
  if (!def) throw new ValidationError('Unknown event type.');
  if (!def.points.some((entry) => entry.key === point)) throw new ValidationError('That point does not belong to this event.');
  if (![x, y, z].every((value) => Number.isFinite(Number(value)))) {
    throw new ValidationError('The server did not report three position numbers.');
  }
  return saveCustomEventConfig(guildId, type, { [point]: { x: Number(x), y: Number(y), z: Number(z) } });
}

export function clearEventPoint({ guildId, type, point }) {
  const def = eventDef(type);
  if (!def) throw new ValidationError('Unknown event type.');
  if (!def.points.some((entry) => entry.key === point)) throw new ValidationError('That point does not belong to this event.');
  const current = getCustomEventConfig(guildId, type);
  return saveCustomEventConfig(guildId, type, { [point]: null });
}

/** Why a custom event cannot start. Empty means ready. */
export function customEventProblems(type, config) {
  const def = eventDef(type);
  if (!def || def.booth) return ['Not a custom field event.'];
  const problems = [];
  if (!config?.enabled) problems.push('This event is turned off.');
  for (const point of def.points) {
    if (!config?.[point.key]) problems.push(`Set the ${point.label} point with the Gather POS button.`);
  }
  return problems;
}

export function eventConfigSummary(config, type) {
  const def = eventDef(type);
  if (!def) return '';
  if (def.booth) return 'Uses the Booth game settings.';
  const lines = [
    `Prize: **${formatCoins(config.prize)}**`,
    `Length: **${config.durationMinutes} min**`,
    `Reach radius: **${config.radius} m**`,
  ];
  for (const point of def.points) {
    const value = config[point.key];
    lines.push(
      `${point.label}: ${
        value ? `**(${round(value.x)}, ${round(value.y)}, ${round(value.z)})**` : '**not set**'
      }`,
    );
  }
  return lines.join(' · ');
}

/* ── Signups and participants ─────────────────────────────────────────────── */

export function listEventSignups(guildId, type) {
  return getDb()
    .prepare('SELECT * FROM custom_event_signups WHERE guild_id = ? AND event_type = ? ORDER BY joined_at ASC')
    .all(String(guildId), String(type));
}

export function isSignedUp(guildId, type, userId) {
  return Boolean(
    getDb()
      .prepare('SELECT 1 AS found FROM custom_event_signups WHERE guild_id = ? AND event_type = ? AND user_id = ?')
      .get(String(guildId), String(type), String(userId)),
  );
}

export function getCustomEvent(eventId) {
  const row = getDb().prepare('SELECT * FROM custom_events WHERE id = ?').get(String(eventId));
  return row ? { ...row, prize: Number(row.prize) || 0 } : null;
}

export function customEventParticipants(eventId) {
  return getDb()
    .prepare('SELECT * FROM custom_event_participants WHERE event_id = ? ORDER BY joined_at ASC')
    .all(String(eventId));
}

export function activeCustomEvent(guildId) {
  const row = getDb()
    .prepare("SELECT * FROM custom_events WHERE guild_id = ? AND status = 'running' ORDER BY started_at DESC LIMIT 1")
    .get(String(guildId));
  if (!row) return null;
  return { ...row, prize: Number(row.prize) || 0, participants: customEventParticipants(row.id) };
}

export function joinCustomEvent({ guildId, type, userId, now = Date.now() }) {
  const def = eventDef(type);
  if (!def) throw new ValidationError('Unknown event type.');
  if (!userId) throw new ValidationError('You need a Discord account to join.');
  if (!def.booth) {
    const config = getCustomEventConfig(guildId, type);
    if (!config.enabled) throw new ValidationError(`${def.label} is turned off on this server.`);
  }
  const running = def.booth ? null : activeCustomEvent(guildId);
  const active = running?.event_type === type ? running : null;
  if (active) {
    getDb()
      .prepare('INSERT OR IGNORE INTO custom_event_participants (event_id, user_id, joined_at) VALUES (?, ?, ?)')
      .run(active.id, String(userId), Number(now));
    return { joined: true, active: true, event: active };
  }
  getDb()
    .prepare('INSERT OR IGNORE INTO custom_event_signups (guild_id, event_type, user_id, joined_at) VALUES (?, ?, ?, ?)')
    .run(String(guildId), String(type), String(userId), Number(now));
  return { joined: true, active: false, event: null };
}

export function leaveCustomEvent({ guildId, type, userId }) {
  const active = activeCustomEvent(guildId);
  let removed = 0;
  if (active?.event_type === type) {
    removed += Number(
      getDb()
        .prepare('DELETE FROM custom_event_participants WHERE event_id = ? AND user_id = ?')
        .run(active.id, String(userId)).changes ?? 0,
    );
  } else {
    removed += Number(
      getDb()
        .prepare('DELETE FROM custom_event_signups WHERE guild_id = ? AND event_type = ? AND user_id = ?')
        .run(String(guildId), String(type), String(userId)).changes ?? 0,
    );
  }
  return removed > 0;
}

/** Teleports a player who joins an event that is already running. */
export async function teleportEventJoin({ guildId, type, userId, connection = null }) {
  const active = activeCustomEvent(guildId);
  if (!active || active.event_type !== type) return false;
  const def = eventDef(type);
  if (!def || def.booth) return false;
  const config = getCustomEventConfig(guildId, type);
  const point = eventStartPoint(type, config);
  if (!point) return false;
  const conn = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;
  if (!conn?.connected) return false;
  const link = getLink(guildId, userId);
  if (!link?.gamertag) return false;
  try {
    await conn.request(buildTeleportCommand({ gamertag: link.gamertag, ...teleportPoint(point) }), 8000);
    return true;
  } catch (error) {
    log.warn(`Event join teleport failed for ${link.gamertag}: ${error.message}`);
    return false;
  }
}

export function isParticipant(eventId, userId) {
  return Boolean(
    getDb()
      .prepare('SELECT 1 AS found FROM custom_event_participants WHERE event_id = ? AND user_id = ?')
      .get(String(eventId), String(userId)),
  );
}

/* ── Event commands ───────────────────────────────────────────────────────── */

export function buildNodePyramidCommands({
  center,
  layers = DEFAULT_NODE_LAYERS,
  spacing = DEFAULT_NODE_SPACING,
  shortnames = ['stone-ore', 'metal-ore', 'sulfur-ore'],
} = {}) {
  if (!center) return [];
  const depth = Math.max(1, Math.min(5, Math.trunc(Number(layers) || DEFAULT_NODE_LAYERS)));
  const gap = Math.max(1, Math.min(12, Number(spacing) || DEFAULT_NODE_SPACING));
  const names = Array.isArray(shortnames) && shortnames.length > 0 ? shortnames : ['stone-ore'];
  const commands = [];
  for (let layer = 0; layer < depth; layer += 1) {
    const count = depth - layer;
    const offset = ((count - 1) * gap) / 2;
    for (let ix = 0; ix < count; ix += 1) {
      for (let iz = 0; iz < count; iz += 1) {
        const shortname = names[(layer + ix + iz) % names.length];
        commands.push(
          buildEntitySpawnCommand({
            shortname,
            x: Number(center.x) - offset + ix * gap,
            y: Number(center.y) + layer * NODE_LAYER_HEIGHT,
            z: Number(center.z) - offset + iz * gap,
          }),
        );
      }
    }
  }
  return commands;
}

export function buildEventSpawnCommands(type, config) {
  if (type === 'node_pyramid') {
    return buildNodePyramidCommands({
      center: config.center,
      layers: config.options?.layers ?? DEFAULT_NODE_LAYERS,
      spacing: config.options?.spacing ?? DEFAULT_NODE_SPACING,
    });
  }
  if (type === 'docked_cargo' && config.center) {
    return [
      buildEntitySpawnCommand({
        shortname: 'cargoshipdynamic2',
        x: config.center.x,
        y: config.center.y,
        z: config.center.z,
      }),
    ];
  }
  return [];
}

export function eventStartPoint(type, config) {
  if (type === 'bridge_building') return config.start;
  return config.center;
}

function preferredChannelId(guildId, config) {
  const settings = getGuildSettings(guildId);
  return (
    config?.channelId ||
    settings.events?.eventChannelId ||
    settings.events?.autoChannelId ||
    settings.channels?.broadcasts ||
    null
  );
}

async function sendChannel(client, channelId, payload) {
  if (!channelId) return false;
  const targetClient = client ?? runtime.client;
  const channel = await targetClient?.channels?.fetch?.(String(channelId)).catch(() => null);
  if (!channel?.isTextBased?.()) return false;
  await channel.send({ ...payload, allowedMentions: { parse: [] } }).catch(() => null);
  return true;
}

function teleportPoint(point) {
  return { x: Number(point.x), y: Number(point.y) + STAND_OFFSET, z: Number(point.z) };
}

async function teleportParticipants({ guildId, connection, participants, point }) {
  if (!point) return 0;
  let moved = 0;
  for (const participant of participants) {
    const link = getLink(guildId, participant.user_id);
    if (!link?.gamertag) continue;
    try {
      await connection.request(buildTeleportCommand({ gamertag: link.gamertag, ...teleportPoint(point) }), 8000);
      moved += 1;
    } catch (error) {
      log.warn(`Event teleport failed for ${link.gamertag}: ${error.message}`);
    }
  }
  return moved;
}

function withParticipants(event) {
  if (!event) return null;
  return { ...event, prize: Number(event.prize) || 0, participants: customEventParticipants(event.id) };
}

async function announceStart({ guildId, client, channelId, def, event, teleported, spawned, config }) {
  const lines = [
    def.description,
    `Prize: **${formatCoins(event.prize)}** · Ends ${relativeTimestamp(event.ends_at, 'R')}.`,
  ];
  if (event.event_type === 'bridge_building') {
    lines.push('Build your way to the finish point, then press **I Finished** in `/events`.');
  }
  if (event.event_type === 'node_pyramid') lines.push(`Spawned **${spawned}** resource nodes.`);
  lines.push(`Teleported **${teleported}** joined player(s).`);
  if (!config) lines.push('Open `/events` to join or manage the event.');
  await sendChannel(client, channelId, {
    embeds: [
      buildEmbed({
        title: `${def.emoji} ${def.label} started`,
        color: COLORS.success,
        description: lines.join('\n'),
        footer: 'AstroBot · custom event',
      }),
    ],
  });
}

async function startBoothEvent({ guildId, connection, scheduled = false, now }) {
  const round = await startTheBoothRound({ guildId, connection, scheduled, now });
  return {
    event: {
      event_type: 'booth',
      status: 'running',
      ends_at: round.endsAt,
      participants: [],
    },
    boothRound: round,
    spawned: 0,
    teleported: 0,
  };
}

export async function startCustomEvent({
  guildId,
  type,
  actorId = null,
  now = Date.now(),
  connection = null,
  client = null,
  rconManager = null,
} = {}) {
  const def = eventDef(type);
  if (!def) throw new ValidationError('Unknown event type.');
  const conn = connection ?? rconManager?.connectionFor?.(guildId) ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;
  if (!conn?.connected) throw new ValidationError('The Rust server is not connected right now.');

  if (def.booth) return startBoothEvent({ guildId, connection: conn, now });

  const running = activeCustomEvent(guildId);
  if (running) {
    const runningDef = eventDef(running.event_type);
    throw new ValidationError(`**${runningDef?.label ?? 'An event'}** is already running. End it before you start another event.`);
  }

  const config = getCustomEventConfig(guildId, type);
  const problems = customEventProblems(type, config);
  if (problems.length > 0) throw new ValidationError(problems[0]);

  const id = uniqueId('cevent');
  const channelId = preferredChannelId(guildId, config);
  const endsAt = now + config.durationMinutes * 60_000;
  getDb()
    .prepare(
      `INSERT INTO custom_events
        (id, guild_id, event_type, status, channel_id, prize, duration_minutes, started_at, started_by, ends_at, created_at)
       VALUES (?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, String(guildId), String(type), channelId, config.prize, config.durationMinutes, now, actorId, endsAt, now);

  const signups = listEventSignups(guildId, type);
  for (const signup of signups) {
    getDb()
      .prepare('INSERT OR IGNORE INTO custom_event_participants (event_id, user_id, joined_at) VALUES (?, ?, ?)')
      .run(id, signup.user_id, signup.joined_at);
  }
  getDb().prepare('DELETE FROM custom_event_signups WHERE guild_id = ? AND event_type = ?').run(String(guildId), String(type));

  const spawnCommands = buildEventSpawnCommands(type, config);
  let spawned = 0;
  for (const command of spawnCommands) {
    try {
      const reply = await conn.request(command, 5000);
      if (!/not found|unknown|invalid|error|could not|couldn't|refused/i.test(String(reply ?? ''))) spawned += 1;
    } catch (error) {
      log.warn(`Event spawn failed (${command}): ${error.message}`);
    }
  }

  const participants = customEventParticipants(id);
  const teleported = await teleportParticipants({
    guildId,
    connection: conn,
    participants,
    point: eventStartPoint(type, config),
  });

  const event = withParticipants(getCustomEvent(id));
  await announceStart({
    guildId,
    client,
    channelId,
    def,
    event,
    teleported,
    spawned,
    config,
  });
  sendGameSay(conn, `${def.label} event started. Open Discord /events to join.`);
  log.info(`${def.label} started in ${guildId} with ${participants.length} participant(s).`);
  return { event, spawned, teleported, config };
}

export async function finishCustomEvent({
  guildId,
  winnerId = null,
  actorId = null,
  now = Date.now(),
  client = null,
  connection = null,
  type = null,
} = {}) {
  const active = activeCustomEvent(guildId);
  if (!active) throw new ValidationError('No custom event is running.');
  if (type && active.event_type !== type) {
    const def = eventDef(active.event_type);
    throw new ValidationError(`The running event is **${def?.label ?? active.event_type}**. Stop that event from its own card.`);
  }
  if (winnerId && !isParticipant(active.id, winnerId)) {
    throw new ValidationError('Pick a player who joined this event.');
  }

  const claimed = getDb()
    .prepare("UPDATE custom_events SET status = 'ended', ended_at = ?, winner_id = ? WHERE id = ? AND status = 'running'")
    .run(now, winnerId, active.id);
  if (Number(claimed.changes ?? 0) === 0) throw new ValidationError('That event already ended.');

  const def = eventDef(active.event_type);
  let paid = 0;
  let payoutError = null;
  if (winnerId) {
    if (active.prize > 0) {
      try {
        paid = credit({
          guildId,
          userId: winnerId,
          amount: active.prize,
          kind: 'event_prize',
          respectCap: false,
          metadata: { eventId: active.id, eventType: active.event_type },
        }).credited;
      } catch (error) {
        payoutError = error.message;
        log.warn(`Event prize failed for ${winnerId}: ${error.message}`);
      }
    }
    try {
      addPlayerStat(guildId, winnerId, 'competition_wins', 1);
    } catch (error) {
      log.warn(`Event win stat failed for ${winnerId}: ${error.message}`);
    }
    try {
      recordEventWin({
        guildId,
        type: 'event',
        title: `${def?.label ?? 'Event'} won`,
        summary: `Won by <@${winnerId}> in ${def?.label ?? 'a custom event'}.`,
        userId: winnerId,
        prize: active.prize,
        occurredAt: now,
      });
    } catch (error) {
      log.warn(`Event history failed: ${error.message}`);
    }
  }

  const channelId = active.channel_id ?? preferredChannelId(guildId, getCustomEventConfig(guildId, active.event_type));
  const description = winnerId
    ? `**${def?.label ?? 'Event'}** ended. Winner: <@${winnerId}>${active.prize > 0 ? ` · Prize: **${formatCoins(active.prize)}**${payoutError ? ` (payout failed: ${payoutError})` : ''}` : ''}.`
    : `**${def?.label ?? 'Event'}** ended without a winner.`;
  await sendChannel(client, channelId, {
    embeds: [
      buildEmbed({
        title: `${def?.emoji ?? '🏁'} ${def?.label ?? 'Event'} ended`,
        color: winnerId ? COLORS.success : COLORS.neutral,
        description,
        footer: 'AstroBot · custom event',
      }),
    ],
  });
  const conn = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;
  if (conn) sendGameSay(conn, `${def?.label ?? 'Event'} ended.${winnerId ? ' A winner was paid.' : ''}`);

  return { ...active, status: 'ended', winner_id: winnerId, ended_at: now, winnerId: winnerId ?? null, paid, payoutError };
}

export async function finishBridgeEvent({ guildId, userId, connection = null, client = null, now = Date.now() }) {
  const active = activeCustomEvent(guildId);
  if (!active || active.event_type !== 'bridge_building') throw new ValidationError('No Bridge Building event is running.');
  if (!isParticipant(active.id, userId)) throw new ValidationError('Join the Bridge Building event first.');
  const config = getCustomEventConfig(guildId, 'bridge_building');
  if (!config.finish) throw new ValidationError('The finish point is not set.');
  const conn = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;
  if (!conn?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const pose = await positionForUser({ guildId, userId, connection: conn });
  const position = pose.position;
  const distance = Math.hypot(
    Number(position.x) - Number(config.finish.x),
    Number(position.y) - Number(config.finish.y),
    Number(position.z) - Number(config.finish.z),
  );
  if (distance > config.radius) {
    throw new ValidationError(`You are **${Math.round(distance)} m** from the finish point. Get within **${Math.round(config.radius)} m** and press **I Finished** again.`);
  }
  getDb()
    .prepare('UPDATE custom_event_participants SET finished_at = ? WHERE event_id = ? AND user_id = ?')
    .run(now, active.id, String(userId));
  const result = await finishCustomEvent({
    guildId,
    winnerId: userId,
    actorId: userId,
    now,
    client,
    connection: conn,
    type: 'bridge_building',
  });
  return { ...result, distance };
}

export function stopBoothEvent(guildId, now = Date.now()) {
  const round = endTheBoothRound(guildId, now);
  if (!round) throw new ValidationError('No Booth round is running.');
  return round;
}

export function boothProblemsForGuild(config) {
  return theBoothProblems(config);
}

export function boothEventStatus(guildId) {
  const round = activeTheBoothRound(guildId);
  if (!round) return { active: false, text: 'No Booth round is running.' };
  const left = Math.max(0, Math.ceil((round.endsAt - Date.now()) / 60_000));
  return { active: true, text: `Round running · **${round.outcomes.length}** roll(s) · about **${left} min** left.` };
}

export function activeEventSummary(guildId) {
  const active = activeCustomEvent(guildId);
  if (active) {
    const def = eventDef(active.event_type);
    const left = Math.max(0, Math.ceil((Number(active.ends_at) - Date.now()) / 60_000));
    return {
      active: true,
      line: `**${def?.label ?? active.event_type}** is running · **${active.participants.length}** joined · about **${left} min** left.`,
    };
  }
  const booth = boothEventStatus(guildId);
  if (booth.active) return { active: true, line: booth.text };
  return { active: false, line: 'No event is running.' };
}

/** Ends running custom events that passed their end time. */
export async function tickCustomEvents({ client = null, now = Date.now() } = {}) {
  const rows = getDb()
    .prepare("SELECT * FROM custom_events WHERE status = 'running' AND ends_at IS NOT NULL AND ends_at <= ?")
    .all(now);
  let closed = 0;
  for (const row of rows) {
    const claimed = getDb()
      .prepare("UPDATE custom_events SET status = 'ended', ended_at = ? WHERE id = ? AND status = 'running'")
      .run(now, row.id);
    if (Number(claimed.changes ?? 0) === 0) continue;
    const def = eventDef(row.event_type);
    const channelId = row.channel_id ?? preferredChannelId(row.guild_id, getCustomEventConfig(row.guild_id, row.event_type));
    await sendChannel(client, channelId, {
      embeds: [
        buildEmbed({
          title: `${def?.emoji ?? '🏁'} ${def?.label ?? 'Event'} ended`,
          color: COLORS.neutral,
          description: `**${def?.label ?? 'Event'}** ran out of time. Open \`/events\` to start the next one.`,
          footer: 'AstroBot · custom event',
        }),
      ],
    });
    closed += 1;
  }
  return closed;
}

export function startCustomEventsLoop({ client = null, intervalMs = 30_000 } = {}) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await tickCustomEvents({ client });
    } catch (error) {
      log.warn(`Custom event tick failed: ${error.message}`);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  const first = setTimeout(tick, 10_000);
  first.unref?.();
  return () => {
    clearInterval(timer);
    clearTimeout(first);
  };
}
