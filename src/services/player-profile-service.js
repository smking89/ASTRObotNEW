import { getDb } from '../db/index.js';
import { getLink, getLinkByGamertag } from '../db/repositories/links.js';
import { getAccount } from '../db/repositories/players.js';
import { economyScopeKey } from '../services/economy-service.js';
import { listItems } from '../db/repositories/inventory.js';
import { casesForTarget } from '../db/repositories/moderation.js';
import { openTicketsFor } from '../db/repositories/tickets.js';
import { listWipeProfiles } from '../db/repositories/wipes.js';
import { playerActivity } from './ucord-service.js';

/**
 * Read-only player profile data. Nothing here writes to the database, so the
 * panel is safe to open as often as a player likes.
 */

const WEEK_MS = 7 * 86_400_000;

function playtime(guildId, gamertag, since, now) {
  if (!gamertag) return 0;
  const row = getDb()
    .prepare(
      `SELECT COALESCE(SUM(
         CASE WHEN duration_seconds IS NOT NULL THEN duration_seconds
              ELSE MAX(0, (? - started_at) / 1000) END
       ), 0) AS seconds
       FROM player_sessions
       WHERE guild_id = ? AND LOWER(gamertag) = LOWER(?)
         AND started_at >= ?`,
    )
    .get(now, guildId, gamertag, since);
  return Number(row?.seconds ?? 0);
}

function lastSeen(guildId, gamertag, account) {
  const row = gamertag
    ? getDb()
        .prepare(
          `SELECT MAX(COALESCE(ended_at, started_at)) AS at
           FROM player_sessions
           WHERE guild_id = ? AND LOWER(gamertag) = LOWER(?)`,
        )
        .get(guildId, gamertag)
    : null;
  return Math.max(Number(account?.last_playtime_at ?? 0), Number(row?.at ?? 0)) || null;
}

/** Player-safe profile: no moderation history and no other player's data. */
export function playerProfile(guildId, userId, { now = Date.now() } = {}) {
  const link = getLink(guildId, userId);
  // Economy data can be shared (global or partner scope). Read the same row the
  // wallet comes from, and never create one just by opening a profile.
  const account = getAccount(economyScopeKey(guildId), userId);
  const items = listItems(guildId, userId);
  const gamertag = link?.gamertag ?? null;

  return {
    userId,
    linked: Boolean(link),
    platform: link?.platform ?? null,
    gamertag,
    level: Number(account?.level ?? 0),
    xp: Number(account?.xp ?? 0),
    prestige: Number(account?.prestige ?? 0),
    wallet: Number(account?.wallet ?? 0),
    bank: Number(account?.bank ?? 0),
    inventory: items.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0),
    playtimeWeekSeconds: playtime(guildId, gamertag, now - WEEK_MS, now),
    playtimeTotalSeconds: Number(account?.playtime_seconds ?? 0),
    lastSeen: lastSeen(guildId, gamertag, account),
    // Verified console events for this gamertag, or null when none exist.
    activity: gamertag ? playerActivity(guildId, gamertag, { now }) : null,
  };
}

/** Staff-only profile: adds moderation history and open tickets. */
export function staffProfile(guildId, userId, { now = Date.now() } = {}) {
  const profile = playerProfile(guildId, userId, { now });
  const cases = casesForTarget(guildId, userId);
  const openCases = cases.filter((entry) => Number(entry.active) === 1);
  const tickets = openTicketsFor(guildId, userId);
  const sessions = profile.gamertag
    ? getDb()
        .prepare(
          'SELECT COUNT(*) AS total, MAX(started_at) AS last FROM player_sessions WHERE guild_id = ? AND LOWER(gamertag) = LOWER(?)',
        )
        .get(guildId, profile.gamertag)
    : null;
  return {
    ...profile,
    cases: cases.length,
    activeCases: openCases.length,
    lastCase: cases[0] ?? null,
    openTickets: tickets.length,
    sessions: Number(sessions?.total ?? 0),
    lastSession: Number(sessions?.last ?? 0) || null,
  };
}

/** Finds the Discord account for a gamertag, for the staff lookup. */
export function findProfileByGamertag(guildId, gamertag) {
  const link = getLinkByGamertag(guildId, String(gamertag ?? '').trim());
  if (!link) return null;
  return staffProfile(guildId, link.user_id);
}

/** Live player counts for every connected server in this guild. */
export function liveServerStats(guildId) {
  return getDb()
    .prepare('SELECT players, max_players, queue, updated_at FROM server_live_stats WHERE guild_id = ?')
    .all(guildId);
}

/** The next scheduled wipe, or null when none is planned. */
export function nextWipe(guildId, now = Date.now()) {
  const next = listWipeProfiles(guildId)
    .filter((profile) => !profile.is_test && Number(profile.next_wipe_at) > now)
    .sort((a, b) => Number(a.next_wipe_at) - Number(b.next_wipe_at))[0];
  return next ? { at: Number(next.next_wipe_at), label: next.label ?? next.name ?? null } : null;
}
