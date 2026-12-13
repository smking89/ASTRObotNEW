import { getLinkByGamertag, upsertLink } from '../db/repositories/links.js';
import { parsePlayerList } from './rcon/parser.js';
import { ValidationError } from '../core/errors.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('link');

/**
 * Account linking with the live player list.
 *
 * The bot sends `playerlist` over the existing WebRCON socket. Rust Console
 * answers with a JSON array (id, name, ping, snap, updt, posi, dist), which
 * keeps names with spaces intact and is safer to parse than the semicolon text
 * that `players` returns. A gamertag links only while that player is online.
 */

export const PLAYERLIST_TIMEOUT_MS = 6000;

/** Fetches the current player list with a unique request identifier. */
export async function fetchOnlinePlayers(connection, timeoutMs = PLAYERLIST_TIMEOUT_MS) {
  if (!connection || typeof connection.request !== 'function') {
    throw new ValidationError('No Rust server is connected right now. Try again when the server is online.');
  }

  let reply;
  try {
    reply = await connection.request('playerlist', timeoutMs);
  } catch (error) {
    throw new ValidationError(`The server did not answer the player list (${error.message}). Try again in a moment.`);
  }

  return parsePlayerList(reply);
}

/** Lowercase, collapse spaces and drop zero-width characters from a name. */
export function normalizeName(value) {
  return String(value ?? '')
    .replaceAll('\u200b', '')
    .replaceAll('\u00a0', ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/** Exact, case-insensitive match. `playerlist` returns full names, so no prefix guesswork. */
export function findOnlinePlayer(players, gamertag) {
  const wanted = normalizeName(gamertag);
  if (!wanted) return null;
  return (players ?? []).find((player) => normalizeName(player.name) === wanted) ?? null;
}

/**
 * Confirms the gamertag is online and stores the link with the server's own id.
 * Returns the stored name, because the server casing is the source of truth.
 */
export async function linkOnlinePlayer({ guildId, userId, platform, gamertag, connection }) {
  const existing = getLinkByGamertag(guildId, gamertag);
  if (existing && String(existing.user_id) !== String(userId)) {
    throw new ValidationError('That gamertag is already linked to another Discord account.');
  }

  const players = await fetchOnlinePlayers(connection);
  const match = findOnlinePlayer(players, gamertag);

  if (!match) {
    // Staff-side capture: the names the server actually reported. A failed link
    // can then be checked against the real playerlist reply without guessing.
    const seen = players.slice(0, 25).map((player) => player.name).join(', ') || 'none';
    log.warn(`Link failed for "${gamertag}": playerlist returned ${players.length} name(s): ${seen}`);
    throw new ValidationError(`**${gamertag}** is not online on this server. Join the server, then run \`/link\` again.`);
  }

  const externalId = match.externalId == null ? null : String(match.externalId);
  const link = upsertLink({ guildId, userId, platform, gamertag: match.name, externalId });

  return { link, gamertag: match.name, externalId, online: players.length };
}
