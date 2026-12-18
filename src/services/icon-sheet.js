import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';
import { ICON_ART } from '../ui/icon-art.js';

const DATA_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data/app-emojis.json');
const WIDTH = 1200;
const COLUMNS = 6;
const TILE_W = 176;
const TILE_H = 150;
const GAP = 14;
const MARGIN_X = 37;
const HEADER_H = 104;
const FOOTER_H = 44;
const ICON_SIZE = 58;

let fontsReady = false;
function prepareFonts() {
  if (fontsReady) return;
  fontsReady = true;
  try {
    GlobalFonts.registerFromPath('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 'AstroSans');
    GlobalFonts.registerFromPath('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 'AstroSansBold');
  } catch {
    // System fonts are fine when the bundled ones are unavailable.
  }
}
const family = (bold) => {
  const wanted = bold ? 'AstroSansBold' : 'AstroSans';
  const available = GlobalFonts.families?.some((entry) => entry.family === wanted);
  return available ? wanted : 'sans-serif';
};

/** Reads uploaded application emoji ids. Returns an empty map when the file is missing. */
export function appEmojiIds() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function svgFor(key) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="128" height="128" fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ICON_ART[key].body}</svg>`;
}

function roundRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

/** Renders a contact sheet with every icon key, its app emoji id and missing upload flags. */
export async function renderIconSheet({ ids = appEmojiIds() } = {}) {
  prepareFonts();
  const keys = Object.keys(ICON_ART);
  const missing = keys.filter((key) => !ids[key]);
  const rows = Math.ceil(keys.length / COLUMNS);
  const gridH = rows * TILE_H + Math.max(0, rows - 1) * GAP;
  const height = HEADER_H + gridH + FOOTER_H;
  const canvas = createCanvas(WIDTH, height);
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#111214';
  ctx.fillRect(0, 0, WIDTH, height);

  ctx.fillStyle = '#f2f3f5';
  ctx.font = `bold 34px ${family(true)}`;
  ctx.textBaseline = 'top';
  ctx.fillText('AstroBot icons', MARGIN_X, 30);
  ctx.fillStyle = missing.length > 0 ? '#f87171' : '#4ade80';
  ctx.font = `18px ${family(false)}`;
  ctx.fillText(
    `${keys.length} icons · ${keys.length - missing.length} uploaded · ${missing.length} missing`,
    MARGIN_X,
    72,
  );

  const images = new Map();
  await Promise.all(
    keys.map(async (key) => {
      try {
        images.set(key, await loadImage(Buffer.from(svgFor(key))));
      } catch {
        images.set(key, null);
      }
    }),
  );

  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    const col = index % COLUMNS;
    const row = Math.floor(index / COLUMNS);
    const x = MARGIN_X + col * (TILE_W + GAP);
    const y = HEADER_H + row * (TILE_H + GAP);
    const uploaded = Boolean(ids[key]);

    ctx.fillStyle = '#1e2126';
    roundRect(ctx, x, y, TILE_W, TILE_H, 12);
    ctx.fill();
    ctx.strokeStyle = uploaded ? '#3a3f47' : '#b91c1c';
    ctx.lineWidth = uploaded ? 1.5 : 2.5;
    ctx.stroke();

    const image = images.get(key);
    if (image) {
      ctx.drawImage(image, x + (TILE_W - ICON_SIZE) / 2, y + 16, ICON_SIZE, ICON_SIZE);
    }

    ctx.textAlign = 'center';
    ctx.fillStyle = '#f2f3f5';
    ctx.font = `bold 16px ${family(true)}`;
    ctx.fillText(key, x + TILE_W / 2, y + 88, TILE_W - 16);

    ctx.font = `12px ${family(false)}`;
    ctx.fillStyle = uploaded ? '#86efac' : '#f87171';
    ctx.fillText(uploaded ? `id ${ids[key]}` : 'MISSING upload', x + TILE_W / 2, y + 116, TILE_W - 16);
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = '#9ca3af';
  ctx.font = `14px ${family(false)}`;
  ctx.fillText(
    missing.length > 0 ? `Missing uploads: ${missing.join(', ')}` : 'Every icon has an application emoji id.',
    MARGIN_X,
    height - 30,
    WIDTH - MARGIN_X * 2,
  );

  return {
    buffer: await canvas.encode('png'),
    count: keys.length,
    uploaded: keys.length - missing.length,
    missing,
    width: WIDTH,
    height,
  };
}
