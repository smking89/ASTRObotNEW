import { createLogger } from '../../core/logger.js';

const log = createLogger('zone-queue');

/**
 * One rate-limited queue per guild for `zones.*` commands.
 *
 * A 6-character sign is roughly 70 dots and each dot needs four commands. The
 * console drops the WebRCON socket when commands arrive too fast, so every
 * custom zone command goes through this queue at 6 commands per second by
 * default (the safe range documented for Console RCON is 5-8/s).
 */

export const DEFAULT_ZONE_RATE = 6;

const queues = new Map();

export class ZoneCommandQueue {
  constructor({ ratePerSecond = DEFAULT_ZONE_RATE, now = () => Date.now(), sleep = null } = {}) {
    this.ratePerSecond = Math.max(1, Math.min(8, Number(ratePerSecond) || DEFAULT_ZONE_RATE));
    this.spacingMs = Math.ceil(1000 / this.ratePerSecond);
    this.items = [];
    this.running = false;
    this.stopped = false;
    this.now = now;
    this.sleep = sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  get pending() {
    return this.items.length;
  }

  /**
   * Queues one command. Resolves after `connection.send` returns, so the caller
   * knows the console accepted it before saving state that depends on it.
   */
  push(connection, command) {
    if (this.stopped) return Promise.reject(new Error('Zone command queue is stopped.'));
    return new Promise((resolve, reject) => {
      this.items.push({ connection, command, resolve, reject });
      this.#pump();
    });
  }

  async #pump() {
    if (this.running) return;
    this.running = true;

    try {
      while (this.items.length > 0 && !this.stopped) {
        const item = this.items.shift();
        const startedAt = this.now();

        try {
          if (!item.connection) throw new Error('No WebRCON connection for this server.');
          if (item.connection.connected === false) {
            throw new Error('WebRCON is not connected. The zone will be retried after the next sign sweep.');
          }
          // `request` waits for the console reply, so a rejected zone (for
          // example a radius of 1 or less) is reported instead of silently lost.
          let reply = null;
          if (typeof item.connection.request === 'function') {
            reply = await item.connection.request(item.command, 6000);
          } else if (typeof item.connection.send === 'function') {
            await item.connection.send(item.command);
          } else {
            throw new Error('No WebRCON connection for this server.');
          }
          item.resolve({ command: item.command, reply: String(reply ?? '') });
        } catch (error) {
          log.warn(`Zone command failed: ${commandLabel(item.command)} (${error.message})`);
          item.reject(error);
        }

        if (this.items.length > 0) {
          const elapsed = this.now() - startedAt;
          const wait = Math.max(0, this.spacingMs - elapsed);
          if (wait > 0) await this.sleep(wait);
        }
      }
    } finally {
      this.running = false;
    }
  }

  /** Rejects queued work and stops accepting new commands (bot shutdown). */
  stop(reason = 'Bot is shutting down.') {
    this.stopped = true;
    for (const item of this.items.splice(0)) item.reject(new Error(reason));
  }
}

function commandLabel(command) {
  return String(command ?? '').split(/\s+/).slice(0, 2).join(' ');
}

export function zoneQueueFor(guildId) {
  const key = String(guildId ?? 'global');
  if (!queues.has(key)) queues.set(key, new ZoneCommandQueue());
  return queues.get(key);
}

/**
 * Console text from a queued command. The queue resolves `{ command, reply }`,
 * so a plain `String()` would print `[object Object]`.
 */
export function zoneReplyText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object') return String(value.reply ?? value.message ?? '');
  return String(value);
}

/** Queues a command for the one connected server of a guild. */
export function queueZoneCommand(guildId, connection, command) {
  return zoneQueueFor(guildId).push(connection, command);
}

/** Sends a whole batch in order and returns the failed commands instead of throwing. */
export async function queueZoneCommands(guildId, connection, commands) {
  const failures = [];
  for (const command of commands) {
    try {
      await queueZoneCommand(guildId, connection, command);
    } catch (error) {
      failures.push({ command, error: error.message });
    }
  }
  return failures;
}

export function stopZoneQueues() {
  for (const queue of queues.values()) queue.stop();
  queues.clear();
}
