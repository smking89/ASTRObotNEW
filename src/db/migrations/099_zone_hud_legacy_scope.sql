-- Backfill remaining legacy HUD rows that had no server_id after migration 098.
-- Multi-server guild rows move to the guild's first Rust server (created_at order),
-- the same default the panel uses when no server is selected. Empty-server guilds
-- keep an empty server_id.
UPDATE zone_hud_templates
SET server_id = (
  SELECT s.id FROM servers s
  WHERE s.guild_id = zone_hud_templates.guild_id
  ORDER BY s.created_at ASC LIMIT 1
)
WHERE server_id = ''
  AND EXISTS (SELECT 1 FROM servers s WHERE s.guild_id = zone_hud_templates.guild_id);

UPDATE zone_hud_assignments
SET server_id = (
  SELECT s.id FROM servers s
  WHERE s.guild_id = zone_hud_assignments.guild_id
  ORDER BY s.created_at ASC LIMIT 1
)
WHERE server_id = ''
  AND EXISTS (SELECT 1 FROM servers s WHERE s.guild_id = zone_hud_assignments.guild_id);

UPDATE zone_hud_events
SET server_id = (
  SELECT s.id FROM servers s
  WHERE s.guild_id = zone_hud_events.guild_id
  ORDER BY s.created_at ASC LIMIT 1
)
WHERE server_id = ''
  AND EXISTS (SELECT 1 FROM servers s WHERE s.guild_id = zone_hud_events.guild_id);
