import { DEFAULT_GUILD_SETTINGS } from '../config/defaults.js';
import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import { getPath } from '../utils/object.js';
import { formatCoins } from '../utils/format.js';
import { QUICK_TIERS, autoPrice, buildQuickSetupProducts, priceMultipliers } from './shop-quick-setup.js';
import { defaultStockValue } from './shop-stock.js';
import { getRustItem } from './rust-items.js';
import { MULTIPLAYER_GAME_IDS, PRIZE_POOL_GAME_IDS, SOLO_GAME_IDS } from './games/game-config.js';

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

/** Bet, coin and loot-table values used by the full one-tap setup. */
export const WAGER_PRESETS = Object.freeze({
  casual: {
    label: 'Casual',
    description: 'Small bets and soft rewards.',
    ...GAME_VALUES.casual,
    daily: 100,
    kill: 25,
    scientist: 10,
    playtime: 25,
    death: 5,
    transfer: 0,
  },
  standard: {
    label: 'Standard',
    description: 'Balanced bets and default rewards.',
    ...GAME_VALUES.standard,
    daily: 100,
    kill: 50,
    scientist: 15,
    playtime: 50,
    death: 10,
    transfer: 0,
  },
  highroller: {
    label: 'High roller',
    description: 'Large bets and larger rewards.',
    ...GAME_VALUES.highroller,
    daily: 250,
    kill: 100,
    scientist: 25,
    playtime: 100,
    death: 25,
    transfer: 5,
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

const fullSetupDrafts = new Map();
const draftKey = (guildId, userId) => `${guildId}:${userId}`;

function normalizeDraft(state = {}) {
  return {
    tier: state.tier in QUICK_TIERS ? state.tier : 'mid',
    wagerPreset: state.wagerPreset in WAGER_PRESETS ? state.wagerPreset : 'standard',
    includeKits: state.includeKits === true,
  };
}

/** Saved choices for the full quick setup panel. */
export function quickSetupDraft(guildId, userId) {
  const key = draftKey(guildId, userId);
  if (!fullSetupDrafts.has(key)) fullSetupDrafts.set(key, normalizeDraft());
  return { ...fullSetupDrafts.get(key) };
}

export function updateQuickSetupDraft(guildId, userId, patch = {}) {
  const current = quickSetupDraft(guildId, userId);
  const next = normalizeDraft({ ...current, ...patch });
  fullSetupDrafts.set(draftKey(guildId, userId), next);
  return { ...next };
}

export function resetQuickSetupDraft(guildId, userId) {
  fullSetupDrafts.delete(draftKey(guildId, userId));
}

function kitSlug(name) {
  const slug = String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
  return slug || 'kit';
}

function kitPrice(kit, tierMultiplier) {
  const explicit = Math.max(0, Number(kit?.price) || 0);
  if (explicit > 0) return Math.min(10_000_000, Math.trunc(explicit));

  let total = 0;
  for (const entry of Array.isArray(kit?.items) ? kit.items : []) {
    const item = getRustItem(entry.shortname);
    const amount = Math.max(1, Math.trunc(Number(entry.amount) || 1));
    const base = item ? autoPrice(item, item.category) : 5;
    total += Math.max(1, base) * amount;
  }
  return Math.min(10_000_000, Math.max(1, Math.round(Math.max(1, total) * tierMultiplier)));
}

function kitProducts(settings, state, tierMultiplier, defaultStock) {
  if (!state.includeKits) return [];
  const existing = settings.shop?.products ?? [];
  const usedIds = new Set(existing.map((product) => String(product.id ?? '')));
  const auction = Boolean(settings.shop?.auctionMode);
  const minBidPercent = Number(settings.shop?.minBidPercent) || 50;
  const products = [];

  for (const kit of settings.misc?.kits ?? []) {
    const name = String(kit?.name ?? '').trim();
    if (!name) continue;
    let id = `kit-${kitSlug(name)}`;
    let suffix = 2;
    while (usedIds.has(id)) id = `kit-${kitSlug(name)}-${suffix++}`;
    usedIds.add(id);

    const items = Array.isArray(kit.items) ? kit.items : [];
    const firstItem = items.length ? getRustItem(items[0].shortname) : null;
    const contents = items.slice(0, 8).map((entry) => `${entry.name ?? entry.shortname} x${entry.amount ?? 1}`).join(', ');
    const price = kitPrice(kit, tierMultiplier);

    products.push({
      id,
      kit: name,
      name: `${name} Kit`,
      quantity: 1,
      price,
      ...(auction
        ? { mode: 'auction', minBid: Math.max(1, Math.round((price * minBidPercent) / 100)) }
        : {}),
      category: 'Kits',
      description: contents ? `Kit contents: ${contents}`.slice(0, 200) : 'Server kit from the game.',
      image: firstItem?.image ?? null,
      stock: defaultStock,
      requiredRoleId: kit.roleId ?? null,
      coins: 0,
    });
  }
  return products;
}

/** Keeps the fields quick setup owns when a product is already in the shop. */
function repricedProduct(current, generated) {
  const next = { ...current, price: generated.price };
  if (generated.mode === 'auction') {
    next.mode = 'auction';
    next.minBid = generated.minBid;
  } else {
    delete next.mode;
    delete next.minBid;
  }
  return next;
}

/** Values the full quick setup will write. */
export function fullQuickSetupPreview({ settings, state = {} }) {
  const draft = normalizeDraft(state);
  const wager = WAGER_PRESETS[draft.wagerPreset];
  const multipliers = priceMultipliers(settings);
  const tierMultiplier = multipliers[draft.tier] ?? 1;
  const currency = settings.economy?.currency || 'coins';
  const defaultStock = defaultStockValue(settings);
  const existing = settings.shop?.products ?? [];
  const generated = buildQuickSetupProducts(
    {
      tier: draft.tier,
      currency,
      roleId: null,
      tier3: false,
      explosives: false,
      mode: settings.shop?.auctionMode ? 'auction' : 'buy',
      minBidPercent: Number(settings.shop?.minBidPercent) || 50,
    },
    multipliers,
    defaultStock,
  );
  const generatedKits = kitProducts(settings, draft, tierMultiplier, defaultStock);
  const prizes = [5, 10, 25].map((factor) => Math.max(1, wager.minWager * factor));

  // Re-running quick setup with another tier updates the prices it owns.
  const nextProducts = [...existing];
  const indexBy = (field) => {
    const map = new Map();
    existing.forEach((product, index) => {
      const value = String(product?.[field] ?? '').toLowerCase();
      if (value) map.set(value, index);
    });
    return map;
  };
  const itemIndexes = indexBy('shortname');
  const kitIndexes = indexBy('kit');
  let shopUpdated = 0;
  const mergeProduct = (index, product) => {
    const current = nextProducts[index];
    const next = repricedProduct(current, product);
    if (
      next.price !== current.price ||
      (next.mode ?? null) !== (current.mode ?? null) ||
      (next.minBid ?? null) !== (current.minBid ?? null)
    ) {
      nextProducts[index] = next;
      shopUpdated += 1;
    }
  };

  const newItems = [];
  for (const product of generated) {
    const index = itemIndexes.get(String(product.shortname).toLowerCase());
    if (index === undefined) {
      nextProducts.push(product);
      newItems.push(product);
    } else {
      mergeProduct(index, product);
    }
  }
  const newKits = [];
  for (const product of generatedKits) {
    const index = kitIndexes.get(String(product.kit).toLowerCase());
    if (index === undefined) {
      nextProducts.push(product);
      newKits.push(product);
    } else {
      mergeProduct(index, product);
    }
  }

  return {
    draft,
    wagerKey: draft.wagerPreset,
    wager,
    tier: draft.tier,
    tierLabel: QUICK_TIERS[draft.tier]?.label ?? 'Mid',
    wagerLabel: wager.label,
    minWager: wager.minWager,
    maxWager: wager.maxWager,
    prizes,
    currency,
    coinLine: `${currency} · daily ${wager.daily} · kill ${wager.kill} · playtime ${wager.playtime} · death penalty ${wager.death}%`,
    shopAdded: newItems.length,
    kitAdded: newKits.length,
    shopUpdated,
    productsToAdd: newItems.length + newKits.length,
    totalShop: nextProducts.length,
    registeredKits: settings.misc?.kits?.length ?? 0,
    includeKits: draft.includeKits,
    gamesCount: SOLO_GAME_IDS.length + MULTIPLAYER_GAME_IDS.length,
    lootGamesCount: PRIZE_POOL_GAME_IDS.length,
    newItems,
    newKits,
    products: nextProducts,
  };
}

/** Writes the full quick setup: shop, games, bets, coins, loot tables and optional kits. */
export function applyFullQuickSetup({ guildId, state = {}, actorId = null }) {
  const settings = getGuildSettings(guildId);
  const preview = fullQuickSetupPreview({ settings, state });
  const wager = preview.wager;
  const existing = settings.shop?.products ?? [];
  let next = settings;

  if (preview.shopAdded > 0 || preview.kitAdded > 0 || preview.shopUpdated > 0) {
    next = patchGuildSetting(guildId, 'shop.products', preview.products, { actorId }).settings;
  }
  next = patchGuildSetting(guildId, 'shop.enabled', true, { actorId }).settings;

  const currentGames = next.games ?? {};
  const prizePools = Object.fromEntries(
    PRIZE_POOL_GAME_IDS.map((id) => [id, { enabled: true, prizes: [...preview.prizes] }]),
  );
  const games = {
    ...currentGames,
    enabled: true,
    soloEnabled: true,
    multiplayerEnabled: true,
    minWager: wager.minWager,
    maxWager: wager.maxWager,
    jackpot: {
      ...(currentGames.jackpot ?? {}),
      seed: wager.seed,
      min: wager.min,
      rakePercent: wager.rake,
      milestoneThreshold: wager.milestone,
    },
    solo: Object.fromEntries(SOLO_GAME_IDS.map((id) => [id, true])),
    multiplayer: Object.fromEntries(MULTIPLAYER_GAME_IDS.map((id) => [id, true])),
    prizePools,
  };
  next = patchGuildSetting(guildId, 'games', games, { actorId }).settings;

  const economy = {
    ...next.economy,
    currency: next.economy?.currency || 'coins',
    dailyStreakBase: wager.daily,
    killRewardPlayer: wager.kill,
    killRewardScientist: wager.scientist,
    playtimeReward: wager.playtime,
    deathPenaltyPercent: wager.death,
    transferFeePercent: wager.transfer,
  };
  next = patchGuildSetting(guildId, 'economy', economy, { actorId }).settings;

  return {
    settings: next,
    tierLabel: preview.tierLabel,
    wagerLabel: preview.wagerLabel,
    minWager: preview.minWager,
    maxWager: preview.maxWager,
    prizes: preview.prizes,
    currency: economy.currency,
    shopAdded: preview.shopAdded,
    kitAdded: preview.kitAdded,
    shopUpdated: preview.shopUpdated,
    totalShop: preview.totalShop,
    includeKits: preview.includeKits,
  };
}
