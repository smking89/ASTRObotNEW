/**
 * Footer notes that the bot must find again, such as a panel marker or a post
 * kind, ride in the footer as invisible characters. The visible footer stays one
 * copyright line. Every matcher also reads the plain text, so messages posted
 * before this change are still found.
 */

const START = '\u2063';
const ZERO = '\u200b';
const ONE = '\u200c';

const HIDDEN = new RegExp(`${START}([${ZERO}${ONE}]+)${START}`);

/** Turns a note into invisible footer characters. */
export function encodeFooterNote(note) {
  const bits = [...String(note ?? '')]
    .map((char) => char.charCodeAt(0).toString(2).padStart(8, '0'))
    .join('');
  if (!bits) return '';
  return `${START}${[...bits].map((bit) => (bit === '1' ? ONE : ZERO)).join('')}${START}`;
}

/** The hidden note in a footer, or an empty string. */
export function decodeFooterNote(text) {
  const match = String(text ?? '').match(HIDDEN);
  if (!match) return '';
  const bits = [...match[1]].map((char) => (char === ONE ? '1' : '0')).join('');
  let note = '';
  for (let index = 0; index + 8 <= bits.length; index += 8) {
    note += String.fromCharCode(Number.parseInt(bits.slice(index, index + 8), 2));
  }
  return note;
}

/** True when the footer holds this marker, hidden or plain. */
export function footerHas(text, marker) {
  const raw = String(text ?? '');
  if (!marker) return false;
  return raw.includes(marker) || decodeFooterNote(raw).includes(marker);
}

/** True when the footer note starts with this text, hidden or plain. */
export function footerStarts(text, prefix) {
  const raw = String(text ?? '');
  if (!prefix) return false;
  return raw.startsWith(prefix) || decodeFooterNote(raw).startsWith(prefix);
}
