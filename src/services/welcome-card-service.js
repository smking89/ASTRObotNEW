import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';
import { getGuildSettings } from '../db/repositories/guilds.js';

/**
 * Welcome card: 1100 × 500, drawn on the bot host at join time.
 *
 * Layout:
 *   background (owner upload or preset), 35% dark overlay
 *   avatar 180 px at x = 70, centred, with a ring
 *   text at x = 280: eyebrow, name (auto-shrink), member pill, inviter
 *   logo 120 × 120 at the top right, 32 px padding, hidden when absent
 *   bottom bar (40 px): Powered by AstroBot · © YEAR AstroBot
 */

export const WELCOME_CARD_WIDTH = 1100;
export const WELCOME_CARD_HEIGHT = 500;
export const WELCOME_LOGO_SIZE = 120;
export const WELCOME_AVATAR_SIZE = 180;

export const WELCOME_PRESETS = Object.freeze([
  { id: 'ember', label: 'Ember', colors: ['#1b0b0b', '#b91c1c', '#f97316'] },
  { id: 'ocean', label: 'Ocean', colors: ['#04121f', '#0369a1', '#22d3ee'] },
  { id: 'forest', label: 'Forest', colors: ['#071a12', '#15803d', '#84cc16'] },
  { id: 'neon', label: 'Neon', colors: ['#12061f', '#7e22ce', '#ec4899'] },
  { id: 'sunset', label: 'Sunset', colors: ['#1b0b1a', '#ea580c', '#f43f5e'] },
  { id: 'grid', label: 'Grid', colors: ['#0b0f19', '#0284c7', '#64748b'] },
]);

let fontsReady = false;
function prepareFonts() {
  if (fontsReady) return;
  fontsReady = true;
  try {
    GlobalFonts.registerFromPath('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 'AstroSans');
    GlobalFonts.registerFromPath('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 'AstroSansBold');
  } catch {
    // System fonts are a fine fallback.
  }
}

const family = (bold) => {
  const wanted = bold ? 'AstroSansBold' : 'AstroSans';
  return GlobalFonts.families?.some((entry) => entry.family === wanted) ? wanted : 'sans-serif';
};

function baseDir() {
  return process.env.WELCOME_CARD_DIR || path.join(process.cwd(), 'data', 'welcome');
}

function dirFor(guildId) {
  return path.join(baseDir(), String(guildId));
}

export function welcomeAssetFile(guildId, kind) {
  const file = path.join(dirFor(guildId), `${kind}.png`);
  return fs.existsSync(file) ? file : null;
}

// Static art and uploads change rarely. Keep them decoded, keyed by mtime, so
// a join only pays for the avatar fetch and the draw.
const assetCache = new Map();
async function cachedImage(file) {
  try {
    const stat = fs.statSync(file);
    const key = `${file}:${stat.mtimeMs}`;
    if (assetCache.has(key)) return assetCache.get(key);
    const image = await loadImage(file);
    if (assetCache.size > 40) assetCache.clear();
    assetCache.set(key, image);
    return image;
  } catch {
    return null;
  }
}

function cover(ctx, image, width, height) {
  const scale = Math.max(width / image.width, height / image.height);
  ctx.drawImage(
    image,
    (width - image.width * scale) / 2,
    (height - image.height * scale) / 2,
    image.width * scale,
    image.height * scale,
  );
}

function contain(ctx, image, x, y, width, height) {
  const scale = Math.min(width / image.width, height / image.height);
  ctx.drawImage(image, x + (width - image.width * scale) / 2, y + (height - image.height * scale) / 2, image.width * scale, image.height * scale);
}

/** Background is centre-cropped to 1100×500; logo is kept inside 240×240. */
export async function saveWelcomeAsset({ guildId, kind, buffer }) {
  if (!['background', 'logo'].includes(kind)) throw new Error('Unknown welcome asset.');
  const image = await loadImage(Buffer.from(buffer));
  const canvas =
    kind === 'background'
      ? createCanvas(WELCOME_CARD_WIDTH, WELCOME_CARD_HEIGHT)
      : createCanvas(WELCOME_LOGO_SIZE * 2, WELCOME_LOGO_SIZE * 2);
  const ctx = canvas.getContext('2d');
  if (kind === 'background') cover(ctx, image, canvas.width, canvas.height);
  else contain(ctx, image, 0, 0, canvas.width, canvas.height);

  fs.mkdirSync(dirFor(guildId), { recursive: true });
  const file = path.join(dirFor(guildId), `${kind}.png`);
  fs.writeFileSync(file, canvas.toBuffer('image/png'));
  return file;
}

export function removeWelcomeAsset(guildId, kind) {
  const file = path.join(dirFor(guildId), `${kind}.png`);
  if (!fs.existsSync(file)) return false;
  fs.unlinkSync(file);
  return true;
}

export function welcomeCardConfig(guildId) {
  const raw = getGuildSettings(guildId)?.onboarding?.welcome?.card ?? {};
  const preset = WELCOME_PRESETS.some((entry) => entry.id === raw.preset) ? raw.preset : 'ember';
  return {
    enabled: raw.enabled === true,
    preset,
    greeting: String(raw.greeting ?? 'Welcome to {server}').slice(0, 120),
    showInviter: raw.showInviter !== false,
    hasBackground: Boolean(welcomeAssetFile(guildId, 'background')),
    hasLogo: Boolean(welcomeAssetFile(guildId, 'logo')),
  };
}

function presetBackground(ctx, preset) {
  const colors = (WELCOME_PRESETS.find((entry) => entry.id === preset) ?? WELCOME_PRESETS[0]).colors;
  const gradient = ctx.createLinearGradient(0, 0, WELCOME_CARD_WIDTH, WELCOME_CARD_HEIGHT);
  gradient.addColorStop(0, colors[0]);
  gradient.addColorStop(0.55, colors[1]);
  gradient.addColorStop(1, colors[2]);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, WELCOME_CARD_WIDTH, WELCOME_CARD_HEIGHT);

  ctx.save();
  ctx.globalAlpha = 0.18;
  if (preset === 'grid') {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    for (let x = 0; x < WELCOME_CARD_WIDTH; x += 44) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, WELCOME_CARD_HEIGHT);
      ctx.stroke();
    }
    for (let y = 0; y < WELCOME_CARD_HEIGHT; y += 44) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(WELCOME_CARD_WIDTH, y);
      ctx.stroke();
    }
  } else {
    for (let index = 0; index < 10; index += 1) {
      ctx.beginPath();
      ctx.arc(140 + index * 120, 70 + ((index * 97) % 340), 74 + (index % 4) * 36, 0, Math.PI * 2);
      ctx.fillStyle = index % 2 ? '#ffffff' : colors[2];
      ctx.globalAlpha = index % 2 ? 0.04 : 0.1;
      ctx.fill();
    }
  }
  ctx.restore();
}

function displayName(member) {
  return String(member?.displayName ?? member?.user?.globalName ?? member?.user?.username ?? 'New member').slice(0, 40);
}

function fillCardText(text, member, serverName) {
  return String(text ?? '')
    .replaceAll('{user}', member.user?.username ?? 'member')
    .replaceAll('{username}', member.user?.username ?? 'member')
    .replaceAll('{server}', serverName)
    .replaceAll('{memberCount}', String(member.guild?.memberCount ?? 0));
}

function fitText(ctx, text, maxWidth, startSize, minSize) {
  let size = startSize;
  while (size > minSize) {
    ctx.font = `700 ${size}px ${family(true)}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 2;
  }
  return size;
}

async function loadRemote(url) {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    return await loadImage(Buffer.from(await response.arrayBuffer()));
  } catch {
    return null;
  }
}

/** Draws one card. Returns a PNG buffer. */
export async function buildWelcomeCard({ member, inviter = null, inviteCount = 0, config = null } = {}) {
  if (!member?.guild) throw new Error('The welcome card needs a guild member.');
  prepareFonts();
  const card = config ?? welcomeCardConfig(member.guild.id);
  const settings = getGuildSettings(member.guild.id);
  const serverName = String(settings?.serverName ?? member.guild.name ?? 'the server').slice(0, 36);

  const canvas = createCanvas(WELCOME_CARD_WIDTH, WELCOME_CARD_HEIGHT);
  const ctx = canvas.getContext('2d');

  const backgroundFile = welcomeAssetFile(member.guild.id, 'background');
  const background = backgroundFile ? await cachedImage(backgroundFile) : null;
  if (background) cover(ctx, background, WELCOME_CARD_WIDTH, WELCOME_CARD_HEIGHT);
  else presetBackground(ctx, card.preset);

  // Readable white text on any upload.
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(0, 0, WELCOME_CARD_WIDTH, WELCOME_CARD_HEIGHT);

  const avatarUrl =
    member.displayAvatarURL?.({ extension: 'png', size: 256 }) ??
    member.user?.displayAvatarURL?.({ extension: 'png', size: 256 }) ??
    null;
  const avatar = avatarUrl ? await loadRemote(avatarUrl) : null;
  const avatarCenterX = 70 + WELCOME_AVATAR_SIZE / 2;
  const avatarCenterY = WELCOME_CARD_HEIGHT / 2;
  const radius = WELCOME_AVATAR_SIZE / 2;

  if (avatar) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(avatarCenterX, avatarCenterY, radius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(avatar, avatarCenterX - radius, avatarCenterY - radius, WELCOME_AVATAR_SIZE, WELCOME_AVATAR_SIZE);
    ctx.restore();
  } else {
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.beginPath();
    ctx.arc(avatarCenterX, avatarCenterY, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 68px ${family(true)}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(displayName(member).slice(0, 1).toUpperCase(), avatarCenterX, avatarCenterY + 2);
  }
  ctx.strokeStyle = '#F80801';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(avatarCenterX, avatarCenterY, radius + 4, 0, Math.PI * 2);
  ctx.stroke();

  // Text stack.
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const textX = 280;
  const eyebrow = fillCardText(card.greeting, member, serverName).toUpperCase().slice(0, 68);
  const eyebrowSize = fitText(ctx, eyebrow, 640, 19, 13);
  ctx.fillStyle = '#ff6b6b';
  ctx.font = `700 ${eyebrowSize}px ${family(true)}`;
  ctx.fillText(eyebrow, textX, 196);

  const name = displayName(member);
  const nameSize = fitText(ctx, name, 690, 36, 24);
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${nameSize}px ${family(true)}`;
  ctx.fillText(name, textX, 246);

  // Member pill.
  const memberText = `Member #${Number(member.guild.memberCount ?? 0).toLocaleString('en-US')}`;
  ctx.font = `600 18px ${family(true)}`;
  const pillWidth = ctx.measureText(memberText).width + 34;
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath();
  ctx.roundRect(textX, 270, pillWidth, 36, 18);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillText(memberText, textX + 17, 295);

  if (card.showInviter && inviter?.inviterName) {
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.font = `400 18px ${family(false)}`;
    const suffix = Number(inviteCount) > 0 ? ` · ${inviteCount} invite${Number(inviteCount) === 1 ? '' : 's'}` : '';
    ctx.fillText(`Invited by ${String(inviter.inviterName).slice(0, 26)}${suffix}`, textX, 338);
  }

  // Top-right logo slot. No plate and no fallback: hidden until the owner adds one.
  const logoFile = welcomeAssetFile(member.guild.id, 'logo');
  const logo = logoFile ? await cachedImage(logoFile) : null;
  if (logo) contain(ctx, logo, WELCOME_CARD_WIDTH - 32 - WELCOME_LOGO_SIZE, 32, WELCOME_LOGO_SIZE, WELCOME_LOGO_SIZE);

  // Bottom brand bar.
  const barY = WELCOME_CARD_HEIGHT - 40;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(0, barY, WELCOME_CARD_WIDTH, 40);

  ctx.fillStyle = '#F80801';
  ctx.beginPath();
  ctx.roundRect(32, barY + 12, 16, 16, 4);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 11px ${family(true)}`;
  ctx.textAlign = 'center';
  ctx.fillText('A', 40, barY + 24);
  ctx.textAlign = 'left';
  ctx.font = `600 14px ${family(true)}`;
  ctx.fillText('Powered by AstroBot', 58, barY + 25);

  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.font = `400 13px ${family(false)}`;
  ctx.fillText(`© ${new Date().getFullYear()} AstroBot`, WELCOME_CARD_WIDTH - 32, barY + 25);

  return canvas.toBuffer('image/png');
}
