/**
 * Rust Console Edition weapon catalogue resolver.
 *
 * Data comes from `src/data/rce-weapons.json`, built from the CorrosionHour
 * item list referenced by the Rust Console Edition community-server docs.
 * The parser never contains weapon names or aliases; extend the JSON catalogue
 * to add a new verified weapon, item ID or alias.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CATALOGUE_PATH = fileURLToPath(new URL('../../data/rce-weapons.json', import.meta.url));
let cached = null;

function normalizeWeaponKey(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\.(?:item|entity|world)$/i, '')
    .trim()
    .toLowerCase()
    .replace(/[._-]+/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactWeaponKey(value) {
  return normalizeWeaponKey(value).replace(/[^a-z0-9]+/g, '');
}

function loadCatalogue() {
  if (cached) return cached;
  const parsed = JSON.parse(readFileSync(CATALOGUE_PATH, 'utf8'));
  const entries = Array.isArray(parsed.weapons) ? parsed.weapons : [];
  const byId = new Map();
  const byShortname = new Map();
  const byText = new Map();
  const byCompact = new Map();

  const addText = (key, entry, method) => {
    if (key && !byText.has(key)) byText.set(key, { entry, method });
  };
  const addCompact = (key, entry, method) => {
    if (key && !byCompact.has(key)) byCompact.set(key, { entry, method });
  };

  for (const entry of entries) {
    const shortname = String(entry.shortname ?? '').trim();
    const displayName = String(entry.display_name ?? '').trim();
    if (!shortname || !displayName) continue;

    const normalizedShort = shortname.toLowerCase();
    byShortname.set(normalizedShort, entry);
    if (entry.item_id != null && entry.item_id !== '') {
      byId.set(String(entry.item_id), entry);
      const numeric = Number(entry.item_id);
      if (Number.isFinite(numeric)) byId.set(String(numeric), entry);
    }
    addText(normalizeWeaponKey(shortname), entry, 'shortname');
    addText(normalizeWeaponKey(displayName), entry, 'display_name');
    addCompact(compactWeaponKey(displayName), entry, 'display_name');
    for (const alias of Array.isArray(entry.aliases) ? entry.aliases : []) {
      addText(normalizeWeaponKey(alias), entry, 'alias');
      addCompact(compactWeaponKey(alias), entry, 'alias');
    }
  }

  cached = {
    meta: parsed._meta ?? {},
    entries,
    byId,
    byShortname,
    byText,
    byCompact,
  };
  return cached;
}

/** Number of catalogue entries (weapons, skins, explosives, turrets, ammo). */
export function rceWeaponCount() {
  return loadCatalogue().entries.length;
}

export function rceWeaponCatalogueMeta() {
  return loadCatalogue().meta;
}

export function allRceWeapons() {
  return loadCatalogue().entries;
}

function resolvedEntry(entry, raw, method, matchedValue = null) {
  const itemId = entry.item_id == null || entry.item_id === '' ? null : Number(entry.item_id);
  return {
    raw,
    raw_identifier: raw,
    normalized_identifier: normalizeWeaponKey(raw),
    item_id: Number.isFinite(itemId) ? itemId : entry.item_id ?? null,
    shortname: entry.shortname,
    display_name: entry.display_name,
    community_name: entry.display_name,
    category: entry.category ?? null,
    entry_type: entry.entry_type ?? null,
    image: entry.image ?? null,
    platform: entry.platform ?? (entry.console_status === 'confirmed' ? 'rust_console' : 'shared_reference'),
    verification: entry.console_status === 'confirmed' ? 'catalogue' : 'reference_catalogue',
    resolution_status: 'resolved',
    resolution: 'resolved',
    resolved: true,
    resolution_method: method,
    matched_value: matchedValue,
    resolution_reason: null,
    console_status: entry.console_status ?? 'corrosionhour_reference',
    console_evidence: entry.console_evidence ?? null,
    source: entry.source_url ?? null,
    aliases: Array.isArray(entry.aliases) ? entry.aliases : [],
  };
}

function unresolved(raw, reason, normalizedKey, attempted = null) {
  const catalogue = loadCatalogue();
  return {
    raw,
    raw_identifier: raw,
    normalized_identifier: normalizedKey,
    item_id: null,
    shortname: null,
    display_name: null,
    community_name: null,
    category: null,
    entry_type: null,
    image: null,
    platform: 'rust_console',
    verification: 'unmatched',
    resolution_status: 'unresolved',
    resolution: 'unresolved',
    resolved: false,
    resolution_method: null,
    matched_value: null,
    resolution_reason: reason,
    lookup: {
      attempted: attempted ?? ['item_id', 'shortname', 'display_name', 'alias'],
      normalized_key: normalizedKey,
      catalogue_entries: catalogue.entries.length,
      catalogue_source: catalogue.meta.source ?? 'https://www.corrosionhour.com/rust-item-list/',
    },
    source: catalogue.meta.source ?? 'https://www.corrosionhour.com/rust-item-list/',
  };
}

/**
 * Resolves a weapon identifier from RCE console output.
 *
 * Accepted: numeric item id (including negative ids), shortname, display name,
 * known alias or normalized identifier. Returns null only for an empty token or
 * an explicit "unknown"/"none" sentinel. A non-empty unmatched token returns a
 * structured unresolved result that keeps the raw identifier.
 */
export function resolveWeapon(raw) {
  const text = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!text || /^(?:unknown|none|n\/?a)$/i.test(text)) return null;
  const catalogue = loadCatalogue();
  const normalizedKey = normalizeWeaponKey(text);
  if (!normalizedKey) return unresolved(text, 'empty_normalized_identifier', normalizedKey);

  if (/^-?\d{1,11}$/.test(text)) {
    const entry = catalogue.byId.get(text);
    if (entry) return resolvedEntry(entry, text, 'item_id', text);
    return unresolved(text, 'item_id_not_in_catalogue', normalizedKey, ['item_id']);
  }

  const base = text.replace(/\.(?:item|entity|world)$/i, '');
  const baseLower = base.toLowerCase();
  const exact = catalogue.byShortname.get(baseLower);
  if (exact) return resolvedEntry(exact, text, 'shortname', exact.shortname);

  // A skin or variant suffix not in the catalogue falls back to its base shortname.
  if (base.includes('.')) {
    const parts = base.split('.');
    for (let take = parts.length - 1; take >= 1; take -= 1) {
      const candidate = parts.slice(0, take).join('.').toLowerCase();
      const entry = catalogue.byShortname.get(candidate);
      if (entry) return resolvedEntry(entry, text, 'shortname', entry.shortname);
    }
  }

  const byText = catalogue.byText.get(normalizedKey);
  if (byText) return resolvedEntry(byText.entry, text, byText.method, normalizedKey);

  const compactKey = compactWeaponKey(text);
  const byCompact = compactKey ? catalogue.byCompact.get(compactKey) : null;
  if (byCompact) return resolvedEntry(byCompact.entry, text, byCompact.method, compactKey);

  return unresolved(text, 'not_in_rce_catalogue', normalizedKey);
}

/** Looks up one catalogue entry by numeric item id, or returns null. */
export function catalogueWeaponById(id) {
  const text = String(id ?? '').trim();
  if (!text) return null;
  const entry = loadCatalogue().byId.get(text);
  return entry ? resolvedEntry(entry, text, 'item_id', text) : null;
}

export { normalizeWeaponKey, compactWeaponKey };

/** Extracts a non-empty raw weapon token from a string, id or normalized weapon object. */
export function extractRawWeapon(value) {
  let raw = value;
  if (value && typeof value === 'object') {
    raw = value.raw_identifier ?? value.raw ?? value.display_name ?? null;
  }
  const text = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!text || /^(?:unknown|none|n\/?a)$/i.test(text)) return null;
  return text;
}

/** Resolves a raw value or returns an already normalized weapon object. */
export function resolveWeaponValue(value) {
  if (value && typeof value === 'object') {
    if (value.resolution_status === 'resolved' && value.display_name) return value;
    if (value.resolution_status === 'unresolved') return value;
  }
  const raw = extractRawWeapon(value);
  return raw ? resolveWeapon(raw) : null;
}

/** One killfeed policy: readable name, empty for missing, safe fallback for unknown. */
export function killfeedWeaponName(value) {
  const resolved = resolveWeaponValue(value);
  if (resolved?.display_name) return resolved.display_name;
  const raw = extractRawWeapon(value);
  if (!raw) return '';
  return 'Unknown weapon';
}
