-- One row for every command deploy that sent a PUT.
CREATE TABLE IF NOT EXISTS command_deploy_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  guild_id TEXT,
  actor_id TEXT,
  source TEXT NOT NULL,
  changed_fields TEXT NOT NULL DEFAULT '[]',
  command_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_command_deploy_history_scope ON command_deploy_history (scope, created_at);
