-- Saved QR broadcasts sent on a repeating timer through RCON.
CREATE TABLE IF NOT EXISTS qr_broadcasts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT NOT NULL,
  url              TEXT NOT NULL,
  qr_position      TEXT NOT NULL DEFAULT 'left',
  top_text         TEXT,
  side_text        TEXT,
  bottom_text      TEXT,
  color            TEXT NOT NULL DEFAULT '#FFD700',
  size             INTEGER NOT NULL DEFAULT 80,
  bold             INTEGER NOT NULL DEFAULT 0,
  hud_mode         TEXT NOT NULL DEFAULT 'top-right',
  zone_name        TEXT,
  interval_minutes INTEGER NOT NULL DEFAULT 15,
  enabled          INTEGER NOT NULL DEFAULT 1,
  next_run_at      INTEGER,
  last_sent_at     INTEGER,
  last_reply       TEXT,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_qr_broadcasts_due ON qr_broadcasts (enabled, next_run_at);
CREATE INDEX IF NOT EXISTS idx_qr_broadcasts_guild ON qr_broadcasts (guild_id, id);
