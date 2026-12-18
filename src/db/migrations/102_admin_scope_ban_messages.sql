-- Optional public ban messages for Admin Scope staff bans.
ALTER TABLE admin_scope_configs ADD COLUMN discord_ban_message INTEGER NOT NULL DEFAULT 0;
ALTER TABLE admin_scope_configs ADD COLUMN ingame_ban_message INTEGER NOT NULL DEFAULT 0;
