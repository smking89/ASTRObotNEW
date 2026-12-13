-- Offers created before per-side kits shared one list both ways. Copy that list
-- into the second side so an old deal keeps its meaning.
UPDATE partner_offers
SET kits_target = kits
WHERE kits_target = '[]' AND kits != '[]';
