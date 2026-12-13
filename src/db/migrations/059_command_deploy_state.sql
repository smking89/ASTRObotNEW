-- Last deployed command hash per scope (guild or global), so a restart can skip
-- an unchanged PUT without a JSON file.
CREATE TABLE IF NOT EXISTS command_deploy_state (
  scope TEXT PRIMARY KEY,
  hash TEXT NOT NULL,
  count INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
