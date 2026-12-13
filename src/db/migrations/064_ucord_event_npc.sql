-- Marks a kill of an NPC, so player activity can count PvP kills only.
ALTER TABLE ucord_events ADD COLUMN npc INTEGER NOT NULL DEFAULT 0;
