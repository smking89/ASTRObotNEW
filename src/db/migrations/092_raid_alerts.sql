-- Multi-method raid alert profiles: RF codes, base radar, trust list and cooldowns.

CREATE TABLE IF NOT EXISTS raid_alert_profiles (
  guild_id         TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  rf_code          INTEGER,
  rf_enabled       INTEGER NOT NULL DEFAULT 0,
  base_x           REAL,
  base_y           REAL,
  base_z           REAL,
  base_set_at      INTEGER,
  panic_enabled    INTEGER NOT NULL DEFAULT 1,
  panic_phrase     TEXT NOT NULL DEFAULT 'I''m sorry!',
  kit_last_claim   INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_raid_profiles_rf
  ON raid_alert_profiles (guild_id, rf_code);

CREATE TABLE IF NOT EXISTS raid_alert_trust (
  guild_id          TEXT NOT NULL,
  user_id           TEXT NOT NULL,
  trusted_user_id   TEXT NOT NULL,
  created_at        INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id, trusted_user_id)
);

CREATE TABLE IF NOT EXISTS raid_alert_cooldowns (
  guild_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  kind         TEXT NOT NULL,
  expires_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id, kind)
);

CREATE TABLE IF NOT EXISTS raid_alert_linger (
  guild_id         TEXT NOT NULL,
  owner_user_id    TEXT NOT NULL,
  player_name      TEXT NOT NULL,
  streak           INTEGER NOT NULL DEFAULT 0,
  last_seen_at     INTEGER NOT NULL,
  last_alert_at    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, owner_user_id, player_name)
);

CREATE TABLE IF NOT EXISTS raid_alert_config (
  guild_id                 TEXT PRIMARY KEY,
  rf_cooldown_minutes      INTEGER NOT NULL DEFAULT 10,
  radar_cooldown_minutes   INTEGER NOT NULL DEFAULT 10,
  panic_cooldown_minutes   INTEGER NOT NULL DEFAULT 5,
  kit_cooldown_minutes     INTEGER NOT NULL DEFAULT 30,
  linger_radius_m          REAL NOT NULL DEFAULT 40,
  linger_checks            INTEGER NOT NULL DEFAULT 3,
  rf_poll_seconds          INTEGER NOT NULL DEFAULT 30,
  position_poll_seconds    INTEGER NOT NULL DEFAULT 45,
  updated_at               INTEGER NOT NULL
);
