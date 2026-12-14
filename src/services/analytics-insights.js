import { getDb } from '../db/index.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { MODULES } from './analytics-tracker.js';
import { licenceRevenue } from './licence-revenue.js';

/**
 * Server intelligence aggregates.
 *
 * Everything is read from data AstroBot already keeps: RCON samples, sessions,
 * links, economy rows, tickets, polls and the usage rollups. A missing table or
 * an empty server returns zeros instead of an error, so the dashboard always
 * renders.
 */

const DAY = 86_400_000;
const HOUR = 3_600_000;

export const TIMEFRAMES = Object.freeze([
  { id: '24h', label: 'Last 24h', days: 1 },
  { id: '7d', label: 'Last 7 Days', days: 7 },
  { id: 'wipe', label: 'Current Wipe' },
  { id: 'lastwipe', label: 'Last Wipe' },
  { id: '30d', label: '30 Days', days: 30 },
]);

export const VIEWS = Object.freeze([
  { id: 'overview', label: 'Executive Overview', emoji: '📊' },
  { id: 'server', label: 'Server Pop & RCON', emoji: '🌐' },
  { id: 'retention', label: 'Retention & Clans', emoji: '🛡️' },
  { id: 'features', label: 'AstroBot Features', emoji: '🧩' },
  { id: 'economy', label: 'Economy & Kits', emoji: '💰' },
]);

export function timeframeInfo(id) {
  return TIMEFRAMES.find((entry) => entry.id === id) ?? TIMEFRAMES[1];
}

export function viewInfo(id) {
  return VIEWS.find((entry) => entry.id === id) ?? VIEWS[0];
}

function safe(fn, fallback) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function lastWipeAt(guildId) {
  return safe(
    () =>
      Number(
        getDb()
          .prepare('SELECT MAX(last_wipe_at) AS at FROM wipe_profiles WHERE guild_id = ?')
          .get(String(guildId))?.at,
      ) || 0,
    null,
  );
}

/** Start and end of a timeframe, in milliseconds. */
export function periodFor({ guildId, timeframe = '7d', now = Date.now() } = {}) {
  const info = timeframeInfo(timeframe);
  const wipe = lastWipeAt(guildId);

  if (timeframe === 'wipe' && wipe) return { start: wipe, end: now, label: 'current wipe', wipeStart: wipe };
  if (timeframe === 'lastwipe' && wipe) {
    const profile = safe(
      () =>
        getDb()
          .prepare('SELECT interval_hours FROM wipe_profiles WHERE guild_id = ? AND last_wipe_at = ? LIMIT 1')
          .get(String(guildId), wipe),
      null,
    );
    const interval = Math.max(1, Number(profile?.interval_hours) || 168) * HOUR;
    return { start: Math.max(0, wipe - interval), end: wipe, label: 'last wipe', wipeStart: wipe - interval };
  }
  return { start: now - (info.days ?? 7) * DAY, end: now, label: info.label, wipeStart: wipe };
}

export function previousPeriod({ guildId, timeframe = '7d', now = Date.now() } = {}) {
  const current = periodFor({ guildId, timeframe, now });
  const length = Math.max(HOUR, current.end - current.start);
  return { start: current.start - length, end: current.start, label: 'previous period' };
}

const pct = (value, total) => (total > 0 ? Math.round((value / total) * 100) : 0);
const num = (value) => Number(value) || 0;

function trend(current, previous) {
  if (!previous) return current > 0 ? 100 : 0;
  return Math.round(((current - previous) / Math.abs(previous)) * 100);
}

function linkedStats(guildId) {
  return safe(() => {
    const db = getDb();
    const total = num(db.prepare('SELECT COUNT(*) AS n FROM player_links WHERE guild_id = ?').get(guildId)?.n);
    const rows = db
      .prepare('SELECT platform, COUNT(*) AS n FROM player_links WHERE guild_id = ? GROUP BY platform')
      .all(guildId);
    const byPlatform = {};
    for (const row of rows) byPlatform[String(row.platform || 'unknown').toLowerCase()] = num(row.n);
    return { total, byPlatform, verified: num(db.prepare('SELECT COUNT(*) AS n FROM player_links WHERE guild_id = ? AND verified_at IS NOT NULL').get(guildId)?.n) };
  }, { total: 0, byPlatform: {}, verified: 0 });
}

function populationStats({ guildId, start, end }) {
  return safe(() => {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT COUNT(*) AS samples, COALESCE(AVG(players), 0) AS avgPlayers, COALESCE(MAX(players), 0) AS peakPlayers,
                COALESCE(AVG(queue), 0) AS avgQueue, COALESCE(AVG(linked), 0) AS avgLinked,
                COALESCE(AVG(unlinked), 0) AS avgUnlinked
         FROM analytics_samples WHERE guild_id = ? AND at >= ? AND at <= ?`,
      )
      .get(guildId, start, end);
    return {
      samples: num(row?.samples),
      avgPlayers: Math.round(num(row?.avgPlayers)),
      peakPlayers: num(row?.peakPlayers),
      avgQueue: Math.round(num(row?.avgQueue) * 10) / 10,
      avgLinked: Math.round(num(row?.avgLinked)),
      avgUnlinked: Math.round(num(row?.avgUnlinked)),
    };
  }, { samples: 0, avgPlayers: 0, peakPlayers: 0, avgQueue: 0, avgLinked: 0, avgUnlinked: 0 });
}

/** Average population per weekday and hour, shifted into the guild timezone. */
export function primeHours({ guildId, start, end, now = Date.now() } = {}) {
  const offsetMinutes = safe(() => {
    const settings = getGuildSettings(guildId);
    const zone = settings?.timezone?.zone ?? settings?.timezone;
    if (!zone || typeof zone !== 'string') return 0;
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' }).formatToParts(new Date(now));
    const text = parts.find((part) => part.type === 'timeZoneName')?.value ?? 'GMT';
    const match = /GMT([+-]\d{1,2})(?::(\d{2}))?/.exec(text);
    return match ? Number(match[1]) * 60 + (match[1].startsWith('-') ? -1 : 1) * Number(match[2] ?? 0) : 0;
  }, 0);

  const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
  safe(() => {
    const rows = getDb()
      .prepare('SELECT players, at FROM analytics_samples WHERE guild_id = ? AND at >= ? AND at <= ?')
      .all(guildId, start, end);
    for (const row of rows) {
      const date = new Date(num(row.at) + offsetMinutes * 60_000);
      grid[date.getUTCDay()][date.getUTCHours()] += num(row.players);
    }
  }, null);

  let best = { day: 0, hour: 0, players: 0 };
  grid.forEach((hours, day) =>
    hours.forEach((players, hour) => {
      if (players > best.players) best = { day, hour, players };
    }),
  );
  return { grid, best, offsetMinutes };
}

function wipeCurve({ guildId, wipeStart, end }) {
  if (!wipeStart) return [];
  return safe(() => {
    const rows = getDb()
      .prepare(
        `SELECT CAST((at - ?) / 86400000 AS INTEGER) AS day, ROUND(AVG(players)) AS players, MAX(players) AS peak
         FROM analytics_samples WHERE guild_id = ? AND at >= ? AND at <= ? GROUP BY day ORDER BY day`,
      )
      .all(wipeStart, guildId, wipeStart, end);
    return rows.map((row) => ({ day: num(row.day) + 1, players: num(row.players), peak: num(row.peak) }));
  }, []);
}

function telemetryCount(guildId, start, end, pattern) {
  return safe(
    () =>
      num(
        getDb()
          .prepare('SELECT COUNT(*) AS n FROM telemetry_events WHERE guild_id = ? AND created_at >= ? AND created_at <= ? AND kind LIKE ?')
          .get(guildId, start, end, pattern)?.n,
      ),
    0,
  );
}

function sessionStats({ guildId, start, end }) {
  return safe(() => {
    const db = getDb();
    const players = num(
      db.prepare('SELECT COUNT(DISTINCT user_id) AS n FROM player_sessions WHERE guild_id = ? AND started_at >= ? AND started_at <= ? AND user_id IS NOT NULL').get(guildId, start, end)?.n,
    );
    const days = db
      .prepare(
        `SELECT user_id, COUNT(DISTINCT CAST(started_at / 86400000 AS INTEGER)) AS days
         FROM player_sessions WHERE guild_id = ? AND started_at >= ? AND started_at <= ? AND user_id IS NOT NULL
         GROUP BY user_id`,
      )
      .all(guildId, start, end);
    return { players, returned: days.filter((row) => num(row.days) >= 3).length, days: days.length };
  }, { players: 0, returned: 0, days: 0 });
}

function multiWipeReturn({ guildId, wipeStart, end }) {
  if (!wipeStart) return { percent: 0, current: 0, previous: 0 };
  return safe(() => {
    const db = getDb();
    const current = new Set(
      db
        .prepare('SELECT DISTINCT user_id FROM player_sessions WHERE guild_id = ? AND started_at >= ? AND started_at <= ? AND user_id IS NOT NULL')
        .all(guildId, wipeStart, end)
        .map((row) => row.user_id),
    );
    const previous = new Set(
      db
        .prepare('SELECT DISTINCT user_id FROM player_sessions WHERE guild_id = ? AND started_at < ? AND started_at >= ? AND user_id IS NOT NULL')
        .all(guildId, wipeStart, wipeStart - 45 * DAY)
        .map((row) => row.user_id),
    );
    const returning = [...previous].filter((id) => current.has(id)).length;
    return { percent: pct(returning, previous.size), current: current.size, previous: previous.size };
  }, { percent: 0, current: 0, previous: 0 });
}

export function clanStats({ guildId, start, end }) {
  return safe(() => {
    const db = getDb();
    const active = num(
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM (
             SELECT t.id FROM teams t JOIN team_members m ON m.team_id = t.id
             JOIN player_sessions s ON s.user_id = m.user_id AND s.guild_id = t.guild_id
             WHERE t.guild_id = ? AND s.started_at >= ?
             GROUP BY t.id HAVING COUNT(DISTINCT m.user_id) >= 3)`,
        )
        .get(guildId, start)?.n,
    );
    const sizes = db.prepare('SELECT COUNT(*) AS n FROM team_members WHERE team_id IN (SELECT id FROM teams WHERE guild_id = ?)').get(guildId);
    const teamCount = num(db.prepare('SELECT COUNT(*) AS n FROM teams WHERE guild_id = ?').get(guildId)?.n);
    const wars = num(
      db.prepare('SELECT COUNT(*) AS n FROM team_wars WHERE guild_id = ? AND started_at >= ?').get(guildId, start)?.n,
    );
    const orp = num(db.prepare("SELECT COUNT(*) AS n FROM teams WHERE guild_id = ? AND orp_zone IS NOT NULL AND orp_zone != ''").get(guildId)?.n);
    const idle = num(
      db
        .prepare('SELECT COUNT(*) AS n FROM players WHERE guild_id = ? AND last_playtime_at IS NOT NULL AND last_playtime_at < ? AND last_playtime_at >= ?')
        .get(guildId, Date.now() - 48 * HOUR, start)?.n,
    );
    void end;
    return { active, avgSize: teamCount ? Math.round((num(sizes?.n) / teamCount) * 10) / 10 : 0, wars, orp, idle };
  }, { active: 0, avgSize: 0, wars: 0, orp: 0, idle: 0 });
}

/** Linked players who were actually on the server in a window. */
function linkedActive({ guildId, start, end }) {
  return safe(() => {
    const row = getDb()
      .prepare(
        `SELECT COUNT(DISTINCT s.user_id) AS n FROM player_sessions s
         JOIN player_links l ON l.user_id = s.user_id AND l.guild_id = s.guild_id
         WHERE s.guild_id = ? AND s.started_at >= ? AND s.started_at <= ?`,
      )
      .get(guildId, start, end);
    return num(row?.n);
  }, 0);
}

/** Uses of one module in a window, for the wipe-over-wipe trend. */
function moduleUses({ guildId, start, end, module }) {
  return safe(
    () =>
      num(
        getDb()
          .prepare(
            "SELECT SUM(uses) AS n FROM analytics_counters WHERE guild_id = ? AND period = 'day' AND module = ? AND bucket >= ? AND bucket <= ?",
          )
          .get(guildId, module, Math.floor(start / DAY) * DAY, end)?.n,
      ),
    0,
  );
}

export function moduleStats({ guildId, start, since7 = Date.now() - 7 * DAY, previous = null }) {
  return safe(() => {
    const db = getDb();
    const dayStart = Math.floor(start / DAY) * DAY;
    const rows = db
      .prepare('SELECT module, SUM(uses) AS uses FROM analytics_counters WHERE guild_id = ? AND period = ? AND bucket >= ? GROUP BY module ORDER BY uses DESC')
      .all(guildId, 'day', dayStart);
    // Unique users come from the daily seen table, so one person who clicks
    // twice is one user.
    const uniques = new Map(
      db
        .prepare('SELECT module, COUNT(DISTINCT user_id) AS users FROM analytics_seen WHERE guild_id = ? AND day >= ? GROUP BY module')
        .all(guildId, dayStart)
        .map((row) => [row.module, num(row.users)]),
    );
    const modules = rows
      .filter((row) => MODULES.includes(row.module))
      .map((row) => {
      const before = previous ? moduleUses({ guildId, start: previous.start, end: previous.end, module: row.module }) : 0;
        return {
          module: row.module,
          uses: num(row.uses),
          users: uniques.get(row.module) ?? 0,
          before,
          trend: before > 0 ? Math.round(((num(row.uses) - before) / before) * 100) : num(row.uses) > 0 ? 100 : 0,
        };
      });
    const actions = db
      .prepare('SELECT module, action, SUM(uses) AS uses FROM analytics_counters WHERE guild_id = ? AND period = ? AND bucket >= ? GROUP BY module, action ORDER BY uses DESC LIMIT 10')
      .all(guildId, 'day', Math.floor(start / DAY) * DAY)
      .map((row) => ({ module: row.module, action: row.action, uses: num(row.uses) }));
    const recent = new Set(
      db
        .prepare('SELECT DISTINCT module FROM analytics_counters WHERE guild_id = ? AND period = ? AND bucket >= ?')
        .all(guildId, 'day', Math.floor(since7 / DAY) * DAY)
        .map((row) => row.module),
    );
    return { modules, actions, unused: MODULES.filter((module) => !recent.has(module)) };
  }, { modules: [], actions: [], unused: [...MODULES] });
}

export function ticketStats({ guildId, start }) {
  return safe(() => {
    const db = getDb();
    const rows = db
      .prepare('SELECT status, COUNT(*) AS n FROM tickets WHERE guild_id = ? AND created_at >= ? GROUP BY status')
      .all(guildId, start);
    const counts = Object.fromEntries(rows.map((row) => [row.status, num(row.n)]));
    const response = db
      .prepare('SELECT AVG(first_response_at - created_at) AS ms FROM tickets WHERE guild_id = ? AND created_at >= ? AND first_response_at IS NOT NULL')
      .get(guildId, start);
    const staff = db
      .prepare('SELECT closed_by AS id, COUNT(*) AS n FROM tickets WHERE guild_id = ? AND closed_at >= ? AND closed_by IS NOT NULL GROUP BY closed_by ORDER BY n DESC LIMIT 5')
      .all(guildId, start);
    return {
      open: counts.open ?? 0,
      closed: counts.closed ?? 0,
      avgResponseMinutes: response?.ms ? Math.round(num(response.ms) / 60_000) : 0,
      staff: staff.map((row) => ({ id: row.id, closed: num(row.n) })),
    };
  }, { open: 0, closed: 0, avgResponseMinutes: 0, staff: [] });
}

export function engagementStats({ guildId, start }) {
  return safe(() => {
    const db = getDb();
    const votes = db
      .prepare('SELECT COUNT(*) AS votes, COUNT(DISTINCT user_id) AS voters FROM poll_votes WHERE guild_id = ? AND created_at >= ?')
      .get(guildId, start);
    const linkedVoters = num(
      db
        .prepare('SELECT COUNT(DISTINCT v.user_id) AS n FROM poll_votes v JOIN player_links l ON l.user_id = v.user_id AND l.guild_id = v.guild_id WHERE v.guild_id = ? AND v.created_at >= ?')
        .get(guildId, start)?.n,
    );
    const tier = db.prepare('SELECT AVG(tier) AS tier FROM battle_pass WHERE guild_id = ?').get(guildId);
    return {
      votes: num(votes?.votes),
      voters: num(votes?.voters),
      linkedVoters,
      linkedShare: pct(linkedVoters, num(votes?.voters)),
      avgTier: Math.round(num(tier?.tier) * 10) / 10,
    };
  }, { votes: 0, voters: 0, linkedVoters: 0, linkedShare: 0, avgTier: 0 });
}

/** VIP store money and button activity. Sales count only delivered purchases. */
export function storeStats({ guildId, start, end }) {
  return safe(() => {
    const db = getDb();
    const sales =
      db
        .prepare(
          "SELECT COUNT(*) AS n, COALESCE(SUM(price), 0) AS revenue FROM vip_purchases WHERE guild_id = ? AND status = 'delivered' AND delivered_at >= ? AND delivered_at <= ?",
        )
        .get(guildId, start, end) ?? {};
    const pending = num(db.prepare("SELECT COUNT(*) AS n FROM vip_purchases WHERE guild_id = ? AND status = 'pending'").get(guildId)?.n);
    const expired = num(db.prepare("SELECT COUNT(*) AS n FROM vip_purchases WHERE guild_id = ? AND status = 'expired'").get(guildId)?.n);
    const clicks = num(
      db
        .prepare(
          "SELECT COALESCE(SUM(uses), 0) AS n FROM analytics_counters WHERE guild_id = ? AND module = 'Store' AND period = 'day' AND bucket >= ?",
        )
        .get(guildId, Math.floor(start / DAY) * DAY)?.n,
    );
    return { sales: num(sales.n), revenue: num(sales.revenue), pending, expired, clicks };
  }, { sales: 0, revenue: 0, pending: 0, expired: 0, clicks: 0 });
}

export function economyStats({ guildId, start, end }) {
  return safe(() => {
    const db = getDb();
    const flow = db
      .prepare('SELECT SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END) AS earned, SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END) AS spent FROM transactions WHERE guild_id = ? AND created_at >= ? AND created_at <= ?')
      .get(guildId, start, end);
    const earned = num(flow?.earned);
    const spent = num(flow?.spent);
    const kinds = db
      .prepare('SELECT kind, COUNT(*) AS n, SUM(amount) AS net FROM transactions WHERE guild_id = ? AND created_at >= ? AND created_at <= ? GROUP BY kind ORDER BY ABS(SUM(amount)) DESC LIMIT 8')
      .all(guildId, start, end)
      .map((row) => ({ kind: row.kind, uses: num(row.n), net: num(row.net) }));
    const netFor = (pattern) =>
      num(
        db
          .prepare('SELECT SUM(amount) AS net FROM transactions WHERE guild_id = ? AND created_at >= ? AND created_at <= ? AND kind LIKE ?')
          .get(guildId, start, end, pattern)?.net,
      );
    const casino = safe(
      () =>
        num(
          db
            .prepare(
              "SELECT SUM(amount) AS net FROM transactions WHERE guild_id = ? AND created_at >= ? AND created_at <= ? AND (kind LIKE 'wager_%' OR kind LIKE 'casino_%')",
            )
            .get(guildId, start, end)?.net,
        ),
      0,
    );
    const duels = netFor('challenge_%');
    const jackpots = netFor('jackpot_%');
    const bountyNet = netFor('bounty_%');
    const kits = db
      .prepare('SELECT product_id, COUNT(*) AS n FROM shop_purchases WHERE guild_id = ? AND created_at >= ? AND created_at <= ? GROUP BY product_id ORDER BY n DESC LIMIT 8')
      .all(guildId, start, end)
      .map((row) => ({ productId: row.product_id, count: num(row.n) }));
    const auctions = num(
      db.prepare('SELECT COUNT(*) AS n FROM shop_auctions WHERE guild_id = ? AND created_at >= ?').get(guildId, start)?.n,
    );
    return {
      earned,
      spent,
      net: earned - spent,
      inflation: spent > 0 ? Math.round((earned / spent) * 100) / 100 : earned > 0 ? 99 : 0,
      kinds,
      casinoNet: casino,
      duelsNet: duels,
      jackpotsNet: jackpots,
      bountiesNet: bountyNet,
      kits,
      auctions,
    };
  }, {
    earned: 0,
    spent: 0,
    net: 0,
    inflation: 0,
    kinds: [],
    casinoNet: 0,
    duelsNet: 0,
    jackpotsNet: 0,
    bountiesNet: 0,
    kits: [],
    auctions: 0,
  });
}

/**
 * Licence and add-on sales for this server.
 *
 * A platform licence belongs to an account, not to a server, so this reads the
 * paid add-on grants that were delivered to this guild. Prices are not stored
 * here; product ids and seat counts are.
 */
export function licenseStats({ guildId, start, end }) {
  return safe(() => {
    const db = getDb();
    const total = db
      .prepare('SELECT COUNT(*) AS n, COALESCE(SUM(seats), 0) AS seats FROM addon_grants WHERE guild_id = ?')
      .get(guildId);
    const period = db
      .prepare('SELECT COUNT(*) AS n, COALESCE(SUM(seats), 0) AS seats FROM addon_grants WHERE guild_id = ? AND created_at >= ? AND created_at <= ?')
      .get(guildId, start, end);
    const products = db
      .prepare(
        `SELECT product_id, kind, COUNT(*) AS n, COALESCE(SUM(seats), 0) AS seats
         FROM addon_grants WHERE guild_id = ? AND created_at >= ? AND created_at <= ?
         GROUP BY product_id, kind ORDER BY n DESC LIMIT 8`,
      )
      .all(guildId, start, end)
      .map((row) => ({ productId: row.product_id, kind: row.kind, count: num(row.n), seats: num(row.seats) }));
    return {
      active: num(total?.n),
      issued: num(period?.n),
      seats: num(period?.seats),
      totalSeats: num(total?.seats),
      tiers: products,
    };
  }, { active: 0, issued: 0, seats: 0, totalSeats: 0, tiers: [] });
}

function playerBase({ guildId, start, end }) {
  return safe(() => {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN last_playtime_at >= ? THEN 1 ELSE 0 END) AS active48,
                SUM(CASE WHEN last_playtime_at IS NOT NULL AND last_playtime_at < ? THEN 1 ELSE 0 END) AS idle
         FROM players WHERE guild_id = ?`,
      )
      .get(Date.now() - 48 * HOUR, Date.now() - 48 * HOUR, guildId);
    const newPlayers = num(
      db.prepare('SELECT COUNT(*) AS n FROM players WHERE guild_id = ? AND created_at >= ? AND created_at <= ?').get(guildId, start, end)?.n,
    );
    const joined = num(
      db
        .prepare("SELECT COUNT(DISTINCT user_id) AS n FROM onboarding_events WHERE guild_id = ? AND kind = 'join' AND created_at >= ? AND created_at <= ?")
        .get(guildId, start, end)?.n,
    );
    const borderwall = num(
      db
        .prepare('SELECT COUNT(DISTINCT user_id) AS n FROM onboarding_verifications WHERE guild_id = ? AND verified_at IS NOT NULL AND verified_at >= ? AND verified_at <= ?')
        .get(guildId, start, end)?.n,
    );
    return { total: num(row?.total), active48: num(row?.active48), idle: num(row?.idle), newPlayers, joined, borderwall };
  }, { total: 0, active48: 0, idle: 0, newPlayers: 0, joined: 0, borderwall: 0 });
}

/** Everything the dashboard needs, in one pass. */
export function collectAnalytics({ guildId, timeframe = '7d', now = Date.now() } = {}) {
  const period = periodFor({ guildId, timeframe, now });
  const previous = previousPeriod({ guildId, timeframe, now });
  const links = linkedStats(guildId);
  const pop = populationStats({ guildId, start: period.start, end: period.end });
  const prevPop = populationStats({ guildId, start: previous.start, end: previous.end });
  const sessions = sessionStats({ guildId, start: period.start, end: period.end });
  const prevSessions = sessionStats({ guildId, start: previous.start, end: previous.end });
  const prevReturn = multiWipeReturn({ guildId, wipeStart: previous.start, end: previous.end });
  const prevLinked = linkedActive({ guildId, start: previous.start, end: previous.end });
  const base = playerBase({ guildId, start: period.start, end: period.end });
  const returning = multiWipeReturn({ guildId, wipeStart: period.wipeStart, end: period.end });
  const clans = clanStats({ guildId, start: period.start, end: period.end });
  const lastWipe = lastWipeAt(guildId);
  const lastWipeWindow = lastWipe ? periodFor({ guildId, timeframe: 'lastwipe', now }) : { start: previous.start, end: previous.end };
  const features = moduleStats({ guildId, start: period.start, previous: lastWipeWindow });
  const tickets = ticketStats({ guildId, start: period.start });
  const engagement = engagementStats({ guildId, start: period.start });
  const economy = economyStats({ guildId, start: period.start, end: period.end });
  const store = storeStats({ guildId, start: period.start, end: period.end });
  const licenses = licenseStats({ guildId, start: period.start, end: period.end });
  const revenue = licenceRevenue({ start: period.start, end: period.end });
  const prevEconomy = economyStats({ guildId, start: previous.start, end: previous.end });
  const hours = primeHours({ guildId, start: period.start, end: period.end, now });
  const curve = wipeCurve({ guildId, wipeStart: period.wipeStart, end: period.end });
  const kills = safe(
    () =>
      num(
        getDb()
          .prepare('SELECT COUNT(*) AS n FROM killfeed_events WHERE guild_id = ? AND occurred_at >= ? AND occurred_at <= ? AND npc = 0')
          .get(guildId, period.start, period.end)?.n,
      ),
    0,
  );
  const killsPerHour = Math.round((kills / Math.max(1, Math.round((period.end - period.start) / HOUR))) * 10) / 10;
  const raids = safe(
    () =>
      num(
        getDb()
          .prepare("SELECT SUM(uses) AS n FROM analytics_counters WHERE guild_id = ? AND period = 'day' AND bucket >= ? AND action LIKE '%raid%'")
          .get(guildId, Math.floor(period.start / DAY) * DAY)?.n,
      ),
    0,
  );
  const topModule = features.modules[0] ?? null;

  // Active share is measured from real spawns in the window, so the value and
  // its trend describe the same thing.
  const activeShare = pct(sessions.players, Math.max(1, base.total));
  const prevActiveShare = pct(prevSessions.players, Math.max(1, base.total));

  const kpis = {
    linkedPlayers: { value: links.total, trend: trend(linkedActive({ guildId, start: period.start, end: period.end }), prevLinked) },
    population: { value: pop.peakPlayers, average: pop.avgPlayers, trend: trend(pop.peakPlayers, prevPop.peakPlayers) },
    activeRatio: { value: activeShare, trend: trend(activeShare, prevActiveShare) },
    multiWipeReturn: { value: returning.percent, trend: trend(returning.percent, prevReturn.percent) },
    topModule: {
      value: topModule?.module ?? 'No data',
      uses: topModule?.uses ?? 0,
      trend: topModule?.trend ?? 0,
      before: topModule?.before ?? 0,
    },
    netEconomy: { value: economy.net, trend: trend(economy.net, prevEconomy.net) },
  };

  return {
    period,
    previous,
    kpis,
    links,
    population: pop,
    previousPopulation: prevPop,
    sessions,
    base,
    returning,
    clans,
    features,
    tickets,
    engagement,
    economy,
    store,
    licenses,
    revenue,
    primeHours: hours,
    curve,
    killsPerHour,
    kills,
    raids,
  };
}

/** Plain-English lines for the executive card. */
export function insightsFor(data) {
  const lines = [];
  const peak = data.primeHours.best;
  if (peak.players > 0) {
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    lines.push(`Busiest time is ${days[peak.day]} around ${String(peak.hour).padStart(2, '0')}:00.`);
  }
  if (data.sessions.players > 0) {
    lines.push(`${data.sessions.players} player(s) spawned in, and ${data.sessions.returned} of them played on 3 or more days.`);
  }
  if (data.population.samples > 0) {
    lines.push(`Average population is ${data.population.avgPlayers} with a peak of ${data.population.peakPlayers}.`);
  }
  if (data.features.unused.length > 0) {
    lines.push(`No use in 7 days: ${data.features.unused.join(', ')}.`);
  }
  if (data.economy.spent > 0) {
    lines.push(`Players earned ${data.economy.earned.toLocaleString('en-US')} coins and spent ${data.economy.spent.toLocaleString('en-US')}.`);
  }
  if (data.store?.sales > 0) {
    lines.push(`The VIP store sold ${data.store.sales} kit(s) for $${data.store.revenue.toLocaleString('en-US')}.`);
  } else if (data.store?.pending > 0) {
    lines.push(`${data.store.pending} VIP purchase(s) wait for staff delivery.`);
  }
  if (data.clans.idle > 0) {
    lines.push(`${data.clans.idle} linked player(s) are 48 hours or more without a login.`);
  }
  return lines.slice(0, 4);
}
