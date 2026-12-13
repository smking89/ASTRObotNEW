-- Discord countdown posts can be switched off without losing the schedule.
ALTER TABLE wipe_profiles ADD COLUMN announce_in_discord INTEGER NOT NULL DEFAULT 1;
