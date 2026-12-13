-- Test profiles, per-stage channels, role ping, a single countdown widget and
-- an imported schedule list.
ALTER TABLE wipe_profiles ADD COLUMN is_test INTEGER NOT NULL DEFAULT 0;
ALTER TABLE wipe_profiles ADD COLUMN final_channel_id TEXT;
ALTER TABLE wipe_profiles ADD COLUMN ping_role_id TEXT;
ALTER TABLE wipe_profiles ADD COLUMN widget INTEGER NOT NULL DEFAULT 0;
ALTER TABLE wipe_profiles ADD COLUMN widget_channel_id TEXT;
ALTER TABLE wipe_profiles ADD COLUMN widget_message_id TEXT;
ALTER TABLE wipe_profiles ADD COLUMN schedule TEXT NOT NULL DEFAULT '[]';
