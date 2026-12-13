import { createCanvas, GlobalFonts } from '@napi-rs/canvas';

/**
 * Dark KPI card for /analytics. Six tiles, each with a label, a big value and a
 * trend line. Falls back to null when the canvas cannot load, so the panel can
 * still show the same numbers in an embed.
 */

let fontsReady = false;
function prepareFonts() {
  if (fontsReady) return;
  fontsReady = true;
  try {
    GlobalFonts.registerFromPath('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 'AstroSans');
    GlobalFonts.registerFromPath('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 'AstroSansBold');
  } catch {
    // System fonts are fine.
  }
}

const family = (bold) => (GlobalFonts.families?.some((entry) => entry.family === (bold ? 'AstroSansBold' : 'AstroSans'))
  ? bold ? 'AstroSansBold' : 'AstroSans'
  : 'sans-serif');

const short = (value, limit = 16) => {
  const text = String(value ?? '');
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
};

function trendText(entry) {
  if (entry?.trend === undefined || entry.trend === null) return '';
  if (entry.trend === 0) return 'no change';
  return `${entry.trend > 0 ? '▲' : '▼'} ${Math.abs(entry.trend)}% vs before`;
}

export function renderAnalyticsCard({ title = 'Server Intelligence', subtitle = '', kpis = [], footer = '' } = {}) {
  try {
    prepareFonts();
    const width = 1200;
    const height = 640;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');

    const gradient = ctx.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, '#0b1220');
    gradient.addColorStop(1, '#131c2e');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = '#8fb6ff';
    ctx.font = `22px ${family(false)}`;
    ctx.fillText('ASTROBOT · SERVER INTELLIGENCE', 56, 64);

    ctx.fillStyle = '#ffffff';
    ctx.font = `44px ${family(true)}`;
    ctx.fillText(short(title, 34), 56, 122);

    if (subtitle) {
      ctx.fillStyle = '#93a4c0';
      ctx.font = `22px ${family(false)}`;
      ctx.fillText(short(subtitle, 80), 56, 158);
    }

    const tiles = kpis.slice(0, 6);
    const columns = 3;
    const tileWidth = (width - 112 - 2 * 24) / columns;
    const tileHeight = 170;

    tiles.forEach((entry, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const x = 56 + column * (tileWidth + 24);
      const y = 196 + row * (tileHeight + 24);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.beginPath();
      ctx.roundRect(x, y, tileWidth, tileHeight, 18);
      ctx.fill();
      ctx.strokeStyle = 'rgba(143, 182, 255, 0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = '#93a4c0';
      ctx.font = `20px ${family(false)}`;
      ctx.fillText(short(entry.label, 24), x + 24, y + 44);

      ctx.fillStyle = '#ffffff';
      ctx.font = `52px ${family(true)}`;
      ctx.fillText(short(entry.value, 12), x + 24, y + 108);

      const trend = trendText(entry);
      ctx.fillStyle = entry?.trend > 0 ? '#5be49b' : entry?.trend < 0 ? '#ff7b72' : '#93a4c0';
      ctx.font = `20px ${family(false)}`;
      if (trend) ctx.fillText(short(trend, 28), x + 24, y + 146);
    });

    if (footer) {
      ctx.fillStyle = '#6f809c';
      ctx.font = `18px ${family(false)}`;
      ctx.fillText(short(footer, 100), 56, height - 30);
    }

    return canvas.toBuffer('image/png');
  } catch {
    return null;
  }
}
