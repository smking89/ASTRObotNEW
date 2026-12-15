import QRCode from 'qrcode';
import { ValidationError } from '../core/errors.js';
import { resolveColor } from '../config/colour-words.js';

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
/** QR placement inside a broadcast layout. */
export const QR_POSITIONS = Object.freeze(['left', 'right', 'top', 'bottom']);
/** Font size percent limits for the new broadcast text tags. */
export const QR_FONT_MIN = 40;
export const QR_FONT_MAX = 150;
export const QR_FONT_DEFAULT = 80;
export const QR_BROADCAST_TEXT_LINES = 4;
export const QR_BROADCAST_TEXT_LENGTH = 40;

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

/** Clamp a font size percent to the safe range. */
export function clampQrFontSize(value) {
  if (value == null || value === '') return QR_FONT_DEFAULT;
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return QR_FONT_DEFAULT;
  return Math.min(QR_FONT_MAX, Math.max(QR_FONT_MIN, number));
}

/** Text lines for a broadcast block: split by `|` or a new line. */
export function splitQrText(value, maxLines = QR_BROADCAST_TEXT_LINES) {
  const parts = Array.isArray(value) ? value : String(value ?? '').split(/[|\n]/);
  return parts
    .map((part) => String(part).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, QR_BROADCAST_TEXT_LENGTH))
    .filter(Boolean)
    .slice(0, maxLines);
}

/** One coloured, sized and optionally bold text line. */
export function qrTextMarkup(text, { color = QR_PROMO_GOLD, size = QR_FONT_DEFAULT, bold = false } = {}) {
  const safe = String(text ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  if (!safe) return '';
  const hex = resolveColor(color).hex;
  const percent = clampQrFontSize(size);
  const inner = bold ? `<b>${safe}</b>` : safe;
  return `<color=${hex}><size=${percent}%>${inner}</size></color>`;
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

/**
 * A full QR broadcast layout with top, side and bottom words. `qrPosition`
 * places the QR on the left/right of the side words, or above/below them.
 */
export function buildQrBroadcastLayout({
  url,
  version = null,
  topText = '',
  sideText = '',
  bottomText = '',
  qrPosition = 'left',
  color = QR_PROMO_GOLD,
  size = QR_FONT_DEFAULT,
  bold = false,
  tags = true,
} = {}) {
  const position = String(qrPosition ?? 'left').toLowerCase();
  if (!QR_POSITIONS.includes(position)) {
    throw new ValidationError('QR position must be left, right, top or bottom.');
  }

  const qr = buildQrMatrix(url, { version });
  const framed = addQuietZone(qr.rows);
  const plainQr = matrixToBlockRows(framed);
  const hiddenQr = tags ? matrixToBlockRows(framed, { darkCell: QR_HIDDEN_BLOCK }) : null;
  const top = splitQrText(topText);
  const side = splitQrText(sideText);
  const bottom = splitQrText(bottomText);
  const style = (line) => qrTextMarkup(line, { color, size, bold });
  const topStyled = top.map(style);
  const sideStyled = side.map(style);
  const bottomStyled = bottom.map(style);
  const sideStart = Math.max(0, Math.ceil(plainQr.length / 2) - side.length);

  const sideIndex = (index) => index - sideStart;
  const plainHorizontal = plainQr.map((row, index) => {
    const words = side[sideIndex(index)];
    if (!words) return row;
    return position === 'left' ? `${row}  ${words}` : `${words}  ${row}`;
  });

  let plainRows;
  if (position === 'left' || position === 'right') plainRows = [...top, ...plainHorizontal, ...bottom];
  else if (position === 'top') plainRows = [...top, ...plainQr, ...side, ...bottom];
  else plainRows = [...top, ...side, ...plainQr, ...bottom];

  let lines;
  if (tags) {
    const block = hiddenQr.map((row, index) => {
      const words = sideStyled[sideIndex(index)];
      let line = '';
      if (index === 0) line += MSPACE_OPEN;
      if (position === 'right' && words) line += `${MSPACE_CLOSE}${words}${MSPACE_OPEN}`;
      line += row;
      if (position === 'left' && words) line += `${MSPACE_CLOSE}${words}${MSPACE_OPEN}`;
      if (index === hiddenQr.length - 1) line += MSPACE_CLOSE;
      return line;
    });

    let contentRows;
    if (position === 'left' || position === 'right') contentRows = [...topStyled, ...block, ...bottomStyled];
    else if (position === 'top') contentRows = [...topStyled, ...block, ...sideStyled, ...bottomStyled];
    else contentRows = [...topStyled, ...sideStyled, ...block, ...bottomStyled];

    lines = contentRows.map((line, index) => {
      const open = index === 0 ? `<line-height=${QR_LINE_HEIGHT}%>` : '';
      const close = index === contentRows.length - 1 ? '</line-height>' : '';
      return `${open}${line}${close}`;
    });
  } else {
    lines = plainRows;
  }

  return {
    lines,
    preview: plainRows,
    qrRows: plainQr,
    version: qr.version,
    modules: qr.size,
    width: framed[0].length,
    rows: plainQr.length,
    textRows: plainRows.length,
    position,
    top,
    side,
    bottom,
    color: resolveColor(color).hex,
    size: clampQrFontSize(size),
    bold: Boolean(bold),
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
