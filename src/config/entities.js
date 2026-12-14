/**
 * Rust Console `entity.spawn` shortnames.
 *
 * Source: the Rust Console community-server guide (Entity Spawning). Quotes are
 * not allowed, and one command spawns one entity:
 *   entity.spawn bear 2000,300,2000
 */

export const SPAWN_CATEGORIES = Object.freeze({
  npc: 'NPCs',
  crate: 'Crates',
  vehicle: 'Vehicles',
  interactable: 'Interactables',
  world: 'World objects',
});

export const SPAWN_ENTITIES = Object.freeze([
  // NPCs
  { name: 'Bear', shortname: 'bear', category: 'npc' },
  { name: 'Boar', shortname: 'boar', category: 'npc' },
  { name: 'Chicken', shortname: 'chicken', category: 'npc' },
  { name: 'Shark', shortname: 'simpleshark', category: 'npc' },
  { name: 'Stag', shortname: 'stag', category: 'npc' },
  { name: 'Wolf', shortname: 'wolf', category: 'npc' },

  // Crates
  { name: 'Bradley Crate', shortname: 'bradley_crate', category: 'crate' },
  { name: 'Code Locked Hackable Crate', shortname: 'codelockedhackablecrate', category: 'crate' },
  { name: 'Ammunition Crate', shortname: 'crate_ammunition', category: 'crate' },
  { name: 'Basic Crate', shortname: 'crate_basic', category: 'crate' },
  { name: 'Elite Crate', shortname: 'crate_elite', category: 'crate' },
  { name: 'Food Crate 1', shortname: 'crate_food_1', category: 'crate' },
  { name: 'Food Crate 2', shortname: 'crate_food_2', category: 'crate' },
  { name: 'Fuel Crate', shortname: 'crate_fuel', category: 'crate' },
  { name: 'Medical Crate', shortname: 'crate_medical', category: 'crate' },
  { name: 'Cube Crate', shortname: 'crate_normal', category: 'crate' },
  { name: 'Cube Crate 2', shortname: 'crate_normal_2', category: 'crate' },
  { name: 'Cube Crate (Food)', shortname: 'crate_normal_2_food', category: 'crate' },
  { name: 'Cube Crate (Medical)', shortname: 'crate_normal_2_medical', category: 'crate' },
  { name: 'Tool Crate', shortname: 'crate_tools', category: 'crate' },
  { name: 'Underwater Crate (Large)', shortname: 'crate_underwater_advanced', category: 'crate' },
  { name: 'Underwater Crate (Small)', shortname: 'crate_underwater_basic', category: 'crate' },
  { name: 'Food Box', shortname: 'foodbox', category: 'crate' },
  { name: 'Heli Crate', shortname: 'heli_crate', category: 'crate' },
  { name: 'Barrel 1', shortname: 'loot_barrel_1', category: 'crate' },
  { name: 'Barrel 2', shortname: 'loot_barrel_2', category: 'crate' },
  { name: 'Barrel 3', shortname: 'loot-barrel-1', category: 'crate' },
  { name: 'Oil Barrel', shortname: 'oil_barrel', category: 'crate' },
  { name: 'Supply Drop', shortname: 'supply_drop', category: 'crate' },
  { name: 'Wood Storage Box', shortname: 'woodbox_deployed', category: 'crate' },

  // Interactables
  { name: 'Keycard Reader', shortname: 'cardreader', category: 'interactable' },
  { name: 'Blue Keycard Pickup', shortname: 'keycard_blue_pickup.entity', category: 'interactable' },
  { name: 'Green Keycard Pickup', shortname: 'keycard_green_pickup.entity', category: 'interactable' },
  { name: 'Red Keycard Pickup', shortname: 'keycard_red_pickup.entity', category: 'interactable' },
  { name: 'Recycler', shortname: 'recycler_static', category: 'interactable' },
  { name: 'SAM Site', shortname: 'sam_static', category: 'interactable' },
  { name: 'Toilet', shortname: 'toilet_b.static', category: 'interactable' },
  { name: 'Vending Machine', shortname: 'vendingmachine.deployed', category: 'interactable' },
  { name: 'Water Well', shortname: 'waterwellstatic', category: 'interactable' },
  { name: 'Workbench 1', shortname: 'workbench1.static', category: 'interactable' },
  { name: 'Workbench 2', shortname: 'workbench2.static', category: 'interactable' },
  { name: 'Workbench 3', shortname: 'workbench3.static', category: 'interactable' },

  // Vehicles
  { name: '2 Module Car (Premade)', shortname: '2module_car_spawned.entity', category: 'vehicle' },
  { name: '3 Module Car (Premade)', shortname: '3module_car_spawned.entity', category: 'vehicle' },
  { name: '4 Module Car (Premade)', shortname: '4module_car_spawned.entity', category: 'vehicle' },
  { name: '2 Module Car (Empty)', shortname: 'car_chassis_2module.entity', category: 'vehicle' },
  { name: '3 Module Car (Empty)', shortname: 'car_chassis_3module.entity', category: 'vehicle' },
  { name: '4 Module Car (Empty)', shortname: 'car_chassis_4module.entity', category: 'vehicle' },
  { name: 'Attack Helicopter', shortname: 'attackhelicopter.entity', category: 'vehicle' },
  { name: 'Hot Air Balloon', shortname: 'hotairballoon', category: 'vehicle' },
  { name: 'Kayak', shortname: 'kayak', category: 'vehicle' },
  { name: 'Minicopter', shortname: 'minicopter.entity', category: 'vehicle' },
  { name: 'Motorbike', shortname: 'motorbike', category: 'vehicle' },
  { name: 'Motorbike (with Sidecar)', shortname: 'motorbike_sidecar', category: 'vehicle' },
  { name: 'Pedal Bike', shortname: 'pedalbike', category: 'vehicle' },
  { name: 'Pedal Trike', shortname: 'pedaltrike', category: 'vehicle' },
  { name: 'RHIB', shortname: 'rhib', category: 'vehicle' },
  { name: 'Rowboat', shortname: 'rowboat', category: 'vehicle' },
  { name: 'Scrap Transport Helicopter', shortname: 'scraptransporthelicopter', category: 'vehicle' },
  { name: 'Horse', shortname: 'testridablehorse', category: 'vehicle' },

  // World objects
  // cargoshipdynamic1 (the military transport) always answers "Couldn't spawn",
  // so only the container ship is listed. Checked on the live server.
  { name: 'Cargo Ship (Containers)', shortname: 'cargoshipdynamic2', category: 'world' },
  { name: 'Magnet Crane', shortname: 'magnetcrane.entity', category: 'world' },
  { name: 'Metal Node', shortname: 'metal-ore', category: 'world' },
  { name: 'Metal Nodette', shortname: 'metal-collectable', category: 'world' },
  { name: 'Stone Node', shortname: 'stone-ore', category: 'world' },
  { name: 'Stone Nodette', shortname: 'stone-collectable', category: 'world' },
  { name: 'Sulphur Node', shortname: 'sulfur-ore', category: 'world' },
  { name: 'Sulphur Nodette', shortname: 'sulfur-collectable', category: 'world' },
  { name: 'Palm Tree (Medium)', shortname: 'palm_tree_med_a_entity', category: 'world' },
  { name: 'Palm Tree (Short A)', shortname: 'palm_tree_short_a_entity', category: 'world' },
  { name: 'Palm Tree (Short B)', shortname: 'palm_tree_short_b_entity', category: 'world' },
  { name: 'Palm Tree (Short C)', shortname: 'palm_tree_short_c_entity', category: 'world' },
  { name: 'Palm Tree (Small A)', shortname: 'palm_tree_small_a_entity', category: 'world' },
  { name: 'Palm Tree (Small B)', shortname: 'palm_tree_small_b_entity', category: 'world' },
  { name: 'Palm Tree (Small C)', shortname: 'palm_tree_small_c_entity', category: 'world' },
  { name: 'Palm Tree (Tall A)', shortname: 'palm_tree_tall_a_entity', category: 'world' },
  { name: 'Palm Tree (Tall B)', shortname: 'palm_tree_tall_b_entity', category: 'world' },
]);

export function findSpawnEntity(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  return (
    SPAWN_ENTITIES.find((entry) => entry.name === text) ??
    SPAWN_ENTITIES.find((entry) => entry.name.toLowerCase() === lower) ??
    SPAWN_ENTITIES.find((entry) => entry.shortname.toLowerCase() === lower) ??
    null
  );
}

export function searchSpawnEntities(query, limit = 25) {
  const lower = String(query ?? '').trim().toLowerCase();
  const rows = lower
    ? SPAWN_ENTITIES.filter(
        (entry) => entry.name.toLowerCase().includes(lower) || entry.shortname.toLowerCase().includes(lower),
      )
    : SPAWN_ENTITIES;
  return rows.slice(0, limit);
}

/**
 * Console reply check for `entity.spawn`.
 * Success: `server spawned bear[2480363] at (2000.00, 300.00, 2000.00)`.
 * Refusal: `Entity type not found`. A refused spawn must never count as sent.
 */
export function entitySpawnSucceeded(reply) {
  const text = String(reply ?? '').trim();
  if (!text) return false;
  if (/not found|unknown|invalid|error|could not|couldn'?t|refused/i.test(text)) return false;
  return /\bspawned\s+\S+\[\d+\]/i.test(text) || /^server spawned\b/i.test(text);
}

/** One console command. Quotes are not allowed on `entity.spawn`. */
export function buildEntitySpawnCommand({ shortname, x, y, z }) {
  const name = String(shortname ?? '').replaceAll('"', '').trim();
  if (!name) throw new Error('An entity shortname is needed.');
  const round = (value) => Math.round(Number(value) * 100) / 100;
  if (![x, y, z].every((value) => Number.isFinite(Number(value)))) throw new Error('The position needs three numbers.');
  return `entity.spawn ${name} ${round(x)},${round(y)},${round(z)}`;
}
