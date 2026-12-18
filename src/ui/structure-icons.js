import { ICON_ART } from './icon-art.js';

/**
 * Discord channel and category name cleanup.
 *
 * Discord does not render custom application emoji in channel or category
 * names reliably: text channel names strip the markup, and category names can
 * show raw markup. The bot therefore keeps channel and category names plain.
 * These helpers remove old unicode emoji, custom icon markup and Discord's
 * mangled `astro_name<id>` prefix from saved templates and live names.
 */

const LEGACY_EMOJI =
  /^(?:(?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:\uFE0F|\uFE0E|\u200D(?:\p{Extended_Pictographic}|\p{Regional_Indicator}))*[\s・|｜\-–—:]*)+/u;
const CUSTOM_EMOJI = '<a?:[A-Za-z0-9_~]+:\\d+>';
const MANGLED_ICON = 'astro_[A-Za-z0-9_~]+?\\d{10,}';
const PREFIX = new RegExp(
  `^(?:(?:${CUSTOM_EMOJI}|${MANGLED_ICON}|(?:\\p{Extended_Pictographic}|\\p{Regional_Indicator})(?:\\uFE0F|\\uFE0E|\\u200D(?:\\p{Extended_Pictographic}|\\p{Regional_Indicator}))*)[\\s・|｜\\-–—:]*)+`,
  'u',
);

/** Removes an old unicode emoji prefix and its separator. */
export function stripLegacyEmojiPrefix(name) {
  const raw = String(name ?? '');
  const match = raw.match(LEGACY_EMOJI);
  if (!match) return raw;
  return raw.slice(match[0].length).trim();
}

/** Splits a leading old emoji or custom icon prefix from the visible name. */
export function splitStructureIconPrefix(name) {
  const raw = String(name ?? '');
  const match = raw.match(PREFIX);
  if (!match) return { prefix: '', text: raw };
  return { prefix: match[0], text: raw.slice(match[0].length) };
}

/** The visible channel or category name without an old prefix. */
export function stripStructureIcon(name) {
  return splitStructureIconPrefix(name).text.trim();
}

/** Finds an old SVG icon key in a custom emoji prefix, or null. */
export function structureIconFromName(name) {
  const raw = String(name ?? '');
  const match = raw.match(/^<a?:astro_([A-Za-z0-9_~]+):\d+>/);
  if (match && ICON_ART[match[1]]) return match[1];
  return null;
}

/** True when a name starts with an old unicode emoji, icon or mangled prefix. */
export function hasStructureIconPrefix(name) {
  const raw = String(name ?? '');
  const match = raw.match(PREFIX);
  return Boolean(match && match[0]);
}

/**
 * Returns the clean channel or category name. Discord does not support custom
 * SVG icons in names, so the result is plain text with old prefixes removed.
 */
export function withStructureIcon(name) {
  return stripStructureIcon(name).slice(0, 100);
}
