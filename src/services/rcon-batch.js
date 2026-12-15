import { randomUUID } from 'node:crypto';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { trimRcon, truncate } from '../utils/format.js';
import { queueZoneCommand, zoneReplyText } from './zones/zone-queue.js';
import { ZONE_FAILURE_PATTERN } from './zones/zone-store.js';

/**
 * Base names that stop the server, remove every player, or wipe inventories.
 * The `global.` and `server.` prefixes are removed before the check, so
 * `global.quit` and `server.kickall` cannot slip past as aliases.
 */
const DESTRUCTIVE_BASE = new Set(['quit', 'stop', 'restart', 'kickall', 'clearinventory', 'killplayer']);

/** Commands whose destructive part is in the second word. */
const DESTRUCTIVE_NAMES = [
  'kit delete',
  'zones.deletecustomzone',
  'zones.clearmonumentkillzones',
  'entity.deleteby',
  'construct.nukebuilding',
];

const PENDING_TTL_MS = 10 * 60 * 1000;
const pending = new Map();

/** Splits a batch on new lines and semicolons, and drops empty lines. */
export function splitRconCommands(text) {
  return String(text ?? '')
    .split(/\r?\n|;/)
    .map((line) => line.trim().replace(/^\/+/, ''))
    .filter(Boolean);
}

/** True when one console line stops the server, removes players, or deletes data. */
export function isDestructiveCommand(command) {
  const text = String(command ?? '').trim().toLowerCase();
  if (!text) return false;
  const name = text.split(/\s+/)[0];
  if (DESTRUCTIVE_BASE.has(name.replace(/^(global|server)\./, ''))) return true;
  return DESTRUCTIVE_NAMES.some((entry) => text === entry || text.startsWith(`${entry} `));
}

/** Returns the commands in the batch that need confirmation. */
export function destructiveCommands(commands) {
  return commands.filter(isDestructiveCommand);
}

/** True when the console reply reports a refused or failed command. */
export function consoleReplyFailed(reply) {
  return ZONE_FAILURE_PATTERN.test(String(reply ?? ''));
}

/** Runs the commands in order and returns the result card. */
export async function runRconBatch({ guildId, connection, commands }) {
  const results = [];
  for (const command of commands) {
    try {
      const output = zoneReplyText(await queueZoneCommand(guildId, connection, command)).trim();
      results.push({ command, ok: !consoleReplyFailed(output), output });
    } catch (error) {
      results.push({ command, ok: false, output: error.message });
    }
  }

  const failed = results.filter((entry) => !entry.ok).length;
  const lines = results.slice(0, 12).map((entry) => {
    // One short line per command: no timestamps, no long console tables.
    const reply = entry.output ? truncate(trimRcon(entry.output, 160, 3).replace(/\s*\n+\s*/g, ' · '), 160) : 'no reply';
    return `${entry.ok ? '✅' : '❌'} \`${truncate(entry.command, 60)}\` → ${reply}`;
  });
  if (results.length > 12) lines.push(`…and ${results.length - 12} more.`);

  return {
    embeds: [
      buildEmbed({
        title: failed === 0 ? `Console batch: ${results.length} command(s)` : `Console batch: ${failed} of ${results.length} failed`,
        description: lines.join('\n') || 'No commands ran.',
        color: failed === 0 ? COLORS.success : COLORS.warning,
        footer: failed === 0 ? 'All commands ran' : 'Some commands failed. Read the lines above.',
      }),
    ],
  };
}

/** Saves a confirmed batch for 10 minutes, keyed by a random token. */
export function createPendingBatch({ guildId, userId, commands }) {
  const now = Date.now();
  for (const [token, entry] of pending.entries()) {
    if (now - entry.createdAt > PENDING_TTL_MS) pending.delete(token);
  }
  const token = randomUUID().slice(0, 8);
  pending.set(token, { guildId: String(guildId), userId: String(userId), commands, createdAt: now });
  return token;
}

/** Reads and removes a pending batch. */
export function takePendingBatch({ guildId, userId, token }) {
  const entry = pending.get(String(token));
  if (!entry) throw new ValidationError('That confirmation expired. Run `/rcon` again.');
  if (String(entry.guildId) !== String(guildId) || String(entry.userId) !== String(userId)) {
    throw new ValidationError('Only the admin who started this batch can confirm it.');
  }
  if (Date.now() - entry.createdAt > PENDING_TTL_MS) {
    pending.delete(String(token));
    throw new ValidationError('That confirmation expired. Run `/rcon` again.');
  }
  pending.delete(String(token));
  return entry;
}
