/**
 * Shared KOBA weapon and entity catalogues for Rust Console Edition.
 *
 * Weapon resolution lives in `rce-weapons.js`; it reads the catalogue in
 * `src/data/rce-weapons.json`. Entity resolution stays here. An unmatched
 * weapon keeps its raw identifier and is marked unresolved, never given an
 * invented name.
 */

import { isEntityId, isNpc } from '../rcon/parser.js';
import {
  allRceWeapons,
  catalogueWeaponById as catalogueWeaponByIdEntry,
  resolveWeapon,
  rceWeaponCatalogueMeta,
  rceWeaponCount,
} from './rce-weapons.js';

export {
  allRceWeapons,
  catalogueWeaponByIdEntry as catalogueWeaponById,
  resolveWeapon,
  rceWeaponCatalogueMeta,
  rceWeaponCount,
};

/** Entity categories used by the classification and killfeed filters. */
export const ENTITY_CATEGORIES = Object.freeze([
  'scientist',
  'animal',
  'vehicle',
  'turret',
  'trap',
  'npc',
  'environmental',
  'unknown_npc',
  'unknown_entity',
]);

// Entity names start with the prefab name. A player named BigBear, Wolfman or
// MyChicken must stay a player, so each pattern is anchored and needs a
// separator, digit, label or end of name after the entity word.
const NPC_CLASSES = [
  [/^(?:heavy[ _-]?scientist|scientistnpc[_-]?heavy)(?:[ _-]|$)/i, 'Heavy Scientist', 'scientist', 'heavy_scientist'],
  [/^(?:gunner[ _-]?scientist|scientistnpc[_-]?gunner)(?:[ _-]|$)/i, 'Gunner Scientist', 'scientist', 'gunner_scientist'],
  [/^(?:junkpile[ _-]?scientist|scientistnpc[_-]?junkpile)(?:[ _-]|$)/i, 'Junkpile Scientist', 'scientist', 'junkpile_scientist'],
  [/^(?:peacekeeper[ _-]?scientist|scientistnpc[_-]?peacekeeper)(?:[ _-]|$)/i, 'Peacekeeper Scientist', 'scientist', 'peacekeeper_scientist'],
  [/^(?:oil\s*rig|oilrig)(?:[ _-]|$)/i, 'Oil Rig Scientist', 'scientist', 'oil_rig_scientist'],
  [/^cargo(?:[ _-]|$)/i, 'Cargo Scientist', 'scientist', 'cargo_scientist'],
  [/^scientist(?:npc)?(?:[ _-]|$)/i, 'Scientist', 'scientist', 'scientist'],
  [/^(?:polar\s*bear|polarbear)(?:[ _-]|$)/i, 'Polar Bear', 'animal', 'animal'],
  [/^bear(?:[ _-]|$)/i, 'Bear', 'animal', 'animal'],
  [/^wolf(?:[ _-]|$)/i, 'Wolf', 'animal', 'animal'],
  [/^boar(?:[ _-]|$)/i, 'Boar', 'animal', 'animal'],
  [/^stag(?:[ _-]|$)/i, 'Stag', 'animal', 'animal'],
  [/^chicken(?:[ _-]|$)/i, 'Chicken', 'animal', 'animal'],
  [/^(?:simple)?shark(?:[ _-]|$)/i, 'Shark', 'animal', 'animal'],
  [/^(?:bradley(?:apc)?|apc)(?:[ _-]|$)/i, 'Bradley APC', 'vehicle', 'major_vehicle'],
  [/^(?:patrol\s*helicopter|patrolhelicopter|helicopter)(?:[ _-]|$)/i, 'Patrol Helicopter', 'vehicle', 'major_vehicle'],
  [/^(?:autoturret|auto\s*turret)(?:[ _-]|$)/i, 'Auto Turret', 'turret', 'turret'],
  [/^(?:guntrap|gun\s*trap)(?:[ _-]|$)/i, 'Shotgun Trap', 'trap', 'trap'],
  [/^flameturret(?:[ _-]|$)/i, 'Flame Turret', 'turret', 'turret'],
  [/^samsite(?:[ _-]|$)/i, 'SAM Site', 'turret', 'turret'],
  [/^(?:tunnel\s*dweller|tunneldweller)(?:[ _-]|$)/i, 'Tunnel Dweller', 'npc', 'dweller'],
  [/^(?:underwater\s*dweller|underwaterdweller)(?:[ _-]|$)/i, 'Underwater Dweller', 'npc', 'dweller'],
  [/^(?:scarecrow|murderer)(?:[ _-]|$)/i, 'Scarecrow', 'npc', 'scarecrow'],
];

/**
 * Classifies an entity name from a kill line. A bare numeric id is an unnamed
 * Console entity and stays `Unknown Entity`. Unknown NPC-like names stay
 * `Unknown NPC`. A name that is none of these is a player side.
 */
export function resolveEntity(raw, { entityId = null } = {}) {
  const text = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  const id = entityId == null || entityId === '' ? null : String(entityId);

  if (!text && id) {
    return { name: 'Unknown Entity', category: 'unknown_entity', subtype: 'entity', entity_id: id, known: false };
  }

  const match = NPC_CLASSES.find(([pattern]) => pattern.test(text));
  if (match) {
    const [, name, category, subtype] = match;
    return { name, category, subtype, entity_id: id, known: true, raw: text };
  }

  if (isEntityId(text)) {
    return { name: 'Unknown Entity', category: 'unknown_entity', subtype: 'entity', entity_id: id ?? text, known: false, raw: text };
  }

  if (isNpc(text)) {
    return { name: 'Unknown NPC', category: 'unknown_npc', subtype: 'npc', entity_id: id, known: false, raw: text };
  }

  return null;
}

/** True when an entity category passes a killfeed category filter. */
export function entityCategoryAllowed(category, allowed = null) {
  if (!Array.isArray(allowed) || allowed.length === 0) return true;
  return allowed.includes(category);
}
