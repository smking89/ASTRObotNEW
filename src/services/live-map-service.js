import { AttachmentBuilder, ButtonStyle } from 'discord.js';
import { ValidationError } from '../core/errors.js';
import { createLogger } from '../core/logger.js';
import { getDb, transaction } from '../db/index.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, row } from '../ui/components.js';
import { gridRef } from '../utils/format.js';
import { buildHeatmapPng } from './danger-heatmap-service.js';

const log = createLogger('live-maps');
export const LIVE_MAP_INTERVAL_MS = 10_000;
export const LIVE_MAP_CHANNEL_LIMIT = 1;
export const LIVE_MAP_GUILD_LIMIT = 3;
const LIVE_MAP_FILE = 'live-map.png';
const MISSING_CODES = new Set([10003, 10008]);

/** True when Discord says the message or channel no longer exists. */
export function isLiveMapMissingError(error) {
  return MISSING_CODES.has(Number(error?.code));
}

function liveMapCount(db, column, value, ignoreMessageId) {
  if (ignoreMessageId == null) {
    return Number(db.prepare(`SELECT COUNT(*) AS count FROM live_maps WHERE ${column} = ?`).get(String(value))?.count ?? 0);
  }
  return Number(
    db
      .prepare(`SELECT COUNT(*) AS count FROM live_maps WHERE ${column} = ? AND message_id != ?`)
      .get(String(value), String(ignoreMessageId))?.count ?? 0,
  );
}

/** True when a new live map message would pass the channel and guild caps. */
export function liveMapCapacityIssue({ guildId, channelId, ignoreMessageId = null } = {}) {
  const db = getDb();
  if (channelId) {
    const count = liveMapCount(db, 'channel_id', channelId, ignoreMessageId);
    if (count >= LIVE_MAP_CHANNEL_LIMIT) {
      return `This channel already has the maximum of ${LIVE_MAP_CHANNEL_LIMIT} live map.`;
    }
  }
  if (guildId) {
    const count = liveMapCount(db, 'guild_id', guildId, ignoreMessageId);
    if (count >= LIVE_MAP_GUILD_LIMIT) {
      return `This server already has the maximum of ${LIVE_MAP_GUILD_LIMIT} live maps. Stop one first.`;
    }
  }
  return null;
}

/** Registers a posted map message for automatic edits. */
export function registerLiveMap({ guildId, channelId, messageId, mode = 'heatmap', createdBy = null, now = Date.now() } = {}) {
  if (!guildId || !channelId || !messageId) return null;
  const cleanMode = mode === 'warmap' ? 'warmap' : 'heatmap';
  return transaction((db) => {
    const existing = db.prepare('SELECT * FROM live_maps WHERE message_id = ?').get(String(messageId)) ?? null;
    if (existing && (String(existing.guild_id) !== String(guildId) || String(existing.channel_id) !== String(channelId))) {
      throw new ValidationError('That live map message is already registered in another channel.');
    }
    if (!existing) {
      const issue = liveMapCapacityIssue({ guildId, channelId, ignoreMessageId: messageId });
      if (issue) throw new ValidationError(issue);
    }
    db.prepare(
      `INSERT INTO live_maps (guild_id, channel_id, message_id, mode, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(channel_id, message_id) DO UPDATE SET
         guild_id = excluded.guild_id, mode = excluded.mode,
         created_by = COALESCE(excluded.created_by, live_maps.created_by), updated_at = excluded.updated_at`,
    ).run(
      String(guildId),
      String(channelId),
      String(messageId),
      cleanMode,
      createdBy ? String(createdBy) : null,
      Number(now),
      Number(now),
    );
    return getLiveMap(messageId);
  });
}

export function getLiveMap(messageId) {
  return getDb().prepare('SELECT * FROM live_maps WHERE message_id = ?').get(String(messageId)) ?? null;
}

export function listLiveMaps(guildId = null) {
  if (guildId) {
    return getDb().prepare('SELECT * FROM live_maps WHERE guild_id = ? ORDER BY created_at ASC').all(String(guildId));
  }
  return getDb().prepare('SELECT * FROM live_maps ORDER BY created_at ASC').all();
}

export function listChannelLiveMaps(channelId) {
  return getDb().prepare('SELECT * FROM live_maps WHERE channel_id = ? ORDER BY created_at ASC').all(String(channelId));
}

export function removeLiveMap(messageId) {
  const changed = getDb().prepare('DELETE FROM live_maps WHERE message_id = ?').run(String(messageId));
  return Number(changed.changes ?? 0) > 0;
}

export function removeChannelLiveMaps(channelId) {
  const changed = getDb().prepare('DELETE FROM live_maps WHERE channel_id = ?').run(String(channelId));
  return Number(changed.changes ?? 0) > 0;
}

/** Renders one guild map. The live map loop calls this once per guild per refresh. */
export function renderLiveMap(guildId, { now = Date.now(), size = 768 } = {}) {
  return buildHeatmapPng(guildId, { now, size });
}

/** Shared map payload for the public auto-updating map message. */
export function buildLiveMapPayload(guildId, { mode = 'heatmap', now = Date.now(), map = null } = {}) {
  const rendered = map ?? renderLiveMap(guildId, { now });
  const attachment = new AttachmentBuilder(rendered.png, { name: LIVE_MAP_FILE });
  const claimed = rendered.zones.filter((zone) => zone.owner_team_id);
  const clanLines = claimed.length
    ? claimed.slice(0, 12).map((zone) => {
        const tag = zone.owner_tag ? `[${zone.owner_tag}] ` : '';
        return `**${tag}${zone.owner_name ?? 'Clan'}** · ${zone.name} · grid **${gridRef(zone.x, zone.z)}** · **${zone.points}** pts`;
      }).join('\n')
    : 'No clan holds a war zone yet.';
  const seedText = rendered.map.seed ? ` · seed **${rendered.map.seed}**` : '';
  const fields = [
    {
      name: 'Map',
      value: `**${rendered.map.worldSizeLabel}** world size · grid **${rendered.map.gridMin}–${rendered.map.gridMax}**${seedText} · source: ${rendered.map.source}`,
      inline: false,
    },
    {
      name: 'Live PvP overlay',
      value: `🔴 **${rendered.live.redCells}** top PvP cell(s) · 🟡 **${rendered.live.yellowCells}** active PvP cell(s) · **${rendered.summary.total}** point(s) in the last **${rendered.summary.days}** day(s).`,
      inline: false,
    },
    {
      name: `Clan areas (${claimed.length})`,
      value: clanLines.slice(0, 1024),
      inline: false,
    },
    ...(rendered.summary.hotspots[0]
      ? [{
          name: 'Top hotspot',
          value: `Grid **${rendered.summary.hotspots[0].grid}** — ${rendered.summary.hotspots[0].count} point(s) (${rendered.summary.hotspots[0].pvp} PvP).`,
          inline: false,
        }]
      : []),
  ];
  const embed = buildEmbed({
    title: mode === 'warmap' ? '🗺️ Faction War Map · Live' : '🔥 Danger Heatmap · Live',
    color: mode === 'warmap' ? 0xf59e0b : 0xef4444,
    description: 'Red shows the highest PvP activity. Yellow shows active areas with less PvP. Each claimed clan area has its own colour and clan tag in the centre. This map updates by itself every 10 seconds.',
    fields,
    image: `attachment://${LIVE_MAP_FILE}`,
    footer: 'AstroBot · live map · updates every 10 seconds',
  });
  return {
    embeds: [embed],
    files: [attachment],
    attachments: [],
    components: [
      row(
        button({
          id: customId('community', 'stoplive'),
          label: 'Stop Live Map',
          style: ButtonStyle.Secondary,
        }),
      ),
    ],
    allowedMentions: { parse: [] },
  };
}

/**
 * Rebuilds and edits every registered live map once. Each guild map is rendered
 * once per refresh, then reused for all of that guild's messages. Missing
 * messages or channels are removed so the loop does not keep stale work.
 */
export async function refreshLiveMaps({ client = null, now = Date.now(), renderMap = renderLiveMap } = {}) {
  if (!client) return { updated: 0, removed: 0 };
  const rows = listLiveMaps();
  const byGuild = new Map();
  for (const row of rows) {
    const list = byGuild.get(row.guild_id) ?? [];
    list.push(row);
    byGuild.set(row.guild_id, list);
  }
  let updated = 0;
  let removed = 0;
  for (const [guildId, guildRows] of byGuild) {
    let map = null;
    try {
      map = renderMap(guildId, { now, size: 768 });
    } catch (error) {
      log.warn(`Live map render failed for guild ${guildId}: ${error.message}`);
      continue;
    }
    for (const row of guildRows) {
      let channel = client.channels?.cache?.get?.(row.channel_id) ?? null;
      if (!channel && typeof client.channels?.fetch === 'function') {
        try {
          channel = await client.channels.fetch(row.channel_id);
        } catch (error) {
          if (isLiveMapMissingError(error)) {
            removeLiveMap(row.message_id);
            removed += 1;
          } else {
            log.warn(`Live map channel fetch failed for ${row.channel_id}: ${error.message}`);
          }
          continue;
        }
      }
      if (!channel?.messages?.fetch) {
        removeLiveMap(row.message_id);
        removed += 1;
        continue;
      }
      let message = null;
      try {
        message = await channel.messages.fetch(row.message_id);
      } catch (error) {
        if (isLiveMapMissingError(error)) {
          removeLiveMap(row.message_id);
          removed += 1;
        } else {
          log.warn(`Live map message fetch failed for ${row.message_id}: ${error.message}`);
        }
        continue;
      }
      if (!message) {
        removeLiveMap(row.message_id);
        removed += 1;
        continue;
      }
      try {
        const payload = buildLiveMapPayload(row.guild_id, { mode: row.mode, now, map });
        await message.edit(payload);
        getDb().prepare('UPDATE live_maps SET updated_at = ? WHERE message_id = ?').run(Number(now), row.message_id);
        updated += 1;
      } catch (error) {
        if (isLiveMapMissingError(error)) {
          removeLiveMap(row.message_id);
          removed += 1;
        } else {
          log.warn(`Live map refresh failed for ${row.message_id}: ${error.message}`);
        }
      }
    }
  }
  return { updated, removed };
}

/** Background loop for live map messages. */
export function startLiveMapLoop({ client = null, intervalMs = LIVE_MAP_INTERVAL_MS } = {}) {
  let running = false;
  const tick = async () => {
    if (running || !client) return;
    running = true;
    try {
      await refreshLiveMaps({ client });
    } catch (error) {
      log.warn(`Live map tick failed: ${error.message}`);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  const first = setTimeout(tick, 1_500);
  first.unref?.();
  return () => {
    clearInterval(timer);
    clearTimeout(first);
  };
}
