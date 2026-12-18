-- Scope Custom Zone HUD rows to one Rust server row and store the generated
-- native message on each template.
ALTER TABLE zone_hud_templates ADD COLUMN server_id TEXT NOT NULL DEFAULT '';
ALTER TABLE zone_hud_templates ADD COLUMN generated_message TEXT NOT NULL DEFAULT '';

ALTER TABLE zone_hud_assignments ADD COLUMN server_id TEXT NOT NULL DEFAULT '';

ALTER TABLE zone_hud_events ADD COLUMN server_id TEXT NOT NULL DEFAULT '';

-- Older rows in a guild with exactly one Rust server belong to that server.
-- Multi-server guild rows keep an empty server id until they are recreated.
UPDATE zone_hud_templates
SET server_id = (
  SELECT s.id FROM servers s
  WHERE s.guild_id = zone_hud_templates.guild_id
  ORDER BY s.created_at ASC LIMIT 1
)
WHERE server_id = ''
  AND (SELECT COUNT(*) FROM servers s WHERE s.guild_id = zone_hud_templates.guild_id) = 1;

UPDATE zone_hud_assignments
SET server_id = (
  SELECT s.id FROM servers s
  WHERE s.guild_id = zone_hud_assignments.guild_id
  ORDER BY s.created_at ASC LIMIT 1
)
WHERE server_id = ''
  AND (SELECT COUNT(*) FROM servers s WHERE s.guild_id = zone_hud_assignments.guild_id) = 1;

UPDATE zone_hud_events
SET server_id = (
  SELECT s.id FROM servers s
  WHERE s.guild_id = zone_hud_events.guild_id
  ORDER BY s.created_at ASC LIMIT 1
)
WHERE server_id = ''
  AND (SELECT COUNT(*) FROM servers s WHERE s.guild_id = zone_hud_events.guild_id) = 1;

DROP INDEX IF EXISTS idx_zone_hud_templates_name;
CREATE UNIQUE INDEX IF NOT EXISTS idx_zone_hud_templates_name
  ON zone_hud_templates (guild_id, server_id, name COLLATE NOCASE);
DROP INDEX IF EXISTS idx_zone_hud_templates_guild;
CREATE INDEX IF NOT EXISTS idx_zone_hud_templates_guild
  ON zone_hud_templates (guild_id, server_id, id);

DROP INDEX IF EXISTS idx_zone_hud_assignments_zone;
CREATE UNIQUE INDEX IF NOT EXISTS idx_zone_hud_assignments_zone
  ON zone_hud_assignments (guild_id, server_id, zone_name COLLATE NOCASE);

DROP INDEX IF EXISTS idx_zone_hud_events_guild;
CREATE INDEX IF NOT EXISTS idx_zone_hud_events_guild
  ON zone_hud_events (guild_id, server_id, id);
