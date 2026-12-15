import { ValidationError } from '../core/errors.js';

/**
 * One colour palette for the whole bot.
 *
 * Every colour option goes through resolveColor(input). Names are matched with
 * spaces, hyphens and underscores ignored, so "Red Orange", "red-orange" and
 * "lime_green" all work. CSS names, multi-word, neon and gaming colours are
 * included, and any 3 or 6 digit hex code is accepted as a fallback.
 */

// Preferred names first: they win the reverse lookup ("cyan", not "aqua").
const PREFERRED = [
  ['black', '#000000'],
  ['white', '#FFFFFF'],
  ['red', '#FF0000'],
  ['green', '#008000'],
  ['lime', '#00FF00'],
  ['blue', '#0000FF'],
  ['cyan', '#00FFFF'],
  ['yellow', '#FFFF00'],
  ['gold', '#FFD700'],
  ['orange', '#FFA500'],
  ['purple', '#800080'],
  ['pink', '#FFC0CB'],
  ['magenta', '#FF00FF'],
  ['teal', '#008080'],
  ['gray', '#808080'],
  ['grey', '#808080'],
  ['red orange', '#FF4500'],
  ['blood red', '#8A0303'],
  ['coral red', '#FF3C50'],
  ['burnt orange', '#CC5500'],
  ['neon orange', '#FF5F1F'],
  ['golden yellow', '#FFDF00'],
  ['light yellow', '#FFFFE0'],
  ['amber', '#FFBF00'],
  ['lime green', '#32CD32'],
  ['neon green', '#39FF14'],
  ['mint green', '#3EB489'],
  ['forest green', '#228B22'],
  ['dark green', '#006400'],
  ['emerald green', '#50C878'],
  ['blurple', '#5865F2'],
  ['discord blurple', '#5865F2'],
  ['sky blue', '#87CEEB'],
  ['light blue', '#ADD8E6'],
  ['baby blue', '#89CFF0'],
  ['electric blue', '#007FFF'],
  ['navy blue', '#000080'],
  ['royal blue', '#4169E1'],
  ['dark purple', '#301934'],
  ['neon purple', '#BC13FE'],
  ['violet', '#8F00FF'],
  ['hot pink', '#FF69B4'],
  ['neon pink', '#FF10F0'],
  ['rose gold', '#B76E79'],
  ['light gray', '#D3D3D3'],
  ['light grey', '#D3D3D3'],
  ['dark gray', '#A9A9A9'],
  ['dark grey', '#A9A9A9'],
  ['off white', '#FAF9F6'],
  ['neon red', '#FF3131'],
  ['neon blue', '#1F51FF'],
  ['neon yellow', '#FFF01F'],
  ['neon cyan', '#0FF0FC'],
  ['matrix green', '#00FF41'],
  ['slime green', '#AEF359'],
  ['discord gray', '#36393F'],
  ['discord grey', '#36393F'],
];

// Standard CSS/web colour names.
const CSS_COLORS = [
  ['aliceblue', '#F0F8FF'],
  ['antiquewhite', '#FAEBD7'],
  ['aqua', '#00FFFF'],
  ['aquamarine', '#7FFFD4'],
  ['azure', '#F0FFFF'],
  ['beige', '#F5F5DC'],
  ['bisque', '#FFE4C4'],
  ['blanchedalmond', '#FFEBCD'],
  ['blueviolet', '#8A2BE2'],
  ['brown', '#A52A2A'],
  ['burlywood', '#DEB887'],
  ['cadetblue', '#5F9EA0'],
  ['chartreuse', '#7FFF00'],
  ['chocolate', '#D2691E'],
  ['coral', '#FF7F50'],
  ['cornflowerblue', '#6495ED'],
  ['cornsilk', '#FFF8DC'],
  ['crimson', '#DC143C'],
  ['darkblue', '#00008B'],
  ['darkcyan', '#008B8B'],
  ['darkgoldenrod', '#B8860B'],
  ['darkgray', '#A9A9A9'],
  ['darkgrey', '#A9A9A9'],
  ['darkkhaki', '#BDB76B'],
  ['darkmagenta', '#8B008B'],
  ['darkolivegreen', '#556B2F'],
  ['darkorange', '#FF8C00'],
  ['darkorchid', '#9932CC'],
  ['darkred', '#8B0000'],
  ['darksalmon', '#E9967A'],
  ['darkseagreen', '#8FBC8F'],
  ['darkslateblue', '#483D8B'],
  ['darkslategray', '#2F4F4F'],
  ['darkslategrey', '#2F4F4F'],
  ['darkturquoise', '#00CED1'],
  ['darkviolet', '#9400D3'],
  ['deeppink', '#FF1493'],
  ['deepskyblue', '#00BFFF'],
  ['dimgray', '#696969'],
  ['dimgrey', '#696969'],
  ['dodgerblue', '#1E90FF'],
  ['firebrick', '#B22222'],
  ['floralwhite', '#FFFAF0'],
  ['fuchsia', '#FF00FF'],
  ['gainsboro', '#DCDCDC'],
  ['ghostwhite', '#F8F8FF'],
  ['goldenrod', '#DAA520'],
  ['greenyellow', '#ADFF2F'],
  ['honeydew', '#F0FFF0'],
  ['hotpink', '#FF69B4'],
  ['indianred', '#CD5C5C'],
  ['indigo', '#4B0082'],
  ['ivory', '#FFFFF0'],
  ['khaki', '#F0E68C'],
  ['lavender', '#E6E6FA'],
  ['lavenderblush', '#FFF0F5'],
  ['lawngreen', '#7CFC00'],
  ['lemonchiffon', '#FFFACD'],
  ['lightcoral', '#F08080'],
  ['lightcyan', '#E0FFFF'],
  ['lightgoldenrodyellow', '#FAFAD2'],
  ['lightgreen', '#90EE90'],
  ['lightpink', '#FFB6C1'],
  ['lightsalmon', '#FFA07A'],
  ['lightseagreen', '#20B2AA'],
  ['lightskyblue', '#87CEFA'],
  ['lightslategray', '#778899'],
  ['lightslategrey', '#778899'],
  ['lightsteelblue', '#B0C4DE'],
  ['linen', '#FAF0E6'],
  ['maroon', '#800000'],
  ['mediumaquamarine', '#66CDAA'],
  ['mediumblue', '#0000CD'],
  ['mediumorchid', '#BA55D3'],
  ['mediumpurple', '#9370DB'],
  ['mediumseagreen', '#3CB371'],
  ['mediumslateblue', '#7B68EE'],
  ['mediumspringgreen', '#00FA9A'],
  ['mediumturquoise', '#48D1CC'],
  ['mediumvioletred', '#C71585'],
  ['midnightblue', '#191970'],
  ['mintcream', '#F5FFFA'],
  ['mistyrose', '#FFE4E1'],
  ['moccasin', '#FFE4B5'],
  ['navajowhite', '#FFDEAD'],
  ['navy', '#000080'],
  ['oldlace', '#FDF5E6'],
  ['olive', '#808000'],
  ['olivedrab', '#6B8E23'],
  ['orangered', '#FF4500'],
  ['orchid', '#DA70D6'],
  ['palegoldenrod', '#EEE8AA'],
  ['palegreen', '#98FB98'],
  ['paleturquoise', '#AFEEEE'],
  ['palevioletred', '#DB7093'],
  ['papayawhip', '#FFEFD5'],
  ['peachpuff', '#FFDAB9'],
  ['peru', '#CD853F'],
  ['plum', '#DDA0DD'],
  ['powderblue', '#B0E0E6'],
  ['rebeccapurple', '#663399'],
  ['rosybrown', '#BC8F8F'],
  ['saddlebrown', '#8B4513'],
  ['salmon', '#FA8072'],
  ['sandybrown', '#F4A460'],
  ['seagreen', '#2E8B57'],
  ['seashell', '#FFF5EE'],
  ['sienna', '#A0522D'],
  ['silver', '#C0C0C0'],
  ['slateblue', '#6A5ACD'],
  ['slategray', '#708090'],
  ['slategrey', '#708090'],
  ['snow', '#FFFAFA'],
  ['springgreen', '#00FF7F'],
  ['steelblue', '#4682B4'],
  ['tan', '#D2B48C'],
  ['thistle', '#D8BFD8'],
  ['tomato', '#FF6347'],
  ['turquoise', '#40E0D0'],
  ['wheat', '#F5DEB3'],
  ['whitesmoke', '#F5F5F5'],
  ['yellowgreen', '#9ACD32'],
];

const normalizeColorName = (value) =>
  String(value ?? '')
    .toLowerCase()
    .trim()
    .replace(/[\s_-]+/g, '');

const LOOKUP = new Map();
const WORDS = {};
const WORD_FOR_HEX = new Map();

for (const [name, rawHex] of [...PREFERRED, ...CSS_COLORS]) {
  const key = normalizeColorName(name);
  const hex = rawHex.toUpperCase();
  if (!key || LOOKUP.has(key)) continue;
  LOOKUP.set(key, hex);
  WORDS[name] = hex;
  if (!WORD_FOR_HEX.has(hex)) WORD_FOR_HEX.set(hex, name);
}

/** Name -> `#RRGGBB`. Names with spaces are the readable display form. */
export const COLOUR_WORDS = Object.freeze({ ...WORDS });

function colorResult(hex) {
  const channels = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
  return { hex, rgb: `(${channels[0]},${channels[1]},${channels[2]})`, channels };
}

function hexToResult(hexText) {
  const hex = hexText.length === 3 ? [...hexText].map((char) => char + char).join('') : hexText;
  return colorResult(`#${hex.toUpperCase()}`);
}

/**
 * Turns a colour name or hex code into both output shapes:
 *   { hex: '#FF4500', rgb: '(255,69,0)', channels: [255, 69, 0] }
 * `hex` is for rich-text tags, `rgb` for `zones.editcustomzone color`.
 */
export function resolveColor(input) {
  const raw = String(input ?? '').trim();
  const key = normalizeColorName(raw);
  if (key && LOOKUP.has(key)) return colorResult(LOOKUP.get(key));

  const hexText = raw.replace(/^#/, '').replace(/^0x/i, '');
  if (/^[0-9a-f]{3}$/i.test(hexText) || /^[0-9a-f]{6}$/i.test(hexText)) return hexToResult(hexText);

  throw new ValidationError(
    `"${raw || 'blank'}" is not a colour. Use a name such as red, red orange, lime green, sky blue, hot pink, blurple or neon pink, or a hex code such as #FF5F1F. Run /colors for all names.`,
  );
}

/** The words a person may type. */
export function colourNames() {
  return Object.keys(WORDS);
}

/** One line of words for a help text: "black, white, red, green…". */
export function colourWordLine({ limit = 8 } = {}) {
  const names = colourNames();
  const shown = names.slice(0, limit).join(', ');
  return names.length > limit ? `${shown}, …` : shown;
}

/** A colour name or hex code as `#rrggbb`, or null when it is neither. */
export function colourHex(value) {
  try {
    return resolveColor(value).hex.toLowerCase();
  } catch {
    return null;
  }
}

/** The word that exactly matches a colour, or null for a custom tint. */
export function colourWordFor(value) {
  try {
    return WORD_FOR_HEX.get(resolveColor(value).hex) ?? null;
  } catch {
    return null;
  }
}

/** Reply text: `red (#ff0000)` when a word fits, else just the code. */
export function colourLabel(value) {
  const hex = colourHex(value);
  if (!hex) return String(value ?? '');
  const word = colourWordFor(hex);
  return word ? `${word} (${hex})` : hex;
}
