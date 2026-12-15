import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';
import { env } from '../config/env.js';
import { ValidationError } from '../core/errors.js';

/**
 * Live 1200×675 kit card renderer and Card Studio theme/branding storage.
 *
 * Layout:
 *   header: kit name, item count and target container
 *   left: Gear (Wear) 7 slots (2×4 grid)
 *   right: Inventory (Main) 24 slots (6×4 grid)
 *   bottom: Belt (Hotbar) 6 slots (6×1 grid) and the bottom-right watermark box
 *   footer: server name and Discord invite
 */

export const KIT_CARD_WIDTH = 1200;
export const KIT_CARD_HEIGHT = 675;
export const WATERMARK_MAX_WIDTH = 220;
export const WATERMARK_MAX_HEIGHT = 80;

export const KIT_CARD_THEMES = Object.freeze([
  {
    id: 'rust-dark',
    label: 'Rust Dark',
    frameColor: '#E05A33',
    slotColor: '#15110FCC',
    textColor: '#FFF4E6',
    background: ['#1B0D09', '#3A1811', '#090706'],
  },
  {
    id: 'gold-vip',
    label: 'Gold VIP',
    frameColor: '#F5C451',
    slotColor: '#231A09D9',
    textColor: '#FFE7A3',
    background: ['#141006', '#33250A', '#080604'],
  },
  {
    id: 'neon-cyber',
    label: 'Neon Cyber',
    frameColor: '#22D3EE',
    slotColor: '#0B1229D9',
    textColor: '#E6FAFF',
    background: ['#050916', '#161A4A', '#04050C'],
  },
  {
    id: 'clean-glass',
    label: 'Clean Glass',
    frameColor: '#FFFFFFB3',
    slotColor: '#FFFFFF24',
    textColor: '#FFFFFF',
    background: ['#1D2833', '#2E4052', '#0E151D'],
  },
]);

export const QUICK_FRAME_COLORS = Object.freeze([
  { id: 'rust', label: 'Frame: Rust Orange', color: '#E05A33' },
  { id: 'gold', label: 'Frame: Gold', color: '#F5C451' },
  { id: 'cyan', label: 'Frame: Cyan', color: '#22D3EE' },
  { id: 'violet', label: 'Frame: Violet', color: '#A78BFA' },
]);

export const QUICK_SLOT_COLORS = Object.freeze([
  { id: 'dark', label: 'Slot fill: Dark', color: '#0F172ACC' },
  { id: 'smoke', label: 'Slot fill: Smoke', color: '#000000B3' },
  { id: 'slate', label: 'Slot fill: Slate', color: '#1E293BD9' },
  { id: 'glass', label: 'Slot fill: Glass', color: '#FFFFFF26' },
]);

export const WONKINESS_OPTIONS = Object.freeze([
  { id: 'off', label: 'Wonkiness: Off (0°)', degrees: 0 },
  { id: 'subtle', label: 'Wonkiness: Subtle (±2°)', degrees: 2 },
  { id: 'medium', label: 'Wonkiness: Medium (±4°)', degrees: 4 },
  { id: 'chaotic', label: 'Wonkiness: Chaotic (±7°)', degrees: 7 },
]);

export const WATERMARK_POSITIONS = Object.freeze([
  { id: 'bottom-right', label: 'Watermark: Bottom-Right' },
  { id: 'top-right', label: 'Watermark: Top-Right' },
  { id: 'center', label: 'Watermark: Center Stamp (25%)' },
  { id: 'off', label: 'Watermark: Off' },
]);

export function kitCardPreset(id) {
  return KIT_CARD_THEMES.find((entry) => entry.id === id) ?? KIT_CARD_THEMES[0];
}

export function defaultKitTheme() {
  const preset = KIT_CARD_THEMES[0];
  return {
    preset: preset.id,
    frameColor: preset.frameColor,
    slotColor: preset.slotColor,
    textColor: preset.textColor,
    wonkiness: 0,
    watermarkPosition: 'bottom-right',
  };
}

export function themeFromPreset(id, keep = {}) {
  const preset = KIT_CARD_THEMES.find((entry) => entry.id === id);
  if (!preset) throw new ValidationError('Choose a valid card theme.');
  return normalizeTheme({
    ...keep,
    preset: preset.id,
    frameColor: preset.frameColor,
    slotColor: preset.slotColor,
    textColor: preset.textColor,
  });
}

/** Accepts #RGB, #RGBA, #RRGGBB or #RRGGBBAA. Returns uppercase hex or fallback. */
export function normalizeHexColor(value, fallback = null) {
  let text = String(value ?? '').trim();
  if (!text) {
    if (fallback !== null) return fallback;
    throw new ValidationError('Type a hex color, for example `#E05A33` or `#15110FCC`.');
  }
  if (!text.startsWith('#')) text = `#${text}`;
  if (!/^#[0-9a-f]{3,8}$/i.test(text) || ![4, 5, 7, 9].includes(text.length)) {
    if (fallback !== null) return fallback;
    throw new ValidationError('Use a hex color like `#E05A33` or `#15110FCC` (optional alpha).');
  }
  let hex = text.slice(1).toUpperCase();
  if (hex.length === 3 || hex.length === 4) {
    hex = hex
      .split('')
      .map((character) => character + character)
      .join('');
  }
  return `#${hex}`;
}

export function hexToRgba(color, alpha = 1) {
  const hex = normalizeHexColor(color, '#FFFFFF').slice(1);
  const red = Number.parseInt(hex.slice(0, 2), 16);
  const green = Number.parseInt(hex.slice(2, 4), 16);
  const blue = Number.parseInt(hex.slice(4, 6), 16);
  const baseAlpha = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
  const finalAlpha = Math.max(0, Math.min(1, baseAlpha * Number(alpha)));
  return `rgba(${red}, ${green}, ${blue}, ${Number(finalAlpha.toFixed(3))})`;
}

export function normalizeTheme(raw = {}) {
  const fallback = defaultKitTheme();
  const preset = KIT_CARD_THEMES.find((entry) => entry.id === raw?.preset);
  const wonk = Number(raw?.wonkiness);
  return {
    preset: preset ? preset.id : raw?.preset === 'custom' ? 'custom' : fallback.preset,
    frameColor: normalizeHexColor(raw?.frameColor, preset?.frameColor ?? fallback.frameColor),
    slotColor: normalizeHexColor(raw?.slotColor, preset?.slotColor ?? fallback.slotColor),
    textColor: normalizeHexColor(raw?.textColor, preset?.textColor ?? fallback.textColor),
    wonkiness: WONKINESS_OPTIONS.some((entry) => entry.degrees === wonk) ? wonk : 0,
    watermarkPosition: WATERMARK_POSITIONS.some((entry) => entry.id === raw?.watermarkPosition)
      ? raw.watermarkPosition
      : fallback.watermarkPosition,
  };
}

// ---------------------------------------------------------------------------
// Uploaded branding files (per guild) and pending chat-upload prompts
// ---------------------------------------------------------------------------

function baseDir() {
  if (process.env.KIT_BUILDER_DIR) return path.resolve(process.env.KIT_BUILDER_DIR);
  return path.join(path.dirname(path.resolve(env.databasePath)), 'kit-builder');
}

export function kitBrandingDir(guildId) {
  return path.join(baseDir(), String(guildId));
}

export function kitBrandingFile(guildId, kind) {
  if (!['background', 'watermark'].includes(kind)) return null;
  const file = path.join(kitBrandingDir(guildId), `${kind}.png`);
  return fs.existsSync(file) ? file : null;
}

function coverDraw(ctx, image, width, height) {
  const scale = Math.max(width / image.width, height / image.height);
  ctx.drawImage(
    image,
    (width - image.width * scale) / 2,
    (height - image.height * scale) / 2,
    image.width * scale,
    image.height * scale,
  );
}

function containDraw(ctx, image, x, y, width, height) {
  const scale = Math.min(width / image.width, height / image.height);
  const drawWidth = image.width * scale;
  const drawHeight = image.height * scale;
  ctx.drawImage(image, x + (width - drawWidth) / 2, y + (height - drawHeight) / 2, drawWidth, drawHeight);
}

/**
 * Saves an uploaded background (cropped to 1200×675) or watermark (aspect ratio
 * kept, fitted inside 220×80 at 2× resolution) as the guild's kit branding.
 */
export async function saveKitBrandingAsset({ guildId, kind, buffer }) {
  if (!['background', 'watermark'].includes(kind)) throw new ValidationError('Choose watermark or background.');
  if (!buffer || buffer.length === 0) throw new ValidationError('The uploaded image is empty.');
  let image;
  try {
    image = await loadImage(Buffer.from(buffer));
  } catch {
    throw new ValidationError('That file is not a valid image.');
  }
  const directory = kitBrandingDir(guildId);
  fs.mkdirSync(directory, { recursive: true });

  let canvas;
  if (kind === 'background') {
    canvas = createCanvas(KIT_CARD_WIDTH, KIT_CARD_HEIGHT);
    coverDraw(canvas.getContext('2d'), image, KIT_CARD_WIDTH, KIT_CARD_HEIGHT);
  } else {
    // Store at 2× for crisp corners; the renderer still enforces 220×80.
    canvas = createCanvas(WATERMARK_MAX_WIDTH * 2, WATERMARK_MAX_HEIGHT * 2);
    const watermarkCtx = canvas.getContext('2d');
    watermarkCtx.clearRect(0, 0, canvas.width, canvas.height);
    containDraw(watermarkCtx, image, 0, 0, canvas.width, canvas.height);
  }
  const file = path.join(directory, `${kind}.png`);
  fs.writeFileSync(file, canvas.toBuffer('image/png'));
  return file;
}

export function removeKitBrandingAsset(guildId, kind) {
  const file = kitBrandingFile(guildId, kind);
  if (!file) return false;
  fs.unlinkSync(file);
  return true;
}

const pendingUploads = new Map();
const PENDING_UPLOAD_MS = 5 * 60_000;
const pendingKey = (guildId, userId) => `${guildId}:${userId}`;

export function setPendingKitUpload(guildId, userId, kind) {
  if (!['background', 'watermark'].includes(kind)) return;
  pendingUploads.set(pendingKey(guildId, userId), { kind, expiresAt: Date.now() + PENDING_UPLOAD_MS });
}

export function peekPendingKitUpload(guildId, userId) {
  const key = pendingKey(guildId, userId);
  const entry = pendingUploads.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    pendingUploads.delete(key);
    return null;
  }
  return entry.kind;
}

export function takePendingKitUpload(guildId, userId) {
  const kind = peekPendingKitUpload(guildId, userId);
  pendingUploads.delete(pendingKey(guildId, userId));
  return kind;
}

// ---------------------------------------------------------------------------
// Image loading (local branding + remote item icons with cache)
// ---------------------------------------------------------------------------

let fontsReady = false;
function prepareFonts() {
  if (fontsReady) return;
  fontsReady = true;
  try {
    GlobalFonts.registerFromPath('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 'AstroKit');
    GlobalFonts.registerFromPath('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 'AstroKitBold');
  } catch {
    // System sans-serif is a fine fallback.
  }
}

function fontFamily(bold) {
  const wanted = bold ? 'AstroKitBold' : 'AstroKit';
  return GlobalFonts.families?.some((entry) => entry.family === wanted) ? wanted : 'sans-serif';
}

const iconCache = new Map();
async function loadIcon(url) {
  if (!url) return null;
  if (iconCache.has(url)) return iconCache.get(url);
  let image = null;
  try {
    if (String(url).startsWith('data:')) {
      image = await loadImage(url);
    } else {
      const response = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!response.ok) throw new Error(`icon HTTP ${response.status}`);
      image = await loadImage(Buffer.from(await response.arrayBuffer()));
    }
  } catch {
    image = null;
  }
  if (iconCache.size > 500) iconCache.clear();
  iconCache.set(url, image);
  return image;
}

async function loadLocalImage(file) {
  if (!file || !fs.existsSync(file)) return null;
  try {
    return await loadImage(file);
  } catch {
    return null;
  }
}

/** Deterministic tilt per slot/item so the card does not jump between renders. */
export function tiltForItem(shortname, index, degrees = 0) {
  if (!degrees) return 0;
  const seed = `${String(shortname ?? '')}:${Number(index) || 0}`;
  let hash = 2166136261;
  for (let position = 0; position < seed.length; position += 1) {
    hash ^= seed.charCodeAt(position);
    hash = Math.imul(hash, 16777619);
  }
  const unit = ((hash >>> 0) % 2001) / 1000 - 1;
  return unit * degrees;
}

function fitFont(ctx, text, maxWidth, startSize, minSize, bold = true) {
  let size = startSize;
  while (size > minSize) {
    ctx.font = `700 ${size}px ${fontFamily(bold)}`;
    if (ctx.measureText(String(text)).width <= maxWidth) break;
    size -= 2;
  }
  return size;
}

function drawPanel(ctx, x, y, width, height, frameColor) {
  ctx.save();
  ctx.fillStyle = 'rgba(4, 6, 10, 0.52)';
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, 18);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(frameColor, 0.32);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

function drawEmptySlotMark(ctx, x, y, width, height, frameColor) {
  ctx.save();
  ctx.strokeStyle = hexToRgba(frameColor, 0.22);
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  const cx = x + width / 2;
  const cy = y + height / 2;
  ctx.beginPath();
  ctx.moveTo(cx - 8, cy);
  ctx.lineTo(cx + 8, cy);
  ctx.moveTo(cx, cy - 8);
  ctx.lineTo(cx, cy + 8);
  ctx.stroke();
  ctx.restore();
}

function drawSlot(ctx, { x, y, width, height, item, index, theme, icon, iconSize, stackSize }) {
  ctx.save();
  ctx.fillStyle = hexToRgba(theme.slotColor, 1);
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, 11);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(theme.frameColor, 0.82);
  ctx.lineWidth = 2;
  ctx.stroke();

  if (!item) {
    drawEmptySlotMark(ctx, x, y, width, height, theme.frameColor);
    ctx.restore();
    return;
  }

  const centerX = x + width / 2;
  const centerY = y + height / 2 - (Number(item.amount) > 1 ? 4 : 0);
  const angle = tiltForItem(item.shortname, index, theme.wonkiness);
  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.58)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 4;
  if (icon) {
    containDraw(ctx, icon, -iconSize / 2, -iconSize / 2, iconSize, iconSize);
  } else {
    // Missing or offline icon: draw a clean letter tile instead of failing.
    const tile = iconSize * 0.82;
    ctx.fillStyle = hexToRgba(theme.frameColor, 0.24);
    ctx.beginPath();
    ctx.roundRect(-tile / 2, -tile / 2, tile, tile, 9);
    ctx.fill();
    ctx.fillStyle = hexToRgba(theme.textColor, 0.95);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${Math.round(iconSize * 0.42)}px ${fontFamily(true)}`;
    ctx.fillText(String(item.name ?? item.shortname ?? '?').slice(0, 2).toUpperCase(), 0, 1);
  }
  ctx.restore();

  if (Number(item.amount) > 1) {
    const label = `x${Number(item.amount)}`;
    ctx.font = `700 ${stackSize}px ${fontFamily(true)}`;
    const badgeWidth = Math.min(width - 8, ctx.measureText(label).width + 12);
    const badgeHeight = stackSize + 6;
    const badgeX = x + width - badgeWidth - 5;
    const badgeY = y + height - badgeHeight - 5;
    ctx.fillStyle = hexToRgba(theme.frameColor, 0.96);
    ctx.beginPath();
    ctx.roundRect(badgeX, badgeY, badgeWidth, badgeHeight, badgeHeight / 2);
    ctx.fill();
    ctx.fillStyle = '#0B0B0D';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, badgeX + badgeWidth / 2, badgeY + badgeHeight / 2 + 0.5);
  }
  ctx.restore();
}

function drawWatermark(ctx, image, theme, width, height) {
  if (!image || theme.watermarkPosition === 'off') return;
  ctx.save();
  if (theme.watermarkPosition === 'center') {
    const box = { x: (width - 460) / 2, y: (height - 200) / 2, width: 460, height: 200 };
    ctx.globalAlpha = 0.25;
    containDraw(ctx, image, box.x, box.y, box.width, box.height);
  } else if (theme.watermarkPosition === 'top-right') {
    ctx.globalAlpha = 0.92;
    containDraw(ctx, image, width - 28 - WATERMARK_MAX_WIDTH, 16, WATERMARK_MAX_WIDTH, WATERMARK_MAX_HEIGHT);
  } else {
    // Bottom-right reserved box beside the belt grid.
    const boxX = 936;
    const boxY = 530;
    const boxWidth = 236;
    const boxHeight = 106;
    const scale = Math.min(WATERMARK_MAX_WIDTH / image.width, WATERMARK_MAX_HEIGHT / image.height, 1.6);
    const drawWidth = Math.min(WATERMARK_MAX_WIDTH, image.width * scale);
    const drawHeight = Math.min(WATERMARK_MAX_HEIGHT, image.height * scale);
    ctx.globalAlpha = 0.92;
    ctx.drawImage(
      image,
      boxX + (boxWidth - drawWidth) / 2,
      boxY + (boxHeight - drawHeight) / 2,
      drawWidth,
      drawHeight,
    );
  }
  ctx.restore();
}

export async function renderKitCard({
  guildId,
  state,
  theme: rawTheme,
  serverName = 'Rust Server',
  invite = null,
  backgroundFile = undefined,
  watermarkFile = undefined,
} = {}) {
  prepareFonts();
  const theme = normalizeTheme(rawTheme);
  const width = KIT_CARD_WIDTH;
  const height = KIT_CARD_HEIGHT;
  const items = Array.isArray(state?.items) ? state.items : [];
  const kitName = String(state?.kitName ?? 'New Kit').slice(0, 60) || 'New Kit';
  const activeContainer = ['wear', 'belt', 'main'].includes(state?.activeContainer) ? state.activeContainer : 'belt';

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');

  // Background: uploaded art (cover fit) or the theme gradient.
  const bgPath = backgroundFile === undefined ? kitBrandingFile(guildId, 'background') : backgroundFile;
  const bgImage = await loadLocalImage(bgPath);
  if (bgImage) {
    coverDraw(ctx, bgImage, width, height);
  } else {
    const preset = kitCardPreset(theme.preset === 'custom' ? 'rust-dark' : theme.preset);
    const gradient = ctx.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, preset.background[0]);
    gradient.addColorStop(0.55, preset.background[1]);
    gradient.addColorStop(1, preset.background[2]);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);

    // Subtle diagonal sheen so a plain preset still reads like a card.
    ctx.save();
    ctx.strokeStyle = hexToRgba(theme.frameColor, 0.08);
    ctx.lineWidth = 1.5;
    for (let offset = -height; offset < width; offset += 54) {
      ctx.beginPath();
      ctx.moveTo(offset, height);
      ctx.lineTo(offset + height, 0);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Dark overlay and vignette keep item art readable on any background.
  const shade = ctx.createLinearGradient(0, 0, 0, height);
  shade.addColorStop(0, 'rgba(0, 0, 0, 0.24)');
  shade.addColorStop(0.55, 'rgba(0, 0, 0, 0.12)');
  shade.addColorStop(1, 'rgba(0, 0, 0, 0.48)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);

  const vignette = ctx.createRadialGradient(width / 2, height / 2, 140, width / 2, height / 2, 780);
  vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vignette.addColorStop(1, 'rgba(0, 0, 0, 0.55)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, width, height);

  const textColor = theme.textColor;
  const frameColor = theme.frameColor;

  // Header.
  ctx.save();
  ctx.fillStyle = hexToRgba(frameColor, 0.95);
  ctx.beginPath();
  ctx.roundRect(30, 24, 6, 60, 3);
  ctx.fill();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = hexToRgba(textColor, 0.68);
  ctx.font = `700 12px ${fontFamily(true)}`;
  ctx.fillText('KIT LOADOUT', 50, 38);

  const titleMax = theme.watermarkPosition === 'top-right' ? 880 : 1100;
  const titleSize = fitFont(ctx, kitName, titleMax, 36, 22, true);
  ctx.fillStyle = hexToRgba(textColor, 1);
  ctx.font = `700 ${titleSize}px ${fontFamily(true)}`;
  ctx.fillText(kitName, 48, 74);

  const containerLabels = { wear: 'Gear (Wear)', belt: 'Belt (Hotbar)', main: 'Inventory (Main)' };
  const subtitle = `${items.length} ITEM${items.length === 1 ? '' : 'S'}  ·  TARGET: ${containerLabels[activeContainer].toUpperCase()}`;
  ctx.fillStyle = hexToRgba(frameColor, 0.92);
  ctx.font = `700 13px ${fontFamily(true)}`;
  ctx.fillText(subtitle, 50, 96);

  ctx.strokeStyle = hexToRgba(frameColor, 0.3);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(30, 108);
  ctx.lineTo(width - 30, 108);
  ctx.stroke();
  ctx.restore();

  // Panel titles and grids.
  const counts = {
    wear: items.filter((item) => item.container === 'wear').length,
    belt: items.filter((item) => item.container === 'belt').length,
    main: items.filter((item) => item.container === 'main').length,
  };

  drawPanel(ctx, 28, 116, 242, 402, frameColor);
  drawPanel(ctx, 282, 116, 890, 402, frameColor);
  drawPanel(ctx, 28, 530, 896, 106, frameColor);

  const panelTitle = (label, count, cap, x, y) => {
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = hexToRgba(textColor, 0.94);
    ctx.font = `700 16px ${fontFamily(true)}`;
    ctx.fillText(label, x, y);
    const labelWidth = ctx.measureText(label).width;
    ctx.fillStyle = hexToRgba(frameColor, 0.95);
    ctx.font = `700 13px ${fontFamily(true)}`;
    ctx.fillText(`${count}/${cap}`, x + labelWidth + 10, y);
    ctx.restore();
  };
  panelTitle('GEAR (WEAR)', counts.wear, 7, 44, 143);
  panelTitle('INVENTORY (MAIN)', counts.main, 24, 298, 143);
  panelTitle('BELT (HOTBAR)', counts.belt, 6, 44, 557);

  // Load every item icon in parallel before drawing the slots.
  const icons = await Promise.all(items.map((item) => loadIcon(item.iconUrl)));
  const iconByShortname = new Map();
  items.forEach((item, index) => {
    if (!iconByShortname.has(item.shortname)) iconByShortname.set(item.shortname, icons[index]);
  });

  const gearItems = items.filter((item) => item.container === 'wear').slice(0, 7);
  const beltItems = items.filter((item) => item.container === 'belt').slice(0, 6);
  const mainItems = items.filter((item) => item.container === 'main').slice(0, 24);

  // Gear: 2×4 grid.
  for (let slot = 0; slot < 7; slot += 1) {
    const column = slot % 2;
    const row = Math.floor(slot / 2);
    const x = 42 + column * (103 + 8);
    const y = 158 + row * (76 + 8);
    const item = gearItems[slot] ?? null;
    drawSlot(ctx, {
      x,
      y,
      width: 103,
      height: 76,
      item,
      index: 100 + slot,
      theme,
      icon: item ? iconByShortname.get(item.shortname) ?? null : null,
      iconSize: 46,
      stackSize: 12,
    });
  }

  // Inventory: 6×4 grid.
  for (let slot = 0; slot < 24; slot += 1) {
    const column = slot % 6;
    const row = Math.floor(slot / 6);
    const x = 296 + column * (137 + 8);
    const y = 158 + row * (76 + 8);
    const item = mainItems[slot] ?? null;
    drawSlot(ctx, {
      x,
      y,
      width: 137,
      height: 76,
      item,
      index: 200 + slot,
      theme,
      icon: item ? iconByShortname.get(item.shortname) ?? null : null,
      iconSize: 46,
      stackSize: 12,
    });
  }

  // Belt: 6×1 grid.
  for (let slot = 0; slot < 6; slot += 1) {
    const x = 42 + slot * (138 + 8);
    const y = 568;
    const item = beltItems[slot] ?? null;
    drawSlot(ctx, {
      x,
      y,
      width: 138,
      height: 58,
      item,
      index: 300 + slot,
      theme,
      icon: item ? iconByShortname.get(item.shortname) ?? null : null,
      iconSize: 36,
      stackSize: 11,
    });
  }

  // Server watermark: uploaded logo, auto-fitted with its aspect ratio kept.
  const wmPath = watermarkFile === undefined ? kitBrandingFile(guildId, 'watermark') : watermarkFile;
  const watermark = await loadLocalImage(wmPath);
  drawWatermark(ctx, watermark, theme, width, height);

  // Footer: server name and Discord invite.
  ctx.save();
  ctx.strokeStyle = hexToRgba(frameColor, 0.24);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(30, 644);
  ctx.lineTo(width - 30, 644);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = hexToRgba(textColor, 0.9);
  ctx.font = `700 15px ${fontFamily(true)}`;
  const serverLabel = String(serverName || 'Rust Server').slice(0, 46);
  ctx.fillText(serverLabel, 32, 663);
  const serverWidth = ctx.measureText(serverLabel).width;

  if (invite) {
    ctx.fillStyle = hexToRgba(frameColor, 0.9);
    ctx.font = `400 13px ${fontFamily(false)}`;
    const inviteLabel = String(invite).slice(0, 64);
    const maxInviteWidth = width - 32 - 200 - (32 + serverWidth + 16);
    let label = inviteLabel;
    while (ctx.measureText(label).width > Math.max(80, maxInviteWidth) && label.length > 4) {
      label = label.slice(0, -1);
    }
    ctx.fillText(label, 32 + serverWidth + 14, 663);
  }

  ctx.textAlign = 'right';
  ctx.fillStyle = hexToRgba(textColor, 0.55);
  ctx.font = `400 12px ${fontFamily(false)}`;
  ctx.fillText('AstroBot · Kit Card', width - 32, 663);
  ctx.restore();

  return canvas.toBuffer('image/png');
}
