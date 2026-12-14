import { getDb } from '../index.js';

/**
 * Xbox / PlayStation / Steam identity links used by /link, /unlink and
 * killfeed attribution.
 *
 * A player links once. The newest row for a Discord user is their account, and
 * every guild reads it through `player_links_any` when it has no local row. A
 * guild row is still written on link, so an old row can be replaced locally
 * without touching the other servers.
 */

/** The guild row, or the player's newest link from any other guild. */
export function getLink(guildId, userId) {
  return (
    getDb().prepare('SELECT * FROM player_links WHERE guild_id = ? AND user_id = ?').get(guildId, userId) ??
    getGlobalLink(userId)
  );
}

/** The player's newest link, whichever guild it was made in. */
export function getGlobalLink(userId) {
  return getDb().prepare('SELECT * FROM player_links_any WHERE user_id = ?').get(userId) ?? null;
}

export function getLinkByGamertag(guildId, gamertag) {
  const local =
    getDb()
      .prepare('SELECT * FROM player_links WHERE guild_id = ? AND LOWER(gamertag) = LOWER(?)')
      .get(guildId, gamertag) ?? null;
  if (local) return local;

  // A gamertag belongs to one Discord account on every server, not just this one.
  return (
    getDb().prepare('SELECT * FROM player_links_any WHERE LOWER(gamertag) = LOWER(?)').get(gamertag) ?? null
  );
}

/** A Steam ID or console external id already claimed by any player. */
export function getLinkByExternalId(externalId) {
  if (!externalId) return null;
  return getDb().prepare('SELECT * FROM player_links_any WHERE external_id = ?').get(String(externalId)) ?? null;
}

export function upsertLink({ guildId, userId, platform, gamertag, externalId = null }) {
  // A gamertag belongs to one Discord account on every server. The check reads
  // every row, not just the newest one, so an old tag dates from a rename and
  // cannot be claimed by someone else.
  const owner = getDb()
    .prepare('SELECT user_id FROM player_links WHERE LOWER(gamertag) = LOWER(?) LIMIT 1')
    .get(gamertag);
  if (owner && String(owner.user_id) !== String(userId)) {
    throw new Error(`Gamertag ${gamertag} is already linked to another Discord account.`);
  }

  // A rename or platform switch follows the account into every guild, so no
  // server keeps sending items to the old name.
  const existing = getGlobalLink(userId);
  if (existing && (String(existing.gamertag).toLowerCase() !== String(gamertag).toLowerCase() || existing.platform !== platform)) {
    getDb()
      .prepare('UPDATE player_links SET gamertag = ?, platform = ?, external_id = ?, verified_at = ? WHERE user_id = ?')
      .run(gamertag, platform, externalId, Date.now(), userId);
  }

  getDb()
    .prepare(
      `INSERT INTO player_links (guild_id, user_id, platform, gamertag, external_id, verified_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, user_id) DO UPDATE SET
         platform = excluded.platform,
         gamertag = excluded.gamertag,
         external_id = excluded.external_id,
         verified_at = excluded.verified_at`,
    )
    .run(guildId, userId, platform, gamertag, externalId, Date.now());
  return getLink(guildId, userId);
}

/** Writes the player's known account into this guild. Returns null when none is known. */
export function carryLinkToGuild({ guildId, userId }) {
  const global = getGlobalLink(userId);
  if (!global) return null;
  return upsertLink({
    guildId,
    userId,
    platform: global.platform,
    gamertag: global.gamertag,
    externalId: global.external_id ?? null,
  });
}

/** Unlink is global: a player leaves every server at once. */
export function removeLinkEverywhere(userId) {
  const result = getDb().prepare('DELETE FROM player_links WHERE user_id = ?').run(userId);
  return result.changes > 0;
}

/**
 * Every linked player for a guild: its own rows, plus the newest link of any
 * player who linked on another server.
 */
export function listLinks(guildId) {
  return getDb()
    .prepare(
      `SELECT * FROM player_links WHERE guild_id = ?
       UNION
       SELECT * FROM player_links_any
        WHERE user_id NOT IN (SELECT user_id FROM player_links WHERE guild_id = ?)`,
    )
    .all(guildId, guildId);
}
