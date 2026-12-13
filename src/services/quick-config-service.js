import { DEFAULT_GUILD_SETTINGS } from '../config/defaults.js';
import { patchGuildSetting } from '../db/repositories/guilds.js';
import { getPath } from '../utils/object.js';
import { formatCoins } from '../utils/format.js';

/**
 * One-tap presets.
 *
 * A preset changes numbers only: wager range, jackpot and economy rates. It
 * never switches a feature on. An owner who closed the casino or turned off
 * bounties keeps that choice, and every press shows a preview first.
 */

const GAME_VALUES = {
  casual: { minWager: 1, maxWager: 2_500, seed: 1_000, min: 1_000, rake: 1, milestone: 5_000 },
  standard: { minWager: 10, maxWager: 25_000, seed: 2_500, min: 2_500, rake: 2, milestone: 10_000 },
  highroller: { minWager: 250, maxWager: 500_000, seed: 25_000, min: 25_000, rake: 4, milestone: 100_000 },
};

const gamePatch = (values) => ({
  'games.minWager': values.minWager,
  'games.maxWager': values.maxWager,
  'games.jackpot.seed': values.seed,
  'games.jackpot.min': values.min,
  'games.jackpot.rakePercent': values.rake,
  'games.jackpot.milestoneThreshold': values.milestone,
});

export const GAME_PRESETS = Object.freeze({
  casual: {
    label: 'Casual',
    description: 'Low wagers, soft jackpot. Good for a friendly server.',
    patch: gamePatch(GAME_VALUES.casual),
  },
  standard: {
    label: 'Standard',
    description: 'The default balance: mid wagers and a steady jackpot.',
    patch: gamePatch(GAME_VALUES.standard),
  },
  highroller: {
    label: 'High roller',
    description: 'Large wagers, larger jackpot, bigger rake.',
    patch: gamePatch(GAME_VALUES.highroller),
  },
});

const economyPatch = (deathPenaltyPercent, transferFeePercent, killReward, scientistReward, playtimeReward) => ({
  'economy.deathPenaltyPercent': deathPenaltyPercent,
  'economy.transferFeePercent': transferFeePercent,
  'economy.killRewardPlayer': killReward,
  'economy.killRewardScientist': scientistReward,
  'economy.playtimeReward': playtimeReward,
});

export const SERVER_PRESETS = Object.freeze({
  chill: {
    label: 'Chill PvE',
    description: 'Low stakes and a small death penalty. Feature switches stay as they are.',
    patch: { ...economyPatch(5, 0, 25, 10, 25), ...GAME_PRESETS.casual.patch },
  },
  balanced: {
    label: 'Balanced',
    description: 'Mid stakes and the default economy rates.',
    patch: { ...economyPatch(10, 0, 50, 15, 50), ...GAME_PRESETS.standard.patch },
  },
  competitive: {
    label: 'Competitive',
    description: 'Hard economy, high wagers, real loss on death.',
    patch: { ...economyPatch(25, 5, 100, 25, 100), ...GAME_PRESETS.highroller.patch },
  },
});

/** True when the path exists in the default settings tree. */
function isValidPath(path) {
  return getPath(DEFAULT_GUILD_SETTINGS, path) !== undefined;
}

/** Writes a patch, refusing any path that is not a real setting. */
export function applyPatch({ guildId, patch, actorId = null }) {
  const unknown = Object.keys(patch).filter((path) => !isValidPath(path));
  if (unknown.length > 0) throw new Error(`Unknown setting path: ${unknown.join(', ')}`);

  for (const [path, value] of Object.entries(patch)) {
    patchGuildSetting(guildId, path, value, { actorId });
  }
  return Object.keys(patch).length;
}

/** Rows for the confirmation screen: what changes, from what, to what. */
export function presetPreview({ settings, preset }) {
  const entry = SERVER_PRESETS[preset] ?? GAME_PRESETS[preset];
  if (!entry) throw new Error(`Unknown preset: ${preset}`);

  const rows = Object.entries(entry.patch).map(([path, next]) => ({
    path,
    from: getPath(settings, path),
    to: next,
  }));
  const changed = rows.filter((row) => String(row.from) !== String(row.to));
  return { label: entry.label, description: entry.description, rows, changed, total: rows.length };
}

export function applyPreset({ guildId, preset, actorId = null }) {
  const entry = SERVER_PRESETS[preset];
  if (!entry) throw new Error(`Unknown server preset: ${preset}`);
  return { label: entry.label, written: applyPatch({ guildId, patch: entry.patch, actorId }) };
}

export function applyGamePreset({ guildId, preset, actorId = null }) {
  const entry = GAME_PRESETS[preset];
  if (!entry) throw new Error(`Unknown game preset: ${preset}`);
  return { label: entry.label, written: applyPatch({ guildId, patch: entry.patch, actorId }) };
}

/** Short readable state for the panel. */
export function quickConfigSummary(settings) {
  const games = settings.games ?? {};
  const economy = settings.economy ?? {};
  const currency = economy.currency ?? 'coins';
  return {
    wagers: `${formatCoins(games.minWager ?? 0, currency)} – ${formatCoins(games.maxWager ?? 0, currency)}`,
    jackpot: `${formatCoins(games.jackpot?.seed ?? 0, currency)} seed · ${games.jackpot?.rakePercent ?? 0}% rake`,
    deathPenalty: `${economy.deathPenaltyPercent ?? 0}%`,
    transferFee: `${economy.transferFeePercent ?? 0}%`,
    flags: [
      ['Casino', games.enabled !== false],
      ['Shop', settings.shop?.enabled !== false],
      ['Daily streak', settings.streak?.enabled !== false],
      ['Bounties', settings.bounties?.enabled !== false],
      ['LFG', settings.lfg?.enabled !== false],
    ],
  };
}
