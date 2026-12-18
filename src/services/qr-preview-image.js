import { AttachmentBuilder, MessageFlags } from 'discord.js';
import { createCanvas } from '@napi-rs/canvas';
import { buildEmbed } from '../ui/embeds.js';
import { buildFramedQr, clampQrFontSize, QR_FONT_DEFAULT, QR_PROMO_GOLD } from './qr-code.js';

/**
 * A PNG preview of one QR broadcast preset, drawn like the in-game HUD block:
 * white QR background with dark modules and promo words beside, above or
 * below it. Unlike a Discord code block, the image cannot wrap on a phone.
 */

const PADDING = 24;
const MODULE_PX = 8;
const GAP = 20;
const BASE_FONT_SIZE = 30;
const MIN_FONT_SIZE = 12;
const LINE_HEIGHT = 1.25;
const BACKGROUND = '#111A24';
const BORDER = '#2B3B4D';
const QR_LIGHT = '#F5F7FA';
const QR_DARK = '#0B1015';
const ZONE_TEXT = '#FFFFFF';

export const QR_PREVIEW_FILE = 'qr-preview.png';

function cleanTextLines(value) {
  if (Array.isArray(value)) return value.filter(Boolean).map(String);
  const text = String(value ?? '').trim();
  return text ? text.split('\n') : [];
}

function roundRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
}

function textBlock(ctx, lines, font, lineHeight) {
  ctx.font = font;
  const width = lines.reduce((max, line) => Math.max(max, ctx.measureText(line).width), 0);
  return { width: Math.ceil(width), height: lines.length * lineHeight };
}

function resolveLineStyles(lines, styles, { fontSize, bold, color }) {
  return lines.map((text, index) => {
    const style = styles[index] ?? {};
    const percent = clampQrFontSize(style.size ?? 100);
    const sizePx = Math.max(MIN_FONT_SIZE, Math.round((fontSize * percent) / 100));
    const lineBold = Boolean(style.bold ?? bold);
    return {
      text,
      font: `${lineBold ? 'bold ' : ''}${sizePx}px sans-serif`,
      lineHeight: Math.round(sizePx * LINE_HEIGHT),
      color: style.color ?? color,
    };
  });
}

function measureStyledLines(lines) {
  if (!probeContext) probeContext = createCanvas(1, 1).getContext('2d');
  let width = 0;
  let height = 0;
  for (const line of lines) {
    probeContext.font = line.font;
    width = Math.max(width, probeContext.measureText(line.text).width);
    height += line.lineHeight;
  }
  return { width: Math.ceil(width), height };
}

function drawStyledLines(ctx, lines, x, y) {
  let cursor = y;
  for (const line of lines) {
    ctx.font = line.font;
    ctx.fillStyle = line.color;
    ctx.textBaseline = 'top';
    ctx.fillText(line.text, x, cursor);
    cursor += line.lineHeight;
  }
}

let probeContext = null;

function measureTextBlock(lines, font, lineHeight) {
  if (!probeContext) probeContext = createCanvas(1, 1).getContext('2d');
  return textBlock(probeContext, lines, font, lineHeight);
}

function createPanel(width, height) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = BACKGROUND;
  roundRect(ctx, 0.5, 0.5, width - 1, height - 1, 12);
  ctx.fill();
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 1;
  ctx.stroke();
  return { canvas, ctx };
}

function drawTextLines(ctx, lines, { x, y, font, lineHeight, color }) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = 'top';
  lines.forEach((line, index) => ctx.fillText(line, x, y + index * lineHeight));
}

function drawQr(ctx, framed, x, y, modulePx) {
  const size = framed.length * modulePx;
  ctx.fillStyle = QR_LIGHT;
  ctx.fillRect(x, y, size, size);
  ctx.fillStyle = QR_DARK;
  framed.forEach((row, rowIndex) => {
    row.forEach((dark, colIndex) => {
      if (dark) ctx.fillRect(x + colIndex * modulePx, y + rowIndex * modulePx, modulePx, modulePx);
    });
  });
}

function drawZoneBanner(layout) {
  const lines = cleanTextLines(layout.lines ?? layout.compactPreview);
  const font = `${BASE_FONT_SIZE}px sans-serif`;
  const lineHeight = Math.round(BASE_FONT_SIZE * LINE_HEIGHT);
  const measured = measureTextBlock(lines, font, lineHeight);
  const width = Math.max(240, Math.ceil(measured.width + PADDING * 2));
  const height = Math.max(80, Math.ceil(measured.height + PADDING * 2));
  const { canvas, ctx } = createPanel(width, height);
  drawTextLines(ctx, lines, {
    x: PADDING,
    y: PADDING,
    font,
    lineHeight,
    color: ZONE_TEXT,
  });
  return canvas.toBuffer('image/png');
}

export function renderQrPreview({ url, layout }) {
  if (!layout) throw new Error('A QR layout is needed for the preview.');
  if (layout.hud_mode === 'zone') return drawZoneBanner(layout);

  const framed = layout.framed ?? buildFramedQr(url, { version: layout.version ?? null }).framed;
  const side = cleanTextLines(layout.side);
  const top = cleanTextLines(layout.top);
  const bottom = cleanTextLines(layout.bottom);
  const position = String(layout.position ?? 'left').toLowerCase();
  const horizontal = position === 'left' || position === 'right';

  const percent = clampQrFontSize(layout.size ?? QR_FONT_DEFAULT);
  const fontSize = Math.max(MIN_FONT_SIZE, Math.round((BASE_FONT_SIZE * percent) / 100));
  const lineHeight = Math.round(fontSize * LINE_HEIGHT);
  const font = `${layout.bold ? 'bold ' : ''}${fontSize}px sans-serif`;
  const color = layout.color ?? QR_PROMO_GOLD;
  const sideStyles = Array.isArray(layout.sideStyles) ? layout.sideStyles : [];
  const sideLines = resolveLineStyles(side, sideStyles, {
    fontSize,
    bold: Boolean(layout.bold),
    color,
  });

  const topBlock = measureTextBlock(top, font, lineHeight);
  const sideBlock = measureStyledLines(sideLines);
  const bottomBlock = measureTextBlock(bottom, font, lineHeight);

  const qrPx = framed.length * MODULE_PX;
  const sideStartRow = Number.isFinite(Number(layout.sideStartRow)) ? Math.max(0, Number(layout.sideStartRow)) : 1;
  const sideStartOffset = Math.min(sideStartRow * 2 * MODULE_PX, qrPx);
  const sideStackHeight = side.length ? sideStartOffset + sideBlock.height : 0;
  const topGap = top.length ? 8 : 0;
  const bottomGap = bottom.length ? 8 : 0;
  const sideGap = side.length ? 6 : 0;
  const topArea = top.length ? topBlock.height + topGap : 0;
  const bottomArea = bottom.length ? bottomGap + bottomBlock.height : 0;

  let contentWidth = Math.max(qrPx, topBlock.width, bottomBlock.width, horizontal ? 0 : sideBlock.width);
  let contentHeight;
  if (horizontal) {
    contentWidth = Math.max(contentWidth, qrPx + (side.length ? GAP + sideBlock.width : 0));
    contentHeight = topArea + Math.max(qrPx, sideStackHeight) + bottomArea;
  } else if (position === 'top') {
    contentHeight = topArea + qrPx + (side.length ? sideGap + sideBlock.height : 0) + bottomArea;
  } else {
    contentHeight = topArea + (side.length ? sideBlock.height + sideGap : 0) + qrPx + bottomArea;
  }

  const width = Math.max(160, Math.ceil(contentWidth + PADDING * 2));
  const height = Math.max(80, Math.ceil(contentHeight + PADDING * 2));
  const { canvas, ctx } = createPanel(width, height);

  let y = PADDING;
  if (top.length) {
    drawTextLines(ctx, top, { x: PADDING, y, font, lineHeight, color });
    y += topBlock.height + topGap;
  }

  if (position === 'bottom' && side.length) {
    drawTextLines(ctx, side, { x: PADDING, y, font, lineHeight, color });
    y += sideBlock.height + sideGap;
  }

  if (horizontal) {
    if (position === 'right') {
      if (side.length) {
        drawStyledLines(ctx, sideLines, PADDING, y + sideStartOffset);
      }
      drawQr(ctx, framed, PADDING + (side.length ? sideBlock.width + GAP : 0), y, MODULE_PX);
    } else {
      drawQr(ctx, framed, PADDING, y, MODULE_PX);
      if (side.length) {
        drawStyledLines(ctx, sideLines, PADDING + qrPx + GAP, y + sideStartOffset);
      }
    }
    y += Math.max(qrPx, sideStackHeight);
  } else {
    drawQr(ctx, framed, PADDING, y, MODULE_PX);
    y += qrPx;
    if (position === 'top' && side.length) {
      y += sideGap;
      drawStyledLines(ctx, sideLines, PADDING, y);
      y += sideBlock.height;
    }
  }

  if (bottom.length) {
    y += bottomGap;
    drawTextLines(ctx, bottom, { x: PADDING, y, font, lineHeight, color });
  }

  return canvas.toBuffer('image/png');
}

/** Ready-to-send Discord attachment and embed image URL for one preset. */
export function qrPreviewAttachment({ url, layout }) {
  const image = renderQrPreview({ url, layout });
  return {
    url: `attachment://${QR_PREVIEW_FILE}`,
    file: new AttachmentBuilder(image, { name: QR_PREVIEW_FILE }),
  };
}

/** One ephemeral Discord reply with the preset summary and HUD preview PNG. */
export function buildQrPreviewPayload({
  url,
  layout,
  title,
  description,
  color,
  footer = 'AstroBot · QR broadcasts',
  components = [],
}) {
  const preview = qrPreviewAttachment({ url, layout });
  const payload = {
    embeds: [buildEmbed({ title, description, color, image: preview.url, footer })],
    files: [preview.file],
    flags: MessageFlags.Ephemeral,
  };
  if (components.length > 0) payload.components = components;
  return payload;
}
