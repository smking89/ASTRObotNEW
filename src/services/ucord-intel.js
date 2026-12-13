import { insertRaidHistory, insertWorldEvent } from '../db/repositories/ucord-intel.js';

/**
 * Phase 7 intel from confirmed RCON lines.
 *
 * Raid damage and world events are stored once per event id. Nothing here
 * reads a plugin, a host API or a map coordinate: the event payload is what
 * the console printed, and a missing value stays missing.
 */
export function recordUcordIntel(event) {
  if (!event?.guildId || !event?.eventId) return null;
  if (event.verification !== 'confirmed') return null;

  if (event.type === 'raid_damage') {
    return { kind: 'raid', stored: insertRaidHistory(event) };
  }
  if (event.type === 'world_event') {
    return { kind: 'world', stored: insertWorldEvent(event) };
  }
  return null;
}
