import { ValidationError } from '../core/errors.js';
import { getDb, transaction } from '../db/index.js';
import { credit } from './economy-service.js';

export const PASSPORT_MISSIONS = Object.freeze([
  { key: 'event_join', label: 'Join 3 server events', target: 3, reward: 150 },
  { key: 'event_win', label: 'Win 1 server event', target: 1, reward: 250 },
  { key: 'treasure_claim', label: 'Claim 1 treasure', target: 1, reward: 200 },
  { key: 'rally_win', label: 'Finish a Vehicle Rally', target: 1, reward: 200 },
  { key: 'hot_zone_kill', label: 'Score 3 Hot Zone kills', target: 3, reward: 200 },
  { key: 'boss_kill', label: 'Destroy 2 bosses', target: 2, reward: 200 },
]);

export function passportSeason(now = Date.now()) {
  const date = new Date(Number(now));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function passportMission(key) {
  return PASSPORT_MISSIONS.find((mission) => mission.key === String(key)) ?? null;
}

/** Adds progress for one real event hook. Unknown missions are ignored. */
export function recordPassportEvent({ guildId, userId, mission, amount = 1, now = Date.now() } = {}) {
  const def = passportMission(mission);
  if (!guildId || !userId || !def) return null;
  const season = passportSeason(now);
  const delta = Math.max(0, Math.trunc(Number(amount) || 0));
  if (delta <= 0) return null;
  getDb()
    .prepare(
      `INSERT INTO passport_progress (guild_id, user_id, season, mission, progress, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, user_id, season, mission) DO UPDATE SET
         progress = passport_progress.progress + excluded.progress,
         updated_at = excluded.updated_at`,
    )
    .run(String(guildId), String(userId), season, def.key, delta, Number(now));
  return getDb()
    .prepare('SELECT * FROM passport_progress WHERE guild_id = ? AND user_id = ? AND season = ? AND mission = ?')
    .get(String(guildId), String(userId), season, def.key);
}

/** Season mission board for one player, with progress clamped to the target. */
export function passportSummary({ guildId, userId, now = Date.now() } = {}) {
  const season = passportSeason(now);
  const rows = getDb()
    .prepare('SELECT * FROM passport_progress WHERE guild_id = ? AND user_id = ? AND season = ?')
    .all(String(guildId), String(userId), season);
  const byMission = new Map(rows.map((row) => [row.mission, row]));
  const missions = PASSPORT_MISSIONS.map((mission) => {
    const row = byMission.get(mission.key);
    const progress = Math.min(mission.target, Math.max(0, Number(row?.progress) || 0));
    const claimedAt = row?.claimed_at ? Number(row.claimed_at) : null;
    return {
      ...mission,
      progress,
      complete: progress >= mission.target,
      claimedAt,
      claimable: progress >= mission.target && !claimedAt,
    };
  });
  const completed = missions.filter((mission) => mission.claimable || mission.claimedAt).length;
  const claimed = missions.filter((mission) => mission.claimedAt).length;
  return { season, missions, completed, claimed, total: missions.length };
}

export function claimPassportMission({ guildId, userId, mission: missionKey, now = Date.now() } = {}) {
  const def = passportMission(missionKey);
  if (!def) throw new ValidationError('Unknown passport mission.');
  const season = passportSeason(now);
  const row = getDb()
    .prepare('SELECT * FROM passport_progress WHERE guild_id = ? AND user_id = ? AND season = ? AND mission = ?')
    .get(String(guildId), String(userId), season, def.key);
  if (!row || Number(row.progress) < def.target) throw new ValidationError('That mission is not complete yet.');
  if (row.claimed_at) throw new ValidationError('That mission reward is already claimed.');
  return transaction(() => {
    const changed = getDb()
      .prepare(
        `UPDATE passport_progress SET claimed_at = ?, updated_at = ?
         WHERE guild_id = ? AND user_id = ? AND season = ? AND mission = ? AND claimed_at IS NULL`,
      )
      .run(Number(now), Number(now), String(guildId), String(userId), season, def.key);
    if (Number(changed.changes ?? 0) === 0) throw new ValidationError('That mission reward is already claimed.');
    const payout = credit({
      guildId,
      userId,
      amount: def.reward,
      kind: 'event_passport',
      respectCap: false,
      metadata: { mission: def.key, season },
    });
    return { mission: def.key, reward: def.reward, paid: payout.credited };
  });
}
