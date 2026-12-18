import { AttachmentBuilder } from 'discord.js';
import { createCanvas } from '@napi-rs/canvas';
import { cleanHudColor } from './zone-hud-service.js';

/**
 * Dashboard preview of a Custom Zone HUD design.
 * It approximates the native Rust Console notification with the saved colors,
 * bold flags, header highlight, badge and body sections. It is not a capture
 * of the game and never claims exact in-game fidelity.
 */

export const ZONE_HUD_PREVIEW_FILE = 'zone-hud-preview.png';
const PADDING = 24;
const CONTENT_WIDTH = 700;
const BACKGROUND = '#111A24';
const BORDER = '#2B3B4D';
const MUTED = '#94A3B8';
const HEADER_BASE = 36;
const BADGE_BASE = 26;
const BODY_BASE = 23;
const LINE_HEIGHT = 1.28;
const FOOTER = 'Dashboard preview only - in-game look may differ';

function hexOr(value, fallback) {
  try {
    return cleanHudColor(value);
  } catch {
    return fallback;
  }
}

function fontFor(px, bold) {
  return `${bold ? 'bold ' : ''}${Math.max(12, Math.round(px))}px sans-serif`;
}

function measure(runs, fontSize) {
  const probe = createCanvas(1, 1).getContext('2d');
  let width = 0;
  for (const run of runs) {
    probe.font = fontFor(run.size ?? fontSize, run.bold);
    width += probe.measureText(run.text).width;
  }
  return width;
}

/** Wraps mixed-style runs at spaces to fit maxWidth. */
function wrapRuns(ctx, runs, maxWidth) {
  const lines = [];
  let line = [];
  for (const run of runs) {
    const words = String(run.text ?? '').split(/(\s+)/).filter(Boolean);
    for (const word of words) {
      if (!word) continue;
      const next = [...line, { ...run, text: word }];
      if (line.length > 0 && measure(next, run.size) > maxWidth) {
        lines.push(line);
        line = [];
      }
      if (measure([{ ...run, text: word }], run.size) > maxWidth) {
        let piece = '';
        for (const char of word) {
          if (measure([{ ...run, text: piece + char }], run.size) > maxWidth && piece) {
            lines.push([{ ...run, text: piece }]);
            piece = char;
          } else {
            piece += char;
          }
        }
        if (piece) line.push({ ...run, text: piece });
      } else {
        line.push({ ...run, text: word });
      }
    }
  }
  if (line.length > 0) lines.push(line);
  return lines.length > 0 ? lines : [[]];
}

function drawRuns(ctx, lines, { x, y, lineHeight, fontSize, maxWidth, accentColor = null, accentGap = 0 }) {
  let cursor = y;
  ctx.textBaseline = 'top';
  const left = x + (accentColor ? accentGap : 0);
  if (accentColor) {
    const height = lines.length * lineHeight - 4;
    ctx.fillStyle = accentColor;
    ctx.fillRect(x, y + 2, 4, Math.max(4, height));
  }
  for (const runs of lines) {
    let cursorX = left;
    for (const run of runs) {
      ctx.font = fontFor(run.size ?? fontSize, run.bold);
      ctx.fillStyle = run.color;
      ctx.fillText(run.text, cursorX, cursor);
      cursorX += ctx.measureText(run.text).width;
    }
    cursor += lineHeight;
  }
  return lines.length * lineHeight;
}

export function renderZoneHudPreview(template) {
  const headerColor = hexOr(template?.header_text_color, '#ffffff');
  const headerBg = hexOr(template?.header_bg_color, '#22c55e');
  const badgeColor = hexOr(template?.badge_text_color, '#ffffff');
  const badgeBg = hexOr(template?.badge_bg_color, '#22c55e');
  const descColor = hexOr(template?.description_text_color, '#ffffff');
  const labelColor = hexOr(template?.label_color, '#facc15');
  const accentColor = hexOr(template?.accent_color, '#3b82f6');
  const headerPx = HEADER_BASE * ((Number(template?.header_font_size) || 100) / 100);
  const badgePx = BADGE_BASE;
  const bodyPx = BODY_BASE * ((Number(template?.description_font_size) || 100) / 100);

  const probe = createCanvas(1, 1).getContext('2d');
  const blocks = [];

  const headerText = String(template?.header_text ?? '').trim();
  if (template?.header_enabled && headerText) {
    const lines = wrapRuns(probe, [{ text: headerText, color: headerColor, bold: Boolean(template.header_bold), size: headerPx }], CONTENT_WIDTH - 20);
    const lineHeight = Math.round(headerPx * LINE_HEIGHT);
    blocks.push({
      kind: 'header',
      lines,
      lineHeight,
      fontSize: headerPx,
      background: template.header_bg_enabled ? headerBg : null,
      accent: template.accent_enabled ? accentColor : null,
      height: lines.length * lineHeight + 16,
    });
  }

  const badgeText = String(template?.badge_text ?? '').trim();
  if (template?.badge_enabled && badgeText) {
    const padded = ` ${badgeText} `;
    const lines = wrapRuns(probe, [{ text: padded, color: badgeColor, bold: Boolean(template.badge_bold), size: badgePx }], CONTENT_WIDTH - 32);
    const lineHeight = Math.round(badgePx * LINE_HEIGHT);
    blocks.push({
      kind: 'badge',
      lines,
      lineHeight,
      fontSize: badgePx,
      background: badgeBg,
      accent: template.accent_enabled ? accentColor : null,
      height: lines.length * lineHeight + 14,
    });
  }

  const bodyItems = [];
  const description = String(template?.description ?? '').trim();
  if (description) bodyItems.push({ label: '', text: description });
  for (const section of Array.isArray(template?.sections) ? template.sections : []) {
    const text = String(section?.text ?? '').trim();
    if (text) bodyItems.push({ label: String(section?.label ?? '').trim(), text });
  }
  for (const item of bodyItems) {
    const runs = [];
    if (item.label) {
      runs.push({ text: `${item.label.replace(/:+$/, '')}: `, color: labelColor, bold: true, size: bodyPx });
    }
    runs.push({
      text: item.text,
      color: descColor,
      bold: Boolean(template?.description_bold),
      size: bodyPx,
    });
    const lines = wrapRuns(probe, runs, CONTENT_WIDTH - (template?.accent_enabled ? 18 : 0));
    const lineHeight = Math.round(bodyPx * LINE_HEIGHT);
    blocks.push({
      kind: 'body',
      lines,
      lineHeight,
      fontSize: bodyPx,
      background: null,
      accent: template?.accent_enabled ? accentColor : null,
      height: lines.length * lineHeight,
    });
  }

  if (blocks.length === 0) {
    blocks.push({
      kind: 'empty',
      lines: [[{ text: 'No HUD elements enabled.', color: MUTED, bold: false, size: BODY_BASE }]],
      lineHeight: Math.round(BODY_BASE * LINE_HEIGHT),
      fontSize: BODY_BASE,
      background: null,
      accent: null,
      height: Math.round(BODY_BASE * LINE_HEIGHT),
    });
  }

  const gap = 10;
  const footerHeight = 30;
  const contentHeight = blocks.reduce((sum, block) => sum + block.height, 0) + gap * (blocks.length - 1);
  const width = PADDING * 2 + CONTENT_WIDTH;
  const height = PADDING * 2 + contentHeight + footerHeight;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = BACKGROUND;
  ctx.beginPath();
  ctx.roundRect(0.5, 0.5, width - 1, height - 1, 14);
  ctx.fill();
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 1;
  ctx.stroke();

  let y = PADDING;
  for (const block of blocks) {
    const accentGap = block.accent ? 16 : 0;
    if (block.background) {
      ctx.fillStyle = block.background;
      const boxHeight = block.lines.length * block.lineHeight;
      ctx.beginPath();
      const radius = block.kind === 'badge' ? 10 : 6;
      ctx.roundRect(PADDING + 3, y - 2, CONTENT_WIDTH - 6, boxHeight + 4, radius);
      ctx.fill();
    }
    drawRuns(ctx, block.lines, {
      x: PADDING + 10,
      y: y + 4,
      lineHeight: block.lineHeight,
      fontSize: block.fontSize,
      maxWidth: CONTENT_WIDTH - 20,
      accentColor: block.accent,
      accentGap,
    });
    y += block.height + gap;
  }

  ctx.font = '14px sans-serif';
  ctx.fillStyle = MUTED;
  ctx.textBaseline = 'top';
  ctx.fillText(FOOTER, PADDING, height - PADDING - footerHeight + 8);
  return canvas.toBuffer('image/png');
}

/** Discord attachment and embed image URL for a HUD preview. */
export function zoneHudPreviewAttachment(template) {
  const image = renderZoneHudPreview(template);
  return {
    url: `attachment://${ZONE_HUD_PREVIEW_FILE}`,
    file: new AttachmentBuilder(image, { name: ZONE_HUD_PREVIEW_FILE }),
  };
}
