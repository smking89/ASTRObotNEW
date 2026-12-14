import { getLink } from '../db/repositories/links.js';
import { ValidationError } from '../core/errors.js';
import { createLogger } from '../core/logger.js';
import { fetchOnlinePlayers, findOnlinePlayer } from './link-service.js';
import { trackedPosition } from './position-tracker.js';
import { parsePosition, parseRotationYaw } from './rcon/parser.js';

const log = createLogger('positions');

/** Clean player names for a quoted console argument. */
function cleanTarget(value) {
  return String(value ?? '').replaceAll('"', '').trim();
}

/** Tries the gamertag first and the server id second, and logs each reply. */
async function requestForPlayer({ connection, targets, build, parse, label }) {
  if (!connection?.request) return null;
  for (const target of targets) {
    const name = cleanTarget(target);
    if (!name) continue;
    const command = build(name);
    try {
      const reply = await connection.request(command, 5000);
      const value = parse(reply);
      // Debug, not info: the position tracker and booth watch poll this often.
      log.debug(`${label} "${name}" -> ${JSON.stringify(String(reply ?? '').slice(0, 200))}`);
      if (value != null) return value;
    } catch (error) {
      log.warn(`${label} failed for ${name}: ${error.message}`);
    }
  }
  return null;
}

/** Live position from `server.printpos` (Admin tier), or null. */
export function serverPrintPos({ connection, gamertag, serverId = null }) {
  return requestForPlayer({
    connection,
    targets: [gamertag, serverId],
    build: (name) => `server.printpos "${name}"`,
    parse: parsePosition,
    label: 'server.printpos',
  });
}

/** Yaw in degrees from `server.printrot` (Admin tier), or null. */
export function serverPrintYaw({ connection, gamertag, serverId = null }) {
  return requestForPlayer({
    connection,
    targets: [gamertag, serverId],
    build: (name) => `server.printrot "${name}"`,
    parse: parseRotationYaw,
    label: 'server.printrot',
  });
}

/**
 * One pose lookup for booths: use the point already in hand, ask the server
 * only for what is missing, then read yaw when the caller needs it.
 */
export async function playerPose({ connection, gamertag, serverId = null, position = null, withYaw = false }) {
  const point = position ?? (await serverPrintPos({ connection, gamertag, serverId }));
  const yaw = withYaw ? await serverPrintYaw({ connection, gamertag, serverId }) : null;
  return { position: point, yaw };
}

/**
 * Live position of the linked gamertag: `playerlist` first, then the tracked
 * point, then `server.printpos`. Returns the source so replies can show it.
 */
/** Live position of one gamertag, read from the online list or the server. */
export async function positionForGamertag({ guildId, connection, gamertag, who = null, withYaw = false }) {
  const players = await fetchOnlinePlayers(connection);
  const match = findOnlinePlayer(players, gamertag);
  if (!match) throw new ValidationError(`**${gamertag}** is not online. Join the server first.`);

  // The poller may have a fresh point when `playerlist` carried no `posi`.
  const cached = match.position ? null : trackedPosition(guildId, match.name);
  const known = match.position ?? (cached ? { x: cached.x, y: cached.y, z: cached.z } : null);

  // One lookup: reuse the known point, ask `server.printpos` only if needed,
  // and read `server.printrot` only when the caller wants yaw.
  const pose = await playerPose({ connection, gamertag: match.name, serverId: match.serverId, position: known, withYaw });
  if (!pose.position) {
    log.warn(`No position for ${match.name} from playerlist, cache or server.printpos`);
    throw new ValidationError(
      who === 'you'
        ? 'The server did not report your position. Stand still for a moment and try again.'
        : `The server did not report **${match.name}**'s position. Ask them to stand still, then try again.`,
    );
  }

  const source = match.position ? 'playerlist' : cached ? 'tracked position' : 'server.printpos';
  return { position: pose.position, gamertag: match.name, yaw: pose.yaw, source };
}

/** Live position of another linked member, such as a spawn target. */
export async function positionForLinkedUser({ guildId, connection, userId, withYaw = false }) {
  const link = getLink(guildId, userId);
  if (!link?.gamertag) throw new ValidationError('That member has no linked console account. Ask them to use `/link` first.');
  return positionForGamertag({ guildId, connection, gamertag: link.gamertag, withYaw });
}

/** Live position of the linked gamertag for this member. */
export async function positionForUser({ guildId, userId, connection, withYaw = false }) {
  const link = getLink(guildId, userId);
  if (!link?.gamertag) throw new ValidationError('Link your console account with `/link` first.');
  return positionForGamertag({ guildId, connection, gamertag: link.gamertag, who: 'you', withYaw });
}
