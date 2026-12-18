import { getDb } from '../index.js';

/** Remembers where each panel card lives, so a repair edits it in place. */

export function savePostedPanel({ guildId, marker, channelId, messageId, now = Date.now() }) {
  getDb()
    .prepare(
      `INSERT INTO posted_panels (guild_id, marker, channel_id, message_id, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (guild_id, marker) DO UPDATE SET
         channel_id = excluded.channel_id,
         message_id = excluded.message_id,
         updated_at = excluded.updated_at`,
    )
    .run(String(guildId), String(marker), String(channelId), String(messageId), now);
  return { guildId: String(guildId), marker: String(marker), channelId: String(channelId), messageId: String(messageId) };
}

export function getPostedPanel(guildId, marker) {
  return (
    getDb()
      .prepare('SELECT * FROM posted_panels WHERE guild_id = ? AND marker = ?')
      .get(String(guildId), String(marker)) ?? null
  );
}

export function listPostedPanels(guildId) {
  return getDb()
    .prepare('SELECT * FROM posted_panels WHERE guild_id = ? ORDER BY updated_at ASC')
    .all(String(guildId));
}

export function deletePostedPanel(guildId, marker) {
  return (
    getDb()
      .prepare('DELETE FROM posted_panels WHERE guild_id = ? AND marker = ?')
      .run(String(guildId), String(marker)).changes > 0
  );
}
