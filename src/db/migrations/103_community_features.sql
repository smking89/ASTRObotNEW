-- Community features: contract board, faction war map, event passport,
-- player-started event queue, adaptive event director and danger heatmap.

CREATE TABLE IF NOT EXISTS contracts (
  id             TEXT PRIMARY KEY,
  guild_id       TEXT NOT NULL,
  creator_id     TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('bounty', 'visit')),
  title          TEXT NOT NULL,
  description    TEXT,
  target_user_id TEXT,
  target_name    TEXT,
  target_x       REAL,
  target_y       REAL,
  target_z       REAL,
  radius         REAL NOT NULL DEFAULT 12,
  reward         INTEGER NOT NULL,
  status         TEXT NOT NULL DEFAULT 'open'
                 CHECK (status IN ('open', 'accepted', 'completed', 'cancelled', 'expired')),
  hunter_id      TEXT,
  accepted_at    INTEGER,
  completed_at   INTEGER,
  expires_at     INTEGER NOT NULL,
  created_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_contracts_guild_status ON contracts (guild_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS war_map_zones (
  id                TEXT PRIMARY KEY,
  guild_id          TEXT NOT NULL,
  name              TEXT NOT NULL,
  x                 REAL NOT NULL,
  y                 REAL NOT NULL,
  z                 REAL NOT NULL,
  radius            REAL NOT NULL DEFAULT 30,
  owner_team_id     TEXT,
  owner_name        TEXT,
  points            INTEGER NOT NULL DEFAULT 0,
  last_points_at    INTEGER,
  last_captured_at  INTEGER,
  created_by        TEXT,
  created_at        INTEGER NOT NULL,
  UNIQUE (guild_id, name)
);
CREATE INDEX IF NOT EXISTS idx_war_map_zones_guild ON war_map_zones (guild_id, points DESC);

CREATE TABLE IF NOT EXISTS passport_progress (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  season     TEXT NOT NULL,
  mission    TEXT NOT NULL,
  progress   INTEGER NOT NULL DEFAULT 0,
  claimed_at INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id, season, mission)
);

CREATE TABLE IF NOT EXISTS event_requests (
  id           TEXT PRIMARY KEY,
  guild_id     TEXT NOT NULL,
  requester_id TEXT NOT NULL,
  event_type   TEXT NOT NULL,
  note         TEXT,
  cost         INTEGER NOT NULL DEFAULT 0,
  status       TEXT NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending', 'approved', 'denied', 'expired', 'failed')),
  reviewer_id  TEXT,
  review_note  TEXT,
  created_at   INTEGER NOT NULL,
  reviewed_at  INTEGER,
  expires_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_event_requests_guild ON event_requests (guild_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS event_queue_settings (
  guild_id         TEXT PRIMARY KEY,
  enabled          INTEGER NOT NULL DEFAULT 1,
  cost             INTEGER NOT NULL DEFAULT 100,
  cooldown_minutes INTEGER NOT NULL DEFAULT 10,
  ttl_minutes      INTEGER NOT NULL DEFAULT 30,
  updated_at       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS event_director (
  guild_id         TEXT PRIMARY KEY,
  enabled          INTEGER NOT NULL DEFAULT 0,
  cooldown_minutes INTEGER NOT NULL DEFAULT 20,
  min_players      INTEGER NOT NULL DEFAULT 1,
  last_run_at      INTEGER NOT NULL DEFAULT 0,
  last_event_type  TEXT,
  last_reason      TEXT,
  updated_at       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS danger_points (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  kind       TEXT NOT NULL,
  x          REAL NOT NULL,
  y          REAL,
  z          REAL NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_danger_points_guild ON danger_points (guild_id, created_at DESC);
