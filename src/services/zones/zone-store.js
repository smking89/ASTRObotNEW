import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createLogger } from '../../core/logger.js';
import { ValidationError } from '../../core/errors.js';
import { queueZoneCommand } from './zone-queue.js';

/**
 * Shared pieces for the three zone stores (signs, domes, booths).
 *
 * Each service keeps its own JSON file with one array under one key. Reading,
 * filtering broken rows and writing atomically is the same work in all three,
 * so it lives here once. Command sending is shared too: every zone command uses
 * the same queue, the same reply check and the same failure limit.
 */

/** A console reply with any of these words means the zone command failed. */
export const ZONE_FAILURE_PATTERN = /cannot|can't|could not|couldn't|failed|not found|does not exist|error|invalid|unknown/i;

/**
 * Creates a small JSON-backed store.
 * `file` is a function so a test can point it at a temp path at call time.
 * Missing file = empty list. Broken JSON = ValidationError, file left alone.
 */
export function createJsonStore({ file, key, label }) {
  const log = createLogger(label);
  const resolveFile = typeof file === 'function' ? file : () => file;
  const empty = () => ({ [key]: [] });

  async function read() {
    const fileName = path.basename(resolveFile());
    try {
      const parsed = JSON.parse(await readFile(resolveFile(), 'utf8'));
      if (!parsed || !Array.isArray(parsed[key])) return empty();
      return { [key]: parsed[key].filter((entry) => entry && entry.name && entry.guildId) };
    } catch (error) {
      if (error.code === 'ENOENT') return empty();
      log.error(`${fileName} could not be read (${error.message}).`, error);
      throw new ValidationError(`${fileName} is not valid JSON. Fix or remove it, then try again.`);
    }
  }

  async function write(state) {
    const target = resolveFile();
    await mkdir(path.dirname(target), { recursive: true });
    const temp = `${target}.tmp`;
    await writeFile(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    await rename(temp, target);
  }

  return { read, write, path: resolveFile };
}

/**
 * Sends commands in order through the guild rate limiter.
 * Returns the failures instead of throwing; stops after `stopAfter` failures.
 */
export async function runZoneCommands({ guildId, connection, commands, stopAfter = 2 }) {
  const failures = [];

  for (const command of commands) {
    try {
      const { reply } = await queueZoneCommand(guildId, connection, command);
      if (ZONE_FAILURE_PATTERN.test(reply)) failures.push(`${command} -> ${reply}`);
    } catch (error) {
      failures.push(`${command} -> ${error.message}`);
    }
    if (failures.length >= stopAfter) break;
  }

  return failures;
}

/** Deletes every named zone and returns the ones that failed. Tries them all. */
export async function removeZones({ guildId, connection, zoneNames }) {
  const failures = [];

  for (const zoneName of zoneNames ?? []) {
    const command = `zones.deletecustomzone "${zoneName}"`;
    const [failure] = await runZoneCommands({ guildId, connection, commands: [command], stopAfter: 1 });
    // Keep the old message shape: "zoneName: reason", without the command echo.
    if (failure) failures.push(`${zoneName}: ${failure.replace(`${command} -> `, '')}`);
  }

  return failures;
}
