import { createCanvas } from '@napi-rs/canvas';
import { getDb } from '../db/index.js';
import {
  DEFAULT_WORLD_SIZE,
  describeGuildMap,
  getGuildMapInfo,
  normalizeWorldSize,
  rustGridColumn,
  rustGridRef,
} from './map-info-service.js';
import { listWarZones } from './war-map-service.js';

const DAY_MS = 86_400_000;
const CELL_SIZE = 100;
const TEAM_PALETTE = Object.freeze([
  '#ef4444',
  '#3b82f6',
  '#22c55e',
  '#a855f7',
  '#f97316',
  '#14b8a6',
  '#ec4899',
  '#eab308',
  '#84cc16',
  '#06b6d4',
]);

/** Stores one kill or event point. Bad coordinates are ignored. */
export function recordDangerPoint({ guildId, kind = 'pvp_kill', x, y = null, z, now = Date.now() } = {}) {
  if (!guildId) return null;
  const px = Number(x);
  const pz = Number(z);
  if (!Number.isFinite(px) || !Number.isFinite(pz)) return null;
  const py = y == null || !Number.isFinite(Number(y)) ? null : Number(y);
  const result = getDb()
    .prepare('INSERT INTO danger_points (guild_id, kind, x, y, z, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(String(guildId), String(kind || 'pvp_kill').slice(0, 30), px, py, pz, Number(now));
  return { id: Number(result.lastInsertRowid), guildId: String(guildId), kind: String(kind || 'pvp_kill'), x: px, y: py, z: pz };
}

function cellKey(x, z) {
  return `${Math.floor(Number(x) / CELL_SIZE)}:${Math.floor(Number(z) / CELL_SIZE)}`;
}

/** Groups recent points into 100 m cells and returns top hotspots. */
export function heatmapSummary(guildId, { days = 14, now = Date.now(), worldSize = null } = {}) {
  const windowDays = Math.max(1, Math.min(90, Number(days) || 14));
  const size = normalizeWorldSize(worldSize ?? getGuildMapInfo(guildId).worldSize);
  const since = Number(now) - windowDays * DAY_MS;
  const rows = getDb()
    .prepare('SELECT kind, x, z FROM danger_points WHERE guild_id = ? AND created_at >= ?')
    .all(String(guildId), since);
  const cells = new Map();
  for (const row of rows) {
    const key = cellKey(row.x, row.z);
    const cx = Math.floor(Number(row.x) / CELL_SIZE);
    const cz = Math.floor(Number(row.z) / CELL_SIZE);
    const cell = cells.get(key) ?? {
      key,
      cx,
      cz,
      x: cx * CELL_SIZE + CELL_SIZE / 2,
      z: cz * CELL_SIZE + CELL_SIZE / 2,
      count: 0,
      pvp: 0,
      npc: 0,
      event: 0,
    };
    cell.count += 1;
    if (row.kind === 'npc_kill') cell.npc += 1;
    else if (row.kind === 'event') cell.event += 1;
    else cell.pvp += 1;
    cells.set(key, cell);
  }
  const maxPvp = Math.max(0, ...[...cells.values()].map((cell) => cell.pvp));
  for (const cell of cells.values()) {
    cell.level = cell.pvp <= 0 ? null : cell.pvp >= maxPvp * 0.6 ? 'red' : 'yellow';
  }
  const hotspots = [...cells.values()]
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    .slice(0, 12)
    .map((cell) => ({ ...cell, grid: rustGridRef(cell.x, cell.z, size) }));
  const suggestion = hotspots[0]
    ? {
        kind: 'pvp_hotspot',
        x: hotspots[0].x,
        z: hotspots[0].z,
        grid: hotspots[0].grid,
        reason: `${hotspots[0].count} recent kill/event point(s) here.`,
      }
    : null;
  return { total: rows.length, days: windowDays, hotspots, suggestion, cells, maxPvp, worldSize: size };
}

function hexToRgba(hex, alpha) {
  const clean = String(hex).replace('#', '');
  const value = Number.parseInt(clean, 16);
  if (!Number.isFinite(value)) return `rgba(148,163,184,${alpha})`;
  return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${alpha})`;
}

function teamColor(zone) {
  const raw = zone.owner_color;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return `#${Math.max(0, Math.min(0xffffff, Math.trunc(raw))).toString(16).padStart(6, '0')}`;
  }
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (/^#?[0-9a-f]{6}$/i.test(text)) return `#${text.replace('#', '').toLowerCase()}`;
    if (/^\d+$/.test(text)) {
      const numeric = Number(text);
      if (Number.isFinite(numeric)) {
        return `#${Math.max(0, Math.min(0xffffff, Math.trunc(numeric))).toString(16).padStart(6, '0')}`;
      }
    }
  }
  const seed = String(zone.owner_team_id ?? zone.id ?? '');
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  return TEAM_PALETTE[hash % TEAM_PALETTE.length];
}

function seedNumber(seed) {
  const text = String(seed ?? 'astrobot');
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Draws a Rust-style schematic map base. The island shape uses a fixed seed
 * pattern for stable graphics; positions and grid cells use the real world size.
 */
function drawTerrainBase(ctx, size, seed) {
  const phase = (seedNumber(seed) % 6283) / 1000;
  const small = createCanvas(180, 180);
  const sctx = small.getContext('2d');
  for (let py = 0; py < 180; py += 1) {
    for (let px = 0; px < 180; px += 1) {
      const nx = (px / 179) * 2 - 1;
      const nz = (py / 179) * 2 - 1;
      const angle = Math.atan2(nz, nx);
      const radius = Math.hypot(nx * 1.02, nz * 0.98);
      const coast =
        0.74 +
        0.09 * Math.sin(angle * 3 + phase) +
        0.055 * Math.sin(angle * 5 - phase * 1.7) +
        0.035 * Math.sin(angle * 8 + phase * 0.6);
      let color;
      if (radius > coast) {
        const depth = Math.min(1, (radius - coast) / 0.35);
        const r = Math.round(30 - depth * 15);
        const g = Math.round(107 - depth * 48);
        const b = Math.round(145 - depth * 45);
        color = `rgb(${r},${g},${b})`;
      } else if (radius > coast - 0.055) {
        color = '#c7b689';
      } else if (nz < -0.28) {
        color = nz < -0.48 ? '#d7e0e6' : '#adb8ad';
      } else if (nz < 0.18) {
        color = '#758457';
      } else {
        color = nz > 0.52 ? '#b49d6d' : '#918b5b';
      }
      sctx.fillStyle = color;
      sctx.fillRect(px, py, 1, 1);
    }
  }
  ctx.drawImage(small, 0, 0, size, size);
}

/**
 * Draws the shared tactical map: Rust-style grid and world size, red/yellow
 * PvP heat, event/NPC points and claimed clan areas with colour and clan tag.
 */
export function buildHeatmapPng(guildId, { days = 14, now = Date.now(), size = 768, worldSize = null, seed = null } = {}) {
  const map = describeGuildMap(guildId, { worldSize, seed });
  const world = map.worldSize;
  const summary = heatmapSummary(guildId, { days, now, worldSize: world });
  const zones = listWarZones(guildId, { worldSize: world });
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');

  drawTerrainBase(ctx, size, map.seed);

  const cells = map.gridCells;
  const cell = world / cells;
  const half = world / 2;
  const toX = (x) => ((Number(x) + half) / world) * size;
  const toY = (z) => size - ((Number(z) + half) / world) * size;
  const cellPx = size / cells;

  // Rust grid lines.
  ctx.strokeStyle = 'rgba(255,255,255,0.20)';
  ctx.lineWidth = 1;
  for (let index = 0; index <= cells; index += 1) {
    const line = Math.round(index * cellPx) + 0.5;
    ctx.beginPath();
    ctx.moveTo(line, 0);
    ctx.lineTo(line, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, line);
    ctx.lineTo(size, line);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(10,20,35,0.7)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, size - 2, size - 2);

  // Soft red (top PvP) and yellow (active but lower PvP) heat blobs.
  const maxPvp = Math.max(1, Number(summary.maxPvp) || 1);
  const heatCells = [...summary.cells.values()]
    .filter((item) => item.pvp > 0)
    .sort((a, b) => a.pvp - b.pvp);
  const scale = size / world;
  for (const item of heatCells) {
    const px = toX(item.x);
    const pz = toY(item.z);
    const intensity = Math.max(0.2, Math.min(1, item.pvp / maxPvp));
    const radius = Math.max(size * 0.045, CELL_SIZE * scale * 1.65);
    const red = item.level === 'red';
    const core = red
      ? `rgba(255,40,40,${(0.36 + 0.34 * intensity).toFixed(2)})`
      : `rgba(255,205,45,${(0.22 + 0.3 * intensity).toFixed(2)})`;
    const edge = red ? 'rgba(255,40,40,0)' : 'rgba(255,205,45,0)';
    const gradient = ctx.createRadialGradient(px, pz, radius * 0.08, px, pz, radius);
    gradient.addColorStop(0, core);
    gradient.addColorStop(1, edge);
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(px, pz, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  // Individual points.
  const rows = getDb()
    .prepare('SELECT kind, x, z FROM danger_points WHERE guild_id = ? AND created_at >= ?')
    .all(String(guildId), Number(now) - summary.days * DAY_MS);
  for (const row of rows) {
    const px = toX(row.x);
    const pz = toY(row.z);
    if (px < 0 || px > size || pz < 0 || pz > size) continue;
    ctx.fillStyle =
      row.kind === 'event'
        ? 'rgba(255,196,0,0.9)'
        : row.kind === 'npc_kill'
          ? 'rgba(90,160,255,0.78)'
          : 'rgba(255,82,82,0.86)';
    ctx.beginPath();
    ctx.arc(px, pz, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // Rust grid labels inside every cell, like the in-game map.
  const labelFont = Math.max(7, Math.round(cellPx * 0.24));
  ctx.font = `600 ${labelFont}px sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  for (let row = 0; row < cells; row += 1) {
    for (let col = 0; col < cells; col += 1) {
      const label = `${rustGridColumn(col)}${row}`;
      const lx = col * cellPx + Math.max(2, labelFont * 0.32);
      const ly = row * cellPx + Math.max(1, labelFont * 0.22);
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(8,16,28,0.65)';
      ctx.strokeText(label, lx, ly);
      ctx.fillStyle = 'rgba(255,255,255,0.82)';
      ctx.fillText(label, lx, ly);
    }
  }

  // Claimed clan areas, drawn over the heat so tags stay readable.
  for (const zone of zones) {
    const px = toX(zone.x);
    const pz = toY(zone.z);
    if (px < -20 || px > size + 20 || pz < -20 || pz > size + 20) continue;
    const owned = Boolean(zone.owner_team_id);
    const color = owned ? teamColor(zone) : '#64748b';
    const radius = Math.max(Number(zone.radius) * scale, owned ? size * 0.028 : size * 0.014);
    ctx.beginPath();
    ctx.arc(px, pz, radius, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(color, owned ? 0.24 : 0.06);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = owned ? 3 : 1.5;
    ctx.setLineDash(owned ? [] : [5, 5]);
    ctx.stroke();
    ctx.setLineDash([]);

    if (!owned) {
      ctx.font = `600 ${Math.max(10, Math.round(size * 0.015))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.fillText('OPEN', px, pz);
      continue;
    }

    const tag = String(zone.owner_tag || zone.owner_name || 'CLAN').toUpperCase().slice(0, 6);
    const fontSize = Math.max(13, Math.round(size * 0.026));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${fontSize}px sans-serif`;
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(5,8,14,0.92)';
    ctx.strokeText(tag, px, pz);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(tag, px, pz);
    ctx.font = `600 ${Math.max(9, Math.round(size * 0.013))}px sans-serif`;
    const zoneName = String(zone.name).slice(0, 18);
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(5,8,14,0.85)';
    ctx.strokeText(zoneName, px, pz + fontSize * 0.85);
    ctx.fillStyle = color;
    ctx.fillText(zoneName, px, pz + fontSize * 0.85);
  }

  // Legend and world-size badge.
  const pad = Math.round(size * 0.018);
  const boxWidth = Math.round(size * 0.31);
  const legendFont = Math.max(10, Math.round(size * 0.016));
  const boxHeight = Math.round(legendFont * 5.2);
  ctx.fillStyle = 'rgba(8,11,18,0.78)';
  ctx.fillRect(pad, pad, boxWidth, boxHeight);
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 1;
  ctx.strokeRect(pad + 0.5, pad + 0.5, boxWidth, boxHeight);
  ctx.font = `600 ${legendFont}px sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const entries = [
    ['#ff3b3b', 'High PvP (red)'],
    ['#ffcd2d', 'Active PvP (yellow)'],
    ['#38bdf8', 'Clan area + tag'],
  ];
  entries.forEach(([color, label], index) => {
    const ly = pad + legendFont * (0.95 + index * 1.4);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(pad + legendFont, ly, legendFont * 0.36, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(label, pad + legendFont * 2, ly);
  });

  const badge = `${map.worldSizeLabel} · ${map.gridMin}-${map.gridMax} · schematic terrain`;
  ctx.font = `600 ${Math.max(9, Math.round(size * 0.014))}px sans-serif`;
  const badgeWidth = ctx.measureText(badge).width + 16;
  const badgeHeight = Math.round(size * 0.035);
  ctx.fillStyle = 'rgba(8,11,18,0.78)';
  ctx.fillRect(size - badgeWidth - pad, size - badgeHeight - pad, badgeWidth, badgeHeight);
  ctx.fillStyle = '#e2e8f0';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badge, size - pad - badgeWidth / 2, size - pad - badgeHeight / 2);

  return {
    png: canvas.toBuffer('image/png'),
    summary,
    zones,
    map,
    live: {
      maxPvp: summary.maxPvp,
      redCells: [...summary.cells.values()].filter((item) => item.level === 'red').length,
      yellowCells: [...summary.cells.values()].filter((item) => item.level === 'yellow').length,
      claimedZones: zones.filter((zone) => zone.owner_team_id).length,
    },
  };
}
