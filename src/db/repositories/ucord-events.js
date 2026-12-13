import { getDb } from '../index.js';

/** UCORD event storage. The primary key is the dedupe guard. */

export function insertUcordEvent(event) {
  const info = getDb()
    .prepare(
      `INSERT OR IGNORE INTO ucord_events (
         event_id, guild_id, server_id, provider, event_type, event_source,
         verification, confidence, player_id, player_name, target_player_id,
         target_player_name, occurred_at, received_at, payload, npc
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      event.payload?.npc ? 1 : 0,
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

/** Event counts for one gamertag, grouped by type, inside one time window. */
export function ucordActivityForPlayer(guildId, playerName, since) {
  return getDb()
    .prepare(
      `SELECT event_type, COUNT(*) AS count
         FROM ucord_events
        WHERE guild_id = ? AND LOWER(player_name) = LOWER(?) AND occurred_at >= ?
          AND (event_type <> 'player_kill' OR npc = 0)
     GROUP BY event_type`,
    )
    .all(String(guildId), String(playerName), Number(since) || 0);
}

/** PvP deaths: kill events where this gamertag is the victim. */
export function ucordDeathsForPlayer(guildId, playerName, since) {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS count
         FROM ucord_events
        WHERE guild_id = ? AND event_type = 'player_kill' AND npc = 0
          AND LOWER(target_player_name) = LOWER(?) AND occurred_at >= ?`,
    )
    .get(String(guildId), String(playerName), Number(since) || 0);
  return Number(row?.count ?? 0);
}

/**
 * The newest verified event for one gamertag, whatever its age. A kill where
 * the player is the victim is reported as a death, not a kill.
 */
export function latestUcordEventForPlayer(guildId, playerName) {
  return (
    getDb()
      .prepare(
        `SELECT CASE WHEN LOWER(player_name) = LOWER(?) THEN event_type ELSE 'player_death' END AS event_type,
                occurred_at
           FROM ucord_events
          WHERE guild_id = ?
            AND (LOWER(player_name) = LOWER(?) OR LOWER(target_player_name) = LOWER(?))
       ORDER BY occurred_at DESC LIMIT 1`,
      )
      .get(String(playerName), String(guildId), String(playerName), String(playerName)) ?? null
  );
}
