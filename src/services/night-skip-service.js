import { getGuildSettings } from '../db/repositories/guilds.js';
import { createLogger } from '../core/logger.js';
import { matchesAnyChatPhrase } from '../utils/chat-text.js';

const log = createLogger('night');

/** Night window on the server clock: 19:30 to 07:00. */
export const NIGHT_START = 19.5;
export const DAY_START = 7;
export const NIGHT_SKIP_PHRASES = Object.freeze(['Wait Here']);

/** True when a chat line is the night skip vote. */
export function isNightSkipVote(message) {
  return matchesAnyChatPhrase(message, NIGHT_SKIP_PHRASES);
}

/** After a skip, ignore the night reading for this long so one night pays once. */
const SKIP_COOLDOWN_MS = 10 * 60_000;

/** Reads the first number out of an `env.time` reply, or null. */
export function parseHour(reply) {
  const match = String(reply ?? '').match(/-?\d+(\.\d+)?/);
  if (!match) return null;
  const hour = Number.parseFloat(match[0]);
  return Number.isFinite(hour) && hour >= 0 && hour <= 24 ? hour : null;
}

export function isNightHour(hour) {
  return hour >= NIGHT_START || hour < DAY_START;
}

const clean = (value) => String(value ?? '').replace(/["\r\n]/g, '').replace(/\s+/g, ' ').trim();

/**
 * Skip night by Quick Chat vote.
 *
 * Every 15 s the service asks each server for `env.time`. When the clock enters
 * the night window it opens voting and says so in game. A player votes by
 * sending the "Wait Here" quick chat; each gamertag counts once. When the vote
 * count reaches the threshold the service sends `env.time <hour>` and says the
 * night was skipped.
 */
export function createNightSkipService({ rconManager, now = () => Date.now() }) {
  const state = new Map();

  const stateFor = (serverId) => {
    let entry = state.get(serverId);
    if (!entry) {
      entry = { night: false, votes: new Set(), hour: null };
      state.set(serverId, entry);
    }
    return entry;
  };

  /** Votes needed: the fixed minimum, or the percentage of online players, whichever is higher. */
  function requiredVotes(connection, config) {
    const minimum = Math.max(1, Math.trunc(Number(config.nightSkipVotes) || 3));
    const percent = Math.min(100, Math.max(0, Number(config.nightSkipPercent ?? 60)));
    const online = rconManager.onlineCount(connection.serverId) || 0;
    return Math.max(minimum, Math.ceil((online * percent) / 100));
  }

  async function say(connection, text) {
    await connection.send(`say ${clean(text)}`).catch((error) => log.warn(`say failed on ${connection.label}: ${error.message}`));
  }

  async function tick() {
    for (const connection of rconManager.connections.values()) {
      if (!connection.connected) continue;
      let config;
      try {
        config = getGuildSettings(connection.guildId).events ?? {};
      } catch (error) {
        log.warn(`night settings unreadable for ${connection.guildId}`, error);
        continue;
      }
      if (config.nightSkipEnabled !== true) continue;

      let reply;
      try {
        reply = await connection.request('env.time', 4000);
      } catch {
        continue; // A dropped reply is not a state change; the next tick retries.
      }
      const hour = parseHour(reply);
      if (hour == null) continue;

      const entry = stateFor(connection.serverId);
      entry.hour = hour;
      const night = isNightHour(hour);

      if (night && !entry.night) {
        entry.night = true;
        entry.votes.clear();
        // The clock can still read night for a few ticks after `env.time`; do
        // not open a second vote in the same night.
        if (now() - (entry.skippedAt ?? 0) < SKIP_COOLDOWN_MS) continue;
        const needed = requiredVotes(connection, config);
        log.info(`Night started on ${connection.label} at ${hour.toFixed(2)}. ${needed} vote(s) needed.`);
        await say(connection, `Night has fallen. Use Quick Chat "Wait Here" to vote to skip (${needed} needed).`);
      } else if (!night && entry.night) {
        entry.night = false;
        entry.votes.clear();
      }
    }
  }

  /** One Quick Chat vote. Returns the count, or null when voting is closed. */
  async function vote(connection, gamertag) {
    const name = clean(gamertag);
    if (!connection || !name) return null;

    const config = getGuildSettings(connection.guildId).events ?? {};
    if (config.nightSkipEnabled !== true) return null;

    const entry = stateFor(connection.serverId);
    if (!entry.night) return null;
    // One skip per night: the clock can still read night right after `env.time`.
    if (now() - (entry.skippedAt ?? 0) < SKIP_COOLDOWN_MS) return null;

    const key = name.toLowerCase();
    if (entry.votes.has(key)) return { votes: entry.votes.size, needed: requiredVotes(connection, config), duplicate: true };
    entry.votes.add(key);

    const needed = requiredVotes(connection, config);
    const votes = entry.votes.size;
    log.info(`Night vote from ${name} on ${connection.label} (${votes}/${needed}).`);
    await say(connection, `${name} voted to skip night (${votes}/${needed}).`);

    if (votes >= needed) {
      const target = Math.min(24, Math.max(0, Number(config.nightSkipHour ?? 9)));
      entry.votes.clear();
      entry.night = false;
      entry.skippedAt = Date.now();
      await connection.send(`env.time ${target}`).catch((error) => log.warn(`env.time failed on ${connection.label}`, error));
      await say(connection, `Vote passed. Skipping night to ${target}:00.`);
      log.info(`Night skipped on ${connection.label} by ${votes} vote(s).`);
    }

    return { votes, needed, duplicate: false };
  }

  return { tick, vote };
}
