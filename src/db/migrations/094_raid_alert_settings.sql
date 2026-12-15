-- Copy old raid_alert_config rows into guild settings raidAlerts.
-- Existing guild settings win, so a server that already saved the new section
-- keeps its values.

INSERT OR IGNORE INTO guild_settings (guild_id, key, value, updated_at)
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
FROM raid_alert_config;
