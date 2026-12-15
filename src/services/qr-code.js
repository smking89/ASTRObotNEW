import QRCode from 'qrcode';
import { ValidationError } from '../core/errors.js';

/**
 * A QR code as Unicode block characters, for one game chat line.
 *
 * The code has a one-module light quiet zone. Two module rows become one text
 * row. Light modules are visible blocks and dark modules are transparent
 * blocks, so the chat shows a light code on the dark game background and every
 * cell keeps the same width. Error correction is L, so the code stays small.
 *
 * The wrapper tags, the transparent block and the promo layout match the
 * command a rival tool sent to the live Rust server:
 *
 *   global.say "<line-height=55%><mspace=0.52em>...row...
 *   ...row</mspace><color=#FFD700><b>FREE VIP+</b></color><mspace=0.52em>...
 *   ...last row</mspace></line-height>"
 */

export const QR_ECC = 'L';
/** Version 1 is 21x21, version 2 is 25x25. */
export const QR_SIZES = Object.freeze({ 1: 21, 2: 25 });
export const QR_BLOCKS = Object.freeze({ bothLight: '█', topLight: '▀', bottomLight: '▄', bothDark: ' ' });
export const QR_HIDDEN_BLOCK = '<color=#00000000>█</color>';
export const QR_QUIET_ZONE = 1;
export const QR_LINE_HEIGHT = 55;
export const QR_MSPACE = '0.52em';
export const QR_PROMO_GOLD = '#FFD700';
export const QR_PROMO_SIZE = '80%';
export const QR_MAX_PROMO_LINES = 4;
/** A link that does not fit version 2 grows to the smallest version that fits. */
export const QR_MAX_VERSION = 10;

const WRAP_OPEN = `<line-height=${QR_LINE_HEIGHT}%><mspace=${QR_MSPACE}>`;
const WRAP_CLOSE = `</mspace></line-height>`;
const MSPACE_OPEN = `<mspace=${QR_MSPACE}>`;
const MSPACE_CLOSE = '</mspace>';

/** The boolean matrix of a QR code, top row first. True is a dark module. */
export function buildQrMatrix(text, { version = null } = {}) {
  const value = String(text ?? '').trim();
  if (!value) throw new ValidationError('Give the link to turn into a QR code.');

  let qr;
  try {
    qr = QRCode.create(value, {
      errorCorrectionLevel: QR_ECC,
      ...(version ? { version: Number(version) } : {}),
    });
  } catch (error) {
    const limit = version === 1 ? 'about 17 characters' : 'about 32 characters';
    throw new ValidationError(
      `That link is too long for a ${QR_SIZES[version] ?? 25}×${QR_SIZES[version] ?? 25} QR code (${limit}). Use a shorter link, or leave \`version\` empty so the bot picks the smallest code that fits.`,
    );
  }

  const size = qr.modules.size;
  const data = qr.modules.data;
  const rows = [];
  for (let y = 0; y < size; y += 1) {
    const row = [];
    for (let x = 0; x < size; x += 1) row.push(Boolean(data[y * size + x]));
    rows.push(row);
  }
  return { rows, size, version: qr.version };
}

/** Adds a light border of `border` modules around the code. */
export function addQuietZone(rows, border = QR_QUIET_ZONE) {
  const width = (rows[0]?.length ?? 0) + border * 2;
  const blank = new Array(width).fill(false);
  const out = [];
  for (let i = 0; i < border; i += 1) out.push([...blank]);
  for (const row of rows) {
    out.push([...new Array(border).fill(false), ...row, ...new Array(border).fill(false)]);
  }
  for (let i = 0; i < border; i += 1) out.push([...blank]);
  return out;
}

/**
 * Two module rows become one text row. Light modules are visible blocks:
 * both light is a full block, top light is an upper half block, bottom light
 * is a lower half block. Two dark modules become `darkCell` (a space in plain
 * text, or the transparent full block in game chat).
 */
export function matrixToBlockRows(rows, { darkCell = QR_BLOCKS.bothDark } = {}) {
  const lines = [];
  for (let y = 0; y < rows.length; y += 2) {
    let line = '';
    for (let x = 0; x < rows[y].length; x += 1) {
      const topDark = Boolean(rows[y][x]);
      const bottomDark = Boolean(rows[y + 1]?.[x]);
      if (!topDark && !bottomDark) line += QR_BLOCKS.bothLight;
      else if (!topDark && bottomDark) line += QR_BLOCKS.topLight;
      else if (topDark && !bottomDark) line += QR_BLOCKS.bottomLight;
      else line += darkCell;
    }
    lines.push(line);
  }
  return lines;
}

/** Promo words: up to four parts, split by `|` or a new line. */
export function splitPromo(promo) {
  const parts = Array.isArray(promo) ? promo : String(promo ?? '').split(/[|\n]/);
  return parts
    .map((part) => String(part).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 32))
    .filter(Boolean)
    .slice(0, QR_MAX_PROMO_LINES);
}

/** Rich-text words for one promo row. */
export function promoMarkup(text, index = 0) {
  if (index < 2) return `<color=${QR_PROMO_GOLD}><b>${text}</b></color>`;
  if (index === 2) return `<size=${QR_PROMO_SIZE}>${text}</size>`;
  return `<size=${QR_PROMO_SIZE}><b>${text}</b></size>`;
}

/**
 * The finished text rows. The code carries a one-module quiet zone.
 * `promo` goes to the right of the middle rows: the first two lines are gold
 * and bold, the third is small, and the fourth is small and bold. `tags`
 * wraps the code in `<line-height=55%><mspace=0.52em>` and uses transparent
 * blocks for dark modules; without it the rows are plain text.
 */
export function buildQrLines({ url, promo = '', version = null, tags = true } = {}) {
  const qr = buildQrMatrix(url, { version });
  const framed = addQuietZone(qr.rows);

  const plain = matrixToBlockRows(framed);
  const promos = splitPromo(promo);
  const firstPromoRow = Math.max(0, Math.ceil(plain.length / 2) - QR_MAX_PROMO_LINES);

  let lines;
  if (tags) {
    const hidden = matrixToBlockRows(framed, { darkCell: QR_HIDDEN_BLOCK });
    lines = hidden.map((line, index) => {
      const promoIndex = index - firstPromoRow;
      const withPromo =
        promoIndex >= 0 && promoIndex < promos.length
          ? `${line}${MSPACE_CLOSE}${promoMarkup(promos[promoIndex], promoIndex)}${MSPACE_OPEN}`
          : line;
      const open = index === 0 ? WRAP_OPEN : '';
      const close = index === hidden.length - 1 ? WRAP_CLOSE : '';
      return `${open}${withPromo}${close}`;
    });
  } else {
    lines = plain.map((line, index) => {
      const promoIndex = index - firstPromoRow;
      return promoIndex >= 0 && promoIndex < promos.length ? `${line}  ${promos[promoIndex]}` : line;
    });
  }

  const preview = plain.map((line, index) => {
    const promoIndex = index - firstPromoRow;
    return promoIndex >= 0 && promoIndex < promos.length ? `${line}  ${promos[promoIndex]}` : line;
  });

  return {
    lines,
    plain,
    preview,
    version: qr.version,
    modules: qr.size,
    width: framed[0].length,
    rows: plain.length,
  };
}

/** One `global.say` command: the rows joined with the two characters `\` and `n`. */
export function buildQrSayText(lines) {
  return (lines ?? []).join('\\n');
}

export function buildQrSayCommand(lines) {
  const text = buildQrSayText(lines).replaceAll('"', "'");
  return `global.say "${text}"`;
}

/** Sends the code to game chat and returns the console reply. */
export async function sendQrSay({ connection, lines }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const command = buildQrSayCommand(lines);
  const reply = await connection.request(command, 8000).catch((error) => {
    throw new ValidationError(`The console did not answer the broadcast: ${error.message}`);
  });
  return String(reply ?? '').replace(/\u0000/g, '').trim();
}
