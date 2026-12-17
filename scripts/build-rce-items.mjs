import { existsSync, readFileSync, writeFileSync } from 'node:fs';

/**
 * Builds the Rust Console Edition item directory.
 *
 * Inputs:
 * - src/data/rust-items.json: reference names, shortnames, IDs and descriptions
 * - tools/out/console_catalog.json: live Console give/clear scan results (optional)
 *
 * Output:
 * - src/data/rce-items.json: normalized directory with display names, CDN image
 *   URLs, item IDs, shortnames and the current Console test status.
 */

const REFERENCE_PATH = 'src/data/rust-items.json';
const SCAN_PATH = 'tools/out/console_catalog.json';
const OUTPUT_PATH = 'src/data/rce-items.json';

const FACEHPUNCH_BASE = 'https://files.facepunch.com/rust/item/';
const RUSTHELP_BASE = 'https://cdn.rusthelp.com/images/public/';

// Shortnames missing from the official Facepunch CDN but present on RustHelp.
const RUSTHELP_ICONS = new Set([
  'alien.costume',
  'blueprintbook',
  'blueprintpage',
  'dart.bone',
  'halloweenwreath',
  'halloween.string.lights',
  'charity.plushie.05',
  'minifridge',
  'pie.crocodile.rich',
  'shears',
  'tunalight.skull',
  'smg.uzi',
  'wallpaper',
  'clothing.mod.armorinsert_wool',
  'discord.zombie.plushie',
]);

// Shortnames missing from both item CDNs. Keep the reference image when it has
// one, otherwise the image URL stays null.
const NO_CDN_ICON = new Set([
  'base.horizontal.barrel',
  'base.vertical.barrel',
  'base.single.shelves',
  'base.half.shelves',
  'batteringram.head.repair',
  'wall.window.bars.brickskin',
  'car.key',
  'sign.egg.suit',
  'vehicle.module',
  'vehicle.chassis',
  'minigunammopack',
  'parachute.deployed',
  'submarine.torpedo.rising',
]);

// Descriptions that differ on Rust Console Edition. The live Console scan
// confirmed the display name "4x Zoom Scope" for weapon.mod.small.scope.
const CONSOLE_DESCRIPTION_OVERRIDES = {
  'weapon.mod.small.scope': 'A small 4x zoom scope.',
};

const encodeShortname = (shortname) => encodeURIComponent(shortname).replaceAll('%2E', '.');

function imageFor(item) {
  const shortname = String(item['Short Name'] ?? '').trim();
  if (RUSTHELP_ICONS.has(shortname)) {
    return { url: `${RUSTHELP_BASE}${encodeShortname(shortname)}.png`, source: 'rusthelp_cdn' };
  }
  if (NO_CDN_ICON.has(shortname)) {
    const fallback = typeof item.image === 'string' && item.image.startsWith('http') ? item.image : null;
    return fallback ? { url: fallback, source: 'corrosionhour_reference' } : { url: null, source: null };
  }
  return { url: `${FACEHPUNCH_BASE}${encodeShortname(shortname)}_512.png`, source: 'facepunch_cdn' };
}

function parseConsoleDisplayName(reply) {
  const match = /\bgiving\b[^\n]*?\b\d+\s*x\s+(.+?)(?:\u0000|$)/i.exec(String(reply ?? ''));
  return match ? match[1].trim() || null : null;
}

function consoleResult(scan, shortname) {
  const row = scan?.items?.[shortname] ?? null;
  if (!row) return null;
  const status = ['confirmed', 'refused', 'unknown'].includes(row.status) ? row.status : 'unknown';
  return {
    status,
    displayName: row.consoleName ? String(row.consoleName).trim() : parseConsoleDisplayName(row.reply),
    reply: typeof row.reply === 'string' ? row.reply : null,
    at: row.at ?? null,
  };
}

const reference = JSON.parse(readFileSync(REFERENCE_PATH, 'utf8'));
const scan = existsSync(SCAN_PATH) ? JSON.parse(readFileSync(SCAN_PATH, 'utf8')) : null;

const rawItems = reference.items.filter(
  (item) => String(item['Short Name'] ?? '').trim() && String(item.Name ?? '').trim(),
);
// A stale reference row can share an item ID with its replacement. Keep the
// current row and drop the stale duplicate so one ID maps to one item.
const currentIds = new Set(
  rawItems
    .filter((item) => !item.stale)
    .map((item) => String(item.ItemID ?? '').trim())
    .filter(Boolean),
);
const items = rawItems
  .filter((item) => !(item.stale && currentIds.has(String(item.ItemID ?? '').trim())))
  .map((item) => {
    const shortname = String(item['Short Name'] ?? '').trim();
    const displayName = String(item.Name ?? '').trim();
    if (!shortname || !displayName) return null;
    const rawId = String(item.ItemID ?? '').trim();
    const numericId = Number(rawId);
    const itemId = rawId !== '' && Number.isFinite(numericId) ? numericId : rawId || null;
    const image = imageFor(item);
    const result = consoleResult(scan, shortname);
    const status = result?.status ?? 'unscanned';
    const description = String(CONSOLE_DESCRIPTION_OVERRIDES[shortname] ?? item['Item Description'] ?? '').trim();
    const stackSize = Number.parseInt(String(item['Default Stacksize'] ?? '1'), 10);

    const entry = {
      shortname,
      display_name: status === 'confirmed' && result.displayName ? result.displayName : displayName,
      item_id: itemId,
      image_url: image.url,
      image_source: image.source,
      category: String(item.Category ?? '').trim() || 'Misc',
      stack_size: Number.isFinite(stackSize) && stackSize > 0 ? stackSize : 1,
      description: description && !description.startsWith('#') ? description : null,
      console_status: status,
      console_tested_at: result?.at ?? null,
    };
    if (status === 'confirmed' && result.displayName && result.displayName !== displayName) {
      entry.reference_display_name = displayName;
    }
    if (result?.reply) entry.console_reply = result.reply;
    return entry;
  })
  .filter(Boolean)
  .sort((a, b) => a.shortname.localeCompare(b.shortname) || a.display_name.localeCompare(b.display_name));

const counts = { confirmed: 0, refused: 0, unknown: 0, unscanned: 0 };
for (const item of items) counts[item.console_status] = (counts[item.console_status] ?? 0) + 1;
const imageCounts = {};
for (const item of items) {
  const key = item.image_source ?? 'missing';
  imageCounts[key] = (imageCounts[key] ?? 0) + 1;
}

const output = {
  _meta: {
    name: 'Rust Console Edition item directory',
    source: 'https://www.corrosionhour.com/rust-item-list/',
    reference_synced: reference._meta?.synced ?? null,
    scan_source: scan ? SCAN_PATH : null,
    scan_updated_at: scan?.updatedAt ?? null,
    total_entries: items.length,
    console_counts: counts,
    image_counts: imageCounts,
    cdn_primary: `${FACEHPUNCH_BASE}{shortname}_512.png`,
    cdn_fallback: `${RUSTHELP_BASE}{shortname}.png`,
    caveat:
      'Display names, image URLs, item IDs and shortnames are listed for every reference item. Only entries with console_status "confirmed" were accepted by the Rust Console Edition server during the live RCON scan. Entries marked "refused" or "unscanned" are not confirmed Console items. For confirmed items, display_name uses the name printed by the Console reply when available.',
  },
  items,
};

writeFileSync(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`);
console.log(
  `Wrote ${OUTPUT_PATH}: ${items.length} items; console tested ${items.length - counts.unscanned} ` +
    `(confirmed ${counts.confirmed}, refused ${counts.refused}, unknown ${counts.unknown}), unscanned ${counts.unscanned}; ` +
    `images ${Object.entries(imageCounts).map(([k, v]) => `${k}:${v}`).join(', ')}`,
);
