import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { COLORS } from '../config/constants.js';

/** Code characters that cannot be confused: no O/0, I/1, S/5. */
const ALPHABET = 'ABCDEFGHJKLMNPQRTUVWXYZ2346789';

export function randomChallengeCode(length = 5) {
  let code = '';
  for (let index = 0; index < length; index += 1) {
    code += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  }
  return code;
}

let fontsReady = false;
function prepareFonts() {
  if (fontsReady) return;
  fontsReady = true;
  try {
    GlobalFonts.registerFromPath('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 'AstroSansBold');
  } catch {
    // System fonts are a fine fallback.
  }
}

const family = () => (GlobalFonts.families?.some((entry) => entry.family === 'AstroSansBold') ? 'AstroSansBold' : 'sans-serif');

/** A small, noisy image. A person can read it; a simple bot cannot. */
export function buildChallengeImage(code, width = 380, height = 140) {
  prepareFonts();
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, '#111827');
  gradient.addColorStop(1, '#1f2937');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  for (let index = 0; index < 10; index += 1) {
    ctx.beginPath();
    ctx.moveTo(Math.random() * width, Math.random() * height);
    ctx.bezierCurveTo(
      Math.random() * width,
      Math.random() * height,
      Math.random() * width,
      Math.random() * height,
      Math.random() * width,
      Math.random() * height,
    );
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  for (let index = 0; index < 90; index += 1) {
    ctx.fillRect(Math.random() * width, Math.random() * height, 2, 2);
  }

  const text = String(code ?? '');
  const step = Math.min(64, (width - 70) / Math.max(1, text.length));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let index = 0; index < text.length; index += 1) {
    ctx.save();
    const x = 46 + step * index + step / 2;
    const y = height / 2 + (Math.random() * 18 - 9);
    ctx.translate(x, y);
    ctx.rotate((Math.random() - 0.5) * 0.42);
    ctx.fillStyle = index % 2 === 0 ? '#ffffff' : '#ff6b6b';
    ctx.font = `700 52px ${family()}`;
    ctx.fillText(text[index], 0, 0);
    ctx.restore();
  }

  ctx.strokeStyle = `#${COLORS.brand.toString(16).padStart(6, '0')}`;
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, width - 3, height - 3);
  return canvas.toBuffer('image/png');
}
