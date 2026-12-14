import { ValidationError } from '../../core/errors.js';
import { COLOUR_WORDS, colourWordLine } from '../../config/colour-words.js';

/**
 * Colour helpers for custom zones.
 *
 * The console takes colours as `(R,G,B)` with values 0-255, not colour names,
 * so every input is converted here before it reaches `zones.customzoneinfo`.
 */

// One palette for the whole bot lives in src/config/colour-words.js.
const hexTriple = (hex) => [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));

export const NAMED_COLORS = Object.freeze(
  Object.fromEntries(Object.entries(COLOUR_WORDS).map(([name, hex]) => [name, hexTriple(hex)])),
);

function clampChannel(value) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(255, number));
}

/** Accepts `(0,255,255)`, `#00ffff`, `0,255,255`, `cyan` or an [r,g,b] array. */
export function parseColor(input) {
  if (Array.isArray(input) && input.length >= 3) {
    return [clampChannel(input[0]), clampChannel(input[1]), clampChannel(input[2])];
  }

  const raw = String(input ?? '').trim().toLowerCase();
  if (!raw) return [...NAMED_COLORS.white];

  if (NAMED_COLORS[raw]) return [...NAMED_COLORS[raw]];

  const hex = raw.startsWith('#') ? raw.slice(1) : raw;
  if (/^[0-9a-f]{3}$/.test(hex)) {
    return [...hex].map((char) => parseInt(char + char, 16));
  }
  if (/^[0-9a-f]{6}$/.test(hex)) {
    return [0, 2, 4].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
  }

  const tuple = raw.match(/^\(?\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*\)?$/);
  if (tuple) return [clampChannel(tuple[1]), clampChannel(tuple[2]), clampChannel(tuple[3])];

  throw new ValidationError(`Unknown colour "${input}". Use a word such as ${colourWordLine({ limit: 6 })}, or a code such as #00FFFF.`);
}

/** Parses a comma-separated colour list into 1-3 RGB triples. */
export function parseColorList(value, { max = 3, fallback = 'cyan' } = {}) {
  const parts = String(value ?? '')
    .split(/[;,]/)
    .map((part) => part.trim())
    .filter(Boolean);

  const colors = (parts.length > 0 ? parts : [fallback]).slice(0, max).map(parseColor);
  if (colors.length === 0) colors.push(parseColor(fallback));
  return colors;
}

export function rgbTuple([r, g, b]) {
  return `(${clampChannel(r)},${clampChannel(g)},${clampChannel(b)})`;
}

export function rgbToHex([r, g, b]) {
  return `#${[r, g, b].map((channel) => clampChannel(channel).toString(16).padStart(2, '0')).join('')}`;
}

function mix(a, b, t) {
  return a.map((channel, index) => clampChannel(channel + (b[index] - channel) * t));
}

/**
 * Picks a colour for position `index` of `count`.
 * solid = first colour everywhere, horizontal/vertical = smooth interpolation
 * across the whole sign (not per letter), so the gradient never restarts.
 */
export function gradientColor(colors, index, count, mode = 'solid') {
  const list = Array.isArray(colors) && colors.length > 0 ? colors : [[255, 255, 255]];
  if (list.length === 1 || mode === 'solid' || count <= 1) return [...list[0]];

  const t = Math.max(0, Math.min(1, count === 1 ? 0 : index / (count - 1)));
  const scaled = t * (list.length - 1);
  const lower = Math.min(list.length - 1, Math.floor(scaled));
  const upper = Math.min(list.length - 1, lower + 1);
  return mix(list[lower], list[upper], scaled - lower);
}
