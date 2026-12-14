import { ValidationError } from '../core/errors.js';
import { createLogger } from '../core/logger.js';
import { getLink } from '../db/repositories/links.js';
import { getHome, saveHome } from '../db/repositories/homes.js';
import { findBooth, moveBoxBoothHere, placeReturnBoxHere, setBoothDestination } from './zones/box-booths.js';
import { buildTeleportCommand, setDomeDestination } from './zones/portal-domes.js';
import { positionForUser } from './player-pose.js';

const log = createLogger('tp');

/** Shared work for /tp home and /tp booth, used by the commands and buttons. */

async function sendTeleport({ guildId, userId, connection, position }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const link = getLink(guildId, userId);
  if (!link?.gamertag) throw new ValidationError('Link your console account with `/link` first.');

  const command = buildTeleportCommand({ gamertag: link.gamertag, ...position });
  const reply = await connection.request(command, 8000);
  log.info(`Teleport for ${link.gamertag}: ${command} -> ${JSON.stringify(String(reply ?? '').slice(0, 200))}`);
  if (/cannot|failed|not found|error|invalid|unknown/i.test(String(reply ?? ''))) {
    throw new ValidationError(`The server refused the teleport: ${reply}`);
  }
  return { gamertag: link.gamertag, reply };
}

/** Reads the player's live position and saves it as their home. */
export async function saveHomeHere({ guildId, userId, connection }) {
  const { position, gamertag, source } = await positionForUser({ guildId, userId, connection });
  saveHome({ guildId, userId, ...position });
  return { position, gamertag, source };
}

export async function teleportHome({ guildId, userId, connection }) {
  const home = getHome(guildId, userId);
  if (!home) throw new ValidationError('You have no home yet. Press **Gather POS** while standing at your home.');
  return sendTeleport({ guildId, userId, connection, position: { x: home.x, y: home.y, z: home.z } });
}

/** Reads the player's live position and makes it the booth teleport target. */
export async function saveBoothDestinationHere({ guildId, userId, connection, boothName }) {
  let pose;
  try {
    pose = await positionForUser({ guildId, userId, connection });
  } catch (error) {
    if (/Link your console account/i.test(error.message)) {
      throw new ValidationError(`${error.message} You can also set it with \`/booth destination name:${boothName} x:… y:… z:…\`.`);
    }
    throw error;
  }
  const { position, gamertag, source } = pose;
  const booth = await setBoothDestination({ guildId, connection, boothName, x: position.x, y: position.y, z: position.z });
  return { booth, position, gamertag, source };
}

/** Reads the player's live position and makes it the dome portal target. */
export async function saveDomeDestinationHere({ guildId, userId, connection, domeName }) {
  let pose;
  try {
    pose = await positionForUser({ guildId, userId, connection });
  } catch (error) {
    if (/Link your console account/i.test(error.message)) {
      throw new ValidationError(`${error.message} A staff member must link a console account to set the portal destination.`);
    }
    throw error;
  }
  const { position, gamertag, source } = pose;
  const dome = await setDomeDestination({ guildId, connection, domeName, x: position.x, y: position.y, z: position.z });
  return { dome, position, gamertag, source };
}

/** Reads the player's live position and moves the booth box there. */
export async function saveBoothOriginHere({ guildId, userId, connection, boothName }) {
  const { position, gamertag, source } = await positionForUser({ guildId, userId, connection });
  const booth = await moveBoxBoothHere({
    guildId,
    connection,
    boothName,
    playerX: position.x,
    playerY: position.y,
    playerZ: position.z,
  });
  return { booth, position, gamertag, source };
}

/**
 * Reads the player's live position and puts the return box there. A player who
 * steps into it is sent back to the booth, so the pair works both ways.
 */
export async function saveBoothReturnBoxHere({ guildId, userId, connection, boothName }) {
  const pose = await positionForUser({ guildId, userId, connection, withYaw: true });
  const { position, gamertag, source } = pose;
  const booth = await placeReturnBoxHere({
    guildId,
    connection,
    boothName,
    playerX: position.x,
    playerY: position.y,
    playerZ: position.z,
    yawDegrees: pose.yaw ?? 0,
  });
  return { booth, position, gamertag, source };
}

/** Moves the caller to the middle of a booth. */
export async function teleportToBooth({ guildId, userId, connection, boothName }) {
  const booth = await findBooth({ guildId, boothName });
  if (!booth) throw new ValidationError(`There is no booth named **${boothName}**.`);
  await sendTeleport({ guildId, userId, connection, position: { x: booth.x, y: booth.y, z: booth.z } });
  return booth;
}
