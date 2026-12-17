/**
 * Expected RCE log patterns from the supplied KOBA specification.
 *
 * IMPORTANT: These eight shapes are NOT yet confirmed against real GPORTAL or
 * Nitrado WebRCON output. They are parsed so the router can accept them when a
 * server uses them, and every event from them carries
 * `confidence: 'pattern-unverified'`. Existing captured RCON formats stay on
 * the proven `parseLine()` path.
 */

import { splitPlayer } from '../rcon/parser.js';

const ID = '(?<killer>[^\\[\\]]+?)\\s*\\[(?<killerId>[^\\]]+)\\]';
const VID = '(?<victim>[^\\[\\]]+?)\\s*\\[(?<victimId>[^\\]]+)\\]';

const KILL_PATTERNS = [
  // Representative Combat-tagged kill line (not yet confirmed against live RCE output).
  /^\[Combat\]\s+(?<killer>.+?)\s+killed\s+(?<victim>.+?)(?:\s+with\s+(?<weapon>.+?))?(?:\s+from\s+(?<dist>\d+(?:\.\d+)?)\s*m)?\s*$/i,
  // With weapon and distance.
  new RegExp(`^\\[Kill\\]\\s+${ID}\\s+killed\\s+${VID}\\s+with\\s+(?<weapon>.+?)\\s+from\\s+(?<dist>\\d+(?:\\.\\d+)?)\\s*m\\s*$`, 'i'),
  // With weapon only, or distance only, or neither (tolerant parser).
  new RegExp(`^\\[Kill\\]\\s+${ID}\\s+killed\\s+${VID}\\s+with\\s+(?<weapon>.+?)\\s*$`, 'i'),
  new RegExp(`^\\[Kill\\]\\s+${ID}\\s+killed\\s+${VID}\\s+from\\s+(?<dist>\\d+(?:\\.\\d+)?)\\s*m\\s*$`, 'i'),
  new RegExp(`^\\[Kill\\]\\s+${ID}\\s+killed\\s+${VID}\\s*$`, 'i'),
];

const DOWNED = new RegExp(`^\\[Downed\\]\\s+${VID}\\s+was downed by\\s+${ID}\\s*$`, 'i');
const DEATH = new RegExp('^\\[Death\\]\\s+(?<victim>[^\\[\\]]+?)\\s*\\[(?<victimId>[^\\]]+)\\]\\s+died\\s+\\((?<cause>.+)\\)\\s*$', 'i');
const TEAM = new RegExp('^\\[Team\\]\\s+(?<player>[^\\[\\]]+?)\\s*\\[(?<playerId>[^\\]]+)\\]\\s+(?<action>.+?)\\s*$', 'i');
const CONNECTION = new RegExp(
  '^\\[Connection\\]\\s+(?<player>[^\\[\\]]+?)\\s*\\[(?<playerId>[^\\]]+)\\]\\s+(?<action>joined|left|disconnected)(?:\\s+from\\s+IP\\s+(?<ip>\\S+))?\\s*$',
  'i',
);
const AUTH = new RegExp('^\\[Auth\\]\\s+(?<player>[^\\[\\]]+?)\\s*\\[(?<playerId>[^\\]]+)\\]\\s+authorized on\\s+(?<entity>.+?)\\s*$', 'i');
const CHAT = new RegExp('^\\[Chat\\]\\s+(?<player>[^\\[\\]]+?)\\s*\\[(?<playerId>[^\\]]+)\\]:\\s*(?<message>.+)$', 'i');

function person(name, id) {
  const base = splitPlayer(name);
  return { name: base.name, externalId: base.externalId ?? (id ? String(id).trim() : null) };
}

/** Returns a typed event for one supplied-pattern line, or null. */
export function parseProvidedPatternLine(rawLine, context = {}) {
  const line = String(rawLine ?? '').replace(/\u0000/g, '').trim();
  if (!line || line[0] !== '[') return null;
  const base = { raw: line, at: Date.now(), format: 'provided_pattern', ...context };

  for (const regex of KILL_PATTERNS) {
    const match = regex.exec(line);
    if (match?.groups) {
      const weapon = match.groups.weapon?.trim() || null;
      const dist = match.groups.dist == null ? null : Number(match.groups.dist);
      return {
        kind: 'kill',
        killer: person(match.groups.killer, match.groups.killerId),
        victim: person(match.groups.victim, match.groups.victimId),
        weapon,
        weapon_raw: weapon,
        distance: Number.isFinite(dist) ? dist : null,
        ...base,
      };
    }
  }

  let match = DOWNED.exec(line);
  if (match?.groups) {
    return {
      kind: 'downed',
      killer: person(match.groups.killer, match.groups.killerId),
      victim: person(match.groups.victim, match.groups.victimId),
      ...base,
    };
  }

  match = DEATH.exec(line);
  if (match?.groups) {
    return { kind: 'death', victim: person(match.groups.victim, match.groups.victimId), cause: match.groups.cause.trim(), ...base };
  }

  match = TEAM.exec(line);
  if (match?.groups) {
    return { kind: 'team', player: person(match.groups.player, match.groups.playerId), action: match.groups.action.trim(), ...base };
  }

  match = CONNECTION.exec(line);
  if (match?.groups) {
    const action = match.groups.action.toLowerCase();
    return {
      kind: action === 'joined' ? 'join' : 'leave',
      player: person(match.groups.player, match.groups.playerId),
      hasIp: Boolean(match.groups.ip),
      ...base,
    };
  }

  match = AUTH.exec(line);
  if (match?.groups) {
    return { kind: 'auth', player: person(match.groups.player, match.groups.playerId), entity: match.groups.entity.trim(), ...base };
  }

  match = CHAT.exec(line);
  if (match?.groups) {
    return { kind: 'chat', player: person(match.groups.player, match.groups.playerId), message: match.groups.message.trim(), ...base };
  }

  return null;
}
