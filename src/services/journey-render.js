import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';

/**
 * Astro Journey collectible artwork.
 *
 * Everything is drawn at render time so a server needs no external art files.
 * Card categories have different colours and motifs; stamp tiers have their own
 * gradients and finishes. The passport avatar uses the Discord image when it can
 * be fetched, and falls back to a clean initial badge without blocking the card.
 */

const RARITY = Object.freeze({
  bronze: { main: '#d18b4a', deep: '#5b3215', glow: '#ffd6a8', label: 'BRONZE' },
  silver: { main: '#cbd5e1', deep: '#334155', glow: '#f8fafc', label: 'SILVER' },
  gold: { main: '#facc15', deep: '#713f12', glow: '#fef9c3', label: 'GOLD' },
  platinum: { main: '#67e8f9', deep: '#164e63', glow: '#cffafe', label: 'PLATINUM' },
  holographic: { main: '#e879f9', deep: '#4a044e', glow: '#fae8ff', label: 'HOLOGRAPHIC' },
});

const CATEGORY = Object.freeze({
  event: { main: '#8b5cf6', deep: '#2e1065', accent: '#c4b5fd', label: 'EVENT', motif: 'star' },
  rally: { main: '#f97316', deep: '#431407', accent: '#fdba74', label: 'RALLY', motif: 'chevron' },
  treasure: { main: '#22c55e', deep: '#052e16', accent: '#86efac', label: 'TREASURE', motif: 'diamond' },
  hot_zone: { main: '#ef4444', deep: '#450a0a', accent: '#fca5a5', label: 'HOT ZONE', motif: 'ring' },
  team: { main: '#38bdf8', deep: '#082f49', accent: '#bae6fd', label: 'TEAM', motif: 'link' },
  championship: { main: '#fbbf24', deep: '#451a03', accent: '#fde68a', label: 'CHAMPIONSHIP', motif: 'crown' },
  special_event: { main: '#ec4899', deep: '#500724', accent: '#fbcfe8', label: 'SPECIAL EVENT', motif: 'comet' },
});

let fontsReady = false;
function registerFonts() {
  if (fontsReady) return;
  fontsReady = true;
  try {
    GlobalFonts.registerFromPath('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 'JourneySans');
    GlobalFonts.registerFromPath('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 'JourneySansBold');
  } catch {
    // Fallback to sans-serif below.
  }
}

function family(bold = false) {
  registerFonts();
  const wanted = bold ? 'JourneySansBold' : 'JourneySans';
  return GlobalFonts.families?.some((entry) => entry.family === wanted) ? wanted : bold ? 'sans-serif' : 'sans-serif';
}

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function fitText(ctx, text, maxWidth) {
  let value = String(text ?? '');
  if (ctx.measureText(value).width <= maxWidth) return value;
  while (value.length > 1 && ctx.measureText(`${value}…`).width > maxWidth) value = value.slice(0, -1);
  return `${value}…`;
}

function drawBackdrop(ctx, width, height, deep, main) {
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, '#05070d');
  gradient.addColorStop(0.45, deep);
  gradient.addColorStop(1, '#04060b');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  // Fine tech grid.
  ctx.strokeStyle = 'rgba(255,255,255,0.045)';
  ctx.lineWidth = 1;
  for (let x = 24; x < width; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 24; y < height; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Diagonal holographic band.
  const band = ctx.createLinearGradient(width * 0.45, 0, width, height * 0.6);
  band.addColorStop(0, 'rgba(255,255,255,0)');
  band.addColorStop(0.5, `${main}30`);
  band.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = band;
  ctx.beginPath();
  ctx.moveTo(width * 0.52, 0);
  ctx.lineTo(width * 0.82, 0);
  ctx.lineTo(width * 0.46, height);
  ctx.lineTo(width * 0.16, height);
  ctx.closePath();
  ctx.fill();
}

function drawMotif(ctx, x, y, size, motif, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(2, size * 0.045);
  if (motif === 'star') {
    ctx.beginPath();
    for (let i = 0; i < 10; i += 1) {
      const radius = i % 2 === 0 ? size * 0.5 : size * 0.22;
      const angle = (Math.PI / 5) * i - Math.PI / 2;
      const px = Math.cos(angle) * radius;
      const py = Math.sin(angle) * radius;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
  } else if (motif === 'chevron') {
    for (let i = -1; i <= 1; i += 1) {
      ctx.beginPath();
      ctx.moveTo(-size * 0.38, i * size * 0.26 + size * 0.08);
      ctx.lineTo(0, i * size * 0.26 - size * 0.18);
      ctx.lineTo(size * 0.38, i * size * 0.26 + size * 0.08);
      ctx.stroke();
    }
  } else if (motif === 'diamond') {
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.5);
    ctx.lineTo(size * 0.4, 0);
    ctx.lineTo(0, size * 0.5);
    ctx.lineTo(-size * 0.4, 0);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.25);
    ctx.lineTo(size * 0.2, 0);
    ctx.lineTo(0, size * 0.25);
    ctx.lineTo(-size * 0.2, 0);
    ctx.closePath();
    ctx.fill();
  } else if (motif === 'ring') {
    for (let i = 0; i < 3; i += 1) {
      ctx.beginPath();
      ctx.arc(0, 0, size * (0.18 + i * 0.14), 0, Math.PI * 2);
      ctx.globalAlpha = 1 - i * 0.25;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.09, 0, Math.PI * 2);
    ctx.fill();
  } else if (motif === 'link') {
    for (const offset of [-0.2, 0.2]) {
      ctx.beginPath();
      ctx.arc(offset * size, 0, size * 0.26, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (motif === 'crown') {
    ctx.beginPath();
    ctx.moveTo(-size * 0.4, size * 0.28);
    ctx.lineTo(-size * 0.46, -size * 0.24);
    ctx.lineTo(-size * 0.16, 0);
    ctx.lineTo(0, -size * 0.42);
    ctx.lineTo(size * 0.16, 0);
    ctx.lineTo(size * 0.46, -size * 0.24);
    ctx.lineTo(size * 0.4, size * 0.28);
    ctx.closePath();
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(-size * 0.1, 0, size * 0.16, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(size * 0.05, -size * 0.2);
    ctx.lineTo(size * 0.48, -size * 0.34);
    ctx.moveTo(size * 0.05, 0.02);
    ctx.lineTo(size * 0.5, 0);
    ctx.moveTo(size * 0.05, size * 0.22);
    ctx.lineTo(size * 0.44, size * 0.34);
    ctx.stroke();
  }
  ctx.restore();
}

function drawProgressBar(ctx, x, y, width, height, ratio, color) {
  roundRect(ctx, x, y, width, height, height / 2);
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fill();
  const filled = Math.max(0, Math.min(1, Number(ratio) || 0)) * width;
  if (filled > 0) {
    roundRect(ctx, x, y, Math.max(height, filled), height, height / 2);
    const gradient = ctx.createLinearGradient(x, y, x + width, y);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, '#f0abfc');
    ctx.fillStyle = gradient;
    ctx.fill();
  }
}

function dateLabel(value) {
  if (!value) return '—';
  return new Date(Number(value)).toISOString().slice(0, 10);
}

async function loadAvatar(url) {
  if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    if (!response.ok) return null;
    const arrayBuffer = await response.arrayBuffer();
    return await loadImage(Buffer.from(arrayBuffer));
  } catch {
    return null;
  }
}

/**
 * Main Astro Journey passport card.
 */
export async function renderPassportCard({
  season,
  passport,
  user = {},
  gamertag = null,
  platform = null,
  level = {},
  completions = 0,
  stamps = 0,
  avatarUrl = null,
} = {}) {
  const width = 960;
  const height = 560;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  drawBackdrop(ctx, width, height, '#1e1b4b', '#8b5cf6');

  // Outer credential frame.
  ctx.strokeStyle = 'rgba(196,181,253,0.65)';
  ctx.lineWidth = 2;
  roundRect(ctx, 18, 18, width - 36, height - 36, 22);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  roundRect(ctx, 26, 26, width - 52, height - 52, 16);
  ctx.stroke();

  // Header.
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#c4b5fd';
  ctx.font = `bold 15px ${family(true)}`;
  ctx.fillText('ASTRO JOURNEY', 52, 64);
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold 34px ${family(true)}`;
  ctx.fillText(fitText(ctx, `SEASON ${season?.seasonNumber ?? '—'} · ${season?.name ?? 'Event Passport'}`, 560), 52, 106);
  ctx.fillStyle = 'rgba(226,232,240,0.72)';
  ctx.font = `14px ${family(false)}`;
  ctx.fillText(fitText(ctx, season?.theme || 'Event Passport · Verified season record', 560), 52, 130);

  // Season artwork panel (right).
  const artX = 700;
  const artY = 44;
  const artSize = 204;
  roundRect(ctx, artX, artY, artSize, artSize, 20);
  const artGradient = ctx.createLinearGradient(artX, artY, artX + artSize, artY + artSize);
  artGradient.addColorStop(0, '#312e81');
  artGradient.addColorStop(0.55, '#7c3aed');
  artGradient.addColorStop(1, '#db2777');
  ctx.fillStyle = artGradient;
  ctx.fill();
  ctx.save();
  roundRect(ctx, artX, artY, artSize, artSize, 20);
  ctx.clip();
  ctx.globalAlpha = 0.28;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.5;
  for (let r = 18; r < 190; r += 18) {
    ctx.beginPath();
    ctx.arc(artX + artSize / 2, artY + artSize / 2, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  drawMotif(ctx, artX + artSize / 2, artY + artSize / 2, 116, 'star', '#ffffff');
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = 2;
  roundRect(ctx, artX, artY, artSize, artSize, 20);
  ctx.stroke();
  ctx.fillStyle = '#e9d5ff';
  ctx.font = `bold 12px ${family(true)}`;
  ctx.textAlign = 'center';
  ctx.fillText('SEASON CREDENTIAL', artX + artSize / 2, artY + artSize + 24);

  // Avatar.
  const avatarX = 86;
  const avatarY = 198;
  const avatarSize = 104;
  const avatar = await loadAvatar(avatarUrl);
  ctx.save();
  ctx.beginPath();
  ctx.arc(avatarX, avatarY, avatarSize / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (avatar) {
    ctx.drawImage(avatar, avatarX - avatarSize / 2, avatarY - avatarSize / 2, avatarSize, avatarSize);
  } else {
    const avatarGradient = ctx.createLinearGradient(avatarX - 52, avatarY - 52, avatarX + 52, avatarY + 52);
    avatarGradient.addColorStop(0, '#38bdf8');
    avatarGradient.addColorStop(1, '#8b5cf6');
    ctx.fillStyle = avatarGradient;
    ctx.fillRect(avatarX - 52, avatarY - 52, avatarSize, avatarSize);
    const initial = String(user.displayName ?? user.username ?? user.name ?? 'A').trim().charAt(0).toUpperCase() || 'A';
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold 46px ${family(true)}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initial, avatarX, avatarY + 2);
  }
  ctx.restore();
  ctx.strokeStyle = '#e9d5ff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(avatarX, avatarY, avatarSize / 2, 0, Math.PI * 2);
  ctx.stroke();

  // Identity block.
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const name = String(user.displayName ?? user.username ?? 'Player').slice(0, 32);
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold 27px ${family(true)}`;
  ctx.fillText(fitText(ctx, name, 370), 158, 202);
  ctx.fillStyle = '#c4b5fd';
  ctx.font = `14px ${family(false)}`;
  ctx.fillText(fitText(ctx, gamertag ? `${String(platform ?? 'linked').toUpperCase()} · ${gamertag}` : 'No linked gamertag', 370), 158, 228);
  ctx.fillStyle = 'rgba(226,232,240,0.66)';
  ctx.font = `13px ${family(false)}`;
  ctx.fillText(`PASSPORT NO. ${passport?.passportNo ?? 'PENDING'}`, 158, 254);
  ctx.fillText(`ISSUED ${dateLabel(passport?.issuedAt)} · EXPIRES ${dateLabel(season?.endAt)}`, 158, 276);

  // Level and progress block.
  const boxY = 320;
  roundRect(ctx, 52, boxY, 600, 132, 16);
  ctx.fillStyle = 'rgba(2,6,23,0.62)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(196,181,253,0.3)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#c4b5fd';
  ctx.font = `bold 12px ${family(true)}`;
  ctx.fillText('SEASON LEVEL', 76, boxY + 28);
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold 34px ${family(true)}`;
  ctx.fillText(`${level?.level ?? passport?.level ?? 1}`, 76, boxY + 68);
  ctx.fillStyle = 'rgba(226,232,240,0.7)';
  ctx.font = `15px ${family(false)}`;
  ctx.fillText(`/ ${level?.totalLevels ?? season?.totalLevels ?? 50}`, 128, boxY + 66);
  ctx.fillStyle = '#a5b4fc';
  ctx.font = `13px ${family(false)}`;
  const needed = Number(level?.needed) || 0;
  const into = Number(level?.intoLevel) || 0;
  ctx.fillText(needed > 0 ? `${into} / ${needed} journey points to next level` : 'Maximum season level reached', 76, boxY + 94);
  drawProgressBar(ctx, 76, boxY + 106, 552, 12, needed > 0 ? into / needed : 1, '#8b5cf6');

  // Stat chips.
  const chipY = 472;
  const chips = [
    ['MISSIONS', String(completions)],
    ['STAMPS', String(stamps)],
    ['STATUS', passport?.status === 'archived' ? 'ARCHIVED' : season?.status === 'active' ? 'ACTIVE' : String(season?.status ?? '—').toUpperCase()],
  ];
  chips.forEach(([label, value], index) => {
    const x = 52 + index * 206;
    roundRect(ctx, x, chipY, 190, 48, 12);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fill();
    ctx.fillStyle = 'rgba(196,181,253,0.85)';
    ctx.font = `bold 11px ${family(true)}`;
    ctx.fillText(label, x + 14, chipY + 19);
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold 18px ${family(true)}`;
    ctx.fillText(fitText(ctx, value, 162), x + 14, chipY + 40);
  });

  // Credential machine-readable strip.
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.fillRect(0, height - 34, width, 34);
  ctx.fillStyle = 'rgba(226,232,240,0.5)';
  ctx.font = `12px ${family(false)}`;
  ctx.textAlign = 'left';
  ctx.fillText(
    `P<ASTROJOURNEY<<${String(passport?.passportNo ?? 'PENDING').replace(/[^A-Z0-9]/g, '<')}<<SEASON${season?.seasonNumber ?? 0}`,
    52,
    height - 13,
  );
  ctx.textAlign = 'right';
  ctx.fillText(`${dateLabel(season?.startAt)} > ${dateLabel(season?.endAt)}`, width - 52, height - 13);

  return canvas.toBuffer('image/png');
}

/**
 * Collectible mission card. Card artwork changes per category and rarity.
 */
export function renderMissionCard({
  mission,
  progress = 0,
  required = null,
  status = 'active',
  seasonName = '',
  username = '',
} = {}) {
  const width = 840;
  const height = 440;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const category = CATEGORY[mission?.category] ?? CATEGORY.event;
  const rarity = RARITY[mission?.rarity] ?? RARITY.bronze;
  drawBackdrop(ctx, width, height, category.deep, category.main);

  // Category artwork panel.
  const artX = 548;
  const artY = 34;
  const artSize = 250;
  roundRect(ctx, artX, artY, artSize, artSize, 18);
  const gradient = ctx.createLinearGradient(artX, artY, artX + artSize, artY + artSize);
  gradient.addColorStop(0, category.deep);
  gradient.addColorStop(0.55, category.main);
  gradient.addColorStop(1, rarity.deep);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.save();
  roundRect(ctx, artX, artY, artSize, artSize, 18);
  ctx.clip();
  ctx.globalAlpha = 0.2;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1;
  for (let offset = -artSize; offset < artSize * 2; offset += 22) {
    ctx.beginPath();
    ctx.moveTo(artX + offset, artY);
    ctx.lineTo(artX + offset - artSize, artY + artSize);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  drawMotif(ctx, artX + artSize / 2, artY + artSize / 2, 150, category.motif, '#ffffff');
  // Rarity finish.
  const finish = ctx.createLinearGradient(artX, artY, artX + artSize, artY + artSize);
  finish.addColorStop(0, 'rgba(255,255,255,0)');
  finish.addColorStop(0.45, `${rarity.main}55`);
  finish.addColorStop(0.55, 'rgba(255,255,255,0.35)');
  finish.addColorStop(0.65, `${rarity.glow}44`);
  finish.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = finish;
  ctx.fillRect(artX, artY, artSize, artSize);
  ctx.restore();
  ctx.strokeStyle = rarity.main;
  ctx.lineWidth = 3;
  roundRect(ctx, artX, artY, artSize, artSize, 18);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = category.accent;
  ctx.font = `bold 13px ${family(true)}`;
  ctx.fillText(`${category.label} CARD · ${rarity.label}`, 40, 56);
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold 28px ${family(true)}`;
  ctx.fillText(fitText(ctx, mission?.title ?? 'Mission', 480), 40, 94);
  if (seasonName) {
    ctx.fillStyle = 'rgba(226,232,240,0.6)';
    ctx.font = `12px ${family(false)}`;
    ctx.fillText(fitText(ctx, `Astro Journey · ${seasonName}`, 480), 40, 116);
  }

  // Description and requirement.
  ctx.fillStyle = 'rgba(226,232,240,0.82)';
  ctx.font = `14px ${family(false)}`;
  const description = String(mission?.description || 'Complete the verified objective to earn this stamp.').split('\n');
  let y = 150;
  for (const line of description.slice(0, 2)) {
    ctx.fillText(fitText(ctx, line, 480), 40, y);
    y += 20;
  }
  ctx.fillStyle = 'rgba(196,181,253,0.9)';
  ctx.font = `bold 12px ${family(true)}`;
  ctx.fillText('COMPLETION REQUIREMENT', 40, 212);
  ctx.fillStyle = '#e2e8f0';
  ctx.font = `14px ${family(false)}`;
  ctx.fillText(fitText(ctx, mission?.requirementText || `${required ?? mission?.target ?? 1} verified completion(s)`, 480), 40, 234);

  // Progress bar.
  const target = Number(required ?? mission?.target ?? 1) || 1;
  const current = Math.min(target, Math.max(0, Number(progress) || 0));
  ctx.fillStyle = 'rgba(196,181,253,0.9)';
  ctx.font = `bold 12px ${family(true)}`;
  ctx.fillText(`PROGRESS ${current} / ${target}`, 40, 280);
  drawProgressBar(ctx, 40, 292, 460, 14, current / target, category.main);

  // Stat line.
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold 18px ${family(true)}`;
  ctx.fillText(`${Number(mission?.points ?? 0)} JOURNEY POINTS`, 40, 340);

  // Status stamp.
  const statusText = String(status).toUpperCase();
  const statusColor = status === 'completed' ? '#22c55e' : status === 'expired' ? '#ef4444' : status === 'locked' ? '#94a3b8' : category.main;
  roundRect(ctx, 40, 360, 170, 34, 10);
  ctx.fillStyle = 'rgba(2,6,23,0.7)';
  ctx.fill();
  ctx.strokeStyle = statusColor;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = statusColor;
  ctx.font = `bold 13px ${family(true)}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(statusText, 125, 378);

  // Verification + owner strip.
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#86efac';
  ctx.font = `bold 12px ${family(true)}`;
  ctx.fillText('VERIFIED SOURCE', 230, 375);
  ctx.fillStyle = 'rgba(226,232,240,0.65)';
  ctx.font = `12px ${family(false)}`;
  ctx.fillText(fitText(ctx, `${username ? `Issued to ${username} · ` : ''}No manual progress`, 360), 230, 393);

  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.fillRect(0, height - 26, width, 26);
  ctx.fillStyle = 'rgba(226,232,240,0.55)';
  ctx.font = `11px ${family(false)}`;
  ctx.fillText(`AJ MISSION · ${String(mission?.id ?? 'DRAFT').slice(0, 28)}`, 40, height - 9);
  return canvas.toBuffer('image/png');
}

function drawStampShape(ctx, cx, cy, radius, rarity, label, name) {
  const theme = RARITY[rarity] ?? RARITY.bronze;
  const gradient = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
  gradient.addColorStop(0, theme.deep);
  gradient.addColorStop(0.5, theme.main);
  gradient.addColorStop(1, theme.deep);
  ctx.save();
  ctx.beginPath();
  const sides = rarity === 'holographic' ? 8 : rarity === 'platinum' ? 6 : 12;
  for (let i = 0; i < sides; i += 1) {
    const angle = (Math.PI * 2 * i) / sides - Math.PI / 2;
    const px = cx + Math.cos(angle) * radius;
    const py = cy + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.clip();
  // Rarity finish lines.
  ctx.strokeStyle = rarity === 'holographic' ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 1.5;
  for (let offset = -radius * 2; offset < radius * 2; offset += 10) {
    ctx.beginPath();
    ctx.moveTo(cx + offset, cy - radius);
    ctx.lineTo(cx + offset - radius, cy + radius);
    ctx.stroke();
  }
  if (rarity === 'gold' || rarity === 'platinum' || rarity === 'holographic') {
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.beginPath();
    ctx.arc(cx - radius * 0.3, cy - radius * 0.3, radius * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.beginPath();
  for (let i = 0; i < sides; i += 1) {
    const angle = (Math.PI * 2 * i) / sides - Math.PI / 2;
    const px = cx + Math.cos(angle) * radius;
    const py = cy + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.strokeStyle = theme.glow;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = theme.glow;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(radius * 0.2)}px ${family(true)}`;
  ctx.fillText(String(label).slice(0, 12), cx, cy - radius * 0.12);
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${Math.round(radius * 0.13)}px ${family(true)}`;
  ctx.fillText(fitText(ctx, String(name).slice(0, 20), radius * 1.35), cx, cy + radius * 0.22);
  ctx.fillStyle = theme.main;
  ctx.font = `bold ${Math.round(radius * 0.11)}px ${family(true)}`;
  ctx.fillText((RARITY[rarity]?.label ?? 'STAMP').slice(0, 14), cx, cy + radius * 0.48);
}

/**
 * Passport stamp page artwork: earned stamps as collectible emblems.
 */
export function renderStampPage({ title = 'Event participation', subtitle = '', stamps = [] } = {}) {
  const width = 900;
  const height = 520;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  drawBackdrop(ctx, width, height, '#111827', '#6366f1');
  ctx.strokeStyle = 'rgba(196,181,253,0.4)';
  ctx.lineWidth = 2;
  roundRect(ctx, 16, 16, width - 32, height - 32, 18);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#c4b5fd';
  ctx.font = `bold 13px ${family(true)}`;
  ctx.fillText('ASTRO JOURNEY · PASSPORT STAMP ARCHIVE', 44, 54);
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold 28px ${family(true)}`;
  ctx.fillText(fitText(ctx, title, 800), 44, 90);
  if (subtitle) {
    ctx.fillStyle = 'rgba(226,232,240,0.68)';
    ctx.font = `13px ${family(false)}`;
    ctx.fillText(fitText(ctx, subtitle, 800), 44, 114);
  }

  if (!Array.isArray(stamps) || stamps.length === 0) {
    ctx.fillStyle = 'rgba(226,232,240,0.6)';
    ctx.font = `18px ${family(false)}`;
    ctx.textAlign = 'center';
    ctx.fillText('No stamps on this page yet.', width / 2, height / 2 + 10);
    ctx.font = `13px ${family(false)}`;
    ctx.fillText('Complete verified missions to earn collectible passport stamps.', width / 2, height / 2 + 40);
    return canvas.toBuffer('image/png');
  }

  const slots = stamps.slice(0, 6);
  const columns = slots.length <= 3 ? slots.length : 3;
  const cellWidth = 820 / columns;
  slots.forEach((stamp, index) => {
    const col = index % columns;
    const row = Math.floor(index / columns);
    const cx = 40 + col * cellWidth + cellWidth / 2;
    const cy = 205 + row * 195;
    drawStampShape(ctx, cx, cy, 68, stamp.rarity, stamp.category, stamp.name);
    ctx.fillStyle = 'rgba(226,232,240,0.7)';
    ctx.font = `11px ${family(false)}`;
    ctx.textAlign = 'center';
    ctx.fillText(fitText(ctx, `Awarded ${dateLabel(stamp.awardedAt)}`, cellWidth - 20), cx, cy + 92);
  });
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.fillRect(0, height - 26, width, 26);
  ctx.fillStyle = 'rgba(226,232,240,0.5)';
  ctx.font = `11px ${family(false)}`;
  ctx.textAlign = 'left';
  ctx.fillText(`${stamps.length} stamp(s) on this page · verified mission completions only`, 40, height - 9);
  return canvas.toBuffer('image/png');
}

/** One stamp emblem as a standalone PNG (used by previews and future web cards). */
export function renderStampArt({ rarity = 'bronze', category = 'event', name = 'Stamp' } = {}) {
  const size = 256;
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const theme = CATEGORY[category] ?? CATEGORY.event;
  ctx.fillStyle = '#05070d';
  ctx.fillRect(0, 0, size, size);
  ctx.globalAlpha = 0.25;
  ctx.fillStyle = theme.main;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.45, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
  drawStampShape(ctx, size / 2, size / 2, 96, rarity, category, name);
  return canvas.toBuffer('image/png');
}

export function journeyArtThemes() {
  return { categories: Object.keys(CATEGORY), rarities: Object.keys(RARITY) };
}
