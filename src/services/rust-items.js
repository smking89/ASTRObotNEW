import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Rust Console Edition item catalog.
 *
 * The catalog is a 1,200+ item dump of the game's item definitions (display
 * name, shortname, ItemID, description, stack size and a rendered image). Shop
 * owners pick items by display name, so nobody ever has to remember a
 * shortname such as `rifle.ak`.
 */

const CATALOG_PATH = fileURLToPath(new URL('../data/rust-items.json', import.meta.url));

/** `inventory.giveto` is the Mod-tier command that hands an item to a player. */
export const DEFAULT_ITEM_COMMAND = 'inventory.giveto "{user}" "{shortname}" {quantity}';

let catalog = null;

function normalize(raw) {
  const name = String(raw.Name ?? '').trim();
  const shortname = String(raw['Short Name'] ?? '').trim();
  if (!name || !shortname) return null;

  const stackSize = Number.parseInt(String(raw['Default Stacksize'] ?? '1'), 10);
  const image = typeof raw.image === 'string' && raw.image.startsWith('http') ? raw.image : null;
  const category = String(raw.Category ?? '').trim() || 'Misc';

  return {
    name,
    shortname,
    itemId: raw.ItemID ? String(raw.ItemID) : null,
    description: String(raw['Item Description'] ?? '').trim() || null,
    stackSize: Number.isFinite(stackSize) && stackSize > 0 ? stackSize : 1,
    image,
    category,
    // Sync flags from the catalog, so panels can mark an entry.
    isNew: raw.new === true,
    isStale: raw.stale === true,
    categoryLower: category.toLowerCase(),
    nameLower: name.toLowerCase(),
    shortnameLower: shortname.toLowerCase(),
  };
}

function load() {
  if (catalog) return catalog;

  const parsed = JSON.parse(readFileSync(CATALOG_PATH, 'utf8'));
  catalog = (parsed.items ?? []).map(normalize).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  return catalog;
}

/** Every catalog entry, sorted by display name. */
export function allRustItems() {
  return load();
}

/** Category names in catalog order, each with its item count. */
export function rustItemCategories() {
  const counts = new Map();
  for (const item of load()) counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
  return [...counts.entries()]
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
}

export function getRustItem(identifier) {
  const key = String(identifier ?? '').trim().toLowerCase();
  if (!key) return null;

  return load().find((item) => item.shortnameLower === key || item.nameLower === key) ?? null;
}

function wordTokens(value) {
  return String(value ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Search score: exact names and word-start / exact-token matches rank above
 * loose substrings. A query of "ak" puts Assault Rifle (`rifle.ak`) and its
 * skins first, before Birthday Cake or Connected Speaker, whose letters only
 * contain "ak" inside a word.
 */
export function scoreRustItem(item, query) {
  if (!item) return 0;
  const needle = String(query ?? '').trim().toLowerCase();
  if (!needle) return 0;
  const name = String(item.name ?? item.nameLower ?? '').toLowerCase();
  const shortname = String(item.shortname ?? item.shortnameLower ?? '').toLowerCase();
  const category = String(item.category ?? item.categoryLower ?? '').toLowerCase();
  const nameTokens = wordTokens(name);
  const shortTokens = wordTokens(shortname);
  const queryTokens = wordTokens(needle);
  if (queryTokens.length === 0) return 0;

  if (name === needle || shortname === needle) return 1000;

  // Exact token in the display name, then exact token in the shortname.
  if (queryTokens.length === 1) {
    const token = queryTokens[0];
    if (nameTokens.includes(token)) return 940;
    if (shortTokens.includes(token)) {
      // Base item `rifle.ak` outranks longer skin shortnames (`rifle.ak.ice`).
      return 930 - Math.max(0, shortTokens.length - 2) * 4;
    }
  }

  // Word starts-with: every query word starts a matching name word.
  const allNameStarts = queryTokens.every((token) => nameTokens.some((word) => word.startsWith(token)));
  if (nameTokens.length > 0 && allNameStarts) {
    const extra = Math.max(0, nameTokens.length - queryTokens.length);
    const phraseBonus = name.startsWith(queryTokens[0]) ? 40 : 0;
    return 840 - extra * 12 + phraseBonus;
  }
  const allShortStarts = queryTokens.every((token) => shortTokens.some((word) => word.startsWith(token)));
  if (shortTokens.length > 0 && allShortStarts) {
    const extra = Math.max(0, shortTokens.length - queryTokens.length);
    return 800 - extra * 8;
  }

  // Whole phrase inside the name, preferably on a word boundary.
  if (name.includes(needle)) {
    if (name.startsWith(needle) || name.includes(` ${needle}`)) return 700;
    return 120;
  }
  if (shortname.includes(needle)) {
    if (shortname.startsWith(needle) || /[._\- ]/.test(shortname.charAt(shortname.indexOf(needle) - 1))) return 680;
    return 100;
  }
  if (category === needle) return 500;
  if (category.startsWith(needle)) return 420;
  return 0;
}

/**
 * Ranked search by display name and shortname, best matches first. Exact token
 * and word-start matches beat loose substrings, so "ak" finds Assault Rifle and
 * its skins before Birthday Cake or Connected Speaker.
 */
export function searchRustItems(query, { limit = 25 } = {}) {
  const needle = String(query ?? '').trim().toLowerCase();
  if (needle.length === 0) return [];

  const scored = [];
  for (const item of load()) {
    const score = scoreRustItem(item, needle);
    if (score > 0) scored.push({ item, score });
  }

  scored.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));
  return scored.slice(0, Math.max(1, limit)).map((entry) => entry.item);
}

function sanitizeGamertag(value) {
  return String(value ?? '')
    .replaceAll('"', '')
    .replaceAll(/[\r\n]/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim();
}

/**
 * Builds the RCON command that delivers a purchased item. Owners can override
 * the template in `/shop-panel` → Advanced, so other server forks (and the
 * `inventory.give` self-target variant) still work.
 */
export function buildItemCommand({ gamertag, shortname, quantity = 1, name = null, template = DEFAULT_ITEM_COMMAND }) {
  const amount = Math.max(1, Math.trunc(Number(quantity) || 1));
  const player = sanitizeGamertag(gamertag);
  if (!player) throw new Error('A linked gamertag is required to deliver items.');
  if (!shortname) throw new Error('An item shortname is required to deliver items.');

  return String(template ?? DEFAULT_ITEM_COMMAND)
    .replaceAll('{user}', player)
    .replaceAll('{player}', player)
    .replaceAll('{shortname}', String(shortname).replaceAll('"', ''))
    .replaceAll('{name}', String(name ?? shortname).replaceAll('"', ''))
    .replaceAll('{quantity}', String(amount))
    .trim();
}
