import QRCode from 'qrcode';
import { ValidationError } from '../core/errors.js';
import { resolveColor } from '../config/colour-words.js';
import { sanitizeInGameText } from '../utils/text.js';

/**
 * A QR code as compact Unicode block rows, sent with one quoted
 * `serverbroadcastmessage` command.
 *
 * Two module rows become one text row. Light modules are visible blocks and
 * dark modules are spaces: WebRCON keeps spaces, so the payload stays small
 * and every cell keeps the same width. The code has a one-module light quiet
 * zone. Error correction is L, so the code stays small.
 *
 * The wrapper tags and promo layout match the method tested on the live Rust
 * server. Rows use real newline bytes, and the whole block stays inside one
 * quoted `serverbroadcastmessage "..."` command. `global.say` is not used.
 */

export const QR_ECC = 'L';
/** Version 1 is 21x21, version 2 is 25x25. */
export const QR_SIZES = Object.freeze({ 1: 21, 2: 25 });
export const QR_BLOCKS = Object.freeze({ bothLight: '█', topLight: '▀', bottomLight: '▄', bothDark: ' ' });
export const QR_QUIET_ZONE = 1;
export const QR_LINE_HEIGHT = 55;
export const QR_SIZE = 16;
export const QR_MSPACE = '0.5em';
export const QR_PROMO_GOLD = '#FFD700';
export const QR_PROMO_WHITE = '#FFFFFF';
export const QR_PROMO_SIZE = '80%';
export const QR_PROMO_LINE_LENGTH = 32;
export const QR_MAX_PROMO_LINES = 4;
/** QR placement inside a broadcast layout. */
export const QR_POSITIONS = Object.freeze(['left', 'right', 'top', 'bottom']);
/** Promo text size percent limits. */
export const QR_FONT_MIN = 40;
export const QR_FONT_MAX = 150;
export const QR_FONT_DEFAULT = 80;
export const QR_BROADCAST_TEXT_LINES = 4;
export const QR_BROADCAST_TEXT_LENGTH = 40;
export const QR_BROADCAST_MAX_LENGTH = 4000;

const WRAP_OPEN = `<line-height=${QR_LINE_HEIGHT}%><size=${QR_SIZE}><mspace=${QR_MSPACE}>`;
const WRAP_CLOSE = `</mspace></size></line-height>`;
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
 * is a lower half block. Two dark modules become `darkCell` (a standard space
 * by default, which WebRCON keeps).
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

/** Clamp a promo font size percent to the safe range. */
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
    .map((part) =>
      sanitizeInGameText(String(part))
        .replace(/[<>]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, QR_BROADCAST_TEXT_LENGTH),
    )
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

/** Wraps one promo line at spaces without cutting words. */
function wrapPromoPart(text) {
  const words = String(text).split(' ').filter(Boolean);
  const long = words.find((word) => word.length > QR_PROMO_LINE_LENGTH);
  if (long) {
    throw new ValidationError(
      `The promo word "${long.slice(0, 40)}" is longer than ${QR_PROMO_LINE_LENGTH} characters. Shorten it.`,
    );
  }
  const lineCount = Math.max(1, Math.ceil(text.length / QR_PROMO_LINE_LENGTH));
  const width = Math.ceil(text.length / lineCount);
  const wrap = (limit) => {
    const lines = [];
    let current = '';
    for (const word of words) {
      if (!current) current = word;
      else if (current.length + 1 + word.length <= limit) current = `${current} ${word}`;
      else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines;
  };
  const lines = wrap(width);
  return lines.length > QR_MAX_PROMO_LINES ? wrap(QR_PROMO_LINE_LENGTH) : lines;
}

/**
 * Promo words: up to four parts, split by `|` or a new line. A part longer
 * than 32 characters wraps at spaces into more lines instead of being cut.
 */
export function splitPromo(promo) {
  const parts = Array.isArray(promo) ? promo : String(promo ?? '').split(/[|\n]/);
  const lines = parts
    .map((part) => sanitizeInGameText(String(part)).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .flatMap(wrapPromoPart);
  if (lines.length > QR_MAX_PROMO_LINES) {
    throw new ValidationError(
      `The promo needs ${lines.length} lines. It fits ${QR_MAX_PROMO_LINES} lines of up to ${QR_PROMO_LINE_LENGTH} characters. Shorten it or use fewer words.`,
    );
  }
  return lines;
}

/** Colour, weight and size for one /qr promo line. */
export function promoLineStyle(index = 0) {
  if (index < 2) return { color: QR_PROMO_GOLD, bold: true, size: 100 };
  return { color: QR_PROMO_WHITE, bold: index === 3, size: Number.parseInt(QR_PROMO_SIZE, 10) };
}

/** Rich-text words for one promo row. */
export function promoMarkup(text, index = 0) {
  if (index < 2) return `<color=${QR_PROMO_GOLD}><b>${text}</b></color>`;
  if (index === 2) return `<size=${QR_PROMO_SIZE}>${text}</size>`;
  return `<size=${QR_PROMO_SIZE}><b>${text}</b></size>`;
}

/** Builds the QR matrix, quiet-zone frame and plain block rows in one place. */
export function buildFramedQr(url, { version = null } = {}) {
  const qr = buildQrMatrix(url, { version });
  const framed = addQuietZone(qr.rows);
  return {
    version: qr.version,
    modules: qr.size,
    framed,
    plainQr: matrixToBlockRows(framed),
  };
}

/**
 * The finished text rows. The code carries a one-module quiet zone.
 * `promo` goes to the right of the middle rows: the first two lines are gold
 * and bold, the third is small, and the fourth is small and bold. `tags`
 * wraps the code in `<line-height=55%><size=16><mspace=0.5em>`; without it
 * the rows are plain text. Dark modules are spaces in both forms.
 */
export function buildQrLines({ url, promo = '', version = null, tags = true } = {}) {
  const { version: qrVersion, modules, framed, plainQr: plain } = buildFramedQr(url, { version });
  const promos = splitPromo(promo);
  const firstPromoRow = Math.max(0, Math.ceil(plain.length / 2) - QR_MAX_PROMO_LINES);

  let lines;
  if (tags) {
    lines = plain.map((line, index) => {
      const promoIndex = index - firstPromoRow;
      const withPromo =
        promoIndex >= 0 && promoIndex < promos.length
          ? `${line}${MSPACE_CLOSE}${promoMarkup(promos[promoIndex], promoIndex)}${MSPACE_OPEN}`
          : line;
      const open = index === 0 ? WRAP_OPEN : '';
      const close = index === plain.length - 1 ? WRAP_CLOSE : '';
      return `${open}${withPromo}${close}`;
    });
  } else {
    lines = plain.map((line, index) => {
      const promoIndex = index - firstPromoRow;
      return promoIndex >= 0 && promoIndex < promos.length ? `${line}  ${promos[promoIndex]}` : line;
    });
  }

  return {
    lines,
    plain,
    promos,
    promoStyles: promos.map((_, index) => promoLineStyle(index)),
    firstPromoRow,
    version: qrVersion,
    modules,
    width: framed[0].length,
    rows: plain.length,
    framed,
  };
}

/** Preview layout for /qr, using the same promo start row and line styles as the broadcast. */
export function buildQrPromoLayout(qr) {
  return {
    hud_mode: 'top-right',
    version: qr.version,
    position: 'left',
    top: [],
    side: qr.promos,
    bottom: [],
    color: QR_PROMO_GOLD,
    size: QR_FONT_DEFAULT,
    bold: false,
    framed: qr.framed,
    sideStartRow: qr.firstPromoRow,
    sideStyles: qr.promoStyles,
  };
}

const visibleLength = (text) => [...String(text ?? '')].length;
const padVisibleEnd = (text, width) => `${text}${' '.repeat(Math.max(0, width - visibleLength(text)))}`;

/** Compact layout for Discord panels, where a 27-column QR block cannot fit beside words. */
function compactBroadcastPreview({ position, top, side, bottom }) {
  if (position === 'left') {
    const rows = side.length
      ? side.map((line, index) => `${index === 0 ? '[QR]' : '    '}  ${line}`)
      : ['[QR]'];
    return [...top, ...rows, ...bottom];
  }
  if (position === 'right') {
    const rows = side.length
      ? side.map((line, index) => (index === 0 ? `${line}  [QR]` : line))
      : ['[QR]'];
    return [...top, ...rows, ...bottom];
  }
  if (position === 'top') return [...top, '[QR]', ...side, ...bottom];
  return [...top, ...side, '[QR]', ...bottom];
}

/**
 * A full QR broadcast layout with top, side and bottom words. `qrPosition`
 * places the QR on the left/right of the side words, or above/below them.
 *
 * The QR grid stays pure. Side words start on the second QR row, so they sit
 * at the top and never in the middle. Every line is padded to the same
 * visible width because the Rust HUD centers lines by their character count.
 * The outer `<line-height>` and `<size>` tags wrap the whole block once.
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

  const { version: qrVersion, modules, framed, plainQr } = buildFramedQr(url, { version });
  const top = splitQrText(topText);
  const side = splitQrText(sideText);
  const bottom = splitQrText(bottomText);
  const hex = resolveColor(color).hex;
  const percent = clampQrFontSize(size);
  const styleLine = (line) => qrTextMarkup(line, { color: hex, size: percent, bold });
  const qrWidth = plainQr[0]?.length ?? 0;
  const sideWidth = side.reduce((max, line) => Math.max(max, visibleLength(line)), 0);
  const sideStart = plainQr.length > 1 ? 1 : 0;
  const sideAt = (index) => (index >= sideStart ? side[index - sideStart] ?? '' : '');

  const topDescriptors = top.map((text) => ({ kind: 'text', text }));
  const bottomDescriptors = bottom.map((text) => ({ kind: 'text', text }));
  const sideDescriptors = side.map((text) => ({ kind: 'text', text }));
  const horizontal = position === 'left' || position === 'right';
  const qrDescriptors = plainQr.map((row, index) => ({
    kind: 'qr',
    row,
    side: horizontal ? sideAt(index) : '',
  }));

  let descriptors;
  if (horizontal) descriptors = [...topDescriptors, ...qrDescriptors, ...bottomDescriptors];
  else if (position === 'top') descriptors = [...topDescriptors, ...qrDescriptors, ...sideDescriptors, ...bottomDescriptors];
  else descriptors = [...topDescriptors, ...sideDescriptors, ...qrDescriptors, ...bottomDescriptors];

  const plainOf = (descriptor) => {
    if (descriptor.kind === 'text') return descriptor.text;
    if (descriptor.side) {
      return position === 'left'
        ? `${descriptor.row}  ${descriptor.side}`
        : `${padVisibleEnd(descriptor.side, sideWidth)}  ${descriptor.row}`;
    }
    if (position === 'right' && sideWidth > 0) return `${' '.repeat(sideWidth)}  ${descriptor.row}`;
    return descriptor.row;
  };

  let maxWidth = qrWidth;
  for (const descriptor of descriptors) maxWidth = Math.max(maxWidth, visibleLength(plainOf(descriptor)));
  const plainRows = descriptors.map((descriptor) => padVisibleEnd(plainOf(descriptor), maxWidth));

  let lines;
  if (tags) {
    let inMspace = false;
    const contentRows = descriptors.map((descriptor) => {
      const padding = ' '.repeat(Math.max(0, maxWidth - visibleLength(plainOf(descriptor))));
      let line = '';
      if (descriptor.kind === 'text') {
        if (inMspace) {
          line += MSPACE_CLOSE;
          inMspace = false;
        }
        return `${line}${styleLine(descriptor.text)}${padding}`;
      }

      if (horizontal && descriptor.side && position === 'right') {
        const gapAfter = ' '.repeat(Math.max(0, sideWidth - visibleLength(descriptor.side)));
        line += `${styleLine(descriptor.side)}${gapAfter}`;
        if (!inMspace) {
          line += MSPACE_OPEN;
          inMspace = true;
        }
        return `${line}${descriptor.row}${padding}`;
      }
      if (horizontal && descriptor.side && position === 'left') {
        if (!inMspace) {
          line += MSPACE_OPEN;
          inMspace = true;
        }
        line += `${descriptor.row}${MSPACE_CLOSE}`;
        inMspace = false;
        return `${line}  ${styleLine(descriptor.side)}${padding}`;
      }

      if (position === 'right' && sideWidth > 0) line += ' '.repeat(sideWidth + 2);
      if (!inMspace) {
        line += MSPACE_OPEN;
        inMspace = true;
      }
      return `${line}${descriptor.row}${padding}`;
    });

    if (inMspace) contentRows[contentRows.length - 1] += MSPACE_CLOSE;
    lines = contentRows.map((line, index) => {
      const open = index === 0 ? `<line-height=${QR_LINE_HEIGHT}%><size=${QR_SIZE}>` : '';
      const close = index === contentRows.length - 1 ? '</size></line-height>' : '';
      return `${open}${line}${close}`;
    });
  } else {
    lines = plainRows;
  }

  return {
    lines,
    compactPreview: compactBroadcastPreview({ position, top, side, bottom }),
    qrRows: plainQr,
    framed,
    version: qrVersion,
    modules,
    width: framed[0].length,
    rows: plainQr.length,
    textRows: plainRows.length,
    position,
    top,
    side,
    bottom,
    color: hex,
    size: percent,
    bold: Boolean(bold),
  };
}

/** One serverbroadcastmessage body: rows joined with real newline characters. */
export function buildQrBroadcastText(lines) {
  return (lines ?? []).join('\n');
}

/** One `zones.editcustomzone` value: rows joined with the two characters `\` and `n`. */
export function buildQrZoneText(lines) {
  return (lines ?? []).join('\\n');
}

/** The tested command: `serverbroadcastmessage "..."` with inner quotes made safe. */
export function buildQrBroadcastCommand(lines) {
  const text = buildQrBroadcastText(lines).replaceAll('"', "'");
  const command = `serverbroadcastmessage "${text}"`;
  if (command.length >= QR_BROADCAST_MAX_LENGTH) {
    throw new ValidationError(
      `This QR broadcast needs ${command.length} characters. A server broadcast must stay under ${QR_BROADCAST_MAX_LENGTH} characters. Shorten the link or the words.`,
    );
  }
  return command;
}

/** Sends the QR block in one server broadcast and returns the console reply. */
export async function sendQrBroadcast({ connection, lines }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const command = buildQrBroadcastCommand(lines);
  const reply = await connection.request(command, 8000).catch((error) => {
    throw new ValidationError(`The console did not answer the broadcast: ${error.message}`);
  });
  return String(reply ?? '').replace(/\u0000/g, '').trim();
}
