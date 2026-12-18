import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { fileURLToPath } from 'node:url';
import { EMOJI_TO_ICON, ICON_ART } from './icon-art.js';

/**
 * Icon resolver.
 *
 * Discord cannot show SVG in a button or an embed. The bot therefore uploads
 * the icon set to each guild as custom emoji (`scripts/upload-icons.js`) and
 * this module swaps the old unicode emoji for `<:astro_name:id>` while a panel
 * renders. The guild is carried in an AsyncLocalStorage scope, so concurrent
 * interactions in different guilds always get their own emoji ids.
 *
 * Nothing here throws: a guild without uploads, a missing data file or a
 * deleted emoji falls back to the unicode emoji, so a panel always renders.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.resolve(here, '../../data/icon-emojis.json');
const APP_DATA_FILE = path.resolve(here, '../../data/app-emojis.json');

const guildScope = new AsyncLocalStorage();
let cache = null;
let appCache = null;

function loadAppMap() {
  if (appCache) return appCache;
  try {
    const parsed = JSON.parse(fs.readFileSync(APP_DATA_FILE, 'utf8'));
    appCache = parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    appCache = {};
  }
  return appCache;
}

function loadMap() {
  if (cache) return cache;
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    cache = parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    cache = {};
  }
  return cache;
}

/** Runs a render with the icon set of one guild. */
export function runWithIcons(guildId, work) {
  if (!guildId) return work();
  return guildScope.run(String(guildId), work);
}

/** Guild id for the current render or interaction, when one is in scope. */
export function currentGuildId() {
  return guildScope.getStore() ?? null;
}

/** Emoji ids uploaded for a guild, or null when the guild has none. */
export function iconIds(guildId = guildScope.getStore()) {
  if (!guildId) return null;
  const map = loadMap()[String(guildId)];
  return map && Object.keys(map).length > 0 ? map : null;
}

/** Forces the next call to re-read `data/icon-emojis.json` (upload scripts). */
export function reloadIcons() {
  cache = null;
  appCache = null;
}

export function iconKeys() {
  return Object.keys(ICON_ART);
}

export function iconFallback(key) {
  return ICON_ART[key]?.fallback ?? '';
}

/**
 * The icon as a usable Discord emoji: our uploaded one in this guild, or the
 * unicode fallback. Returns '' for an unknown key.
 */
export function icon(key) {
  const entry = ICON_ART[key];
  if (!entry) return '';
  const id = loadAppMap()[key] ?? iconIds()?.[key];
  if (!id) return entry.fallback;
  return `<:astro_${key}:${id}>`;
}

/** Icon for a menu entry: its explicit SVG key, else the plain emoji fallback. */
export function entryEmoji(entry) {
  if (!entry) return '';
  return entry.icon ? icon(entry.icon) : entry.emoji ?? '';
}

/** True when this guild can render the custom icon set. */
export function hasIcons() {
  return Object.keys(loadAppMap()).length > 0 || Boolean(iconIds());
}

/**
 * Replaces known unicode emoji in embed text with the uploaded icons. Custom
 * emoji strings, code spans and unknown emoji stay untouched.
 */
export function applyIcons(text) {
  if (text == null || text === '') return text;
  if (!hasIcons()) return text;
  let output = String(text);
  // Longest keys first, so a variation-selector form wins over its base form.
  for (const emoji of Object.keys(EMOJI_TO_ICON).sort((a, b) => b.length - a.length)) {
    if (!output.includes(emoji)) continue;
    const replacement = icon(EMOJI_TO_ICON[emoji]);
    if (!replacement) continue;
    // An emoji just after '#' is part of a channel or category name, so the
    // channel lookup must still see the plain name.
    const pattern = new RegExp(`(?<!#)${emoji.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'g');
    output = output.replace(pattern, replacement);
  }
  return output;
}

/**
 * Replaces custom emoji mentions in embed text with plain unicode fallback.
 * Push notifications show custom emoji markup as raw names and ids, so embed
 * text never carries `<:name:id>` while buttons and selects keep their icons.
 */
export function plainIcons(text) {
  if (text == null || text === '') return text;
  return String(text).replace(/<a?:([A-Za-z0-9_]+):(\d+)>/g, (match, name) => {
    const key = name.startsWith('astro_') ? name.slice(6) : null;
    return (key && ICON_ART[key]?.fallback) || `:${name}:`;
  });
}

/** Maps one button or select emoji to our icon. Custom emoji pass through. */
export function iconEmoji(emoji) {
  if (typeof emoji !== 'string' || emoji === '' || emoji.startsWith('<')) return emoji;
  const key = EMOJI_TO_ICON[emoji];
  if (!key) return emoji;
  return icon(key) || emoji;
}
