import QRCode from 'qrcode';
import { ValidationError } from '../core/errors.js';
import { resolveColor } from '../config/colour-words.js';
import { sanitizeInGameText } from '../utils/text.js';

/**
 * A QR code drawn with Rust rich-text mark cells and sent with
 * `serverbroadcastmessage`.
 *
 * Dark modules are two full block characters on a black mark; light modules
 * are one space on a white mark, matching the tested command. The rows stay
 * inside one quoted `serverbroadcastmessage "..."` command, with real newline
 * bytes between rows. `global.say` is not used.
 */

export const QR_ECC = 'L';
/** Version 1 is 21x21, version 2 is 25x25. */
export const QR_SIZES = Object.freeze({ 1: 21, 2: 25 });
export const QR_BLOCKS = Object.freeze({ dark: '██', light: '  ' });
export const QR_QUIET_ZONE = 1;
export const QR_SIZE = 16;
export const QR_MSPACE = '0.5em';
export const QR_DARK_MARK = '#000000';
export const QR_LIGHT_MARK = '#FFFFFF';
export const QR_PROMO_GOLD = '#FFD700';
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

/** Plain preview rows: dark modules are `██`, light modules are two spaces. */
export function matrixToBlockRows(rows) {
  return rows.map((row) => row.map((dark) => (dark ? QR_BLOCKS.dark : QR_BLOCKS.light)).join(''));
}

/** One row of rich-text cells: neighbouring modules of the same colour share a mark. */
export function matrixToMarkupRows(rows) {
  return rows.map((row) => {
    let line = '';
    let start = 0;
    for (let x = 1; x <= row.length; x += 1) {
      if (x < row.length && Boolean(row[x]) === Boolean(row[start])) continue;
      const dark = Boolean(row[start]);
      const modules = x - start;
      const cells = dark ? '█'.repeat(modules * 2) : ' '.repeat(modules);
      line += dark ? `<mark=${QR_DARK_MARK}>${cells}</mark>` : `<mark=${QR_LIGHT_MARK}>${cells}</mark>`;
      start = x;
    }
    return line;
  });
}

/** One QR text row inside the tested size and spacing tags. */
export function qrRowMarkup(cells) {
  return `<size=${QR_SIZE}><mspace=${QR_MSPACE}>${cells}</mspace></size>`;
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

/** Rich-text words for one promo row. */
export function promoMarkup(text, index = 0) {
  if (index < 2) return `<color=${QR_PROMO_GOLD}><b>${text}</b></color>`;
  if (index === 2) return `<size=${QR_PROMO_SIZE}>${text}</size>`;
  return `<size=${QR_PROMO_SIZE}><b>${text}</b></size>`;
}

const visibleLength = (text) => [...String(text ?? '')].length;
const padVisibleEnd = (text, width) => `${text}${' '.repeat(Math.max(0, width - visibleLength(text)))}`;

/** Compact layout for Discord panels, where a full marked QR block is too wide. */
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
 * Shared layout builder. Every row carries the tested row tags when it is sent
 * to the game. Text lines use the same tags as promo words and are padded to
 * the widest line so the HUD centers the QR block straight.
 */
function composeQrLayout({ url, version, top, side, bottom, qrPosition }) {
  const position = String(qrPosition ?? 'left').toLowerCase();
  if (!QR_POSITIONS.includes(position)) {
    throw new ValidationError('QR position must be left, right, top or bottom.');
  }

  const qr = buildQrMatrix(url, { version });
  const framed = addQuietZone(qr.rows);
  const plainQr = matrixToBlockRows(framed);
  const markQr = matrixToMarkupRows(framed).map(qrRowMarkup);
  const sideWidth = side.reduce((max, entry) => Math.max(max, visibleLength(entry.plain)), 0);
  const sideStart = plainQr.length > 1 ? 1 : 0;
  const sideAt = (index) => (index >= sideStart ? side[index - sideStart] ?? null : null);

  const qrDescriptors = plainQr.map((plainRow, index) => {
    const sideEntry = position === 'left' || position === 'right' ? sideAt(index) : null;
    let plain = plainRow;
    let markup = markQr[index];
    if (sideEntry && position === 'left') {
      plain = `${plainRow} ${sideEntry.plain}`;
      markup = `${markQr[index]} ${sideEntry.markup}`;
    } else if (sideEntry && position === 'right') {
      plain = `${padVisibleEnd(sideEntry.plain, sideWidth)} ${plainRow}`;
      markup = `${sideEntry.markup}${' '.repeat(Math.max(0, sideWidth - visibleLength(sideEntry.plain)))} ${markQr[index]}`;
    } else if (position === 'right' && sideWidth > 0) {
      plain = `${' '.repeat(sideWidth)} ${plainRow}`;
      markup = `${' '.repeat(sideWidth)} ${markQr[index]}`;
    }
    return { kind: 'qr', plain, markup };
  });

  const topDescriptors = top.map((entry) => ({ kind: 'text', plain: entry.plain, markup: entry.markup }));
  const sideDescriptors = side.map((entry) => ({ kind: 'text', plain: entry.plain, markup: entry.markup }));
  const bottomDescriptors = bottom.map((entry) => ({ kind: 'text', plain: entry.plain, markup: entry.markup }));

  let descriptors;
  if (position === 'left' || position === 'right') {
    descriptors = [...topDescriptors, ...qrDescriptors, ...bottomDescriptors];
  } else if (position === 'top') {
    descriptors = [...topDescriptors, ...qrDescriptors, ...sideDescriptors, ...bottomDescriptors];
  } else {
    descriptors = [...topDescriptors, ...sideDescriptors, ...qrDescriptors, ...bottomDescriptors];
  }

  const maxWidth = descriptors.reduce((max, entry) => Math.max(max, visibleLength(entry.plain)), 0);
  const plainRows = descriptors.map((entry) => padVisibleEnd(entry.plain, maxWidth));
  const lines = descriptors.map(
    (entry) => `${entry.markup}${' '.repeat(Math.max(0, maxWidth - visibleLength(entry.plain)))}`,
  );

  return {
    lines,
    preview: plainRows,
    compactPreview: compactBroadcastPreview({
      position,
      top: top.map((entry) => entry.plain),
      side: side.map((entry) => entry.plain),
      bottom: bottom.map((entry) => entry.plain),
    }),
    qrRows: plainQr,
    version: qr.version,
    modules: qr.size,
    width: framed[0].length,
    rows: plainQr.length,
    textRows: plainRows.length,
    position,
    top: top.map((entry) => entry.plain),
    side: side.map((entry) => entry.plain),
    bottom: bottom.map((entry) => entry.plain),
  };
}

/**
 * `/qr` layout: a QR code with optional promo lines beside the middle rows.
 * The first two promo lines are gold and bold, the third is small and the
 * fourth is small and bold.
 */
export function buildQrLines({ url, promo = '', version = null } = {}) {
  const promos = splitPromo(promo);
  const side = promos.map((text, index) => ({ plain: text, markup: promoMarkup(text, index) }));
  const layout = composeQrLayout({ url, version, top: [], side, bottom: [], qrPosition: 'left' });
  return { ...layout, plain: layout.qrRows, promos };
}

/**
 * Preset layout with top, side and bottom words. `qrPosition` places the QR
 * left or right of side text, or above/below it. Side text starts on the
 * second QR row. The QR grid stays pure.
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
} = {}) {
  const hex = resolveColor(color).hex;
  const percent = clampQrFontSize(size);
  const style = (text) => ({ plain: text, markup: qrTextMarkup(text, { color: hex, size: percent, bold }) });
  const layout = composeQrLayout({
    url,
    version,
    top: splitQrText(topText).map(style),
    side: splitQrText(sideText).map(style),
    bottom: splitQrText(bottomText).map(style),
    qrPosition,
  });
  return { ...layout, color: hex, size: percent, bold: Boolean(bold) };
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
  return `serverbroadcastmessage "${text}"`;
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
