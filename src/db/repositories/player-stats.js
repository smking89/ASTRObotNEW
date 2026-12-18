import { getDb } from '../index.js';

/** Persisted message id for a live player/queue stats channel. */
export function getStatsChannelState(channelId) {
  return getDb()
    .prepare('SELECT * FROM stats_channel_messages WHERE channel_id = ?')
    .get(String(channelId)) ?? null;
}

export function saveStatsChannelState({ channelId, guildId, scope, messageId, line = null }) {
  getDb()
    .prepare(
      `INSERT INTO stats_channel_messages (channel_id, guild_id, scope, message_id, last_line, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(channel_id) DO UPDATE SET
         guild_id = excluded.guild_id,
         scope = excluded.scope,
         message_id = excluded.message_id,
         last_line = excluded.last_line,
         updated_at = excluded.updated_at`,
    )
    .run(String(channelId), String(guildId), String(scope), String(messageId), line, Date.now());
}

export function clearStatsChannelState(channelId) {
  getDb().prepare('DELETE FROM stats_channel_messages WHERE channel_id = ?').run(String(channelId));
}

/** Stored identity of a stats channel whose name now carries only counts. */
export function getStatsChannelName(channelId) {
  return getDb()
    .prepare('SELECT * FROM stats_channel_names WHERE channel_id = ?')
    .get(String(channelId)) ?? null;
}

export function listStatsChannelNames(guildId) {
  return getDb().prepare('SELECT * FROM stats_channel_names WHERE guild_id = ?').all(String(guildId));
}

export function deleteStatsChannelName(channelId) {
  getDb().prepare('DELETE FROM stats_channel_names WHERE channel_id = ?').run(String(channelId));
}

/**
 * Removes stored stats rows for channels that no longer exist in the guild.
 * An empty active set is ignored, so a partial channel cache never wipes data.
 */
export function pruneStaleStatsChannels(guildId, activeChannelIds) {
  const active = new Set([...(activeChannelIds ?? [])].map(String));
  if (active.size === 0) return 0;
  let removed = 0;
  for (const row of listStatsChannelNames(guildId)) {
    const id = String(row.channel_id);
    if (active.has(id)) continue;
    deleteStatsChannelName(id);
    deleteStatsRenameAt(id);
    removed += 1;
  }
  try {
    const states = getDb()
      .prepare('SELECT channel_id FROM stats_channel_messages WHERE guild_id = ?')
      .all(String(guildId));
    for (const row of states) {
      const id = String(row.channel_id);
      if (active.has(id)) continue;
      clearStatsChannelState(id);
      deleteStatsRenameAt(id);
      removed += 1;
    }
  } catch {
    // Older databases may not have the message state table yet.
  }
  return removed;
}

export function saveStatsChannelName({ channelId, guildId, scope, base = null }) {
  getDb()
    .prepare(
      `INSERT INTO stats_channel_names (channel_id, guild_id, scope, base, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(channel_id) DO UPDATE SET
         guild_id = excluded.guild_id,
         scope = excluded.scope,
         base = COALESCE(excluded.base, stats_channel_names.base),
         updated_at = excluded.updated_at`,
    )
    .run(String(channelId), String(guildId), String(scope), base, Date.now());
}

/** Last rename time for a stats channel, kept across restarts. */
export function getStatsRenameAt(channelId) {
  return Number(
    getDb().prepare('SELECT renamed_at FROM stats_channel_renames WHERE channel_id = ?').get(String(channelId))
      ?.renamed_at ?? 0,
  );
}

/** The last two rename times for a stats channel, oldest first. */
export function getStatsRenameHistory(channelId) {
  const row = getDb()
    .prepare('SELECT renamed_at, previous_at FROM stats_channel_renames WHERE channel_id = ?')
    .get(String(channelId));
  if (!row) return [];
  return [row.previous_at, row.renamed_at]
    .map(Number)
    .filter((value) => Number.isFinite(value) && value > 0)
    .sort((a, b) => a - b);
}

export function deleteStatsRenameAt(channelId) {
  getDb().prepare('DELETE FROM stats_channel_renames WHERE channel_id = ?').run(String(channelId));
}

export function saveStatsRenameAt(channelId, at = Date.now()) {
  getDb()
    .prepare(
      `INSERT INTO stats_channel_renames (channel_id, renamed_at, previous_at) VALUES (?, ?, NULL)
       ON CONFLICT(channel_id) DO UPDATE SET
         previous_at = stats_channel_renames.renamed_at,
         renamed_at = excluded.renamed_at`,
    )
    .run(String(channelId), at);
}
