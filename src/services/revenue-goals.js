import { getDb } from '../db/index.js';
import { licenceRevenue } from './licence-revenue.js';

/** Money goals. One goal per period, kept as a rolling window that ends now. */
export const GOAL_PERIODS = Object.freeze([
  { id: 'week', label: 'Weekly', days: 7 },
  { id: 'month', label: 'Monthly', days: 30 },
  { id: '3m', label: '3 months', days: 90 },
  { id: '6m', label: '6 months', days: 180 },
  { id: 'year', label: 'Yearly', days: 365 },
]);

export const DEFAULT_SCOPE = 'bot';

export function goalPeriod(id) {
  return GOAL_PERIODS.find((entry) => entry.id === String(id ?? '').toLowerCase()) ?? null;
}

export function goalWindow(periodId, now = Date.now()) {
  const period = goalPeriod(periodId);
  if (!period) return null;
  return { start: now - period.days * 86_400_000, end: now, days: period.days };
}

export function setRevenueGoal({ scope = DEFAULT_SCOPE, period, amount, actorId = null, now = Date.now() }) {
  const target = goalPeriod(period);
  const value = Math.trunc(Number(amount));
  if (!target) throw new Error('Unknown goal period.');
  if (!Number.isFinite(value) || value <= 0) throw new Error('The goal must be a positive amount.');

  getDb()
    .prepare(
      `INSERT INTO revenue_goals (scope, period, amount, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (scope, period) DO UPDATE SET amount = excluded.amount,
         updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    )
    .run(scope, target.id, value, now, actorId);
  return { scope, period: target.id, amount: value };
}

export function clearRevenueGoal({ scope = DEFAULT_SCOPE, period }) {
  return getDb()
    .prepare('DELETE FROM revenue_goals WHERE scope = ? AND period = ?')
    .run(scope, String(period)).changes > 0;
}

export function listRevenueGoals({ scope = DEFAULT_SCOPE } = {}) {
  return getDb()
    .prepare('SELECT * FROM revenue_goals WHERE scope = ? ORDER BY amount DESC')
    .all(scope);
}

/** Goal rows plus progress, measured from licence and seat revenue. */
export function revenueGoalProgress({ scope = DEFAULT_SCOPE, now = Date.now() } = {}) {
  return listRevenueGoals({ scope })
    .filter((goal) => Number(goal.amount) > 0)
    .map((goal) => {
      const period = goalPeriod(goal.period);
      const window = goalWindow(goal.period, now);
      if (!period || !window) return null;
      const earned = licenceRevenue({ start: window.start, end: window.end }).periodValue;
      const amount = Number(goal.amount) || 0;
      const percent = amount > 0 ? Math.round((earned / amount) * 100) : 0;
      return {
        period: period.id,
        label: period.label,
        days: period.days,
        amount,
        earned,
        remaining: Math.max(0, amount - earned),
        percent,
        met: earned >= amount,
        updatedAt: Number(goal.updated_at) || null,
      };
    })
    .filter(Boolean);
}
