import { getDb } from '../index.js';

/** Pending chat-verified link requests. One row per Discord user per guild. */

export function startChallenge({ guildId, userId, platform, gamertag, phrase, applicationId = null, interactionToken = null, channelId = null, ttlMs = 5 * 60_000 }) {
  const now = Date.now();
  getDb()
    .prepare(
      `INSERT INTO link_challenges
         (guild_id, user_id, platform, gamertag, phrase, application_id, interaction_token, channel_id, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, user_id) DO UPDATE SET
         platform = excluded.platform,
         gamertag = excluded.gamertag,
         phrase = excluded.phrase,
         application_id = excluded.application_id,
         interaction_token = excluded.interaction_token,
         channel_id = excluded.channel_id,
         created_at = excluded.created_at,
         expires_at = excluded.expires_at`,
    )
    .run(guildId, userId, platform, gamertag, phrase, applicationId, interactionToken, channelId, now, now + ttlMs);
  return getChallenge(guildId, userId);
}

export function getChallenge(guildId, userId) {
  return getDb().prepare('SELECT * FROM link_challenges WHERE guild_id = ? AND user_id = ?').get(guildId, userId) ?? null;
}

export function listChallenges(guildId, now = Date.now()) {
  return getDb().prepare('SELECT * FROM link_challenges WHERE guild_id = ? AND expires_at > ?').all(guildId, now);
}

export function deleteChallenge(guildId, userId) {
  return getDb().prepare('DELETE FROM link_challenges WHERE guild_id = ? AND user_id = ?').run(guildId, userId).changes > 0;
}

/** Removes stale rows; returns how many went. */
export function sweepChallenges(now = Date.now()) {
  return getDb().prepare('DELETE FROM link_challenges WHERE expires_at <= ?').run(now).changes;
}
