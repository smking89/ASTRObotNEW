import { createLogger } from '../core/logger.js';
import { getLink } from '../db/repositories/links.js';
import { getTeamForUser } from '../db/repositories/teams.js';
import {
  countHistoryEntries,
  hasHistoryEntry,
  HISTORY_CATEGORIES,
  insertHistoryEntry,
  listHistoryEntries,
  personalHistorySummary,
  purgeHistoryBefore,
  serverKillTotal,
} from '../db/repositories/history.js';

const log = createLogger('history');

export const HISTORY_WINDOW_DAYS = 365;
export const HISTORY_PAGE_SIZE = 6;
export const HISTORY_TIMEFRAMES = Object.freeze([30, 90, 365]);
export const HISTORY_FILTERS = Object.freeze([
  { id: 'all', label: 'All activity', categories: [] },
  { id: 'wipe', label: 'Wipe winners', categories: ['wipe'] },
  { id: 'leaderboard', label: 'Leaderboards', categories: ['leaderboard'] },
  { id: 'event', label: 'Team wars & events', categories: ['event'] },
  { id: 'jackpot', label: 'Jackpots & milestones', categories: ['jackpot', 'milestone'] },
]);

/** Discord ID first, console name second, clan last. A missing link is fine. */
function identityFor(guildId, userId) {
  if (!userId) return { gamertag: null, clanId: null, clanTag: null };
  let gamertag = null;
  let clanId = null;
  let clanTag = null;
  try {
    gamertag = getLink(guildId, userId)?.gamertag ?? null;
  } catch {
    gamertag = null;
  }
  try {
    const team = getTeamForUser(guildId, userId);
    clanId = team?.id ?? null;
    clanTag = team?.tag ?? null;
  } catch {
    clanId = null;
    clanTag = null;
  }
  return { gamertag, clanId, clanTag };
}

/**
 * Writes one history snapshot. It never throws: a missing table or a broken
 * link must not stop a wipe, a jackpot or a badge award.
 */
export function recordHistorySnapshot({
  guildId,
  category,
  kind,
  userId = null,
  clanId = null,
  clanTag = null,
  gamertag = null,
  title,
  summary = '',
  value = null,
  occurredAt = Date.now(),
  metadata = null,
} = {}) {
  if (!guildId || !title || !HISTORY_CATEGORIES.includes(category)) return null;

  const identity = userId ? identityFor(guildId, userId) : { gamertag: null, clanId: null, clanTag: null };
  try {
    const entry = insertHistoryEntry({
      guildId,
      category,
      kind: String(kind ?? category),
      userId,
      clanId: clanId ?? identity.clanId,
      clanTag: clanTag ?? identity.clanTag,
      gamertag: gamertag ?? identity.gamertag,
      title,
      summary,
      value,
      occurredAt,
      metadata,
    });
    return entry;
  } catch (error) {
    log.warn(`Could not save history entry "${title}": ${error.message}`);
    return null;
  }
}

/**
 * End-of-wipe card, saved before stats reset. Ties the wipe to the top players,
 * the best clan, the highest Astro Score and the server kill total.
 */
export function recordWipeSnapshot({
  guildId,
  label,
  wipedAt = Date.now(),
  topPlayers = [],
  topClan = null,
  topScore = 0,
  totalKills = null,
  serverLabel = null,
} = {}) {
  const kills = totalKills == null ? serverKillTotal(guildId) : Number(totalKills) || 0;
  const board = (topPlayers ?? []).slice(0, 5).map((player, index) => ({
    userId: player.userId ?? player.user_id,
    name: player.gamertag ?? player.name ?? `Player ${String(player.userId ?? player.user_id ?? '').slice(-4)}`,
    score: Number(player.astro_score ?? player.score ?? player.value) || 0,
    index,
  }));

  const lines = board.length
    ? board.map((player, index) => `${index + 1}. **${player.name}** — ${player.score.toLocaleString('en-US')}`).join('\n')
    : 'No ranked players at the end of this wipe.';

  recordHistorySnapshot({
    guildId,
    category: 'wipe',
    kind: 'wipe_snapshot',
    title: `Wipe saved · ${label ?? 'Server wipe'}`,
    summary: [
      topClan ? `Top clan: **${topClan.name ?? topClan.tag}**${topClan.tag ? ` [${topClan.tag}]` : ''}` : null,
      `Highest Astro Score: **${(Number(topScore) || board[0]?.score || 0).toLocaleString('en-US')}**`,
      `Server kills: **${kills.toLocaleString('en-US')}**`,
    ]
      .filter(Boolean)
      .join(' · '),
    value: kills,
    occurredAt: wipedAt,
    metadata: { serverLabel, topClan, board },
  });

  for (const player of board.slice(0, 3)) {
    if (!player.userId) continue;
    recordHistorySnapshot({
      guildId,
      category: 'leaderboard',
      kind: 'wipe_podium',
      userId: player.userId,
      title: `Top ${player.index + 1} of the wipe`,
      summary: `Finished ${['1st', '2nd', '3rd'][player.index]} on the wipe board with **${player.score.toLocaleString('en-US')}** Astro Score.`,
      value: player.index + 1,
      occurredAt: wipedAt,
    });
  }

  for (const player of board) {
    if (!player.userId || player.score <= 0) continue;
    recordHistorySnapshot({
      guildId,
      category: 'leaderboard',
      kind: 'astro_score',
      userId: player.userId,
      title: `Astro Score ${player.score.toLocaleString('en-US')}`,
      summary: 'Score reached at the end of a wipe.',
      value: player.score,
      occurredAt: wipedAt,
    });
  }

  return board;
}

/** Team war, jackpot or large server event result. */
export function recordEventWin({
  guildId,
  type,
  title,
  summary,
  userId = null,
  clanId = null,
  clanTag = null,
  prize = null,
  occurredAt = Date.now(),
} = {}) {
  return recordHistorySnapshot({
    guildId,
    category: type === 'jackpot' ? 'jackpot' : 'event',
    kind: type === 'jackpot' ? 'jackpot_win' : `${type}_win`,
    userId,
    clanId,
    clanTag,
    title,
    summary,
    value: prize == null ? null : String(prize),
    occurredAt,
    metadata: { prize, type },
  });
}

/** Personal achievement: battle pass tier, badge, clan lead, streak, 1v1 win. */
export function recordMilestone({ guildId, userId, title, summary, value = null, kind = 'milestone', occurredAt = Date.now() } = {}) {
  return recordHistorySnapshot({
    guildId,
    category: 'milestone',
    kind,
    userId,
    title,
    summary,
    value,
    occurredAt,
  });
}

/** Battle pass top tier, saved once per rolling year and never twice. */
export function recordBattlePassMax({ guildId, userId, tier } = {}) {
  if (hasHistoryEntry({ guildId, userId, kind: 'battlepass_max', since: Date.now() - HISTORY_WINDOW_DAYS * 86_400_000 })) {
    return null;
  }
  return recordMilestone({
    guildId,
    userId,
    kind: 'battlepass_max',
    title: 'Battle pass complete',
    summary: `Reached the top battle pass tier (**${tier}**).`,
    value: tier,
  });
}

export function historyFilter(id) {
  return HISTORY_FILTERS.find((entry) => entry.id === id) ?? HISTORY_FILTERS[0];
}

export function historyTimeframe(days) {
  const value = Math.trunc(Number(days));
  return HISTORY_TIMEFRAMES.includes(value) ? value : 365;
}

/** One page of rows plus the numbers the panels print. */
export function historyPage({ guildId, userId = null, filter = 'all', days = 365, page = 1, perPage = HISTORY_PAGE_SIZE } = {}) {
  const category = historyFilter(filter);
  const since = Date.now() - historyTimeframe(days) * 86_400_000;
  const total = countHistoryEntries({ guildId, userId, categories: category.categories, since });
  const pages = Math.max(1, Math.ceil(total / perPage));
  const current = Math.min(Math.max(1, Math.trunc(Number(page)) || 1), pages);
  const entries = listHistoryEntries({
    guildId,
    userId,
    categories: category.categories,
    since,
    limit: perPage,
    offset: (current - 1) * perPage,
  });

  return {
    entries,
    total,
    pages,
    page: current,
    filter: category.id,
    days: historyTimeframe(days),
    summary: userId ? personalHistorySummary({ guildId, userId, since }) : null,
  };
}

/** Daily job: everything older than the rolling year goes away. */
export function pruneHistory({ now = Date.now() } = {}) {
  const cutoff = now - HISTORY_WINDOW_DAYS * 86_400_000;
  try {
    const removed = purgeHistoryBefore(cutoff);
    if (removed > 0) log.info(`History: removed ${removed} row(s) older than ${HISTORY_WINDOW_DAYS} days.`);
    return removed;
  } catch (error) {
    log.warn(`Could not prune history: ${error.message}`);
    return 0;
  }
}
