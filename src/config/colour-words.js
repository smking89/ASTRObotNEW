/**
 * Colour words, so owners type `red` or `orange`, not `#FF0000`.
 *
 * One list for the whole bot: zones, teams, white-label and panels all read
 * it. A hex code is still accepted, so an old value or a pasted code works.
 */

/** Word -> `#rrggbb`. */
export const COLOUR_WORDS = Object.freeze({
  red: '#ff0000',
  green: '#00ff00',
  lime: '#00ff80',
  blue: '#0088ff',
  cyan: '#00ffff',
  aqua: '#00ffff',
  yellow: '#ffff00',
  gold: '#ffc800',
  orange: '#ff8c00',
  purple: '#aa00ff',
  violet: '#aa00ff',
  pink: '#ff69b4',
  magenta: '#ff00ff',
  white: '#ffffff',
  black: '#000000',
  teal: '#00b4a0',
});

/** The words a person may type, in a stable order. */
export function colourNames() {
  return Object.keys(COLOUR_WORDS);
}

/** One line of words for a help text: "red, green, lime, blue, cyan…". */
export function colourWordLine({ limit = 8 } = {}) {
  const names = colourNames();
  const shown = names.slice(0, limit).join(', ');
  return names.length > limit ? `${shown}, …` : shown;
}

/** A colour word or a hex code as `#rrggbb`, or null when it is neither. */
export function colourHex(value) {
  const raw = String(value ?? '')
    .trim()
    .toLowerCase();
  if (!raw) return null;
  if (COLOUR_WORDS[raw]) return COLOUR_WORDS[raw];
  const hex = raw.startsWith('#') ? raw.slice(1) : raw;
  if (/^[0-9a-f]{6}$/.test(hex)) return `#${hex}`;
  if (/^[0-9a-f]{3}$/.test(hex)) {
    return `#${[...hex].map((char) => char + char).join('')}`;
  }
  return null;
}

/** The word that exactly matches a colour, or null for a custom tint. */
export function colourWordFor(value) {
  const hex = colourHex(value);
  if (!hex) return null;
  for (const [name, wordHex] of Object.entries(COLOUR_WORDS)) {
    if (wordHex === hex) return name;
  }
  return null;
}

/** Reply text: `red (#ff0000)` when a word fits, else just the code. */
export function colourLabel(value) {
  const hex = colourHex(value);
  if (!hex) return String(value ?? '');
  const word = colourWordFor(hex);
  return word ? `${word} (${hex})` : hex;
}
