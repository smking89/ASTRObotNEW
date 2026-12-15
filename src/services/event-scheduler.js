import { EVENT_OPTION_DEFAULTS } from '../config/event-schema.js';
import { createLogger } from '../core/logger.js';
import { runtime } from '../core/runtime.js';
import { getDb } from '../db/index.js';
import { fetchOnlinePlayers } from './link-service.js';
import {
  activeCustomEvent,
  customEventProblems,
  eventDef,
  getCustomEventConfig,
  isMajorEvent,
  normalizeEventConfig,
} from './custom-event-service.js';
import { LobbyManager, startConfiguredEvent } from './event-lobby-service.js';

const log = createLogger('event-scheduler');
const MINUTE_MS = 60_000;

/** Reads the live player count through RCON `playerlist`, with cached names as fallback. */
export async function queryOnlineCount({ guildId, rconManager = null, connection = null, onlineCount = null } = {}) {
  if (typeof onlineCount === 'function') return Math.max(0, Number(await onlineCount(guildId)) || 0);
  if (typeof onlineCount === 'number') return Math.max(0, Math.trunc(onlineCount));
  const manager = rconManager ?? runtime.rconManager;
  const conn = connection ?? manager?.connectionFor?.(guildId) ?? null;
  if (conn?.connected && typeof conn.request === 'function') {
    try {
      const players = await fetchOnlinePlayers(conn, 5000);
      return players.length;
    } catch (error) {
      log.debug(`playerlist query failed for ${guildId}: ${error.message}`);
    }
  }
  const names = manager?.onlinePlayers?.(guildId) ?? [];
  return new Set(names).size;
}

/** Evaluates the AND / OR condition gate for one config. */
export function evaluateTriggerGate({
  options,
  onlineCount,
  now,
}) {
  const configuredInterval = Math.max(0, Number(options.intervalMinutes ?? options.repeatMinutes) || 0);
  const minPlayers = Math.max(0, Number(options.minServerPlayers ?? options.minPlayers) || 0);
  const mode = String(options.triggerMode ?? 'AND').toUpperCase() === 'OR' ? 'OR' : 'AND';
  const hasAnyTrigger = configuredInterval > 0 || minPlayers > 0;
  if (!hasAnyTrigger) return { due: false, mode, reason: 'manual' };

  const lastRunAt = Number(options.lastAutoRunAt) || 0;
  const cancelRetry = Math.max(0, Number(options.lastRunCooldownMinutes) || 0);
  const lastRunWasCancelled = Boolean(options.lastRunWasCancelled);
  const minutesSinceLastRun = lastRunAt > 0 ? (now - lastRunAt) / MINUTE_MS : Number.POSITIVE_INFINITY;
  // A cancelled lobby uses the shorter cancel_retry_minutes cooldown.
  const intervalMinutes = lastRunWasCancelled ? cancelRetry : configuredInterval;
  const intervalElapsed =
    configuredInterval > 0
      ? intervalMinutes > 0
        ? minutesSinceLastRun >= intervalMinutes
        : true
      : false;
  const enoughPlayers = minPlayers > 0 ? onlineCount >= minPlayers : true;

  // OR mode also fires when the player threshold is met, guarded by the surge cooldown.
  const surgeCooldown = Math.max(
    0,
    Number(options.surgeCooldownMinutes ?? EVENT_OPTION_DEFAULTS.surgeCooldownMinutes) || 0,
    lastRunWasCancelled ? cancelRetry : 0,
  );
  const surgeBlocked = lastRunAt > 0 && minutesSinceLastRun < surgeCooldown;
  const playerSurge = minPlayers > 0 && enoughPlayers && !surgeBlocked;

  let due = false;
  if (configuredInterval > 0) {
    due = mode === 'OR' ? intervalElapsed || playerSurge : intervalElapsed && enoughPlayers;
  } else if (minPlayers > 0) {
    // Threshold-only setup: keep the old player cooldown, or the shorter retry after cancel.
    const thresholdCooldown = lastRunWasCancelled
      ? cancelRetry
      : Math.max(0, Number(options.playerCooldownMinutes) || 60);
    const thresholdElapsed = lastRunAt <= 0 || minutesSinceLastRun >= thresholdCooldown;
    due = enoughPlayers && (mode === 'OR' ? !surgeBlocked : thresholdElapsed);
  }

  return {
    due,
    mode,
    reason: due
      ? intervalElapsed && minPlayers > 0 && enoughPlayers
        ? 'interval+players'
        : intervalElapsed
          ? 'interval'
          : 'players'
      : 'waiting',
    intervalElapsed,
    enoughPlayers,
    minutesSinceLastRun,
    surgeBlocked,
    intervalMinutes,
  };
}

/**
 * 60-second scheduler. Each tick runs active maintenance, lobby timers and
 * condition-gated event starts. last_run_timestamp is only written when an
 * event starts or cancels, so an overdue event fires as soon as enough players
 * are online.
 */
export class EventScheduler {
  constructor({ client = null, rconManager = null, now = () => Date.now(), lobbyManager = null } = {}) {
    this.client = client;
    this.rconManager = rconManager;
    this.now = now;
    this.lobbyManager = lobbyManager ?? new LobbyManager({ client, rconManager, now });
    this.busy = false;
  }

  isMajorEventActive(guildId) {
    const active = activeCustomEvent(guildId);
    if (!active) return false;
    const config = getCustomEventConfig(guildId, active.event_type);
    return active.status === 'lobby_open' || isMajorEvent(active.event_type, config);
  }

  async tick({ client = this.client, rconManager = this.rconManager, onlineCount = null, now = this.now(), tickMaintenance = null } = {}) {
    if (this.busy) return { skipped: 'busy', started: [], cancelled: [], transitions: [] };
    this.busy = true;
    const manager = rconManager ?? runtime.rconManager;
    const started = [];
    const cancelled = [];
    let transitions = [];
    try {
      if (typeof tickMaintenance === 'function') {
        await tickMaintenance({ client, now, rconManager: manager, onlineCount });
      } else {
        const { tickCustomEvents } = await import('./custom-event-service.js');
        await tickCustomEvents({ client, now, rconManager: manager, onlineCount });
      }

      // Lobby timers belong to LobbyManager and run every tick.
      transitions = await this.lobbyManager.tick({ now, client, connection: null, rconManager: manager });
      for (const transition of transitions) {
        if (transition.outcome === 'started') started.push({ ...transition, source: 'lobby' });
        if (transition.outcome === 'cancelled') cancelled.push(transition);
      }

      const configs = getDb().prepare('SELECT * FROM custom_event_configs WHERE enabled = 1').all();
      const countCache = new Map();
      for (const row of configs) {
        const def = eventDef(row.event_type);
        if (!def || def.booth) continue;
        const guildId = String(row.guild_id);
        const config = normalizeEventConfig(row, row.event_type);
        const options = config.options ?? {};
        if (customEventProblems(row.event_type, config).length > 0) continue;

        const active = activeCustomEvent(guildId);
        if (active) {
          const activeConfig = getCustomEventConfig(guildId, active.event_type);
          const activeIsMajor = active.status === 'lobby_open' || isMajorEvent(active.event_type, activeConfig);
          const candidateIsMajor = isMajorEvent(row.event_type, config);
          // The concurrency lock blocks overlaps unless allow_concurrent is true,
          // and never lets a major arena event overlap another event.
          if (!options.allowConcurrent) continue;
          if (activeIsMajor || candidateIsMajor) continue;
        }

        if (!countCache.has(guildId)) {
          countCache.set(guildId, await queryOnlineCount({ guildId, rconManager: manager, onlineCount }));
        }
        const count = countCache.get(guildId);
        const gate = evaluateTriggerGate({ options, onlineCount: count, now });
        if (!gate.due) continue;

        // Lock check before starting another event.
        if (this.isMajorEventActive(guildId) && !options.allowConcurrent) continue;

        try {
          const result = await startConfiguredEvent({
            guildId,
            type: row.event_type,
            actorId: null,
            source: gate.reason === 'players' ? 'players' : 'schedule',
            client,
            rconManager: manager,
            now,
          });
          if (result?.lobby) {
            transitions.push({
              guildId,
              type: row.event_type,
              outcome: 'lobby_open',
              transition: 'IDLE -> LOBBY_OPEN',
              event: result.event,
              gate,
            });
            started.push({
              guildId,
              type: row.event_type,
              outcome: 'lobby_open',
              transition: 'IDLE -> LOBBY_OPEN',
              event: result.event,
              source: 'schedule',
              gate,
            });
          } else {
            started.push({
              guildId,
              type: row.event_type,
              outcome: 'started',
              transition: 'IDLE -> ACTIVE',
              event: result.event,
              source: 'schedule',
              gate,
            });
          }
          log.info(
            `Scheduler started ${def.label} in ${guildId} (${gate.mode}, ${gate.reason}, ${count} online).`,
          );
        } catch (error) {
          log.debug(`Scheduler skipped ${def.label} in ${guildId}: ${error.message}`);
        }
      }
      return { skipped: null, started, cancelled, transitions };
    } finally {
      this.busy = false;
    }
  }
}

/** Starts the 60-second background loop and returns its stop function. */
export function startEventSchedulerLoop({ client = null, rconManager = null, intervalMs = 60_000, now = () => Date.now() } = {}) {
  const scheduler = new EventScheduler({
    client,
    rconManager,
    now,
    lobbyManager: new LobbyManager({ client, rconManager, now }),
  });
  const tick = async () => {
    try {
      await scheduler.tick({ client, rconManager, now: now() });
    } catch (error) {
      log.warn(`Event scheduler tick failed: ${error.message}`);
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  const first = setTimeout(tick, 5_000);
  first.unref?.();
  return () => {
    clearInterval(timer);
    clearTimeout(first);
  };
}
