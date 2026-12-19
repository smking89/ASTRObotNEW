import { ValidationError } from '../core/errors.js';
import { getDb, transaction } from '../db/index.js';
import { uniqueId } from '../utils/random.js';
import { credit, debit } from './economy-service.js';
import { customEventProblems, eventDef, getCustomEventConfig } from './custom-event-service.js';
import { startConfiguredEvent } from './event-lobby-service.js';

const clampInt = (value, min, max, fallback) => {
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
};

export const DEFAULT_QUEUE_SETTINGS = Object.freeze({
  enabled: true,
  cost: 100,
  cooldownMinutes: 10,
  ttlMinutes: 30,
});

export function getEventQueueSettings(guildId) {
  const row = getDb().prepare('SELECT * FROM event_queue_settings WHERE guild_id = ?').get(String(guildId));
  if (!row) return { guildId: String(guildId), ...DEFAULT_QUEUE_SETTINGS };
  return {
    guildId: String(guildId),
    enabled: Boolean(row.enabled),
    cost: clampInt(row.cost, 0, 1_000_000_000, 100),
    cooldownMinutes: clampInt(row.cooldown_minutes, 1, 1440, 10),
    ttlMinutes: clampInt(row.ttl_minutes, 5, 1440, 30),
  };
}

export function saveEventQueueSettings(guildId, patch = {}, now = Date.now()) {
  const current = getEventQueueSettings(guildId);
  const next = {
    enabled: patch.enabled === undefined ? current.enabled : Boolean(patch.enabled),
    cost: clampInt(patch.cost ?? current.cost, 0, 1_000_000_000, current.cost),
    cooldownMinutes: clampInt(patch.cooldownMinutes ?? current.cooldownMinutes, 1, 1440, current.cooldownMinutes),
    ttlMinutes: clampInt(patch.ttlMinutes ?? current.ttlMinutes, 5, 1440, current.ttlMinutes),
  };
  getDb()
    .prepare(
      `INSERT INTO event_queue_settings (guild_id, enabled, cost, cooldown_minutes, ttl_minutes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id) DO UPDATE SET
         enabled = excluded.enabled, cost = excluded.cost,
         cooldown_minutes = excluded.cooldown_minutes,
         ttl_minutes = excluded.ttl_minutes, updated_at = excluded.updated_at`,
    )
    .run(String(guildId), next.enabled ? 1 : 0, next.cost, next.cooldownMinutes, next.ttlMinutes, Number(now));
  return getEventQueueSettings(guildId);
}

export function listEventRequests(guildId, { status = 'pending', limit = 10 } = {}) {
  return getDb()
    .prepare('SELECT * FROM event_requests WHERE guild_id = ? AND status = ? ORDER BY created_at ASC LIMIT ?')
    .all(String(guildId), String(status), clampInt(limit, 1, 50, 10));
}

export function getEventRequest(guildId, requestId) {
  return (
    getDb()
      .prepare('SELECT * FROM event_requests WHERE guild_id = ? AND id = ?')
      .get(String(guildId), String(requestId)) ?? null
  );
}

/** Player request: validates config, charges escrow and queues for staff review. */
export function requestEvent({ guildId, requesterId, eventType, note = null, now = Date.now() } = {}) {
  const settings = getEventQueueSettings(guildId);
  if (!settings.enabled) throw new ValidationError('Event requests are turned off on this server.');
  const def = eventDef(eventType);
  if (!def || def.booth) throw new ValidationError('Choose a field event that can be requested.');
  const config = getCustomEventConfig(guildId, def.id);
  if (!config.enabled) throw new ValidationError(`${def.label} is turned off on this server.`);
  const problems = customEventProblems(def.id, config);
  if (problems.length > 0) throw new ValidationError(problems[0]);

  const recent = getDb()
    .prepare('SELECT created_at FROM event_requests WHERE guild_id = ? AND requester_id = ? ORDER BY created_at DESC LIMIT 1')
    .get(String(guildId), String(requesterId));
  if (recent) {
    const left = Number(recent.created_at) + settings.cooldownMinutes * 60_000 - Number(now);
    if (left > 0) {
      throw new ValidationError(`You can request another event in **${Math.ceil(left / 60_000)} min**.`);
    }
  }
  const pending = Number(
    getDb()
      .prepare("SELECT COUNT(*) AS count FROM event_requests WHERE guild_id = ? AND status = 'pending'")
      .get(String(guildId))?.count ?? 0,
  );
  if (pending >= 10) throw new ValidationError('The event request queue is full. Try again later.');

  const id = uniqueId('ereq');
  transaction(() => {
    if (settings.cost > 0) debit({ guildId, userId: requesterId, amount: settings.cost, kind: 'event_request_escrow' });
    getDb()
      .prepare(
        `INSERT INTO event_requests
          (id, guild_id, requester_id, event_type, note, cost, status, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .run(
        id,
        String(guildId),
        String(requesterId),
        def.id,
        note ? String(note).slice(0, 200) : null,
        settings.cost,
        Number(now),
        Number(now) + settings.ttlMinutes * 60_000,
      );
  });
  return getEventRequest(guildId, id);
}

/** Staff approve: starts the configured event; a start error keeps the request pending. */
export async function approveEventRequest({
  guildId,
  requestId,
  actorId,
  client = null,
  connection = null,
  rconManager = null,
  now = Date.now(),
} = {}) {
  const request = getEventRequest(guildId, requestId);
  if (!request) throw new ValidationError('That event request does not exist.');
  if (request.status !== 'pending') throw new ValidationError('That event request is already closed.');
  if (Number(request.expires_at) <= Number(now)) {
    expireEventRequests({ now });
    throw new ValidationError('That event request expired and was refunded.');
  }
  const result = await startConfiguredEvent({
    guildId,
    type: request.event_type,
    actorId: actorId ?? null,
    source: 'player_request',
    client,
    connection,
    rconManager,
    now,
  });
  getDb()
    .prepare(
      `UPDATE event_requests SET status = 'approved', reviewer_id = ?, reviewed_at = ?
       WHERE id = ? AND guild_id = ? AND status = 'pending'`,
    )
    .run(actorId ? String(actorId) : null, Number(now), request.id, String(guildId));
  return { request: getEventRequest(guildId, request.id), result };
}

export function denyEventRequest({ guildId, requestId, actorId, note = null, now = Date.now() } = {}) {
  const request = getEventRequest(guildId, requestId);
  if (!request) throw new ValidationError('That event request does not exist.');
  if (request.status !== 'pending') throw new ValidationError('That event request is already closed.');
  const refunded = transaction(() => {
    const changed = getDb()
      .prepare(
        `UPDATE event_requests SET status = 'denied', reviewer_id = ?, review_note = ?, reviewed_at = ?
         WHERE id = ? AND guild_id = ? AND status = 'pending'`,
      )
      .run(actorId ? String(actorId) : null, note ? String(note).slice(0, 200) : null, Number(now), request.id, String(guildId));
    if (Number(changed.changes ?? 0) === 0) throw new ValidationError('That event request is already closed.');
    if (Number(request.cost) <= 0) return 0;
    return credit({
      guildId,
      userId: request.requester_id,
      amount: Number(request.cost),
      kind: 'event_request_refund',
      respectCap: false,
      metadata: { requestId: request.id },
    }).credited;
  });
  return { request: getEventRequest(guildId, request.id), refunded };
}

export function expireEventRequests({ now = Date.now() } = {}) {
  const rows = getDb()
    .prepare("SELECT * FROM event_requests WHERE status = 'pending' AND expires_at <= ?")
    .all(Number(now));
  let expired = 0;
  for (const request of rows) {
    const done = transaction(() => {
      const changed = getDb()
        .prepare("UPDATE event_requests SET status = 'expired', reviewed_at = ? WHERE id = ? AND status = 'pending'")
        .run(Number(now), request.id);
      if (Number(changed.changes ?? 0) === 0) return false;
      if (Number(request.cost) > 0) {
        credit({
          guildId: request.guild_id,
          userId: request.requester_id,
          amount: Number(request.cost),
          kind: 'event_request_refund',
          respectCap: false,
          metadata: { requestId: request.id, expired: true },
        });
      }
      return true;
    });
    if (done) expired += 1;
  }
  return expired;
}
