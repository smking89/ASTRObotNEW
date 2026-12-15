-- Named QR broadcast presets, so commands and panels never ask for a row id.
ALTER TABLE qr_broadcasts ADD COLUMN name TEXT;
UPDATE qr_broadcasts
SET name = 'Preset ' || id
WHERE name IS NULL OR TRIM(name) = '';
CREATE INDEX IF NOT EXISTS idx_qr_broadcasts_name ON qr_broadcasts (guild_id, name);
