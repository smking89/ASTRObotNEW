import { getDb } from '../db/index.js';
import { PLAN_CATALOG, EXTRA_SERVER_PRICING, normalizePlanId } from '../config/plans.js';

/**
 * Revenue from platform licences and extra server seats, valued at catalogue
 * prices. Licences do not store what the buyer paid, so these numbers are the
 * book value at the current price list, not a payment ledger.
 */

const SEAT_MONTHLY = EXTRA_SERVER_PRICING.monthly;
const seat = (seats) => Math.max(0, Number(seats) || 0) * SEAT_MONTHLY;

function tierOf(row) {
  return normalizePlanId(row?.tier);
}

export function licenceRevenue({ start = 0, end = Date.now() } = {}) {
  try {
    const db = getDb();
    // Only owned, unrevoked and unexpired licences carry recurring value.
    const now = Date.now();
    const activeRows = db
      .prepare(
        `SELECT tier, COUNT(*) AS n FROM licenses
         WHERE status = 'active' AND owner_id IS NOT NULL
           AND (expires_at IS NULL OR expires_at > ?)
         GROUP BY tier`,
      )
      .all(now);
    // Issued sales in the window: owned and not revoked. An unassigned key is
    // inventory, not revenue.
    const issuedRows = db
      .prepare(
        `SELECT tier, COUNT(*) AS n FROM licenses
         WHERE issued_at >= ? AND issued_at <= ?
           AND owner_id IS NOT NULL AND status != 'revoked'
         GROUP BY tier`,
      )
      .all(start, end);

    const activeByTier = { pro: 0, max: 0 };
    for (const row of activeRows) {
      const tier = tierOf(row);
      if (tier === 'basic') continue;
      activeByTier[tier] += Number(row.n) || 0;
    }
    const issuedByTier = { pro: 0, max: 0 };
    for (const row of issuedRows) {
      const tier = tierOf(row);
      if (tier === 'basic') continue;
      issuedByTier[tier] += Number(row.n) || 0;
    }

    const seatPeriod = db
      .prepare('SELECT COUNT(*) AS n, COALESCE(SUM(seats), 0) AS seats FROM addon_grants WHERE created_at >= ? AND created_at <= ?')
      .get(start, end);
    const seatAll = db
      .prepare('SELECT COUNT(*) AS n, COALESCE(SUM(seats), 0) AS seats FROM addon_grants')
      .get();

    const active = activeByTier.pro + activeByTier.max;
    const issued = issuedByTier.pro + issuedByTier.max;
    const totalSeats = Number(seatAll?.seats) || 0;

    const mrr =
      activeByTier.pro * PLAN_CATALOG.pro.prices.monthly +
      activeByTier.max * PLAN_CATALOG.max.prices.monthly +
      seat(totalSeats);
    const periodValue =
      issuedByTier.pro * PLAN_CATALOG.pro.prices.monthly +
      issuedByTier.max * PLAN_CATALOG.max.prices.monthly +
      seat(seatPeriod?.seats);

    return {
      active,
      issued,
      pro: activeByTier.pro,
      max: activeByTier.max,
      newPro: issuedByTier.pro,
      newMax: issuedByTier.max,
      seats: Number(seatPeriod?.seats) || 0,
      totalSeats,
      mrr: Math.round(mrr),
      arr: Math.round(mrr * 12),
      periodValue: Math.round(periodValue),
      tiers: [
        { tier: 'pro', label: 'Pro', count: activeByTier.pro, newCount: issuedByTier.pro, monthly: PLAN_CATALOG.pro.prices.monthly },
        { tier: 'max', label: 'Max', count: activeByTier.max, newCount: issuedByTier.max, monthly: PLAN_CATALOG.max.prices.monthly },
      ],
    };
  } catch {
    return {
      active: 0,
      issued: 0,
      pro: 0,
      max: 0,
      newPro: 0,
      newMax: 0,
      seats: 0,
      totalSeats: 0,
      mrr: 0,
      arr: 0,
      periodValue: 0,
      tiers: [
        { tier: 'pro', label: 'Pro', count: 0, newCount: 0, monthly: 12 },
        { tier: 'max', label: 'Max', count: 0, newCount: 0, monthly: 29 },
      ],
    };
  }
}
