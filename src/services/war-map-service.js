import { ValidationError } from '../core/errors.js';
import { getDb } from '../db/index.js';
import { getTeam, getTeamForUser } from '../db/repositories/teams.js';
import { gridRef } from '../utils/format.js';
import { uniqueId } from '../utils/random.js';
import { credit } from './economy-service.js';
import { describeGuildMap, getGuildMapInfo, normalizeWorldSize, rustGridRef } from './map-info-service.js';

export const WAR_MAP_MAX_ZONES = 20;

function hydrateZone(row, worldSize = null) {
  if (!row) return null;
  return {
    ...row,
    x: Number(row.x),
    y: Number(row.y),
    z: Number(row.z),
    radius: Math.max(1, Number(row.radius) || 30),
    points: Math.max(0, Number(row.points) || 0),
    grid: worldSize ? rustGridRef(Number(row.x), Number(row.z), worldSize) : gridRef(Number(row.x), Number(row.z)),
  };
}

export function listWarZones(guildId, { worldSize = null } = {}) {
  const size = normalizeWorldSize(worldSize ?? getGuildMapInfo(guildId).worldSize);
  return getDb()
    .prepare(
      `SELECT z.*, t.tag AS owner_tag, t.color AS owner_color
       FROM war_map_zones z
       LEFT JOIN teams t ON t.id = z.owner_team_id
       WHERE z.guild_id = ?
       ORDER BY z.points DESC, z.created_at ASC`,
    )
    .all(String(guildId))
    .map((row) => hydrateZone(row, size));
}

export function getWarZone(guildId, zoneId, { worldSize = null } = {}) {
  const size = normalizeWorldSize(worldSize ?? getGuildMapInfo(guildId).worldSize);
  return hydrateZone(
    getDb().prepare('SELECT * FROM war_map_zones WHERE guild_id = ? AND id = ?').get(String(guildId), String(zoneId)),
    size,
  );
}

export function addWarZone({ guildId, name, x, y, z, radius = 30, createdBy = null, now = Date.now() } = {}) {
  const coords = [x, y, z].map(Number);
  if (!coords.every(Number.isFinite)) throw new ValidationError('War map zones need a saved position.');
  const count = Number(
    getDb().prepare('SELECT COUNT(*) AS count FROM war_map_zones WHERE guild_id = ?').get(String(guildId))?.count ?? 0,
  );
  if (count >= WAR_MAP_MAX_ZONES) throw new ValidationError(`The war map supports up to ${WAR_MAP_MAX_ZONES} zones.`);
  const cleanName = String(name ?? '').trim().slice(0, 60);
  if (!cleanName) throw new ValidationError('Give the war zone a name.');
  const duplicate = getDb()
    .prepare('SELECT 1 AS found FROM war_map_zones WHERE guild_id = ? AND LOWER(name) = LOWER(?)')
    .get(String(guildId), cleanName);
  if (duplicate) throw new ValidationError('A war zone with that name already exists.');
  const id = uniqueId('warzone');
  getDb()
    .prepare(
      `INSERT INTO war_map_zones
        (id, guild_id, name, x, y, z, radius, points, last_points_at, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    )
    .run(
      id,
      String(guildId),
      cleanName,
      coords[0],
      coords[1],
      coords[2],
      Math.max(5, Math.min(500, Math.trunc(Number(radius) || 30))),
      Number(now),
      createdBy ? String(createdBy) : null,
      Number(now),
    );
  return getWarZone(guildId, id);
}

export function deleteWarZone({ guildId, zoneId } = {}) {
  const changed = getDb()
    .prepare('DELETE FROM war_map_zones WHERE guild_id = ? AND id = ?')
    .run(String(guildId), String(zoneId));
  return Number(changed.changes ?? 0) > 0;
}

/** Captures a saved zone after the caller confirms the live position is inside it. */
export function captureWarZone({ guildId, zoneId, userId, position = null, now = Date.now() } = {}) {
  const zone = getWarZone(guildId, zoneId);
  if (!zone) throw new ValidationError('That war zone does not exist.');
  const team = getTeamForUser(guildId, userId);
  if (!team) throw new ValidationError('Join a team before you capture a war zone.');
  if (['leader', 'officer'].includes(String(team.member_rank ?? '')) === false) {
    throw new ValidationError('Only a team leader or officer can capture a war zone.');
  }
  const px = Number(position?.x);
  const pz = Number(position?.z);
  if (!Number.isFinite(px) || !Number.isFinite(pz)) {
    throw new ValidationError('The server did not report your position.');
  }
  const distance = Math.hypot(px - zone.x, pz - zone.z);
  if (distance > zone.radius) {
    throw new ValidationError(
      `You are **${Math.round(distance)} m** from **${zone.name}**. Get within **${Math.round(zone.radius)} m** to capture it.`,
    );
  }
  const sameOwner = String(zone.owner_team_id ?? '') === String(team.id);
  const points = sameOwner ? zone.points : 0;
  getDb()
    .prepare(
      `UPDATE war_map_zones
       SET owner_team_id = ?, owner_name = ?, points = ?, last_captured_at = ?, last_points_at = ?
       WHERE guild_id = ? AND id = ?`,
    )
    .run(String(team.id), String(team.name), points, Number(now), Number(now), String(guildId), zone.id);
  return { ...getWarZone(guildId, zone.id), captured: !sameOwner, team };
}

export function warMapSummary(guildId, { worldSize = null } = {}) {
  const map = describeGuildMap(guildId, worldSize == null ? {} : { worldSize });
  const zones = listWarZones(guildId, { worldSize: map.worldSize });
  const byTeam = new Map();
  for (const zone of zones) {
    if (!zone.owner_team_id) continue;
    const current = byTeam.get(zone.owner_team_id) ?? {
      teamId: zone.owner_team_id,
      name: zone.owner_name ?? 'Team',
      tag: zone.owner_tag ?? null,
      color: zone.owner_color ?? null,
      points: 0,
      zones: 0,
    };
    current.points += zone.points;
    current.zones += 1;
    byTeam.set(zone.owner_team_id, current);
  }
  const teams = [...byTeam.values()].sort((a, b) => b.points - a.points);
  return { zones, teams, map };
}

export function resetWarMapPoints({ guildId, now = Date.now() } = {}) {
  const changed = getDb()
    .prepare('UPDATE war_map_zones SET points = 0, last_points_at = ? WHERE guild_id = ?')
    .run(Number(now), String(guildId));
  return Number(changed.changes ?? 0);
}

/**
 * Hold tick: each held zone earns one point per elapsed minute. Every ten new
 * points pay the team owner a small tax (10 coins).
 */
export function tickWarMap({ now = Date.now() } = {}) {
  const rows = getDb()
    .prepare('SELECT * FROM war_map_zones WHERE owner_team_id IS NOT NULL')
    .all()
    .map(hydrateZone);
  let updated = 0;
  let paid = 0;
  for (const zone of rows) {
    const last = Number(zone.last_points_at) || Number(now);
    const minutes = Math.floor((Number(now) - last) / 60_000);
    if (minutes < 1) continue;
    const before = zone.points;
    const after = before + minutes;
    getDb()
      .prepare('UPDATE war_map_zones SET points = ?, last_points_at = ? WHERE id = ?')
      .run(after, last + minutes * 60_000, zone.id);
    updated += 1;
    const blocks = Math.floor(after / 10) - Math.floor(before / 10);
    if (blocks > 0) {
      const team = getTeam(zone.owner_team_id);
      if (team?.owner_id) {
        try {
          paid += credit({
            guildId: zone.guild_id,
            userId: team.owner_id,
            amount: blocks * 10,
            kind: 'event_war_tax',
            respectCap: false,
            metadata: { zoneId: zone.id, points: after },
          }).credited;
        } catch {
          // A mint-source block must not stop point accrual.
        }
      }
    }
  }
  return { updated, paid };
}
