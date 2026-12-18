import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { fileURLToPath } from 'node:url';
import { EMOJI_TO_ICON, ICON_ART } from './icon-art.js';

/**
 * Icon resolver.
 *
 * Discord cannot show SVG in a button or an embed. The bot therefore uploads
 * the icon set as application emoji (`scripts/upload-app-icons.js`) and this
 * module swaps known unicode emoji for `<:astro_name:id>` while a panel renders.
 *
 * Panels never fall back to unicode emoji. When an uploaded icon is missing, a
 * button or menu option keeps its label and no icon, and embed text drops the
 * old emoji. Nothing here throws for a missing upload.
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

/** Forces the next call to re-read the icon maps (upload scripts). */
export function reloadIcons() {
  cache = null;
  appCache = null;
}

export function iconKeys() {
  return Object.keys(ICON_ART);
}

/** Builds the custom emoji from explicit maps. Missing ids return ''. */
export function iconFromMap(key, appMap = {}, guildMap = null) {
  if (!ICON_ART[key]) return '';
  const id = appMap?.[key] ?? guildMap?.[key];
  if (!id) return '';
  return `<:astro_${key}:${id}>`;
}

/** The uploaded icon, or '' when the key or upload is missing. */
export function icon(key) {
  return iconFromMap(key, loadAppMap(), iconIds());
}

/** Icon for a menu entry: its SVG key or mapped emoji, never raw emoji fallback. */
export function entryEmoji(entry) {
  if (!entry) return '';
  if (entry.icon) return icon(entry.icon);
  if (typeof entry.emoji !== 'string' || entry.emoji === '') return '';
  if (entry.emoji.startsWith('<')) return entry.emoji;
  const key = EMOJI_TO_ICON[entry.emoji];
  return key ? icon(key) : '';
}

/**
 * Replaces known unicode emoji in embed text with uploaded icons. Custom emoji
 * strings and emoji after '#' stay untouched. If an upload is missing, the old
 * emoji is removed instead of falling back to unicode.
 */
export function mapEmojiToIcons(text, resolve = icon) {
  if (text == null || text === '') return text;
  let output = String(text);
  let removed = false;
  // Longest keys first, so a variation-selector form wins over its base form.
  for (const emoji of Object.keys(EMOJI_TO_ICON).sort((a, b) => b.length - a.length)) {
    if (!output.includes(emoji)) continue;
    const replacement = resolve(EMOJI_TO_ICON[emoji]) || '';
    const escaped = emoji.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // An emoji just after '#' is part of a channel or category name, so the
    // channel lookup must still see the plain name.
    if (replacement) {
      const pattern = new RegExp(`(?<!#)${escaped}`, 'g');
      output = output.replace(pattern, replacement);
    } else {
      const pattern = new RegExp(`(?<!#)${escaped}[ \\t]?`, 'g');
      const before = output;
      output = output.replace(pattern, '');
      if (before !== output) removed = true;
    }
  }
  if (removed) {
    output = output.replace(/[ \t]{2,}/g, ' ').replace(/^[ \t]+|[ \t]+$/gm, '');
  }
  return output;
}

/** Replaces known unicode emoji in embed text with uploaded icons. */
export function applyIcons(text) {
  return mapEmojiToIcons(text, icon);
}

/** Maps one button or select emoji to our icon. Custom emoji pass through. */
export function iconEmoji(emoji) {
  if (typeof emoji !== 'string' || emoji === '' || emoji.startsWith('<')) return emoji;
  const key = EMOJI_TO_ICON[emoji];
  if (!key) return emoji;
  return icon(key);
}
