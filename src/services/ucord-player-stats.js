import { archiveWipeLayer, bumpPlayerStat, getUcordWipeKey, setUcordWipeKey } from '../db/repositories/ucord-stats.js';
import { listWipeProfiles } from '../db/repositories/wipes.js';

/**
 * UCORD stats built from confirmed console events only.
 *
 * Every event lands in two layers: `wipe` follows the newest wipe profile and
 * resets when that profile changes, and `lifetime` never resets. The old wipe
 * rows are copied into a summary before the reset, so nothing is lost.
 */

const LAYERS = Object.freeze(['wipe', 'lifetime']);

/** Wipe identity: the newest non-test profile and its next wipe time. */
export function currentWipeKey(guildId) {
  const newest = listWipeProfiles(guildId)
    .filter((profile) => !Number(profile.is_test))
    .at(-1);
  return newest ? `${newest.id}:${Number(newest.next_wipe_at ?? 0)}` : 'none';
}

/**
 * Moves the stats to the current wipe. A change archives the old wipe layer
 * once and starts the new layer empty. `overrideKey` exists for tests.
 */
export function syncWipeLayer(guildId, now = Date.now(), overrideKey = null) {
  const key = overrideKey ?? currentWipeKey(guildId);
  const previous = getUcordWipeKey(guildId);
  if (previous === null) {
    setUcordWipeKey(guildId, key, now);
    return { changed: false, archived: 0, wipeKey: key };
  }
  if (previous === key) return { changed: false, archived: 0, wipeKey: key };

  const archived = archiveWipeLayer({ guildId, wipeKey: previous, endedAt: now });
  setUcordWipeKey(guildId, key, now);
  return { changed: true, archived, previous, wipeKey: key };
}

/**
 * Adds one verified event to the stats. NPC kills are stored as events but
 * never touch PvP stats, and a missing gamertag is skipped rather than guessed.
 */
export function applyUcordStats(event, { now = Date.now(), wipeKey = null } = {}) {
  const guildId = event?.guildId;
  if (!guildId) return { updated: false, reason: 'missing guild' };

  const wipe = syncWipeLayer(guildId, now, wipeKey);
  const at = Number(event.occurredAt) || now;
  const npc = event.payload?.npc === true;
  const player = event.playerName;
  const target = event.targetPlayerName;
  const bump = (name, counter, extra = {}) => {
    if (!name) return;
    for (const layer of LAYERS) {
      bumpPlayerStat({
        guildId,
        serverId: event.serverId ?? null,
        layer,
        playerName: name,
        wipeKey: layer === 'wipe' ? wipe.wipeKey : null,
        counter,
        at,
        ...extra,
      });
    }
  };

  switch (event.type) {
    case 'player_kill':
      // An NPC kill is not PvP: no kill, no streak and no death for a bot.
      if (npc) return { updated: false, npc: true, wipe };
      bump(player, 'kills', { streakDelta: 1 });
      bump(target, 'deaths', { resetStreak: true });
      break;
    case 'player_death':
      bump(player, 'deaths', { resetStreak: true });
      break;
    case 'player_connected':
      bump(player, 'joins');
      break;
    case 'player_disconnected':
      bump(player, 'leaves');
      break;
    case 'raid_damage':
      bump(player ?? target, 'raid_events');
      break;
    case 'admin_action':
      bump(player, 'admin_events');
      break;
    default:
      // World events carry a subject, not a player. The guild count comes from
      // ucord_events, so there is no player row to change here.
      return { updated: false, wipe };
  }

  return { updated: true, npc: false, wipe };
}
