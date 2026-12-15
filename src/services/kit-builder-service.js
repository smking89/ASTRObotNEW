import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import {
  getKitBuilderDraftRow,
  getKitBuilderThemeRow,
  saveKitBuilderDraftRow,
  saveKitBuilderThemeRow,
} from '../db/repositories/kit-builder.js';
import { allRustItems, scoreRustItem } from './rust-items.js';
import {
  normalizeTheme,
  renderKitCard,
  saveKitBrandingAsset,
  removeKitBrandingAsset,
  kitBrandingFile,
  setPendingKitUpload,
  peekPendingKitUpload,
  takePendingKitUpload,
  themeFromPreset,
  normalizeHexColor,
  defaultKitTheme,
  KIT_CARD_THEMES,
  QUICK_FRAME_COLORS,
  QUICK_SLOT_COLORS,
  WONKINESS_OPTIONS,
  WATERMARK_POSITIONS,
} from './kit-card-renderer.js';
import {
  DEFAULT_KIT_COMMAND,
  EMOTE_BIND_ACCESS,
  kitEmoteLabel,
  parseKitList,
} from './kit-service.js';
import { publishKitListing, marketCurrency } from './marketplace-service.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';

/** Visual Kit Builder state, catalog helpers, RCON deploy and bind/publish glue. */

export const KIT_CARD_THEME_PRESETS = KIT_CARD_THEMES;
export const KIT_FRAME_COLORS = QUICK_FRAME_COLORS;
export const KIT_SLOT_COLORS = QUICK_SLOT_COLORS;
export { WONKINESS_OPTIONS, WATERMARK_POSITIONS };

export const CONTAINER_CAPS = Object.freeze({ wear: 7, belt: 6, main: 24 });
export const CONTAINER_LABELS = Object.freeze({
  wear: 'Gear (Wear)',
  belt: 'Belt (Hotbar)',
  main: 'Inventory (Main)',
});
export const CONTAINER_ICONS = Object.freeze({ wear: 'team', belt: 'card', main: 'kit' });
export const CONTAINER_SHORT_LABELS = Object.freeze({ wear: 'Gear', belt: 'Belt', main: 'Inventory' });

/** The 15 existing Shop categories, in the Kit Builder menu order. */
export const KIT_BUILDER_CATEGORIES = Object.freeze([
  'Ammo',
  'Attachments',
  'Deployables',
  'Misc',
  'Weapons',
  'Tools',
  'Food',
  'Medical',
  'Resources',
  'Clothing',
  'Building',
  'Armor',
  'Vehicles',
  'Components',
  'Explosives',
]);

export const DEFAULT_KIT_STATE = Object.freeze({
  kitName: 'New Kit',
  activeContainer: 'belt',
  items: [],
});

export const DEFAULT_KIT_UI = Object.freeze({
  category: 'Weapons',
  query: '',
  page: 0,
  view: 'loadout',
});

export function sanitizeKitName(value) {
  return String(value ?? '')
    .replaceAll('"', '')
    .replaceAll(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

function normalizeKitItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const shortname = String(raw.shortname ?? '')
    .replaceAll('"', '')
    .trim()
    .slice(0, 80);
  if (!shortname) return null;
  const container = ['wear', 'belt', 'main'].includes(raw.container) ? raw.container : 'main';
  const amount = Math.max(1, Math.min(1_000_000, Math.trunc(Number(raw.amount) || 1)));
  const skin = Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(Number(raw.skin) || 0)));
  const name = String(raw.name ?? shortname).trim().slice(0, 100) || shortname;
  const iconUrl = typeof raw.iconUrl === 'string' && raw.iconUrl.trim() ? raw.iconUrl.trim() : null;
  return { container, shortname, name, amount, skin, iconUrl };
}

export function normalizeKitState(raw = {}) {
  const items = Array.isArray(raw.items) ? raw.items.map(normalizeKitItem).filter(Boolean) : [];
  // Keep each container within its slot cap even if an old draft was edited.
  const perContainer = { wear: 0, belt: 0, main: 0 };
  const capped = [];
  for (const item of items) {
    if (perContainer[item.container] >= CONTAINER_CAPS[item.container]) continue;
    perContainer[item.container] += 1;
    capped.push(item);
  }
  return {
    kitName: sanitizeKitName(raw.kitName) || DEFAULT_KIT_STATE.kitName,
    activeContainer: ['wear', 'belt', 'main'].includes(raw.activeContainer)
      ? raw.activeContainer
      : DEFAULT_KIT_STATE.activeContainer,
    items: capped,
  };
}

export function normalizeKitUi(raw = {}) {
  const category = KIT_BUILDER_CATEGORIES.includes(raw.category) ? raw.category : DEFAULT_KIT_UI.category;
  return {
    category,
    query: String(raw.query ?? '').trim().slice(0, 100),
    page: Math.max(0, Math.trunc(Number(raw.page) || 0)),
    view: raw.view === 'studio' ? 'studio' : 'loadout',
  };
}

export function normalizeDraftPayload(raw = {}) {
  const stateSource = raw?.state && typeof raw.state === 'object' ? raw.state : raw;
  return {
    state: normalizeKitState(stateSource),
    ui: normalizeKitUi(raw?.ui),
    theme: normalizeTheme(raw?.theme),
  };
}

export function getGuildKitTheme(guildId) {
  const row = getKitBuilderThemeRow(guildId);
  if (!row) return defaultKitTheme();
  try {
    return normalizeTheme(JSON.parse(row.theme));
  } catch {
    return defaultKitTheme();
  }
}

export function saveGuildKitTheme(guildId, theme, actorId = null) {
  const normalized = normalizeTheme(theme);
  saveKitBuilderThemeRow({ guildId, theme: normalized, actorId });
  return normalized;
}

export function loadKitDraft(guildId, userId) {
  const row = getKitBuilderDraftRow(guildId, userId);
  if (!row) {
    const draft = normalizeDraftPayload({
      state: { ...DEFAULT_KIT_STATE },
      ui: { ...DEFAULT_KIT_UI },
      theme: getGuildKitTheme(guildId),
    });
    saveKitBuilderDraftRow({ guildId, userId, payload: draft });
    return draft;
  }
  try {
    return normalizeDraftPayload(JSON.parse(row.payload));
  } catch {
    const draft = normalizeDraftPayload({
      state: { ...DEFAULT_KIT_STATE },
      ui: { ...DEFAULT_KIT_UI },
      theme: getGuildKitTheme(guildId),
    });
    saveKitBuilderDraftRow({ guildId, userId, payload: draft });
    return draft;
  }
}

export function saveKitDraftPayload(guildId, userId, payload) {
  const draft = normalizeDraftPayload(payload);
  saveKitBuilderDraftRow({ guildId, userId, payload: draft });
  return draft;
}

// ---------------------------------------------------------------------------
// Catalog (Shop products merged with the full 1,200+ Rust item catalog)
// ---------------------------------------------------------------------------

export function getKitCatalog(guildId) {
  const settings = getGuildSettings(guildId);
  const products = Array.isArray(settings.shop?.products) ? settings.shop.products : [];
  const overrides = new Map();
  for (const product of products) {
    const shortname = String(product.shortname ?? '').toLowerCase();
    if (shortname) overrides.set(shortname, product);
    else if (product.id) overrides.set(String(product.id).toLowerCase(), product);
  }

  const known = new Set();
  const catalog = allRustItems().map((item) => {
    known.add(item.shortnameLower);
    const product = overrides.get(item.shortnameLower);
    if (!product) return item;
    const category = KIT_BUILDER_CATEGORIES.includes(product.category) ? product.category : item.category;
    return {
      ...item,
      name: String(product.name ?? item.name),
      image: product.image ?? item.image,
      category,
      categoryLower: category.toLowerCase(),
      stackSize: Number(product.stackSize) || item.stackSize,
    };
  });

  // Keep custom shop products whose shortname is not in the bundled dump.
  for (const [key, product] of overrides) {
    if (known.has(key)) continue;
    const shortname = String(product.shortname ?? product.id ?? key);
    if (!shortname) continue;
    const category = KIT_BUILDER_CATEGORIES.includes(product.category) ? product.category : 'Misc';
    const name = String(product.name ?? shortname);
    catalog.push({
      name,
      shortname,
      itemId: product.itemId ? String(product.itemId) : null,
      description: product.description ?? null,
      stackSize: Number(product.stackSize) || 1,
      image: product.image ?? null,
      category,
      isNew: false,
      isStale: false,
      categoryLower: category.toLowerCase(),
      nameLower: name.toLowerCase(),
      shortnameLower: shortname.toLowerCase(),
    });
  }
  return catalog;
}

export function categoryKitItems(guildId, category) {
  return getKitCatalog(guildId)
    .filter((item) => item.category === category)
    .sort((left, right) => left.name.localeCompare(right.name));
}

export function searchKitCatalog(guildId, query, { limit = 200 } = {}) {
  const needle = String(query ?? '').trim().toLowerCase();
  if (!needle) return [];
  const scored = [];
  for (const item of getKitCatalog(guildId)) {
    const score = scoreRustItem(item, needle);
    if (score > 0) scored.push({ item, score });
  }
  scored.sort((left, right) => right.score - left.score || left.item.name.localeCompare(right.item.name));
  return scored.slice(0, Math.max(1, limit)).map((entry) => entry.item);
}

export function findKitCatalogItem(guildId, shortname) {
  const key = String(shortname ?? '').trim().toLowerCase();
  if (!key) return null;
  return getKitCatalog(guildId).find((item) => item.shortnameLower === key || String(item.shortname).toLowerCase() === key) ?? null;
}

/** Smart default stack sizes for a newly picked item. */
export function defaultStackForItem(item) {
  if (!item) return 1;
  const shortname = String(item.shortname ?? '').toLowerCase();
  const name = String(item.name ?? '').toLowerCase();
  const category = String(item.category ?? '');
  if (category === 'Weapons' || category === 'Armor' || category === 'Tools') return 1;
  if (shortname.startsWith('ammo.rifle') || shortname.startsWith('ammo.pistol')) return 128;
  if (shortname.startsWith('ammo.shotgun')) return 64;
  if (category === 'Medical' && (shortname.includes('syringe') || name.includes('syringe'))) return 3;
  if (category === 'Resources') return 1000;
  return 1;
}

export function kitItemFromCatalog(container, item, amount = null) {
  const stack = amount === null || amount === undefined ? defaultStackForItem(item) : amount;
  return normalizeKitItem({
    container,
    shortname: item.shortname,
    name: item.name,
    amount: stack,
    skin: 0,
    iconUrl: item.image ?? item.iconUrl ?? null,
  });
}

export function containerCounts(items = []) {
  const counts = { wear: 0, belt: 0, main: 0 };
  for (const item of items ?? []) {
    if (item?.container in counts) counts[item.container] += 1;
  }
  return counts;
}

/** Appends one item to the draft's active container, respecting the slot cap. */
export function appendKitItem(draft, item) {
  const state = draft.state;
  const container = state.activeContainer;
  const counts = containerCounts(state.items);
  const cap = CONTAINER_CAPS[container];
  if (counts[container] >= cap) {
    return {
      added: false,
      full: true,
      container,
      message: `**${CONTAINER_LABELS[container]}** is full (${counts[container]}/${cap}). Switch **Target Container** in Row 1 to add this item.`,
    };
  }
  const kitItem = kitItemFromCatalog(container, item);
  state.items.push(kitItem);
  return { added: true, full: false, item: kitItem };
}

export function undoLastKitItem(draft) {
  const removed = draft.state.items.pop() ?? null;
  return removed;
}

export function clearKitItems(draft) {
  const count = draft.state.items.length;
  draft.state.items = [];
  return count;
}

// ---------------------------------------------------------------------------
// Registered kits, console commands and WebRCON deployment
// ---------------------------------------------------------------------------

function containerConsoleName(container) {
  if (container === 'wear') return 'Wear';
  if (container === 'belt') return 'Belt';
  return 'Main';
}

/** Raw Rust Console Kit Manager commands for this kit. */
export function buildKitConsoleCommands(state) {
  const clean = normalizeKitState(state);
  const name = clean.kitName.replaceAll('"', '').trim() || 'Kit';
  const lines = [`kit delete "${name}"`];
  for (const item of clean.items) {
    const shortname = String(item.shortname).replaceAll('"', '').trim();
    lines.push(`kit add "${name}" "${shortname}" "${item.amount}" "1" "${containerConsoleName(item.container)}"`);
  }
  return lines;
}

export function upsertBuiltKit({ guildId, state, theme, actorId = null, patch = {} }) {
  const clean = normalizeKitState(state);
  const kits = getGuildSettings(guildId).misc.kits ?? [];
  const index = kits.findIndex((kit) => String(kit.name).toLowerCase() === clean.kitName.toLowerCase());
  const existing = index >= 0 ? kits[index] : null;
  const entry = {
    ...(existing ?? {}),
    name: clean.kitName,
    price: existing?.price ?? 0,
    rconCommand: existing?.rconCommand || DEFAULT_KIT_COMMAND,
    roleId: existing?.roleId ?? null,
    items: clean.items,
    cardTheme: normalizeTheme(theme),
    source: 'kit-builder',
    updatedAt: Date.now(),
    ...patch,
  };
  const next = index >= 0 ? kits.map((kit, position) => (position === index ? entry : kit)) : [...kits, entry];
  patchGuildSetting(guildId, 'misc.kits', next, { actorId });
  return entry;
}

export async function deployKitToServer({ guildId, state, theme, actorId = null, connection = null, serverLabel = null }) {
  const clean = normalizeKitState(state);
  if (clean.items.length === 0) {
    throw new ValidationError('Add at least one item before saving this kit to the server.');
  }
  const target = connection ?? runtime.rconManager?.connectionFor(guildId) ?? null;
  if (!target || target.connected === false) {
    throw new ValidationError('The Rust server is not connected right now. Reconnect it, then press **Add to Server** again.');
  }

  const send = async (command, timeout = 8000) => {
    if (typeof target.request === 'function') return target.request(command, timeout);
    if (typeof target.send === 'function') {
      await target.send(command);
      return '';
    }
    throw new Error('The RCON connection cannot send commands.');
  };

  const commands = buildKitConsoleCommands(clean);
  let lastReply = '';
  for (const [index, command] of commands.entries()) {
    let reply = '';
    try {
      reply = await send(command);
    } catch (error) {
      if (index === 0) {
        // Deleting an unknown kit is harmless; continue and let kit add prove the link.
        lastReply = '';
        continue;
      }
      throw new ValidationError(`The server did not accept the kit command: ${String(error?.message ?? error).slice(0, 180)}`);
    }
    lastReply = String(reply ?? '');
    if (index > 0 && lastReply.trim()) {
      const failed = /cannot|failed|not found|does not exist|already exist|error|invalid|unknown/i.test(lastReply);
      if (failed) {
        throw new ValidationError(`The server refused the kit: ${lastReply.slice(0, 180)}`);
      }
    }
  }

  let confirmed = false;
  try {
    const listed = await send('kit list');
    if (listed) {
      confirmed = parseKitList(listed).some((name) => name.toLowerCase() === clean.kitName.toLowerCase());
    }
  } catch {
    confirmed = false;
  }

  const entry = upsertBuiltKit({
    guildId,
    state: clean,
    theme,
    actorId,
    patch: {
      deployedAt: Date.now(),
      deployedServer: serverLabel || target.label || null,
    },
  });
  return { kit: entry, commands, confirmed, reply: lastReply };
}

// ---------------------------------------------------------------------------
// Emote binds and Marketplace publishing
// ---------------------------------------------------------------------------

export async function resolveGuildRole(guild, input, fallbackId = null) {
  const raw = String(input ?? '').trim();
  if (!raw) {
    if (!fallbackId) return null;
    return guild?.roles?.cache?.get?.(String(fallbackId)) ?? null;
  }
  const mention = raw.match(/^<@&(\d+)>$/);
  const needle = mention ? mention[1] : raw;
  const lookup = (roles) =>
    roles.find((role) => String(role.id) === needle) ||
    roles.find((role) => String(role.name).toLowerCase() === raw.toLowerCase()) ||
    null;
  let role = lookup([...(guild?.roles?.cache?.values?.() ?? [])]);
  if (!role && typeof guild?.roles?.fetch === 'function') {
    const fetched = await guild.roles.fetch().catch(() => null);
    if (fetched) role = lookup([...fetched.values()]);
  }
  return role;
}

export function saveKitEmoteBind({ guildId, state, theme, actorId = null, bind }) {
  const clean = normalizeKitState(state);
  if (clean.items.length === 0) {
    throw new ValidationError('Add at least one item before creating a bind.');
  }
  const emoteLabel = kitEmoteLabel(bind?.emote);
  if (!emoteLabel) throw new ValidationError('Choose one of the emotes: Wave, Point, Thumbs Up or Clap.');
  const access = EMOTE_BIND_ACCESS.some((entry) => entry.id === bind?.access) ? bind.access : 'everyone';
  const cooldownMinutes = Math.max(0, Math.min(10_080, Math.trunc(Number(bind?.cooldownMinutes) || 0)));
  const roleId = access === 'role' || access === 'role_or_vip' ? bind?.roleId ?? null : null;
  if ((access === 'role' || access === 'role_or_vip') && !roleId) {
    throw new ValidationError('Choose a Discord role for this bind, or pick Everyone or VIP only.');
  }
  const emoteBind = {
    emote: bind.emote,
    emoteLabel,
    combo: String(bind.combo ?? '').trim().slice(0, 80) || null,
    cooldownMinutes,
    access,
    roleId,
    updatedAt: Date.now(),
  };
  return upsertBuiltKit({
    guildId,
    state: clean,
    theme,
    actorId,
    patch: {
      bind: emoteLabel,
      cooldownMinutes,
      roleId,
      emoteBind,
    },
  });
}

export function publishBuiltKit({
  guildId,
  sellerId,
  state,
  theme,
  price,
  description = '',
  stock = 1,
  deliveryLockMinutes = null,
  actorId = null,
}) {
  const clean = normalizeKitState(state);
  if (clean.items.length === 0) {
    throw new ValidationError('Add at least one item before publishing to the Marketplace.');
  }
  const entry = upsertBuiltKit({ guildId, state: clean, theme, actorId });
  const result = publishKitListing({
    guildId,
    sellerId,
    kitName: clean.kitName,
    price,
    description,
    stock,
    deliveryLockMinutes,
    metadata: {
      kitState: clean,
      cardTheme: normalizeTheme(theme),
      kitDescription: String(description ?? '').trim().slice(0, 200),
    },
  });
  const settings = getGuildSettings(guildId);
  return { ...result, kit: entry, currency: marketCurrency(settings) };
}

/** Renders the card for a draft with the guild's current branding files. */
export async function renderDraftCard({ guildId, state, theme, serverName = 'Rust Server', invite = null }) {
  return renderKitCard({
    guildId,
    state: normalizeKitState(state),
    theme: normalizeTheme(theme),
    serverName,
    invite,
  });
}

export {
  normalizeTheme,
  themeFromPreset,
  normalizeHexColor,
  saveKitBrandingAsset,
  removeKitBrandingAsset,
  kitBrandingFile,
  setPendingKitUpload,
  peekPendingKitUpload,
  takePendingKitUpload,
};
