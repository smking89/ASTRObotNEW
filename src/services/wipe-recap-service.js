import { COLORS } from '../config/constants.js';
import { getDb } from '../db/index.js';
import { buildEmbed } from '../ui/embeds.js';
import { formatNumber, gridRef } from '../utils/format.js';
import { listWarZones } from './war-map-service.js';
import { heatmapSummary } from './danger-heatmap-service.js';

function parseJson(raw) {
  try {
    return JSON.parse(raw || '{}') ?? {};
  } catch {
    return {};
  }
}

/** Builds a recap from saved wipe history, event results, war map and danger data. */
export function wipeRecapData(guildId, { now = Date.now() } = {}) {
  const db = getDb();
  const wipe = db
    .prepare("SELECT * FROM history_entries WHERE guild_id = ? AND category = 'wipe' AND kind = 'wipe_snapshot' ORDER BY occurred_at DESC LIMIT 1")
    .get(String(guildId)) ?? null;
  const previous = wipe
    ? db
        .prepare(
          "SELECT occurred_at FROM history_entries WHERE guild_id = ? AND category = 'wipe' AND kind = 'wipe_snapshot' AND occurred_at < ? ORDER BY occurred_at DESC LIMIT 1",
        )
        .get(String(guildId), Number(wipe.occurred_at)) ?? null
    : null;
  const until = Number(wipe?.occurred_at) || Number(now);
  const since = Number(previous?.occurred_at) || until - 14 * 86_400_000;
  const eventWins = db
    .prepare(
      "SELECT title, summary, occurred_at, kind FROM history_entries WHERE guild_id = ? AND category = 'event' AND occurred_at >= ? AND occurred_at <= ? ORDER BY occurred_at DESC LIMIT 8",
    )
    .all(String(guildId), since, until + 60_000);
  const topClans = db
    .prepare(
      `SELECT t.name, t.tag, COUNT(m.user_id) AS members
       FROM teams t LEFT JOIN team_members m ON m.team_id = t.id
       WHERE t.guild_id = ? GROUP BY t.id ORDER BY members DESC, t.created_at ASC LIMIT 3`,
    )
    .all(String(guildId));
  const warZones = listWarZones(guildId);
  const warLeaders = new Map();
  for (const zone of warZones) {
    if (!zone.owner_team_id) continue;
    const entry = warLeaders.get(zone.owner_team_id) ?? { name: zone.owner_name ?? 'Team', points: 0, zones: 0 };
    entry.points += zone.points;
    entry.zones += 1;
    warLeaders.set(zone.owner_team_id, entry);
  }
  const warTeams = [...warLeaders.values()].sort((a, b) => b.points - a.points).slice(0, 3);
  let hotspots = [];
  try {
    hotspots = heatmapSummary(guildId, { days: 14, now }).hotspots.slice(0, 3);
  } catch {
    hotspots = [];
  }
  const board = Array.isArray(parseJson(wipe?.metadata).board) ? parseJson(wipe?.metadata).board : [];
  return {
    wipe: wipe
      ? {
          title: wipe.title,
          summary: wipe.summary,
          occurredAt: Number(wipe.occurred_at),
          board,
        }
      : null,
    eventWins,
    topClans: topClans.map((row) => ({ ...row, members: Number(row.members) || 0 })),
    warTeams,
    hotspots: hotspots.map((cell) => ({
      ...cell,
      grid: cell.grid ?? gridRef(cell.x, cell.z),
    })),
  };
}

export function buildWipeRecapEmbed(guildId, { now = Date.now() } = {}) {
  const data = wipeRecapData(guildId, { now });
  const fields = [];
  fields.push({
    name: 'Last wipe',
    value: data.wipe
      ? `${data.wipe.title}\n${data.wipe.summary || 'Wipe saved.'}\n${data.wipe.board
          .slice(0, 3)
          .map((player, index) => `${index + 1}. **${player.name ?? `Player ${index + 1}`}** — ${formatNumber(player.score ?? 0)}`)
          .join(' · ')}`
      : 'No wipe snapshot is saved yet. The next wipe will create one.',
    inline: false,
  });
  fields.push({
    name: 'Event highlights',
    value: data.eventWins.length
      ? data.eventWins
          .slice(0, 5)
          .map((entry) => `**${entry.title}** — ${String(entry.summary ?? '').slice(0, 110)}`)
          .join('\n')
      : 'No event wins recorded in this window.',
    inline: false,
  });
  fields.push({
    name: 'Clans & war map',
    value: [
      data.topClans.length
        ? `Top clans: ${data.topClans.map((clan) => `**${clan.name}**${clan.tag ? ` [${clan.tag}]` : ''} (${clan.members})`).join(' · ')}`
        : 'No clans yet.',
      data.warTeams.length
        ? `War map: ${data.warTeams.map((team) => `**${team.name}** — ${team.points} pts (${team.zones} zone${team.zones === 1 ? '' : 's'})`).join(' · ')}`
        : 'War map: no zones captured yet.',
    ].join('\n'),
    inline: false,
  });
  fields.push({
    name: 'Danger hotspots (14 days)',
    value: data.hotspots.length
      ? data.hotspots.map((cell) => `Grid **${cell.grid}** — ${cell.count} point(s) · ${cell.pvp} PvP · ${cell.npc} NPC · ${cell.event} event`).join('\n')
      : 'No danger points stored yet.',
    inline: false,
  });
  return buildEmbed({
    title: '🧭 Wipe Story Recap',
    color: COLORS.gold,
    description: 'A short story of the wipe that just ended: winners, events, clans, war map control and danger hotspots.',
    fields,
    footer: 'AstroBot · wipe recap',
  });
}
