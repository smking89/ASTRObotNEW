-- Role rewards live on the accepted deal, so a role-only partnership can grant
-- the role without a kit to carry it.
ALTER TABLE partner_offers ADD COLUMN role_id_source TEXT;
ALTER TABLE partner_offers ADD COLUMN role_id_target TEXT;
