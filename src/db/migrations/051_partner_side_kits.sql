-- Each side can share a different kit list.
ALTER TABLE partner_offers ADD COLUMN kits_source TEXT NOT NULL DEFAULT '[]';
ALTER TABLE partner_offers ADD COLUMN kits_target TEXT NOT NULL DEFAULT '[]';
UPDATE partner_offers SET kits_source = kits WHERE kits_source = '[]';
