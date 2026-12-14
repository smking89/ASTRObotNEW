import { getDb } from '../index.js';
import { uniqueId } from '../../utils/random.js';

export function normalizeCouponCode(raw) {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 24);
}

export function saveCoupon(guildId, { code, percent, maxUses = null, days = 0, actorId = null }) {
  const normalized = normalizeCouponCode(code);
  if (normalized.length < 3) throw new Error('A coupon code needs at least 3 letters or numbers.');
  const value = Math.max(1, Math.min(90, Math.trunc(Number(percent) || 0)));
  const limit = maxUses === null || maxUses === '' ? null : Math.max(1, Math.trunc(Number(maxUses) || 1));
  const expiresAt = Number(days) > 0 ? Date.now() + Math.trunc(Number(days)) * 86_400_000 : null;
  const existing = getDb()
    .prepare('SELECT id FROM vip_coupons WHERE guild_id = ? AND code = ?')
    .get(String(guildId), normalized);
  if (existing) {
    getDb()
      .prepare(
        'UPDATE vip_coupons SET percent = ?, max_uses = ?, uses = 0, expires_at = ?, created_by = ?, created_at = ?, active = 1 WHERE id = ?',
      )
      .run(value, limit, expiresAt, actorId, Date.now(), existing.id);
    return getCouponById(existing.id);
  }
  const id = uniqueId('coupon');
  getDb()
    .prepare(
      `INSERT INTO vip_coupons (id, guild_id, code, percent, max_uses, uses, expires_at, created_by, created_at, active)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 1)`,
    )
    .run(id, String(guildId), normalized, value, limit, expiresAt, actorId, Date.now());
  return getCouponById(id);
}

export function getCouponById(id) {
  return getDb().prepare('SELECT * FROM vip_coupons WHERE id = ?').get(String(id)) ?? null;
}

export function findCoupon(guildId, code, now = Date.now()) {
  const row = getDb()
    .prepare('SELECT * FROM vip_coupons WHERE guild_id = ? AND code = ? AND active = 1')
    .get(String(guildId), normalizeCouponCode(code));
  if (!row) return null;
  if (row.expires_at && Number(row.expires_at) <= Number(now)) return null;
  if (row.max_uses !== null && Number(row.uses) >= Number(row.max_uses)) return null;
  return { ...row, percent: Number(row.percent), uses: Number(row.uses), max_uses: row.max_uses === null ? null : Number(row.max_uses) };
}

export function listCoupons(guildId) {
  return getDb()
    .prepare('SELECT * FROM vip_coupons WHERE guild_id = ? AND active = 1 ORDER BY created_at DESC LIMIT 25')
    .all(String(guildId));
}

/** Counts one use by code. Called when staff deliver a discounted purchase. */
export function countCouponUse(guildId, code) {
  const result = getDb()
    .prepare(
      'UPDATE vip_coupons SET uses = uses + 1 WHERE guild_id = ? AND code = ? AND (max_uses IS NULL OR uses < max_uses)',
    )
    .run(String(guildId), normalizeCouponCode(code));
  return result.changes > 0;
}

export function removeCoupon(guildId, code) {
  const row = findCoupon(guildId, code);
  if (!row) return false;
  getDb().prepare('UPDATE vip_coupons SET active = 0 WHERE id = ?').run(row.id);
  return true;
}
