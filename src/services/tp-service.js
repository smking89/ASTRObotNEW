import { ValidationError } from '../core/errors.js';
import { createLogger } from '../core/logger.js';
import { runtime } from '../core/runtime.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { getLink } from '../db/repositories/links.js';
import { saveHome } from '../db/repositories/homes.js';
import { findBooth, moveBoxBoothHere, placeReturnBoxHere, setBoothDestination } from './zones/box-booths.js';
import { buildTeleportCommand, setDomeDestination } from './zones/portal-domes.js';
import { positionForUser, serverPrintPos } from './player-pose.js';
import { executeTeleport } from './action-engine.js';

const log = createLogger('tp');

/** Shared work for /tp home and /tp booth, used by the commands and buttons. */

function memberHasRole(member, roleId) {
  if (!member || !roleId) return false;
  const cache = member.roles?.cache;
  if (cache?.has) return cache.has(String(roleId));
  return Array.isArray(member.roles) && member.roles.includes(String(roleId));
}

async function resolveMember({ guildId, userId, client = null, member = null }) {
  if (member) return member;
  const targetClient = client ?? runtime.client;
  const guild = targetClient?.guilds?.cache?.get?.(String(guildId)) ?? null;
  const cached = guild?.members?.cache?.get?.(String(userId)) ?? null;
  if (cached) return cached;
  if (!guild?.members?.fetch) return null;
  try {
    return await guild.members.fetch(String(userId));
  } catch {
    return null;
  }
}

/** Base home slots plus the largest extra-slot role bonus the member has. */
export function homeSlotLimit(settings, member = null) {
  const cfg = settings?.teleports ?? {};
  const base = Math.max(1, Math.trunc(Number(cfg.maxHomeSlots) || 1));
  const entries = Array.isArray(cfg.homeSlotsByRole) ? cfg.homeSlotsByRole : [];
  let extra = 0;
  for (const entry of entries) {
    const roleId = entry?.roleId ?? entry?.role;
    const slots = Math.max(0, Math.trunc(Number(entry?.slots ?? entry?.extraSlots) || 0));
    if (slots > extra && memberHasRole(member, roleId)) extra = slots;
  }
  return Math.min(20, base + extra);
}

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

/**
 * Reads `server.printpos`, adds the +0.75 Y stand offset and saves the home
 * into the chosen slot. The offset keeps the player from spawning inside the
 * floor or foundation.
 */
export async function saveHomeHere({
  guildId,
  userId,
  connection,
  slot = 1,
  member = null,
  client = null,
}) {
  const link = getLink(guildId, userId);
  if (!link?.gamertag) throw new ValidationError('Link your console account with `/link` first.');
  if (!connection?.connected && typeof connection?.request !== 'function') {
    throw new ValidationError('The Rust server is not connected right now.');
  }
  const settings = getGuildSettings(guildId);
  const memberObj = await resolveMember({ guildId, userId, client, member });
  const limit = homeSlotLimit(settings, memberObj);
  const slotNumber = Math.max(1, Math.trunc(Number(slot) || 1));
  if (slotNumber > limit) {
    throw new ValidationError(
      `Your role allows ${limit} home slot${limit === 1 ? '' : 's'}. Pick a slot up to ${limit}.`,
    );
  }
  const printed = await serverPrintPos({ connection, gamertag: link.gamertag });
  if (!printed) {
    throw new ValidationError('The server did not report your position. Stand still for a moment and try again.');
  }
  const position = { x: Number(printed.x), y: Number(printed.y) + 0.75, z: Number(printed.z) };
  saveHome({ guildId, userId, slot: slotNumber, ...position });
  return { position, gamertag: link.gamertag, source: 'server.printpos', slot: slotNumber };
}

export async function teleportHome({ guildId, userId, connection, client = null, member = null, slot = null }) {
  const result = await executeTeleport({
    guildId,
    userId,
    action: 'home',
    slot,
    connection,
    client,
    member,
    source: 'discord',
  });
  if (!result.ok) throw new ValidationError(result.message);
  return result;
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
