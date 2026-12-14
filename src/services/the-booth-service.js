import path from 'node:path';
import { env } from '../config/env.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { createLogger } from '../core/logger.js';
import { runtime } from '../core/runtime.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { getLinkByGamertag } from '../db/repositories/links.js';
import { buildEmbed } from '../ui/embeds.js';
import { debit } from './economy-service.js';
import { provideKit } from './kit-service.js';
import { fetchOnlinePlayers } from './link-service.js';
import { createJsonStore } from './zones/zone-store.js';
import { queueZoneCommand, zoneReplyText } from './zones/zone-queue.js';

const log = createLogger('the-booth');

/**
 * The Booth: a game for the in-game booths. Players step into a colour booth
 * and the bot rolls a prize or a kill. Staff pick the booths, the loot kits,
 * the rules and the schedule.
 */

function theBoothFile() {
  if (process.env.THE_BOOTH_FILE) return path.resolve(process.env.THE_BOOTH_FILE);
  return path.join(path.dirname(path.resolve(env.databasePath)), 'the-booth.json');
}

const store = createJsonStore({ file: () => theBoothFile(), key: 'games', label: 'the-booth' });

export const THE_BOOTH_DEFAULTS = Object.freeze({
  enabled: false,
  booths: [],
  minPlayers: 2,
  roleId: null,
  fee: 0,
  killChance: 50,
  lootKits: [],
  scheduleMinutes: 0,
  roundMinutes: 10,
  channelId: null,
  killCommand: 'global.killplayer "{player}"',
  lootCommand: 'entity.deleteentity "loot bag"',
  lastRoundAt: 0,
});

const clampNumber = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.trunc(number))) : fallback;
};
const cleanList = (value) =>
  [...new Set((Array.isArray(value) ? value : []).map((entry) => String(entry ?? '').trim()).filter(Boolean))].slice(0, 25);

/** One stored row, cleaned. A missing row gives the defaults. */
export function normalizeTheBooth(row) {
  const source = row ?? {};
  return {
    name: 'the-booth',
    guildId: String(source.guildId ?? ''),
    enabled: source.enabled === true,
    booths: cleanList(source.booths),
    minPlayers: clampNumber(source.minPlayers, 1, 100, THE_BOOTH_DEFAULTS.minPlayers),
    roleId: source.roleId ? String(source.roleId) : null,
    fee: clampNumber(source.fee, 0, 1_000_000, 0),
    killChance: clampNumber(source.killChance, 0, 100, THE_BOOTH_DEFAULTS.killChance),
    lootKits: cleanList(source.lootKits),
    scheduleMinutes: clampNumber(source.scheduleMinutes, 0, 10_080, 0),
    roundMinutes: clampNumber(source.roundMinutes, 1, 240, THE_BOOTH_DEFAULTS.roundMinutes),
    channelId: source.channelId ? String(source.channelId) : null,
    killCommand: String(source.killCommand ?? THE_BOOTH_DEFAULTS.killCommand).slice(0, 200),
    lootCommand: String(source.lootCommand ?? THE_BOOTH_DEFAULTS.lootCommand).slice(0, 200),
    lastRoundAt: Number(source.lastRoundAt) || 0,
  };
}

export async function readTheBooth(guildId) {
  const state = await store.read();
  return normalizeTheBooth(state.games.find((row) => String(row.guildId) === String(guildId)));
}

// One writer at a time, so the schedule and a panel press cannot overwrite.
let writeChain = Promise.resolve();
export function saveTheBooth(guildId, patch) {
  const run = writeChain.then(async () => {
    const state = await store.read();
    const index = state.games.findIndex((row) => String(row.guildId) === String(guildId));
    const current = normalizeTheBooth(index >= 0 ? state.games[index] : { guildId });
    const next = normalizeTheBooth({ ...current, ...patch, guildId });
    if (index >= 0) state.games[index] = next;
    else state.games.push(next);
    await store.write(state);
    return next;
  });
  writeChain = run.catch(() => null);
  return run;
}

/** Why a round cannot start. Empty means ready. */
export function theBoothProblems(config) {
  const problems = [];
  if (!config || !Array.isArray(config.booths) || config.booths.length < 2) problems.push('Pick at least 2 colour booths.');
  if (!Array.isArray(config.lootKits) || config.lootKits.length === 0) problems.push('Pick at least 1 loot kit.');
  if (Number(config.roundMinutes) < 1) problems.push('A round needs at least 1 minute.');
  return problems;
}

/** 'kill' or 'kit' for one roll between 0 and 1. */
export function boothOutcome(roll, killChance) {
  const chance = Math.max(0, Math.min(100, Number(killChance) || 0));
  return Number(roll) * 100 < chance ? 'kill' : 'kit';
}

/** One kit name from the loot table, by a roll between 0 and 1. */
export function pickLootKit(kits, roll = Math.random()) {
  if (!Array.isArray(kits) || kits.length === 0) return null;
  const index = Math.min(kits.length - 1, Math.max(0, Math.floor(Number(roll) * kits.length)));
  return kits[index];
}

/** Role and fee check for one player. Returns an error word, or null. */
export function boothPlayBlocker({ config, member }) {
  if (config?.roleId && !member?.roles?.cache?.has(config.roleId)) return 'no-role';
  return null;
}

// One round at a time for each guild. A restart ends it: no half round remains.
const rounds = new Map();

export function activeTheBoothRound(guildId) {
  return rounds.get(String(guildId)) ?? null;
}

export function endTheBoothRound(guildId, now = Date.now()) {
  const round = rounds.get(String(guildId));
  if (!round) return null;
  round.endedAt = now;
  rounds.delete(String(guildId));
  return round;
}

async function postLine(guildId, channelId, content) {
  const channel = await runtime.client?.channels?.fetch?.(channelId).catch(() => null);
  if (!channel?.isTextBased?.()) return false;
  await channel.send({ content, allowedMentions: { parse: [] } }).catch(() => null);
  return channel ? true : false;
}

export async function startTheBoothRound({ guildId, connection, scheduled = false, now = Date.now() }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const config = await readTheBooth(guildId);
  const problems = theBoothProblems(config);
  if (problems.length > 0) throw new ValidationError(problems[0]);
  if (rounds.has(String(guildId))) throw new ValidationError('A round is already running.');

  const players = await fetchOnlinePlayers(connection).catch(() => []);
  if (players.length < config.minPlayers) {
    throw new ValidationError(`**${config.minPlayers}** players must be online. There are **${players.length}**.`);
  }

  const round = {
    guildId: String(guildId),
    startedAt: now,
    endsAt: now + config.roundMinutes * 60_000,
    booths: new Set(config.booths.map((name) => name.toLowerCase())),
    played: new Set(),
    outcomes: [],
    config,
  };
  rounds.set(String(guildId), round);

  await postLine(
    guildId,
    config.channelId,
    `🎪 **The Booth** is open for **${config.roundMinutes} min**. Step into ${config.booths
      .map((name) => `**${name}**`)
      .join(', ')}. One roll each: a loot kit, or death.${scheduled ? '' : ''}`,
  );
  log.info(`The Booth round started in ${guildId} with ${players.length} players online.`);
  return round;
}

/**
 * One entry into a colour booth. Returns { played, action, detail, reason }.
 * A player rolls once per round; later steps into a booth do nothing.
 */
export async function enterTheBooth({ guildId, connection, boothName, gamertag, now = Date.now(), random = Math.random }) {
  const round = activeTheBoothRound(guildId);
  if (!round) return { played: false, reason: 'no-round' };
  if (now >= round.endsAt) return { played: false, reason: 'round-ended' };
  if (!round.booths.has(String(boothName).toLowerCase())) return { played: false, reason: 'other-booth' };

  const key = String(gamertag ?? '').toLowerCase();
  if (!key) return { played: false, reason: 'no-player' };
  if (round.played.has(key)) return { played: false, reason: 'already-played' };

  const config = round.config;
  const link = getLinkByGamertag(guildId, gamertag);

  if (config.roleId) {
    const member = link
      ? await runtime.client?.guilds?.cache?.get(String(guildId))?.members?.fetch(link.user_id).catch(() => null)
      : null;
    const blocker = boothPlayBlocker({ config, member });
    if (blocker) {
      round.played.add(key);
      round.outcomes.push({ gamertag, action: 'no-role', detail: null, at: now });
      await postLine(guildId, config.channelId, `🚫 **${gamertag}** needs the game role to play.`);
      return { played: true, action: 'no-role', reason: 'no-role' };
    }
  }

  if (config.fee > 0) {
    if (!link) {
      round.played.add(key);
      round.outcomes.push({ gamertag, action: 'no-link', detail: null, at: now });
      return { played: true, action: 'no-link', reason: 'no-link' };
    }
    try {
      debit({ guildId, userId: link.user_id, amount: config.fee, kind: 'the_booth_entry' });
    } catch (error) {
      round.played.add(key);
      round.outcomes.push({ gamertag, action: 'no-coins', detail: error.message, at: now });
      await postLine(guildId, config.channelId, `💰 **${gamertag}** did not have the entry fee.`);
      return { played: true, action: 'no-coins', reason: 'fee' };
    }
  }

  round.played.add(key);
  const action = boothOutcome(random(), config.killChance);

  if (action === 'kill') {
    const command = String(config.killCommand || THE_BOOTH_DEFAULTS.killCommand).replaceAll('{player}', gamertag);
    let reply;
    try {
      reply = zoneReplyText(await queueZoneCommand(guildId, connection, command));
    } catch (error) {
      reply = error.message;
    }
    // Drop the bag right after the death, so the gear cannot be picked up.
    if (config.lootCommand) {
      const lootCommand = String(config.lootCommand).replaceAll('{player}', gamertag);
      await queueZoneCommand(guildId, connection, lootCommand).catch((error) => log.warn(`Loot cleanup failed: ${error.message}`));
    }
    round.outcomes.push({ gamertag, action: 'killed', detail: reply.slice(0, 200), at: now });
    await postLine(guildId, config.channelId, `💀 **${gamertag}** stepped into the booth and died. The loot is gone.`);
    log.info(`The Booth: ${gamertag} killed (${reply.slice(0, 120)}).`);
    return { played: true, action: 'killed', detail: reply };
  }

  const kitName = pickLootKit(config.lootKits, random());
  const kit = (getGuildSettings(guildId).misc.kits ?? []).find(
    (entry) => String(entry.name).toLowerCase() === String(kitName).toLowerCase(),
  );
  if (!kit) {
    round.outcomes.push({ gamertag, action: 'kit-missing', detail: kitName, at: now });
    await postLine(guildId, config.channelId, `⚠️ **${gamertag}** won **${kitName}**, but that kit is not registered.`);
    return { played: true, action: 'kit-missing', detail: kitName };
  }
  if (!link) {
    round.outcomes.push({ gamertag, action: 'no-link', detail: kitName, at: now });
    await postLine(guildId, config.channelId, `🔗 **${gamertag}** won **${kit.name}**, but must link on Discord to get it.`);
    return { played: true, action: 'no-link', detail: kit.name };
  }

  const result = await provideKit({ guildId, userId: link.user_id, kit: { ...kit, price: 0 }, gamertag, connection }).catch(
    (error) => ({ refused: true, error: error.message }),
  );
  const delivered = Boolean(result?.delivered || result?.queued);
  round.outcomes.push({ gamertag, action: delivered ? 'kit' : 'kit-refused', detail: kit.name, at: now });
  await postLine(
    guildId,
    config.channelId,
    delivered
      ? `🎁 **${gamertag}** won **${kit.name}** from The Booth.`
      : `⚠️ **${gamertag}** won **${kit.name}**, but the kit could not be delivered.`,
  );
  return { played: true, action: delivered ? 'kit' : 'kit-refused', detail: kit.name };
}

/** Ends a round that ran out of time and posts the result count. */
export async function closeDueTheBoothRounds(now = Date.now()) {
  for (const [guildId, round] of [...rounds.entries()]) {
    if (now < round.endsAt) continue;
    const finished = endTheBoothRound(guildId, now);
    const kills = finished.outcomes.filter((entry) => entry.action === 'killed').length;
    const kits = finished.outcomes.filter((entry) => entry.action === 'kit').length;
    await postLine(
      guildId,
      finished.config.channelId,
      `🎪 **The Booth** is closed. ${finished.outcomes.length} roll(s): ${kits} kit(s), ${kills} kill(s).`,
    );
  }
}

/**
 * Starts a scheduled round when it is due and enough players are online.
 * Silent when a guild is not due, has no round to end, or the check fails.
 */
export async function runTheBoothSchedule({ rconManager, now = Date.now() } = {}) {
  await closeDueTheBoothRounds(now);
  const state = await store.read();
  for (const raw of state.games) {
    const config = normalizeTheBooth(raw);
    if (!config.enabled || config.scheduleMinutes <= 0) continue;
    if (rounds.has(String(config.guildId))) continue;
    if (now - Number(config.lastRoundAt ?? 0) < config.scheduleMinutes * 60_000) continue;
    const connection = rconManager?.connectionFor?.(config.guildId);
    if (!connection?.connected) continue;
    try {
      await startTheBoothRound({ guildId: config.guildId, connection, scheduled: true, now });
      await saveTheBooth(config.guildId, { lastRoundAt: now });
    } catch (error) {
      log.debug(`The Booth did not start in ${config.guildId}: ${error.message}`);
    }
  }
}

export function startTheBoothLoop({ rconManager = null, client = null, intervalMs = 20_000 } = {}) {
  if (!rconManager) return () => {};
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runTheBoothSchedule({ rconManager });
    } catch (error) {
      log.warn(`The Booth tick failed: ${error.message}`);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  const first = setTimeout(tick, 8_000);
  first.unref?.();
  log.info(`The Booth schedule checked every ${Math.round(intervalMs / 1000)}s.`);
  return () => clearInterval(timer);
}

/** A short text for the panel: the round state or the last result. */
export function theBoothRoundText(round) {
  if (!round) return 'No round is running.';
  const left = Math.max(0, Math.ceil((round.endsAt - Date.now()) / 60_000));
  return `Round running: **${round.outcomes.length}** roll(s), about **${left} min** left.`;
}
