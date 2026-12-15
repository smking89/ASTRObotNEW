-- Merge old raid_alert_config rows into existing raidAlerts guild settings.
-- 094 copied rows when no new setting existed. This pass fills missing fields
-- for a server that already saved part of the new section. Existing values win.

INSERT INTO guild_settings (guild_id, key, value, updated_at)
SELECT
  guild_id,
  'raidAlerts',
  json_object(
    'rfCooldownMinutes', rf_cooldown_minutes,
    'radarCooldownMinutes', radar_cooldown_minutes,
    'panicCooldownMinutes', panic_cooldown_minutes,
    'kitCooldownMinutes', kit_cooldown_minutes,
    'lingerRadiusM', linger_radius_m,
    'lingerChecks', linger_checks,
    'rfPollSeconds', rf_poll_seconds,
    'positionPollSeconds', position_poll_seconds
  ),
  updated_at
FROM raid_alert_config
WHERE true
ON CONFLICT(guild_id, key) DO UPDATE SET
  value = CASE
    WHEN json_valid(guild_settings.value)
      THEN json_patch(excluded.value, guild_settings.value)
    ELSE excluded.value
  END,
  updated_at = excluded.updated_at;
