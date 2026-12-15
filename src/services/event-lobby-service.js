import { COLORS } from '../config/constants.js';
import { EVENT_OPTION_DEFAULTS } from '../config/event-schema.js';
import { ValidationError } from '../core/errors.js';
import { createLogger } from '../core/logger.js';
import { runtime } from '../core/runtime.js';
import { getDb } from '../db/index.js';
import { buildEmbed } from '../ui/embeds.js';
import { formatCoins } from '../utils/format.js';
import { uniqueId } from '../utils/random.js';
import { sendGameSay } from './action-engine.js';
import {
  activeCustomEvent,
  customEventParticipants,
  customEventProblems,
  eventDef,
  eventMessageValues,
  getCustomEvent,
  getCustomEventConfig,
  listEventSignups,
  postEventCard,
  preferredChannelId,
  renderEventText,
  saveCustomEventConfig,
  sendChannel,
  startCustomEvent,
} from './custom-event-service.js';

const log = createLogger('event-lobby');

export const LOBBY_STATES = Object.freeze({
  IDLE: 'IDLE',
  LOBBY_OPEN: 'LOBBY_OPEN',
  ACTIVE: 'ACTIVE',
  COOLDOWN: 'COOLDOWN',
});

function parseState(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function hydrateLobby(row) {
  if (!row) return null;
  return {
    ...row,
    prize: Number(row.prize) || 0,
    state: parseState(row.state_json),
    participants: customEventParticipants(row.id),
  };
}

/**
 * Two-stage lobby state machine: IDLE -> LOBBY_OPEN -> ACTIVE -> COOLDOWN.
 *
 * Stage 1 opens a timed lobby, accepts Quick Chat and Discord button joins,
 * and posts a live counter card. Stage 2 either starts the event early at max
 * participants, starts it at expiry with enough players, or cancels it and
 * applies the shorter cancel_retry_minutes cooldown.
 */
export class LobbyManager {
  constructor({ client = null, rconManager = null, now = () => Date.now() } = {}) {
    this.client = client;
    this.rconManager = rconManager;
    this.now = now;
  }

  connectionFor(guildId, connection = null, rconManager = null) {
    return (
      connection ??
      rconManager?.connectionFor?.(guildId) ??
      this.rconManager?.connectionFor?.(guildId) ??
      runtime.rconManager?.connectionFor?.(guildId) ??
      null
    );
  }

  /** Derived state for one guild, persisted through custom_events and cooldowns. */
  stateFor(guildId, now = this.now()) {
    const rows = getDb()
      .prepare("SELECT status FROM custom_events WHERE guild_id = ? AND status IN ('running', 'lobby_open')")
      .all(String(guildId));
    if (rows.some((row) => row.status === 'lobby_open')) return LOBBY_STATES.LOBBY_OPEN;
    if (rows.some((row) => row.status === 'running')) return LOBBY_STATES.ACTIVE;
    const configs = getDb()
      .prepare('SELECT event_type, options FROM custom_event_configs WHERE guild_id = ? AND enabled = 1')
      .all(String(guildId));
    for (const row of configs) {
      const config = getCustomEventConfig(guildId, row.event_type);
      const options = config.options ?? {};
      const last = Number(options.lastAutoRunAt) || 0;
      if (last <= 0) continue;
      const cooldownMinutes = Math.max(
        Number(options.lastRunCooldownMinutes) || 0,
        Number(options.intervalMinutes ?? options.repeatMinutes) || 0,
      );
      if (cooldownMinutes > 0 && now < last + cooldownMinutes * 60_000) return LOBBY_STATES.COOLDOWN;
    }
    return LOBBY_STATES.IDLE;
  }

  /** Opens Stage 1 (LOBBY_OPEN) for one event type. */
  async openLobby({
    guildId,
    type,
    actorId = null,
    source = 'manual',
    client = this.client,
    connection = null,
    rconManager = this.rconManager,
    now = this.now(),
  } = {}) {
    const def = eventDef(type);
    if (!def) throw new ValidationError('Unknown event type.');
    if (def.booth) throw new ValidationError('The Booth uses its own round flow.');
    const config = getCustomEventConfig(guildId, type);
    if (!config.enabled) throw new ValidationError(`${def.label} is turned off on this server.`);
    const problems = customEventProblems(type, config);
    if (problems.length > 0) throw new ValidationError(problems[0]);

    const running = activeCustomEvent(guildId);
    if (running) {
      const runningDef = eventDef(running.event_type);
      const text = running.status === 'lobby_open' ? 'already has an open lobby' : 'is already running';
      throw new ValidationError(`**${runningDef?.label ?? 'An event'}** ${text}. End it before you start another event.`);
    }

    const conn = this.connectionFor(guildId, connection, rconManager);
    if (!conn?.connected) throw new ValidationError('The Rust server is not connected right now.');

    const options = config.options ?? {};
    const min = Math.max(1, Number(options.minParticipants) || 1);
    const max = Math.max(0, Number(options.maxParticipants ?? options.maxPlayers) || 0);
    if (max > 0 && max < min) {
      throw new ValidationError('max_participants must be 0 (unlimited) or at least min_participants.');
    }
    const seconds = Math.max(5, Number(options.lobbyDurationSeconds) || 120);
    const id = uniqueId('cevent');
    const channelId = preferredChannelId(guildId, config);
    const endsAt = Number(now) + seconds * 1000;
    const state = {
      startedAt: Number(now),
      source,
      stage: 'LOBBY_OPEN',
      lobbyOpenedAt: Number(now),
      lobbyEndsAt: endsAt,
      lobbyDurationSeconds: seconds,
      minParticipants: min,
      maxParticipants: max,
      cancelRetryMinutes: Number(options.cancelRetryMinutes) || 0,
    };

    const db = getDb();
    db.prepare(
      `INSERT INTO custom_events
        (id, guild_id, event_type, status, channel_id, prize, duration_minutes, started_at, started_by, ends_at, created_at, state_json)
       VALUES (?, ?, ?, 'lobby_open', ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      String(guildId),
      String(type),
      channelId,
      config.prize,
      config.durationMinutes,
      Number(now),
      actorId,
      endsAt,
      Number(now),
      JSON.stringify(state),
    );

    // Carry signups made before the lobby opened into the participant roster.
    for (const signup of listEventSignups(guildId, type)) {
      db.prepare(
        'INSERT OR IGNORE INTO custom_event_participants (event_id, user_id, joined_at) VALUES (?, ?, ?)',
      ).run(id, String(signup.user_id), Number(signup.joined_at) || Number(now));
    }
    db.prepare('DELETE FROM custom_event_signups WHERE guild_id = ? AND event_type = ?').run(
      String(guildId),
      String(type),
    );

    // Opening a lobby counts as the event run starting, so the scheduler rests.
    saveCustomEventConfig(guildId, type, {
      options: {
        lastAutoRunAt: Number(now),
        lastRunCooldownMinutes: Number(options.intervalMinutes ?? options.repeatMinutes) || 0,
        lastRunWasCancelled: false,
      },
    });

    const lobby = hydrateLobby(getCustomEvent(id));
    const count = lobby.participants.length;
    const values = eventMessageValues({
      def,
      config,
      event: lobby,
      count,
      extra: {
        event: def.label,
        max: max > 0 ? max : '∞',
        min,
        seconds,
        joinTrigger: options.quickChatJoin ?? EVENT_OPTION_DEFAULTS.quickChatJoin,
        prize: formatCoins(lobby.prize),
      },
    });
    const openTemplate =
      options.lobbyOpenMessage ??
      '{event} lobby is open! Join with Quick Chat: {joinTrigger} or Discord. {count}/{max} joined — min {min} needed. {seconds}s left.';
    sendGameSay(conn, renderEventText(openTemplate, values));
    await postEventCard({ client, guildId, eventId: id, def, event: lobby, config });
    log.info(`Lobby opened for ${def.label} in ${guildId} (${seconds}s, min ${min}, max ${max || '∞'}).`);
    return { lobby: true, stage: LOBBY_STATES.LOBBY_OPEN, state: LOBBY_STATES.LOBBY_OPEN, event: lobby, config, values };
  }

  /** Starts Stage 2 when the roster is already full (early start). */
  async maybeActivateEarly({ guildId, eventId, client = this.client, connection = null, rconManager = this.rconManager, now = this.now() } = {}) {
    const row = getCustomEvent(eventId);
    if (!row || row.status !== 'lobby_open' || String(row.guild_id) !== String(guildId)) return null;
    const config = getCustomEventConfig(guildId, row.event_type);
    const max = Math.max(0, Number(config.options?.maxParticipants ?? config.options?.maxPlayers) || 0);
    const participants = customEventParticipants(row.id);
    if (max > 0 && participants.length >= max) {
      return this.activateRow(row, { client, connection, rconManager, now, reason: 'max_participants' });
    }
    return null;
  }

  /** Cancels an open lobby (admin stop or low sign-ups). */
  async cancelLobby({
    guildId,
    actorId = null,
    client = this.client,
    connection = null,
    rconManager = this.rconManager,
    now = this.now(),
    reason = 'admin',
  } = {}) {
    const row = getDb()
      .prepare("SELECT * FROM custom_events WHERE guild_id = ? AND status = 'lobby_open' ORDER BY started_at DESC LIMIT 1")
      .get(String(guildId));
    if (!row) return null;
    return this.cancelRow(row, { actorId, client, connection, rconManager, now, reason });
  }

  async activateRow(row, { client = this.client, connection = null, rconManager = this.rconManager, now = this.now(), reason = 'timer' } = {}) {
    const freshRow = getCustomEvent(row.id);
    if (!freshRow || freshRow.status !== 'lobby_open') return null;
    const guildId = String(freshRow.guild_id);
    const type = freshRow.event_type;
    const def = eventDef(type);
    const config = getCustomEventConfig(guildId, type);
    const participants = customEventParticipants(freshRow.id);
    const min = Math.max(1, Number(config.options?.minParticipants) || 1);
    const max = Math.max(0, Number(config.options?.maxParticipants ?? config.options?.maxPlayers) || 0);
    if (participants.length < min) {
      return this.cancelRow(freshRow, { client, connection, rconManager, now, reason: 'not_enough_players' });
    }

    const db = getDb();
    const nextState = {
      ...freshRow.state,
      stage: LOBBY_STATES.ACTIVE,
      lobbyOutcome: 'started',
      lobbyActivatedAt: Number(now),
      lobbyActivationReason: reason,
      lockedRoster: true,
    };
    db.prepare("UPDATE custom_events SET status = 'ended', ended_at = ?, state_json = ? WHERE id = ? AND status = 'lobby_open'").run(
      Number(now),
      JSON.stringify(nextState),
      freshRow.id,
    );
    for (const participant of participants) {
      db.prepare(
        'INSERT OR IGNORE INTO custom_event_signups (guild_id, event_type, user_id, joined_at) VALUES (?, ?, ?, ?)',
      ).run(guildId, type, String(participant.user_id), Number(participant.joined_at) || Number(now));
    }

    try {
      const started = await startCustomEvent({
        guildId,
        type,
        actorId: freshRow.started_by ?? null,
        now,
        connection: this.connectionFor(guildId, connection, rconManager),
        client,
        rconManager,
        source: freshRow.state?.source ?? 'lobby',
      });
      saveCustomEventConfig(guildId, type, {
        options: {
          lastAutoRunAt: Number(now),
          lastRunCooldownMinutes: Number(config.options?.intervalMinutes ?? config.options?.repeatMinutes) || 0,
          lastRunWasCancelled: false,
        },
      });
      await postEventCard({ client, guildId, eventId: freshRow.id, def, config });
      log.info(
        `Lobby for ${def.label} in ${guildId} started with ${participants.length} player(s) (${reason}, max ${max || '∞'}).`,
      );
      return {
        outcome: 'started',
        transition: 'LOBBY_OPEN -> ACTIVE',
        reason,
        lobbyEventId: freshRow.id,
        event: started.event,
        lobbyEvent: hydrateLobby(getCustomEvent(freshRow.id)),
      };
    } catch (error) {
      log.warn(`Lobby start failed for ${def.label} in ${guildId}: ${error.message}`);
      const failedState = {
        ...nextState,
        lobbyOutcome: 'cancelled',
        cancelReason: 'start_failed',
        startError: error.message,
      };
      db.prepare("UPDATE custom_events SET status = 'cancelled', state_json = ? WHERE id = ?").run(
        JSON.stringify(failedState),
        freshRow.id,
      );
      db.prepare('DELETE FROM custom_event_participants WHERE event_id = ?').run(freshRow.id);
      db.prepare('DELETE FROM custom_event_signups WHERE guild_id = ? AND event_type = ?').run(guildId, type);
      saveCustomEventConfig(guildId, type, {
        options: {
          lastAutoRunAt: Number(now),
          lastRunCooldownMinutes: Number(config.options?.cancelRetryMinutes) || 0,
          lastRunWasCancelled: true,
        },
      });
      const message = renderEventText(
        config.options?.lobbyCancelMessage ?? EVENT_OPTION_DEFAULTS.lobbyCancelMessage,
        { event: def?.label ?? 'Event', count: participants.length, min },
      );
      sendGameSay(this.connectionFor(guildId, connection, rconManager), message);
      await sendChannel(client, preferredChannelId(guildId, config), {
        embeds: [
          buildEmbed({
            title: `${def?.emoji ?? '🏁'} ${def?.label ?? 'Event'} cancelled`,
            color: COLORS.danger,
            description: message,
            footer: 'AstroBot · custom event',
          }),
        ],
      }).catch(() => null);
      await postEventCard({ client, guildId, eventId: freshRow.id, def, config });
      return { outcome: 'cancelled', transition: 'LOBBY_OPEN -> COOLDOWN', reason: 'start_failed', error: error.message };
    }
  }

  async cancelRow(row, { actorId = null, client = this.client, connection = null, rconManager = this.rconManager, now = this.now(), reason = 'admin' } = {}) {
    const freshRow = getCustomEvent(row.id);
    if (!freshRow || freshRow.status !== 'lobby_open') return null;
    const guildId = String(freshRow.guild_id);
    const type = freshRow.event_type;
    const def = eventDef(type);
    const config = getCustomEventConfig(guildId, type);
    const participants = customEventParticipants(freshRow.id);
    const count = participants.length;
    const min = Math.max(1, Number(config.options?.minParticipants) || 1);
    const retryMinutes = Number(config.options?.cancelRetryMinutes) || 0;
    const nextState = {
      ...freshRow.state,
      stage: LOBBY_STATES.COOLDOWN,
      lobbyOutcome: 'cancelled',
      cancelledAt: Number(now),
      cancelReason: reason,
      cancelledBy: actorId,
      finalCount: count,
      minParticipants: min,
    };
    const db = getDb();
    const changed = db
      .prepare("UPDATE custom_events SET status = 'cancelled', ended_at = ?, state_json = ? WHERE id = ? AND status = 'lobby_open'")
      .run(Number(now), JSON.stringify(nextState), freshRow.id);
    if (Number(changed.changes ?? 0) === 0) return null;

    db.prepare('DELETE FROM custom_event_participants WHERE event_id = ?').run(freshRow.id);
    db.prepare('DELETE FROM custom_event_signups WHERE guild_id = ? AND event_type = ?').run(guildId, type);
    saveCustomEventConfig(guildId, type, {
      options: {
        lastAutoRunAt: Number(now),
        lastRunCooldownMinutes: retryMinutes,
        lastRunWasCancelled: true,
      },
    });

    const message = renderEventText(
      config.options?.lobbyCancelMessage ?? EVENT_OPTION_DEFAULTS.lobbyCancelMessage,
      { event: def?.label ?? 'Event', count, min, max: Number(config.options?.maxParticipants) || '∞' },
    );
    const conn = this.connectionFor(guildId, connection, rconManager);
    if (conn) sendGameSay(conn, message);
    const channelId = freshRow.channel_id ?? preferredChannelId(guildId, config);
    await sendChannel(client, channelId, {
      embeds: [
        buildEmbed({
          title: `${def?.emoji ?? '🏁'} ${def?.label ?? 'Event'} cancelled`,
          color: COLORS.danger,
          description: `${message}${retryMinutes > 0 ? `\nNext automatic try: in **${retryMinutes} min**.` : ''}`,
          footer: 'AstroBot · custom event',
        }),
      ],
    }).catch(() => null);
    await postEventCard({ client, guildId, eventId: freshRow.id, def, config });
    log.info(`Lobby for ${def?.label ?? type} in ${guildId} cancelled (${reason}, ${count}/${min}); retry in ${retryMinutes} min.`);
    const cancelledRow = hydrateLobby(getCustomEvent(freshRow.id));
    return {
      outcome: 'cancelled',
      transition: 'LOBBY_OPEN -> COOLDOWN',
      state: LOBBY_STATES.COOLDOWN,
      reason,
      count,
      min,
      retryMinutes,
      message,
      lobbyEventId: freshRow.id,
      event: cancelledRow,
    };
  }

  /** Checks each open lobby for early full start, timer start or low-player cancel. */
  async tick({ now = this.now(), client = this.client, connection = null, rconManager = this.rconManager } = {}) {
    const transitions = [];
    const rows = getDb().prepare("SELECT * FROM custom_events WHERE status = 'lobby_open' ORDER BY started_at ASC").all();
    for (const row of rows) {
      const config = getCustomEventConfig(row.guild_id, row.event_type);
      const options = config.options ?? {};
      const participants = customEventParticipants(row.id);
      const min = Math.max(1, Number(options.minParticipants) || 1);
      const max = Math.max(0, Number(options.maxParticipants ?? options.maxPlayers) || 0);
      const deadline = Number(row.state_json ? parseState(row.state_json).lobbyEndsAt : row.ends_at) || Number(row.ends_at);
      if (max > 0 && participants.length >= max) {
        const result = await this.activateRow(row, { client, connection, rconManager, now, reason: 'max_participants' });
        if (result) transitions.push({ guildId: row.guild_id, type: row.event_type, ...result });
        continue;
      }
      if (now < deadline) continue;
      if (participants.length >= min) {
        const result = await this.activateRow(row, { client, connection, rconManager, now, reason: 'lobby_timer' });
        if (result) transitions.push({ guildId: row.guild_id, type: row.event_type, ...result });
      } else {
        const result = await this.cancelRow(row, { client, connection, rconManager, now, reason: 'not_enough_players' });
        if (result) transitions.push({ guildId: row.guild_id, type: row.event_type, ...result });
      }
    }
    return transitions;
  }
}

const defaultManager = new LobbyManager();

export function getLobbyManager() {
  return defaultManager;
}

export function lobbyStateFor(guildId, now = Date.now()) {
  return defaultManager.stateFor(guildId, now);
}

export async function maybeStartLobbyEarly(args = {}) {
  return defaultManager.maybeActivateEarly(args);
}

export async function openEventLobby(args = {}) {
  return defaultManager.openLobby(args);
}

export async function cancelEventLobby(args = {}) {
  return defaultManager.cancelLobby(args);
}

export async function tickEventLobbies(args = {}) {
  return defaultManager.tick(args);
}

/** Manual/admin wrapper: opens a lobby when requires_lobby is true, else starts at once. */
export async function startConfiguredEvent({
  guildId,
  type,
  actorId = null,
  source = 'manual',
  client = null,
  connection = null,
  rconManager = null,
  now = Date.now(),
} = {}) {
  const def = eventDef(type);
  if (!def) throw new ValidationError('Unknown event type.');
  if (def.booth) {
    return startCustomEvent({ guildId, type, actorId, source, client, connection, rconManager, now });
  }
  const config = getCustomEventConfig(guildId, type);
  if (config.options?.requiresLobby) {
    return openEventLobby({ guildId, type, actorId, source: source ?? 'manual', client, connection, rconManager, now });
  }
  const result = await startCustomEvent({ guildId, type, actorId, source, client, connection, rconManager, now });
  saveCustomEventConfig(guildId, type, {
    options: {
      lastAutoRunAt: now,
      lastRunCooldownMinutes: Number(config.options?.intervalMinutes ?? config.options?.repeatMinutes) || 0,
      lastRunWasCancelled: false,
    },
  });
  return { ...result, lobby: false };
}
