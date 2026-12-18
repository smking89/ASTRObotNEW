import crypto from 'node:crypto';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { ICON_ART } from './icon-art.js';

/** PNG size used for application emoji uploads and freshness checks. */
export const ICON_PNG_SIZE = 128;

/** SVG markup for one icon key. */
export function iconSvg(key, size = ICON_PNG_SIZE) {
  const art = ICON_ART[key];
  if (!art) throw new Error(`Unknown icon key: ${key}`);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}"`,
    ' fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">',
    art.body,
    '</svg>',
  ].join('');
}

/** Renders one icon to the exact PNG bytes that Discord stores. */
export async function iconPng(key, size = ICON_PNG_SIZE) {
  const image = await loadImage(Buffer.from(iconSvg(key, size)));
  const canvas = createCanvas(size, size);
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, size, size);
  context.drawImage(image, 0, 0, size, size);
  return canvas.encode('png');
}

/** SHA-256 of the icon PNG bytes. */
export async function iconHash(key, size = ICON_PNG_SIZE) {
  return crypto.createHash('sha256').update(await iconPng(key, size)).digest('hex');
}
