-- A stuck login streak grant is reported to staff once. The stamp stops a
-- second alert on every sweep.
ALTER TABLE login_streak_rewards ADD COLUMN alerted_at INTEGER;
