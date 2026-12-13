import { ValidationError } from '../../core/errors.js';

/**
 * Colour helpers for custom zones.
 *
 * The console takes colours as `(R,G,B)` with values 0-255, not colour names,
 * so every input is converted here before it reaches `zones.customzoneinfo`.
 */

export const NAMED_COLORS = Object.freeze({
  red: [255, 0, 0],
  green: [0, 255, 0],
  lime: [0, 255, 128],
  blue: [0, 136, 255],
  cyan: [0, 255, 255],
  aqua: [0, 255, 255],
  yellow: [255, 255, 0],
  gold: [255, 200, 0],
  orange: [255, 140, 0],
  purple: [170, 0, 255],
  violet: [170, 0, 255],
  pink: [255, 105, 180],
  magenta: [255, 0, 255],
  white: [255, 255, 255],
  black: [0, 0, 0],
  teal: [0, 180, 160],
});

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

  throw new ValidationError(`Unknown colour "${input}". Use a hex code such as #00FFFF, a name such as cyan, or (0,255,255).`);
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
