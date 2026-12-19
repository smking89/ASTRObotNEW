-- Astro Journey / Event Passport: seasonal progression, verified event records,
-- collectible mission cards, passport stamps, milestone rewards, community
-- milestones, archives and administrator audit history.
-- The legacy monthly passport_progress table (migration 103) stays intact.

CREATE TABLE IF NOT EXISTS journey_settings (
  guild_id             TEXT PRIMARY KEY,
  enabled              INTEGER NOT NULL DEFAULT 1,
  daily_reset_minute   INTEGER NOT NULL DEFAULT 0,
  weekly_reset_day     INTEGER NOT NULL DEFAULT 1,
  utc_offset_minutes   INTEGER NOT NULL DEFAULT 0,
  retry_attempts       INTEGER NOT NULL DEFAULT 5,
  retry_minutes        INTEGER NOT NULL DEFAULT 5,
  updated_at           INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS journey_seasons (
  id               TEXT PRIMARY KEY,
  guild_id         TEXT NOT NULL,
  season_number    INTEGER NOT NULL,
  name             TEXT NOT NULL,
  theme            TEXT NOT NULL DEFAULT '',
  description      TEXT,
  artwork_url      TEXT,
  status           TEXT NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft', 'scheduled', 'active', 'paused', 'ended', 'archived')),
  start_at         INTEGER NOT NULL,
  end_at           INTEGER NOT NULL,
  total_levels     INTEGER NOT NULL DEFAULT 50,
  points_per_level INTEGER NOT NULL DEFAULT 100,
  scope            TEXT NOT NULL DEFAULT 'guild',
  created_by       TEXT,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  published_at     INTEGER,
  ended_at         INTEGER,
  archived_at      INTEGER,
  UNIQUE (guild_id, season_number)
);
CREATE INDEX IF NOT EXISTS idx_journey_seasons_guild ON journey_seasons (guild_id, status, start_at DESC);

CREATE TABLE IF NOT EXISTS journey_season_levels (
  season_id       TEXT NOT NULL,
  level           INTEGER NOT NULL,
  points_required INTEGER NOT NULL,
  PRIMARY KEY (season_id, level)
);

CREATE TABLE IF NOT EXISTS journey_missions (
  id               TEXT PRIMARY KEY,
  guild_id         TEXT NOT NULL,
  season_id        TEXT NOT NULL,
  category         TEXT NOT NULL
                   CHECK (category IN ('event', 'rally', 'treasure', 'hot_zone', 'team', 'championship', 'special_event')),
  title            TEXT NOT NULL,
  description      TEXT,
  requirement_text TEXT,
  mission_type     TEXT NOT NULL,
  event_type       TEXT,
  target           INTEGER NOT NULL DEFAULT 1,
  points           INTEGER NOT NULL DEFAULT 100,
  rarity           TEXT NOT NULL DEFAULT 'bronze'
                   CHECK (rarity IN ('bronze', 'silver', 'gold', 'platinum', 'holographic')),
  schedule         TEXT NOT NULL DEFAULT 'season'
                   CHECK (schedule IN ('daily', 'weekly', 'season', 'limited')),
  card_art         TEXT,
  server_scope     TEXT NOT NULL DEFAULT '[]',
  team_mode        INTEGER NOT NULL DEFAULT 0,
  sequence_json    TEXT NOT NULL DEFAULT '[]',
  min_placement    INTEGER,
  catch_up         INTEGER NOT NULL DEFAULT 0,
  enabled          INTEGER NOT NULL DEFAULT 1,
  available_from   INTEGER,
  available_to     INTEGER,
  expires_at       INTEGER,
  created_by       TEXT,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  UNIQUE (guild_id, season_id, title)
);
CREATE INDEX IF NOT EXISTS idx_journey_missions_guild ON journey_missions (guild_id, season_id, enabled);

CREATE TABLE IF NOT EXISTS journey_events (
  event_id             TEXT PRIMARY KEY,
  guild_id             TEXT NOT NULL,
  season_id            TEXT,
  server_id            TEXT,
  event_type           TEXT NOT NULL,
  player_id            TEXT NOT NULL,
  gamertag             TEXT,
  platform             TEXT,
  event_start_at       INTEGER,
  event_completed_at   INTEGER,
  participation_status TEXT NOT NULL DEFAULT 'participated',
  outcome              TEXT,
  placement            INTEGER,
  verification_status  TEXT NOT NULL DEFAULT 'verified',
  source               TEXT NOT NULL,
  source_ref           TEXT,
  metadata_json        TEXT NOT NULL DEFAULT '{}',
  timestamp            INTEGER NOT NULL,
  created_at           INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_journey_events_guild_time ON journey_events (guild_id, event_completed_at DESC);
CREATE INDEX IF NOT EXISTS idx_journey_events_player ON journey_events (guild_id, player_id, event_completed_at DESC);

CREATE TABLE IF NOT EXISTS journey_mission_progress (
  guild_id     TEXT NOT NULL,
  season_id    TEXT NOT NULL,
  mission_id   TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  period_key   TEXT NOT NULL DEFAULT 'season',
  progress     INTEGER NOT NULL DEFAULT 0,
  completed_at INTEGER,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (guild_id, season_id, mission_id, user_id, period_key)
);
CREATE INDEX IF NOT EXISTS idx_journey_progress_user ON journey_mission_progress (guild_id, user_id, season_id);

CREATE TABLE IF NOT EXISTS journey_mission_completions (
  guild_id      TEXT NOT NULL,
  season_id     TEXT NOT NULL,
  mission_id    TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  period_key    TEXT NOT NULL DEFAULT 'season',
  points_awarded INTEGER NOT NULL DEFAULT 0,
  stamp_id      TEXT,
  completed_at  INTEGER NOT NULL,
  PRIMARY KEY (guild_id, season_id, mission_id, user_id, period_key)
);

CREATE TABLE IF NOT EXISTS journey_event_mission_log (
  event_id   TEXT NOT NULL,
  mission_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (event_id, mission_id)
);

CREATE TABLE IF NOT EXISTS journey_stamps (
  id          TEXT PRIMARY KEY,
  guild_id    TEXT NOT NULL,
  season_id   TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  mission_id  TEXT NOT NULL,
  event_id    TEXT,
  period_key  TEXT NOT NULL DEFAULT 'season',
  name        TEXT NOT NULL,
  category    TEXT NOT NULL,
  rarity      TEXT NOT NULL,
  stamp_key   TEXT NOT NULL,
  awarded_at  INTEGER NOT NULL,
  UNIQUE (guild_id, user_id, season_id, mission_id, period_key)
);
CREATE INDEX IF NOT EXISTS idx_journey_stamps_user ON journey_stamps (guild_id, user_id, season_id, category);

CREATE TABLE IF NOT EXISTS journey_passports (
  guild_id           TEXT NOT NULL,
  season_id          TEXT NOT NULL,
  user_id            TEXT NOT NULL,
  passport_no        TEXT NOT NULL,
  points             INTEGER NOT NULL DEFAULT 0,
  level              INTEGER NOT NULL DEFAULT 1,
  completed_missions INTEGER NOT NULL DEFAULT 0,
  status             TEXT NOT NULL DEFAULT 'active',
  issued_at          INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  archived_at        INTEGER,
  PRIMARY KEY (guild_id, season_id, user_id),
  UNIQUE (passport_no)
);
CREATE INDEX IF NOT EXISTS idx_journey_passports_points ON journey_passports (guild_id, season_id, points DESC);

CREATE TABLE IF NOT EXISTS journey_rewards (
  id           TEXT PRIMARY KEY,
  guild_id     TEXT NOT NULL,
  season_id    TEXT NOT NULL,
  level        INTEGER NOT NULL,
  name         TEXT NOT NULL,
  reward_type  TEXT NOT NULL
               CHECK (reward_type IN ('badge', 'title', 'profile_frame', 'emblem', 'animated_stamp', 'nameplate', 'cosmetic', 'role')),
  reward_value TEXT,
  description  TEXT,
  enabled      INTEGER NOT NULL DEFAULT 1,
  created_at   INTEGER NOT NULL,
  UNIQUE (guild_id, season_id, level, name)
);
CREATE INDEX IF NOT EXISTS idx_journey_rewards_season ON journey_rewards (guild_id, season_id, level);

CREATE TABLE IF NOT EXISTS journey_reward_claims (
  id           TEXT PRIMARY KEY,
  guild_id     TEXT NOT NULL,
  season_id    TEXT,
  user_id      TEXT NOT NULL,
  reward_key   TEXT NOT NULL,
  reward_id    TEXT,
  source       TEXT NOT NULL DEFAULT 'milestone',
  reward_type  TEXT NOT NULL,
  reward_name  TEXT,
  reward_value TEXT,
  status       TEXT NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending', 'delivered', 'failed')),
  attempts     INTEGER NOT NULL DEFAULT 0,
  last_error   TEXT,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  delivered_at INTEGER,
  UNIQUE (guild_id, user_id, reward_key)
);
CREATE INDEX IF NOT EXISTS idx_journey_claims_status ON journey_reward_claims (status, updated_at);

CREATE TABLE IF NOT EXISTS journey_community_milestones (
  id             TEXT PRIMARY KEY,
  guild_id       TEXT NOT NULL,
  season_id      TEXT NOT NULL,
  title          TEXT NOT NULL,
  description    TEXT,
  event_type     TEXT NOT NULL,
  target         INTEGER NOT NULL,
  reward_type    TEXT NOT NULL DEFAULT 'cosmetic',
  reward_name    TEXT NOT NULL,
  reward_value   TEXT,
  server_scope   TEXT NOT NULL DEFAULT '[]',
  available_from INTEGER,
  expires_at     INTEGER,
  enabled        INTEGER NOT NULL DEFAULT 1,
  created_by     TEXT,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_journey_community_guild ON journey_community_milestones (guild_id, season_id, enabled);

CREATE TABLE IF NOT EXISTS journey_community_contributions (
  milestone_id TEXT NOT NULL,
  guild_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  event_id     TEXT NOT NULL,
  amount       INTEGER NOT NULL DEFAULT 1,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (milestone_id, event_id)
);
CREATE INDEX IF NOT EXISTS idx_journey_contrib_user ON journey_community_contributions (milestone_id, user_id);

CREATE TABLE IF NOT EXISTS journey_streaks (
  guild_id       TEXT NOT NULL,
  season_id      TEXT NOT NULL,
  user_id        TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('daily', 'weekly')),
  current_streak INTEGER NOT NULL DEFAULT 0,
  best_streak    INTEGER NOT NULL DEFAULT 0,
  last_period    TEXT,
  updated_at     INTEGER NOT NULL,
  PRIMARY KEY (guild_id, season_id, user_id, kind)
);

CREATE TABLE IF NOT EXISTS journey_leaderboard (
  guild_id   TEXT NOT NULL,
  season_id  TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  points     INTEGER NOT NULL DEFAULT 0,
  rank       INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, season_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_journey_leaderboard_rank ON journey_leaderboard (guild_id, season_id, rank);

CREATE TABLE IF NOT EXISTS journey_art_assets (
  guild_id   TEXT NOT NULL,
  art_key    TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'mission',
  label      TEXT,
  image_url  TEXT NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, art_key, kind)
);

CREATE TABLE IF NOT EXISTS journey_audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  actor_id    TEXT,
  action      TEXT NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  before_json TEXT,
  after_json  TEXT,
  reason      TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_journey_audit_guild ON journey_audit_log (guild_id, created_at DESC);
