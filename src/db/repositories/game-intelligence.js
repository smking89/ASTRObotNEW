import { getDb } from '../index.js';

/** Inserts a normalized event. A repeated event id returns false. */
export function insertGameEvent(event) {
  const result = getDb()
    .prepare(
      `INSERT OR IGNORE INTO koba_events (
        event_id, guild_id, server_id, platform, provider, event_type, classification,
        occurred_at, received_at, killer_name, victim_name, weapon_shortname, weapon_name,
        distance, confidence, parser_version, raw_event, normalized_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      event.event_id,
      event.guild_id ?? null,
      event.server_id ?? null,
      event.platform ?? 'rust_console',
      event.provider ?? event.source ?? 'rcon',
      event.event_type,
      event.classification,
      Number(event.occurred_at) || Date.now(),
      Date.now(),
      event.killer?.gamertag ?? event.killer?.name ?? null,
      event.victim?.gamertag ?? event.victim?.name ?? null,
      event.weapon?.shortname ?? null,
      event.weapon?.display_name ?? null,
      event.distance ?? null,
      event.confidence ?? 'unknown',
      event.parser_version ?? null,
      event.raw_event ?? null,
      JSON.stringify(event),
    );
  return Number(result.changes) > 0;
}

export function getGameEvent(eventId) {
  const row = getDb().prepare('SELECT * FROM koba_events WHERE event_id = ?').get(String(eventId));
  return row ? { ...row, normalized: safeJson(row.normalized_json) } : null;
}

export function listGameEvents(guildId, { classification = null, eventType = null, limit = 50 } = {}) {
  const clauses = ['guild_id = ?'];
  const values = [String(guildId)];
  if (classification) {
    clauses.push('classification = ?');
    values.push(String(classification));
  }
  if (eventType) {
    clauses.push('event_type = ?');
    values.push(String(eventType));
  }
  values.push(Math.max(1, Math.min(500, Number(limit) || 50)));
  return getDb()
    .prepare(`SELECT * FROM koba_events WHERE ${clauses.join(' AND ')} ORDER BY occurred_at DESC LIMIT ?`)
    .all(...values)
    .map((row) => ({ ...row, normalized: safeJson(row.normalized_json) }));
}

export function countGameEvents(guildId, { classification = null } = {}) {
  if (classification) {
    return Number(
      getDb()
        .prepare('SELECT COUNT(*) AS n FROM koba_events WHERE guild_id = ? AND classification = ?')
        .get(String(guildId), String(classification))?.n ?? 0,
    );
  }
  return Number(getDb().prepare('SELECT COUNT(*) AS n FROM koba_events WHERE guild_id = ?').get(String(guildId))?.n ?? 0);
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Upserts an entity observation, so unresolved ids can be resolved later. */
export function recordEntityObservation({ guildId, serverId, rawEntity, name, category, resolved, rawEvent, at = Date.now() }) {
  if (!rawEntity) return;
  getDb()
    .prepare(
      `INSERT INTO koba_entity_observations (
        guild_id, server_id, raw_entity, resolved_name, category, resolved, raw_event, first_seen_at, last_seen_at, seen_count
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT(guild_id, server_id, raw_entity) DO UPDATE SET
        resolved_name = COALESCE(excluded.resolved_name, koba_entity_observations.resolved_name),
        category = COALESCE(excluded.category, koba_entity_observations.category),
        resolved = MAX(koba_entity_observations.resolved, excluded.resolved),
        raw_event = excluded.raw_event,
        last_seen_at = excluded.last_seen_at,
        seen_count = koba_entity_observations.seen_count + 1`,
    )
    .run(
      guildId ?? null,
      serverId ?? null,
      String(rawEntity).slice(0, 120),
      name ?? null,
      category ?? null,
      resolved ? 1 : 0,
      String(rawEvent ?? '').slice(0, 2000),
      Number(at) || Date.now(),
      Number(at) || Date.now(),
    );
}

export function listUnresolvedEntities(guildId, limit = 50) {
  return getDb()
    .prepare(
      `SELECT * FROM koba_entity_observations
        WHERE guild_id = ? AND resolved = 0
     ORDER BY last_seen_at DESC LIMIT ?`,
    )
    .all(String(guildId), Math.max(1, Math.min(200, Number(limit) || 50)));
}

/** Writes one Quick Chat reward audit row in any state. */
export function recordQuickChatReward(entry) {
  const result = getDb()
    .prepare(
      `INSERT INTO quick_chat_reward_log (
        guild_id, server_id, gamertag, user_id, trigger_key, trigger_phrase, reward_type,
        primer_used, requested_kit, state, detail, raw_message, occurred_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      String(entry.guildId ?? ''),
      entry.serverId ?? null,
      entry.gamertag ?? null,
      entry.userId == null ? null : String(entry.userId),
      entry.triggerKey ?? null,
      entry.triggerPhrase ?? null,
      entry.rewardType ?? null,
      entry.primerUsed ? 1 : 0,
      entry.requestedKit ?? null,
      entry.state ?? 'failed',
      entry.detail ? String(entry.detail).slice(0, 500) : null,
      entry.rawMessage ? String(entry.rawMessage).slice(0, 500) : null,
      Number(entry.occurredAt) || Date.now(),
    );
  return Number(result.lastInsertRowid);
}

export function listQuickChatRewards(guildId, limit = 50) {
  return getDb()
    .prepare('SELECT * FROM quick_chat_reward_log WHERE guild_id = ? ORDER BY occurred_at DESC LIMIT ?')
    .all(String(guildId), Math.max(1, Math.min(200, Number(limit) || 50)));
}

/** Lists kill events whose non-empty weapon token did not match the RCE catalogue. */
export function listUnresolvedWeaponEvents(guildId, limit = 50) {
  return getDb()
    .prepare(
      `SELECT event_id, guild_id, server_id, event_type, classification, raw_event, received_at, normalized_json
         FROM koba_events
        WHERE guild_id = ?
          AND json_extract(normalized_json, '$.weapon.resolution_status') = 'unresolved'
     ORDER BY occurred_at DESC LIMIT ?`,
    )
    .all(String(guildId), Math.max(1, Math.min(200, Number(limit) || 50)))
    .map((row) => ({
      ...row,
      raw_weapon: safeJson(row.normalized_json)?.weapon?.raw_identifier ?? null,
      weapon_lookup: safeJson(row.normalized_json)?.metadata?.weapon_lookup ?? null,
    }));
}
