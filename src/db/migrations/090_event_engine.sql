-- Event Engine runtime state, Discord post tracking and Gun Game progression.

ALTER TABLE custom_events ADD COLUMN message_id TEXT;
ALTER TABLE custom_events ADD COLUMN state_json TEXT NOT NULL DEFAULT '{}';

ALTER TABLE custom_event_participants ADD COLUMN kills INTEGER NOT NULL DEFAULT 0;
ALTER TABLE custom_event_participants ADD COLUMN level INTEGER NOT NULL DEFAULT 0;
ALTER TABLE custom_event_participants ADD COLUMN state_json TEXT NOT NULL DEFAULT '{}';
