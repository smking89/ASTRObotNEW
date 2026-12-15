import QRCode from 'qrcode';
import { ValidationError } from '../core/errors.js';

/**
 * A QR code as Unicode block characters, for one game chat line or one custom
 * zone message.
 *
 * Two module rows become one text row: both dark is a full block, only the top
 * is an upper half block, only the bottom is a lower half block, and two light
 * modules are a space. Error correction is L, so the code stays small.
 */

export const QR_ECC = 'L';
/** Version 1 is 21x21, version 2 is 25x25. */
export const QR_SIZES = Object.freeze({ 1: 21, 2: 25 });
export const QR_BLOCKS = Object.freeze({ both: '█', top: '▀', bottom: '▄', none: ' ' });
/** A link that does not fit version 2 grows to the smallest version that fits. */
export const QR_MAX_VERSION = 10;
export const QR_DEFAULT_SIZE = 10;
export const QR_DEFAULT_LINE_HEIGHT = 70;

/** The boolean matrix of a QR code, top row first. */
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

/** Two module rows become one text row of block characters. */
export function matrixToBlockRows(rows) {
  const lines = [];
  for (let y = 0; y < rows.length; y += 2) {
    let line = '';
    for (let x = 0; x < rows[y].length; x += 1) {
      const top = Boolean(rows[y][x]);
      const bottom = Boolean(rows[y + 1]?.[x]);
      line += top && bottom ? QR_BLOCKS.both : top ? QR_BLOCKS.top : bottom ? QR_BLOCKS.bottom : QR_BLOCKS.none;
    }
    lines.push(line);
  }
  return lines;
}

/**
 * The finished text rows. `promo` goes to the right of the middle row, and
 * `tags` wraps every row in Unity rich-text size and line-height tags.
 */
export function buildQrLines({
  url,
  promo = '',
  version = null,
  size = QR_DEFAULT_SIZE,
  lineHeight = QR_DEFAULT_LINE_HEIGHT,
  tags = true,
} = {}) {
  const qr = buildQrMatrix(url, { version });
  const plain = matrixToBlockRows(qr.rows);

  const words = String(promo ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (words) {
    const middle = Math.floor(plain.length / 2);
    plain[middle] = `${plain[middle]}  ${words}`;
  }

  const lines = tags
    ? plain.map((line, index) => {
        const height = index === 0 && lineHeight ? `<line-height=${Number(lineHeight)}%>` : '';
        return `${height}<size=${Number(size)}>${line}</size>`;
      })
    : plain;

  return { lines, plain, version: qr.version, modules: qr.size, rows: plain.length };
}

/** One `say` command: the rows joined with the two characters `\` and `n`. */
export function buildQrSayText(lines) {
  return (lines ?? []).join('\\n');
}

export function buildQrSayCommand(lines) {
  return `say ${buildQrSayText(lines)}`;
}

/** Sends the code to game chat. The console prints quotes, so they go. */
export async function sendQrSay({ connection, lines }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const command = buildQrSayCommand(lines).replaceAll('"', "'");
  const reply = await connection.request(command, 8000).catch((error) => {
    throw new ValidationError(`The console did not answer the broadcast: ${error.message}`);
  });
  return String(reply ?? '').replace(/\u0000/g, '').trim();
}

