import { ValidationError } from '../../core/errors.js';
import { createLogger } from '../../core/logger.js';
import { queueZoneCommand, zoneReplyText } from './zone-queue.js';
import { removeZones } from './zone-store.js';

const log = createLogger('zone-cleanup');

/**
 * Reads the zone names from a `zones.listcustomzones` reply.
 *
 * Console builds differ: some print one name on each line, some print
 * `Name [zone] Position [...]` lines, and some print a comma list. The parser
 * takes all three and drops headers and error lines.
 */
export function parseZoneList(reply) {
  const names = new Set();
  for (const rawLine of String(reply ?? '').split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;
    if (/^(no custom ?zones?|none)\b/i.test(line)) continue;
    if (/^(error|unknown|cannot|invalid|usage|please)\b/i.test(line)) continue;

    const info = line.match(/^Name\s*\[([^\]]+)\]/i);
    if (info) {
      const name = info[1].trim();
      if (name) names.add(name);
      continue;
    }

    // A header such as `Zones (3): a, b` hides the names after the colon.
    const colon = line.match(/^[A-Za-z ()0-9:_-]{1,40}:\s*(.+)$/);
    if (colon && !/^https?:/i.test(line)) line = colon[1].trim();

    if (/^\[[^\]]+\]$/.test(line) || /^"[^"]+"$/.test(line)) {
      const name = line.replace(/^\[|\]$/g, '').replace(/^"|"$/g, '').trim();
      if (name) names.add(name);
      continue;
    }

    if (line.includes(',')) {
      for (const part of line.split(',')) {
        const name = part.trim().replace(/^\[|\]$/g, '').replace(/^"|"$/g, '');
        if (name && /^[\w .-]{1,48}$/.test(name)) names.add(name);
      }
      continue;
    }

    if (/^[\w .-]{1,48}$/.test(line)) names.add(line);
  }
  return [...names].slice(0, 500);
}

/** Finds one zone by exact name first, then by a unique case-insensitive match. */
export function matchZoneName(names, wanted) {
  const needle = String(wanted ?? '').trim().toLowerCase();
  if (!needle) return null;
  const exact = names.find((name) => String(name).toLowerCase() === needle);
  if (exact) return exact;
  const near = names.filter((name) => String(name).toLowerCase().includes(needle));
  return near.length === 1 ? near[0] : null;
}

/** Names from the live list that start with the prefix, ignoring case. */
export function filterZoneNames(names, prefix = null) {
  const needle = String(prefix ?? '').trim().toLowerCase();
  if (!needle) return [...names];
  return names.filter((name) => String(name).toLowerCase().startsWith(needle));
}

export async function listServerZones({ guildId, connection }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const reply = zoneReplyText(await queueZoneCommand(guildId, connection, 'zones.listcustomzones'));
  return { raw: reply, names: parseZoneList(reply) };
}

/**
 * Deletes the named zones through the guild queue (six commands a second), so
 * the console is not flooded. Returns what left and what stayed.
 */
export async function clearServerZones({ guildId, connection, names }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const unique = [...new Set((names ?? []).map((name) => String(name).trim()).filter(Boolean))];
  if (unique.length === 0) return { removed: [], failures: [] };

  const failures = await removeZones({ guildId, connection, zoneNames: unique });
  const failedNames = new Set(failures.map((entry) => entry.split(':')[0]));
  const removed = unique.filter((name) => !failedNames.has(name));
  log.info(`Cleared ${removed.length} of ${unique.length} custom zone(s) in guild ${guildId}.`);
  return { removed, failures };
}
