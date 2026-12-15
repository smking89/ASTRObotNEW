import { getDb } from '../index.js';

/** Drafts and saved branding for the visual Kit Builder. */

export function getKitBuilderDraftRow(guildId, userId) {
  return (
    getDb()
      .prepare('SELECT * FROM kit_builder_drafts WHERE guild_id = ? AND user_id = ?')
      .get(String(guildId), String(userId)) ?? null
  );
}

export function saveKitBuilderDraftRow({ guildId, userId, payload }) {
  getDb()
    .prepare(
      `INSERT INTO kit_builder_drafts (guild_id, user_id, payload, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(guild_id, user_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
    )
    .run(String(guildId), String(userId), JSON.stringify(payload), Date.now());
  return getKitBuilderDraftRow(guildId, userId);
}

export function deleteKitBuilderDraft(guildId, userId) {
  return (
    getDb()
      .prepare('DELETE FROM kit_builder_drafts WHERE guild_id = ? AND user_id = ?')
      .run(String(guildId), String(userId)).changes > 0
  );
}

export function getKitBuilderThemeRow(guildId) {
  return getDb().prepare('SELECT * FROM kit_builder_themes WHERE guild_id = ?').get(String(guildId)) ?? null;
}

export function saveKitBuilderThemeRow({ guildId, theme, actorId = null }) {
  getDb()
    .prepare(
      `INSERT INTO kit_builder_themes (guild_id, theme, updated_at, updated_by)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(guild_id) DO UPDATE SET theme = excluded.theme, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    )
    .run(String(guildId), JSON.stringify(theme), Date.now(), actorId ?? null);
  return getKitBuilderThemeRow(guildId);
}
