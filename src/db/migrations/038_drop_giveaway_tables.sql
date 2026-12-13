-- The giveaway feature was removed from the bot. This drops its tables and all
-- giveaway data. It cannot be undone: take a backup first (see
-- src/services/database-backup-service.js). IF EXISTS keeps it safe to run on a
-- database that never had the tables.

DROP TABLE IF EXISTS giveaway_page_bonus_entries;
DROP TABLE IF EXISTS giveaway_page_entries;
DROP TABLE IF EXISTS giveaway_bonus_entries;
DROP TABLE IF EXISTS giveaway_entries;
DROP TABLE IF EXISTS giveaway_entry_tokens;
DROP TABLE IF EXISTS giveaway_portal_tokens;
DROP TABLE IF EXISTS giveaway_portals;
DROP TABLE IF EXISTS giveaway_domain_alert_acks;
DROP TABLE IF EXISTS giveaway_domain_webhook_tests;
DROP TABLE IF EXISTS giveaway_domain_checks;
DROP TABLE IF EXISTS giveaway_events;
DROP TABLE IF EXISTS giveaways;
