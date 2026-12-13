import { getDb } from '../index.js';

/** UCORD event storage. The primary key is the dedupe guard. */

export function insertUcordEvent(event) {
  const info = getDb()
    .prepare(
      `INSERT OR IGNORE INTO ucord_events (
         event_id, guild_id, server_id, provider, event_type, event_source,
         verification, confidence, player_id, player_name, target_player_id,
         target_player_name, occurred_at, received_at, payload
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      event.eventId,
      event.guildId,
      event.serverId,
      event.provider,
      event.type,
      event.source,
      event.verification,
      event.confidence,
      event.playerId,
      event.playerName,
      event.targetPlayerId,
      event.targetPlayerName,
      event.occurredAt,
      event.receivedAt,
      JSON.stringify(event.payload ?? {}),
    );
  return Number(info.changes ?? 0) > 0;
}

export function listUcordEvents(guildId, limit = 20) {
  return getDb()
    .prepare('SELECT * FROM ucord_events WHERE guild_id = ? ORDER BY occurred_at DESC LIMIT ?')
    .all(String(guildId), Math.max(1, Math.min(100, Number(limit) || 20)));
}

export function countUcordEvents(guildId, since = null) {
  const row = since
    ? getDb()
        .prepare('SELECT COUNT(*) AS count FROM ucord_events WHERE guild_id = ? AND occurred_at >= ?')
        .get(String(guildId), Number(since))
    : getDb().prepare('SELECT COUNT(*) AS count FROM ucord_events WHERE guild_id = ?').get(String(guildId));
  return Number(row?.count ?? 0);
}

export function latestUcordEvent(guildId) {
  return getDb().prepare('SELECT * FROM ucord_events WHERE guild_id = ? ORDER BY occurred_at DESC LIMIT 1').get(String(guildId)) ?? null;
}
