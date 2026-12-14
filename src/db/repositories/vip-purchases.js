import { getDb } from '../index.js';
import { uniqueId } from '../../utils/random.js';

const DAY = 86_400_000;

export function createPurchase({
  guildId,
  itemId,
  itemName,
  price = 0,
  buyerId,
  buyerName = null,
  roleId = null,
  giftTo = null,
  couponCode = null,
  note = null,
  now = Date.now(),
}) {
  const id = uniqueId('vip');
  getDb()
    .prepare(
      `INSERT INTO vip_purchases
         (id, guild_id, item_id, item_name, price, buyer_id, buyer_name, role_id, gift_to, coupon_code, status, created_at, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    )
    .run(
      id,
      String(guildId),
      String(itemId),
      String(itemName).slice(0, 120),
      Math.max(0, Math.trunc(Number(price) || 0)),
      String(buyerId),
      buyerName ? String(buyerName).slice(0, 80) : null,
      roleId ? String(roleId) : null,
      giftTo ? String(giftTo) : null,
      couponCode ? String(couponCode).slice(0, 24) : null,
      Math.trunc(Number(now) || Date.now()),
      note ? String(note).slice(0, 500) : null,
    );
  return getPurchase(id);
}

export function getPurchase(purchaseId) {
  return getDb().prepare('SELECT * FROM vip_purchases WHERE id = ?').get(String(purchaseId)) ?? null;
}

export function setPurchaseChannel(purchaseId, channelId) {
  getDb().prepare('UPDATE vip_purchases SET channel_id = ? WHERE id = ?').run(String(channelId), String(purchaseId));
  return getPurchase(purchaseId);
}

export function markDelivered(purchaseId, { actorId = null, expiresAt = null, now = Date.now() } = {}) {
  getDb()
    .prepare(
      "UPDATE vip_purchases SET status = 'delivered', delivered_at = ?, delivered_by = ?, expires_at = ? WHERE id = ? AND status = 'pending'",
    )
    .run(Math.trunc(now), actorId ? String(actorId) : null, expiresAt ? Math.trunc(expiresAt) : null, String(purchaseId));
  return getPurchase(purchaseId);
}

/** Claims the one coupon count for a delivered purchase. True only once. */
export function claimCouponCount(purchaseId, now = Date.now()) {
  return (
    getDb()
      .prepare(
        "UPDATE vip_purchases SET coupon_counted_at = ? WHERE id = ? AND status = 'delivered' AND coupon_counted_at IS NULL",
      )
      .run(Math.trunc(now), String(purchaseId)).changes > 0
  );
}

/** Staff refund: the role is removed and the stock restored by the service. */
export function markRefunded(purchaseId, { actorId = null, now = Date.now() } = {}) {
  getDb()
    .prepare(
      "UPDATE vip_purchases SET status = 'refunded', refunded_at = ?, note = COALESCE(note, ?) WHERE id = ? AND status = 'delivered'",
    )
    .run(Math.trunc(now), actorId ? `refunded by ${actorId}` : null, String(purchaseId));
  return getPurchase(purchaseId);
}

export function markReminded(purchaseId, now = Date.now()) {
  getDb().prepare('UPDATE vip_purchases SET reminded_at = ? WHERE id = ?').run(Math.trunc(now), String(purchaseId));
}

export function markExpired(purchaseId, now = Date.now()) {
  getDb()
    .prepare("UPDATE vip_purchases SET status = 'expired', closed_at = ? WHERE id = ? AND status = 'delivered'")
    .run(Math.trunc(now), String(purchaseId));
  return getPurchase(purchaseId);
}

export function closePurchase(purchaseId, { actorId = null, now = Date.now() } = {}) {
  // A ticket closed before delivery is a cancelled purchase, so the buyer can
  // open a fresh one instead of reusing a channel they cannot see.
  getDb()
    .prepare(
      "UPDATE vip_purchases SET status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE status END, closed_at = ?, note = COALESCE(note, ?) WHERE id = ? AND closed_at IS NULL",
    )
    .run(Math.trunc(now), actorId ? `closed by ${actorId}` : null, String(purchaseId));
  return getPurchase(purchaseId);
}

export function pendingPurchase(guildId, buyerId, itemId) {
  return (
    getDb()
      .prepare(
        "SELECT * FROM vip_purchases WHERE guild_id = ? AND buyer_id = ? AND item_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1",
      )
      .get(String(guildId), String(buyerId), String(itemId)) ?? null
  );
}

/** A delivered free kit the buyer still holds. Blocks a second free claim. */
export function activePurchase(guildId, buyerId, itemId, now = Date.now()) {
  return (
    getDb()
      .prepare(
        `SELECT * FROM vip_purchases
         WHERE guild_id = ? AND buyer_id = ? AND item_id = ? AND status = 'delivered'
           AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(String(guildId), String(buyerId), String(itemId), Math.trunc(now)) ?? null
  );
}

/** Undo a purchase that could not be delivered, so the buyer can try again. */
export function cancelPurchase(purchaseId, { note = null, now = Date.now() } = {}) {
  getDb()
    .prepare("UPDATE vip_purchases SET status = 'cancelled', closed_at = ?, note = COALESCE(?, note) WHERE id = ?")
    .run(Math.trunc(now), note ? String(note).slice(0, 500) : null, String(purchaseId));
  return getPurchase(purchaseId);
}

export function listPurchases(guildId, limit = 15) {
  return getDb()
    .prepare('SELECT * FROM vip_purchases WHERE guild_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(String(guildId), Math.max(1, Math.trunc(Number(limit) || 15)));
}

export function purchaseStats(guildId, now = Date.now()) {
  const row =
    getDb()
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) AS delivered,
           SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN status = 'expired' THEN 1 ELSE 0 END) AS expired,
           SUM(CASE WHEN status = 'refunded' THEN 1 ELSE 0 END) AS refunded,
           COALESCE(SUM(CASE WHEN status = 'delivered' THEN price ELSE 0 END), 0) AS revenue
         FROM vip_purchases WHERE guild_id = ?`,
      )
      .get(String(guildId)) ?? {};
  void now;
  return {
    delivered: Number(row.delivered ?? 0),
    pending: Number(row.pending ?? 0),
    expired: Number(row.expired ?? 0),
    refunded: Number(row.refunded ?? 0),
    revenue: Number(row.revenue ?? 0),
  };
}

/** Delivered roles that end within the reminder window and were not reminded. */
export function dueReminders(now = Date.now(), windowDays = 3) {
  return getDb()
    .prepare(
      `SELECT * FROM vip_purchases
       WHERE status = 'delivered' AND reminded_at IS NULL
         AND expires_at IS NOT NULL AND expires_at > ? AND expires_at <= ?
       ORDER BY expires_at ASC LIMIT 50`,
    )
    .all(Math.trunc(now), Math.trunc(now + windowDays * DAY));
}

/** Delivered roles that have run out. */
export function dueExpired(now = Date.now()) {
  return getDb()
    .prepare(
      `SELECT * FROM vip_purchases
       WHERE status = 'delivered' AND expires_at IS NOT NULL AND expires_at <= ?
       ORDER BY expires_at ASC LIMIT 50`,
    )
    .all(Math.trunc(now));
}

export function storeRevenueBetween(guildId, start, end) {
  const row =
    getDb()
      .prepare(
        `SELECT COUNT(*) AS sales, COALESCE(SUM(price), 0) AS revenue
         FROM vip_purchases
         WHERE guild_id = ? AND status = 'delivered' AND delivered_at >= ? AND delivered_at <= ?`,
      )
      .get(String(guildId), Math.trunc(start), Math.trunc(end)) ?? {};
  return { sales: Number(row.sales ?? 0), revenue: Number(row.revenue ?? 0) };
}
