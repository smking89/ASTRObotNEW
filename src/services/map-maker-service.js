import { createCanvas } from '@napi-rs/canvas';
import { randomInt } from 'node:crypto';
import { ValidationError } from '../core/errors.js';
import { getDb } from '../db/index.js';
import { uniqueId } from '../utils/random.js';
import {
  DEFAULT_WORLD_SIZE,
  RUST_WORLD_SIZES,
  formatWorldSize,
  rustGridCells,
  rustGridColumn,
} from './map-info-service.js';

export const MAP_PLAN_LIMIT = 10;
export const MAP_BOOT_FILE = 'map-boot-commands.txt';

export const MAP_HOSTS = Object.freeze({
  gportal: 'G-Portal',
  nitrado: 'Nitrado',
});

/** Descriptions from the KOBA Map builder guide. */
export const MAP_DESCRIPTION_PRESETS = Object.freeze([
  { id: 'snowy-rivers', label: 'Big snowy island with lots of rivers and mountains', description: 'Big snowy island with lots of rivers and mountains' },
  { id: 'flat-desert', label: 'Flat desert for PvP, no roads', description: 'Flat desert for PvP, no roads' },
  { id: 'small-green', label: 'Small green island with lakes', description: 'Small green island with lakes' },
  { id: 'even-rocky', label: 'Even biomes, hilly, rocky coast', description: 'Even biomes, hilly, rocky coast' },
  { id: 'tundra-archipelago', label: 'Tundra and snow archipelago, flooded coast', description: 'Tundra and snow archipelago, flooded coast' },
]);

/** G-Portal 4.5k seed presets shown in the KOBA guide. */
export const MAP_SEED_PRESETS = Object.freeze([
  '11412', '11442', '11491', '11505', '11541', '11543', '11585', '11627', '11629', '11660',
]);

function monumentCategory(id, label, names) {
  return Object.freeze({
    id,
    label,
    items: Object.freeze(
      names.map((name) => Object.freeze({
        id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
        name,
      })),
    ),
  });
}

/** Rust Console land monument choices grouped like the KOBA map maker. */
export const MONUMENT_CATEGORIES = Object.freeze([
  monumentCategory('major', 'Major', [
    'Launch Site',
    'Airfield',
    'Military Tunnel',
    'Power Plant',
    'Train Yard',
    'Water Treatment Plant',
    'Satellite Dish',
    'Dome',
    'Arctic Research Base',
    'Radtown',
    'Junkyard',
    'Large Harbour',
    'Small Harbour',
    'Abandoned Military Base A',
    'Abandoned Military Base B',
    'Abandoned Military Base C',
    'Abandoned Military Base D',
  ]),
  monumentCategory('small', 'Small', [
    'Outpost',
    'Bandit Camp',
    'Lighthouse',
    'Sewer',
    "Oxum's Gas Station",
    'Abandoned Supermarket',
    'Mining Outpost',
    'Fishing Village A (Large)',
    'Fishing Village B',
    'Fishing Village C',
    'Ranch',
    'Large Barn',
    'HQM Quarry',
    'Stone Quarry',
    'Sulfur Quarry',
  ]),
  monumentCategory('caves', 'Caves', [
    'Cave Large Hard',
    'Cave Large Medium',
    'Cave Large Sewers Hard',
    'Cave Medium Easy',
    'Cave Medium Medium',
    'Cave Medium Hard',
    'Cave Small Easy',
    'Cave Small Medium',
    'Cave Small Hard',
  ]),
  monumentCategory('waters', 'Lakes, wells, canyons and oases', [
    'Ice Lake 1',
    'Ice Lake 2',
    'Ice Lake 3',
    'Ice Lake 4',
    'Lake A',
    'Lake B',
    'Lake C',
    'Water Well A',
    'Water Well B',
    'Water Well C',
    'Water Well D',
    'Water Well E',
    'Canyon A',
    'Canyon B',
    'Canyon C',
    'Oasis A',
    'Oasis B',
    'Oasis C',
  ]),
  monumentCategory('bunkers', 'Bunkers', [
    'Entrance Bunker A',
    'Entrance Bunker B',
    'Entrance Bunker C',
    'Entrance Bunker D',
  ]),
]);

export const ALL_MONUMENTS = Object.freeze(MONUMENT_CATEGORIES.flatMap((category) => category.items));
export const MONUMENT_IDS = Object.freeze(ALL_MONUMENTS.map((item) => item.id));
export const MONUMENT_NAMES = new Map(ALL_MONUMENTS.map((item) => [item.id, item.name]));
const CATEGORY_BY_ID = new Map(MONUMENT_CATEGORIES.map((category) => [category.id, category]));

export function getMonumentCategory(categoryId) {
  return CATEGORY_BY_ID.get(String(categoryId ?? '')) ?? null;
}

export function categoryForMonument(monumentId) {
  return MONUMENT_CATEGORIES.find((category) => category.items.some((item) => item.id === monumentId)) ?? null;
}

export function normalizeMonumentIds(list) {
  const wanted = new Set((Array.isArray(list) ? list : []).map(String));
  return MONUMENT_IDS.filter((id) => wanted.has(id));
}

export function normalizePlanWorldSize(value) {
  const rounded = Math.round(Number(value));
  return RUST_WORLD_SIZES.includes(rounded) ? rounded : DEFAULT_WORLD_SIZE;
}

function randomSeed() {
  return String(randomInt(100_000_000, 999_999_999));
}

/** Rust seeds are whole numbers. Blank input makes a random seed when allowed. */
export function normalizeMapSeed(value, { generate = false } = {}) {
  const text = String(value ?? '').trim();
  if (!text) {
    if (generate) return randomSeed();
    return null;
  }
  if (!/^\d{1,12}$/.test(text)) {
    throw new ValidationError('Seed must be a whole number with up to 12 digits.');
  }
  return text.replace(/^0+(?=\d)/, '');
}

function normalizeHost(value) {
  return String(value ?? '').toLowerCase() === 'nitrado' ? 'nitrado' : 'gportal';
}

/* ── Description parser ─────────────────────────────────────────────── */

function cleanText(text) {
  return ` ${String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
}

function hasAny(text, terms) {
  return terms.some((term) => {
    const pattern = String(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, ' +');
    return new RegExp(`(?:^| )${pattern}(?:s)?(?: |$)`).test(text);
  });
}

function mapBiomeWeights(raw) {
  const keys = ['arid', 'temperate', 'tundra', 'arctic'];
  const values = keys.map((key) => Math.max(0, Number(raw[key]) || 0));
  const sum = values.reduce((total, value) => total + value, 0);
  if (sum <= 0) return { arid: 0.4, temperate: 0.15, tundra: 0.15, arctic: 0.3 };
  const exact = values.map((value) => (value / sum) * 100);
  const floors = exact.map((value) => Math.floor(value));
  let left = 100 - floors.reduce((total, value) => total + value, 0);
  const order = exact
    .map((value, index) => ({ index, rest: value - floors[index] }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const entry of order) {
    if (left <= 0) break;
    floors[entry.index] += 1;
    left -= 1;
  }
  return {
    arid: floors[0] / 100,
    temperate: floors[1] / 100,
    tundra: floors[2] / 100,
    arctic: floors[3] / 100,
  };
}

function biomeFromDescription(text) {
  const mentions = [];
  if (hasAny(text, ['snow', 'snowy', 'arctic', 'ice', 'frozen', 'winter'])) mentions.push('arctic');
  if (hasAny(text, ['tundra'])) mentions.push('tundra');
  if (hasAny(text, ['desert', 'arid', 'sandy', 'sahara', 'dry'])) mentions.push('arid');
  if (hasAny(text, ['green', 'grassy', 'grass', 'temperate', 'forest', 'lush', 'woodland', 'woods'])) mentions.push('temperate');

  if (hasAny(text, ['even biome', 'balanced biome', 'mixed biome', 'even mix', 'balanced']) || mentions.length >= 4) {
    return { arid: 0.25, temperate: 0.25, tundra: 0.25, arctic: 0.25 };
  }

  const dominant = {
    arid: { arid: 0.82, temperate: 0.1, tundra: 0.03, arctic: 0.05 },
    temperate: { temperate: 0.72, arid: 0.15, tundra: 0.08, arctic: 0.05 },
    tundra: { tundra: 0.6, arctic: 0.25, temperate: 0.1, arid: 0.05 },
    arctic: { arctic: 0.62, tundra: 0.22, temperate: 0.1, arid: 0.06 },
  };

  if (mentions.length === 0) return { arid: 0.4, temperate: 0.15, tundra: 0.15, arctic: 0.3 };
  if (mentions.length === 1) return { ...dominant[mentions[0]] };

  const weights = { arid: 0, temperate: 0, tundra: 0, arctic: 0 };
  const others = ['arid', 'temperate', 'tundra', 'arctic'].filter((key) => !mentions.includes(key));
  const namedShare = mentions.length === 2 ? 0.9 : 0.82;
  const otherShare = 1 - namedShare;
  for (const key of mentions) weights[key] = namedShare / mentions.length;
  for (const key of others) weights[key] = otherShare / Math.max(1, others.length);
  return mapBiomeWeights(weights);
}

/**
 * Turns a short English description into Rust Console terrain settings.
 * Unknown words keep safe defaults.
 */
export function parseMapDescription(description) {
  const text = cleanText(description);
  const islandWord = hasAny(text, ['island', 'land']);
  const noWater = hasAny(text, ['no water', 'without water']);
  const flat = hasAny(text, ['flat', 'level terrain', 'no mountains']);
  const mountains = hasAny(text, ['mountain', 'mountains', 'mountainous', 'peaks', 'craggy']);
  const hills = hasAny(text, ['hill', 'hills', 'hilly', 'rolling']);

  let terrain = 'mixed';
  if (flat) terrain = 'flat';
  else if (mountains) terrain = 'mountainous';
  else if (hills) terrain = 'hilly';

  const noRivers = noWater || hasAny(text, ['no river', 'no rivers', 'without river', 'without rivers']);
  const noRoads = hasAny(text, ['no road', 'no roads', 'without road', 'without roads']);
  const noLakes = noWater || hasAny(text, ['no lake', 'no lakes', 'without lake', 'without lakes']);
  const lakes = !noLakes;

  let island = 'standard';
  if (hasAny(text, ['archipelago', 'many island', 'island chain', 'island group', 'cluster of island'])) island = 'archipelago';
  else if ((hasAny(text, ['small']) && islandWord) || hasAny(text, ['tiny island', 'compact island', 'small map'])) island = 'small';
  else if ((hasAny(text, ['big', 'large', 'huge', 'massive']) && islandWord) || hasAny(text, ['big map', 'large map'])) island = 'large';

  let coast = 'normal';
  if (hasAny(text, ['flooded', 'flood', 'flooding'])) coast = 'flooded';
  else if (hasAny(text, ['rocky', 'rock', 'cliff', 'cliffs'])) coast = 'rocky';

  const biomes = biomeFromDescription(text);
  return {
    description: String(description ?? '').trim().slice(0, 400),
    biomes,
    terrain,
    rivers: !noRivers,
    roads: !noRoads,
    lakes,
    island,
    coast,
  };
}

/* ── Boot commands ──────────────────────────────────────────────────── */

const ZERO_NOISE = Object.freeze({ oct: 1, freq: 0, amp: 0, offset: 0 });
const DEFAULT_NOISE = Object.freeze({
  base_shape: { oct: 6, freq: 0.3, amp: 0.5, offset: 0 },
  base_land: { oct: 6, freq: 1, amp: 4, offset: -0.4 },
  base_lake: { oct: 6, freq: 0.5, amp: 0.3, offset: -0.15 },
  south_plain: { oct: 8, freq: 1, amp: 0.025, offset: -0.02 },
  south_hill: { oct: 8, freq: 1, amp: 0.03, offset: -0.02 },
  north_plain: { oct: 8, freq: 1, amp: 0.025, offset: 0 },
  north_hill: { oct: 8, freq: 1, amp: 0.03, offset: 0 },
  mid_plain: { oct: 8, freq: 1, amp: 0.035, offset: -0.01 },
  mid_hill: { oct: 8, freq: 1, amp: 0.04, offset: -0.01 },
  mountain: { oct: 8, freq: 1, amp: 0.07, offset: 0 },
});

function trimmed(value, places = 3) {
  const number = Number(value);
  if (!Number.isFinite(number) || number === 0) return '0';
  return number
    .toFixed(places)
    .replace(/0+$/, '')
    .replace(/\.$/, '');
}

function noiseLine(name, spec) {
  return `--terrain.noise_${name} oct=${spec.oct},freq=${trimmed(spec.freq)},amp=${trimmed(spec.amp)},offset=${trimmed(spec.offset)}`;
}

function noiseWith(base, changes = {}) {
  return { ...base, ...changes };
}

/** Rust Console world generation boot commands for parsed map settings. */
export function buildBootCommands(settings) {
  const s = settings ?? parseMapDescription('');
  const lines = [
    `--biome.percentage_arid ${s.biomes.arid.toFixed(2)}`,
    `--biome.percentage_temperate ${s.biomes.temperate.toFixed(2)}`,
    `--biome.percentage_tundra ${s.biomes.tundra.toFixed(2)}`,
    `--biome.percentage_artic ${s.biomes.arctic.toFixed(2)}`,
    '--biome.fade 0.05',
  ];

  if (s.terrain === 'flat') {
    for (const name of [
      'base_shape',
      'base_land',
      'base_lake',
      'south_plain',
      'south_hill',
      'north_plain',
      'north_hill',
      'mid_plain',
      'mid_hill',
      'mountain',
    ]) {
      lines.push(noiseLine(name, ZERO_NOISE));
    }
    lines.push('--terrain.elevation_plain 0.050');
    lines.push('--terrain.elevation_hill 0');
    lines.push('--terrain.elevation_mountain 0');
  } else {
    const shape = noiseWith(DEFAULT_NOISE.base_shape);
    if (s.island === 'large') Object.assign(shape, { freq: 0.24, amp: 0.42 });
    else if (s.island === 'small') Object.assign(shape, { freq: 0.32, amp: 0.44 });
    else if (s.island === 'archipelago') Object.assign(shape, { freq: 0.55, amp: 0.85 });
    if (s.coast === 'rocky') Object.assign(shape, { freq: 0.45, amp: 0.55 });
    else if (s.coast === 'flooded') Object.assign(shape, { freq: 0.4, amp: 0.56 });

    const land = noiseWith(DEFAULT_NOISE.base_land, {
      amp: s.terrain === 'mountainous' ? 4.6 : s.terrain === 'hilly' ? 4.2 : 4,
    });
    const lake = s.lakes
      ? noiseWith(DEFAULT_NOISE.base_lake, { amp: 0.36, freq: 0.6, offset: -0.09 })
      : ZERO_NOISE;
    const hillBoost = s.terrain === 'mountainous' ? 1.2 : s.terrain === 'hilly' ? 1.15 : 1;
    const mountainAmp = s.terrain === 'mountainous' ? 0.12 : s.terrain === 'mixed' ? 0.075 : 0.055;
    const mountainOffset = s.terrain === 'mountainous' ? 0.02 : 0;

    lines.push(noiseLine('base_shape', shape));
    lines.push(noiseLine('base_land', land));
    lines.push(noiseLine('base_lake', lake));
    lines.push(noiseLine('south_plain', DEFAULT_NOISE.south_plain));
    lines.push(noiseLine('south_hill', noiseWith(DEFAULT_NOISE.south_hill, { amp: DEFAULT_NOISE.south_hill.amp * hillBoost })));
    lines.push(noiseLine('north_plain', DEFAULT_NOISE.north_plain));
    lines.push(noiseLine('north_hill', noiseWith(DEFAULT_NOISE.north_hill, { amp: DEFAULT_NOISE.north_hill.amp * hillBoost })));
    lines.push(noiseLine('mid_plain', DEFAULT_NOISE.mid_plain));
    lines.push(noiseLine('mid_hill', noiseWith(DEFAULT_NOISE.mid_hill, { amp: DEFAULT_NOISE.mid_hill.amp * hillBoost })));
    lines.push(noiseLine('mountain', noiseWith(DEFAULT_NOISE.mountain, { amp: mountainAmp, offset: mountainOffset })));

    lines.push(`--terrain.elevation_plain 0.050`);
    lines.push(`--terrain.elevation_hill ${s.terrain === 'hilly' ? '0.650' : s.terrain === 'mountainous' ? '0.550' : '0.500'}`);
    lines.push(
      `--terrain.elevation_mountain ${
        s.terrain === 'hilly' ? '0.130' : s.terrain === 'mountainous' ? '0.380' : '0.180'
      }`,
    );
  }

  if (s.coast === 'rocky') lines.push('--decor.place_cliffs 1');
  lines.push(`--river.enable_river ${s.rivers ? 1 : 0}`);
  lines.push(`--road.enable_road ${s.roads ? 1 : 0}`);
  return lines;
}

/* ── Saved plans ────────────────────────────────────────────────────── */

function hydratePlan(row) {
  if (!row) return null;
  let monuments = [];
  try {
    monuments = JSON.parse(row.monuments_json ?? '[]');
  } catch {
    monuments = [];
  }
  const description = String(row.description ?? '');
  return {
    id: row.id,
    guildId: row.guild_id,
    name: row.name,
    description,
    worldSize: normalizePlanWorldSize(row.world_size),
    seed: row.seed ? String(row.seed) : null,
    host: normalizeHost(row.host),
    monuments: normalizeMonumentIds(monuments),
    settings: parseMapDescription(description),
    createdBy: row.created_by ?? null,
    createdAt: Number(row.created_at) || null,
    updatedAt: Number(row.updated_at) || null,
  };
}

export function listMapPlans(guildId) {
  return getDb()
    .prepare('SELECT * FROM map_maker_plans WHERE guild_id = ? ORDER BY updated_at DESC, created_at DESC')
    .all(String(guildId))
    .map(hydratePlan);
}

export function getMapPlan(guildId, planId) {
  if (!guildId || !planId) return null;
  const row = getDb()
    .prepare('SELECT * FROM map_maker_plans WHERE guild_id = ? AND id = ?')
    .get(String(guildId), String(planId));
  return hydratePlan(row);
}

export function createMapPlan({
  guildId,
  description,
  name = null,
  worldSize = DEFAULT_WORLD_SIZE,
  seed = null,
  host = 'gportal',
  monuments = null,
  createdBy = null,
  now = Date.now(),
} = {}) {
  if (!guildId) throw new ValidationError('A server is required to save a map plan.');
  const cleanDescription = String(description ?? '').trim().slice(0, 400);
  if (!cleanDescription) throw new ValidationError('Describe your map first.');
  const count = Number(
    getDb().prepare('SELECT COUNT(*) AS count FROM map_maker_plans WHERE guild_id = ?').get(String(guildId))?.count ?? 0,
  );
  if (count >= MAP_PLAN_LIMIT) {
    throw new ValidationError(`Map Maker keeps up to ${MAP_PLAN_LIMIT} plans. Delete an old plan first.`);
  }
  const cleanSeed = normalizeMapSeed(seed, { generate: true });
  const cleanMonuments = monuments == null ? [...MONUMENT_IDS] : normalizeMonumentIds(monuments);
  const id = uniqueId('map');
  getDb()
    .prepare(
      `INSERT INTO map_maker_plans
        (id, guild_id, name, description, world_size, seed, host, monuments_json, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      String(guildId),
      String(name ?? `Plan ${count + 1}`).trim().slice(0, 60) || `Plan ${count + 1}`,
      cleanDescription,
      normalizePlanWorldSize(worldSize),
      cleanSeed,
      normalizeHost(host),
      JSON.stringify(cleanMonuments),
      createdBy ? String(createdBy) : null,
      Number(now),
      Number(now),
    );
  return getMapPlan(guildId, id);
}

export function updateMapPlan(guildId, planId, patch = {}, { now = Date.now() } = {}) {
  const current = getMapPlan(guildId, planId);
  if (!current) throw new ValidationError('That map plan does not exist.');
  const description =
    patch.description === undefined ? current.description : String(patch.description ?? '').trim().slice(0, 400);
  if (!description) throw new ValidationError('Describe your map first.');
  const worldSize = patch.worldSize === undefined ? current.worldSize : normalizePlanWorldSize(patch.worldSize);
  let seed = current.seed;
  if (patch.seed !== undefined) seed = normalizeMapSeed(patch.seed, { generate: true });
  const host = patch.host === undefined ? current.host : normalizeHost(patch.host);
  const monuments =
    patch.monuments === undefined ? current.monuments : normalizeMonumentIds(patch.monuments);
  const name =
    patch.name === undefined
      ? current.name
      : String(patch.name ?? '').trim().slice(0, 60) || current.name;

  getDb()
    .prepare(
      `UPDATE map_maker_plans
       SET name = ?, description = ?, world_size = ?, seed = ?, host = ?, monuments_json = ?, updated_at = ?
       WHERE guild_id = ? AND id = ?`,
    )
    .run(
      name,
      description,
      worldSize,
      seed,
      host,
      JSON.stringify(monuments),
      Number(now),
      String(guildId),
      String(planId),
    );
  return getMapPlan(guildId, planId);
}

export function deleteMapPlan(guildId, planId) {
  const changed = getDb()
    .prepare('DELETE FROM map_maker_plans WHERE guild_id = ? AND id = ?')
    .run(String(guildId), String(planId));
  return Number(changed.changes ?? 0) > 0;
}

/** Plan plus commands and Rust grid data for the panel, file and preview. */
export function buildMapPlanView(plan) {
  if (!plan) return null;
  const settings = parseMapDescription(plan.description);
  const worldSize = normalizePlanWorldSize(plan.worldSize);
  const cells = rustGridCells(worldSize);
  const gridMax = `${rustGridColumn(cells - 1)}${cells - 1}`;
  return {
    ...plan,
    worldSize,
    worldSizeLabel: formatWorldSize(worldSize),
    gridMin: 'A0',
    gridMax,
    gridCells: cells,
    settings,
    commands: buildBootCommands(settings),
    hostLabel: MAP_HOSTS[plan.host] ?? MAP_HOSTS.gportal,
  };
}

export function buildBootCommandsFile(plan, view = buildMapPlanView(plan)) {
  const selected = new Set(view.monuments);
  const monumentLines = MONUMENT_CATEGORIES.map((category) => {
    const chosen = category.items.filter((item) => selected.has(item.id));
    return `${category.label} (${chosen.length}/${category.items.length}): ${
      chosen.length ? chosen.map((item) => item.name).join(', ') : 'none'
    }`;
  });
  const lines = [
    'AstroBot Map Maker',
    '==================',
    '',
    'WARNING: Rust world-generation commands can break a map if a value is wrong or an old command stays in place.',
    'Test on a test server first. If you use a live server, make a full backup before you restart.',
    '',
    `Host: ${view.hostLabel}`,
    `World size: ${view.worldSize} (${view.worldSizeLabel}) · grid ${view.gridMin}-${view.gridMax}`,
    `Seed: ${view.seed}`,
    `Description: ${view.description}`,
    '',
    'How to apply',
    '1. Open the map settings of your server and set Seed and World Size.',
    '2. Select the monuments below under Land Monuments and Offshore Monuments.',
    '3. Open Boot Commands (G-Portal) or startup commands (Nitrado). Remove old generation commands first; G-Portal remembers old values.',
    '4. Paste the boot commands below.',
    '5. Test on a test server first, or make a full backup. Then do a full restart to generate the map at wipe time. This changes the map.',
    '',
    'Boot commands',
    ...view.commands,
    '',
    `Monuments (${selected.size}/${ALL_MONUMENTS.length} selected)`,
    ...monumentLines,
    '',
    'Notes',
    '- Monument spawning is a chance, not a guarantee. Fewer selected monuments improve the chance of the ones you want.',
    '- Junkyard will not spawn even if selected (Rust Console limit).',
    '- The preview image is approximate. The real map comes from the seed, world size and boot commands.',
    `- G-Portal 4.5k seed presets: ${MAP_SEED_PRESETS.join(', ')}.`,
  ];
  return lines.join('\n');
}

/* ── Approximate preview ───────────────────────────────────────────── */

function hashString(text) {
  let hash = 2166136261;
  const input = String(text ?? 'astrobot');
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function makeNoise(seed) {
  const random = (x, y) => {
    let h = Math.imul((x | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((y | 0) + 0x7f4a7c15, 0xc2b2ae35) ^ seed;
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
    h = Math.imul(h, 0x297a2d39);
    h ^= h >>> 15;
    return (h >>> 0) / 4294967295;
  };
  const smooth = (t) => t * t * (3 - 2 * t);
  const value = (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = smooth(x - ix);
    const fy = smooth(y - iy);
    const a = random(ix, iy);
    const b = random(ix + 1, iy);
    const c = random(ix, iy + 1);
    const d = random(ix + 1, iy + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  const fbm = (x, y, octaves = 4) => {
    let total = 0;
    let amplitude = 0.5;
    let frequency = 1;
    let norm = 0;
    for (let index = 0; index < octaves; index += 1) {
      total += value(x * frequency + index * 17.3, y * frequency - index * 9.1) * amplitude;
      norm += amplitude;
      amplitude *= 0.5;
      frequency *= 2;
    }
    return total / norm;
  };
  return { value, fbm };
}

function makeRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function blobPositions(seed) {
  const rng = makeRng(hashString(`blobs:${seed}`));
  const blobs = [{ x: 0, z: 0, r: 0.33 }];
  for (let index = 0; index < 5; index += 1) {
    const angle = (index / 5) * Math.PI * 2 + rng() * 0.55;
    const distance = 0.44 + rng() * 0.16;
    blobs.push({ x: Math.cos(angle) * distance, z: Math.sin(angle) * distance, r: 0.24 + rng() * 0.12 });
  }
  return blobs;
}

function landValue(nx, nz, settings, noise, phase, blobs) {
  if (settings.island === 'archipelago') {
    let best = -Infinity;
    for (const blob of blobs) {
      const distance = Math.hypot(nx - blob.x, (nz - blob.z) * 1.08);
      best = Math.max(best, 1 - distance / blob.r);
    }
    return best * 0.9 + (noise.fbm(nx * 3.2 + 11, nz * 3.2 - 7, 3) - 0.5) * 0.45;
  }
  const base = settings.island === 'small' ? 0.57 : settings.island === 'large' ? 0.93 : 0.79;
  const angle = Math.atan2(nz, nx);
  const wobble =
    0.085 * Math.sin(angle * 3 + phase) +
    0.05 * Math.sin(angle * 5 - phase * 1.7) +
    0.03 * Math.sin(angle * 9 + phase * 0.7);
  const jag = settings.coast === 'rocky' ? 0.3 : 0.18;
  const rough = (noise.fbm(nx * 2.4 + 3, nz * 2.4 - 2, 4) - 0.5) * jag;
  const flooded = settings.coast === 'flooded' ? 0.09 : 0;
  const coast = base - flooded + wobble + rough;
  return (coast - Math.hypot(nx, nz * 1.02)) / 0.14;
}

function clampByte(value) {
  return value < 0 ? 0 : value > 255 ? 255 : Math.round(value);
}

function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function biomeKeys(settings) {
  const b = settings.biomes;
  const arcticEnd = b.arctic;
  const tundraEnd = arcticEnd + b.tundra;
  const temperateEnd = tundraEnd + b.temperate;
  return { arcticEnd, tundraEnd, temperateEnd };
}

function biomeNameAt(t, bounds) {
  if (t < bounds.arcticEnd) return 'arctic';
  if (t < bounds.tundraEnd) return 'tundra';
  if (t < bounds.temperateEnd) return 'temperate';
  return 'arid';
}

function terrainColor(biome, height, settings, speck) {
  const shades = {
    arctic: { low: [220, 231, 238], high: [242, 247, 251] },
    tundra: { low: [137, 149, 127], high: [170, 181, 164] },
    temperate: { low: [88, 121, 72], high: [117, 141, 92] },
    arid: { low: [177, 157, 111], high: [200, 180, 133] },
  };
  const palette = shades[biome] ?? shades.temperate;
  const lift = settings.terrain === 'flat' ? 0.18 : Math.max(0, Math.min(1, height));
  let color = mix(palette.low, palette.high, lift);
  const rock = settings.terrain === 'mountainous' ? 0.7 : settings.terrain === 'hilly' ? 0.87 : 0.94;
  if (height > rock) {
    color = mix(color, [128, 124, 119], Math.min(1, (height - rock) * 5));
  }
  if (height > 0.86 && (biome === 'arctic' || biome === 'tundra')) {
    color = mix(color, [244, 248, 251], 0.7);
  }
  const grain = (speck - 0.5) * 16;
  return [clampByte(color[0] + grain), clampByte(color[1] + grain), clampByte(color[2] + grain)];
}

function drawLegend(ctx, size) {
  const pad = Math.round(size * 0.02);
  const font = Math.max(10, Math.round(size * 0.0155));
  const entries = [
    ['#dfe9f0', 'Arctic'],
    ['#96a293', 'Tundra'],
    ['#6f8a54', 'Temperate'],
    ['#c2a971', 'Arid'],
    ['#2a7f9f', 'Water / lakes'],
    ['#d6c496', 'Road'],
  ];
  const boxWidth = Math.round(size * 0.29);
  const boxHeight = Math.round(font * (entries.length * 1.35 + 1.1));
  ctx.fillStyle = 'rgba(8,11,18,0.94)';
  ctx.fillRect(pad, pad, boxWidth, boxHeight);
  ctx.strokeStyle = 'rgba(255,255,255,0.34)';
  ctx.lineWidth = 1;
  ctx.strokeRect(pad + 0.5, pad + 0.5, boxWidth, boxHeight);
  ctx.font = `600 ${font}px sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  entries.forEach(([color, label], index) => {
    const ly = pad + font * (1.0 + index * 1.35);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(pad + font * 1.05, ly, font * 0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(label, pad + font * 2.1, ly);
  });
}

/**
 * Draws an approximate terrain preview for a plan: biomes, coast, hills,
 * mountains, lakes, rivers, roads, Rust grid and selected settings. Positions
 * are illustrative; the real map comes from Rust generation.
 */
export function buildMapMakerPng(plan, { size = 768 } = {}) {
  const view = plan?.commands && plan?.gridCells ? plan : buildMapPlanView(plan);
  const settings = view.settings;
  const px = Math.max(420, Math.min(1024, Math.round(Number(size) || 768)));
  const canvas = createCanvas(px, px);
  const ctx = canvas.getContext('2d');

  const randomSeedValue = hashString(`${view.seed}:${view.worldSize}:${view.description}`);
  const noise = makeNoise(randomSeedValue);
  const phase = ((randomSeedValue % 6283) / 1000) + 0.4;
  const blobs = settings.island === 'archipelago' ? blobPositions(randomSeedValue) : [];
  const bounds = biomeKeys(settings);
  const grid = Math.max(120, Math.round(px / 4));

  const base = createCanvas(grid, grid);
  const bctx = base.getContext('2d');
  const image = bctx.createImageData(grid, grid);
  const data = image.data;

  for (let py = 0; py < grid; py += 1) {
    for (let pxi = 0; pxi < grid; pxi += 1) {
      const nx = (pxi / (grid - 1)) * 2 - 1;
      const nz = (py / (grid - 1)) * 2 - 1;
      const land = landValue(nx, nz, settings, noise, phase, blobs);
      let lake = false;
      if (land > 0 && settings.lakes) {
        const lakeNoise = noise.fbm(nx * 2.1 + 41, nz * 2.1 - 27, 3);
        if (lakeNoise > 0.635 && land > 0.32) lake = true;
      }

      let rgb;
      if (land <= 0) {
        const depth = Math.max(0, Math.min(1, -land * 1.25));
        const shallow = [47, 132, 161];
        const deep = [13, 52, 78];
        const ripple = (noise.value(nx * 8 + 3, nz * 8 - 2) - 0.5) * 8;
        rgb = mix(shallow, deep, depth).map((value) => clampByte(value + ripple));
      } else if (lake) {
        rgb = [45, 126, 170];
      } else {
        const heightNoise = noise.fbm(nx * 3.4 + 9, nz * 3.4 + 4, 4);
        const terrainLift =
          settings.terrain === 'flat'
            ? 0.05
            : settings.terrain === 'mountainous'
              ? 1.25
              : settings.terrain === 'hilly'
                ? 0.68
                : 0.45;
        const height = Math.min(1.2, heightNoise * terrainLift + (settings.terrain === 'flat' ? 0 : 0.14));
        const speck = noise.value(nx * 14 - 4, nz * 14 + 8);
        const latitude = Math.max(0, Math.min(1, (nz + 1) / 2 + (noise.fbm(nx * 1.7 - 13, nz * 1.7 + 21, 2) - 0.5) * 0.16));
        const biome = biomeNameAt(latitude, bounds);
        const beachWidth = settings.coast === 'flooded' ? 0.045 : 0.1;
        if (land < beachWidth && settings.coast !== 'rocky' && settings.terrain !== 'flat') {
          const sand = [204, 187, 140];
          rgb = sand.map((value) => clampByte(value + (speck - 0.5) * 14));
        } else if (land < 0.075 && settings.coast === 'rocky') {
          rgb = [104, 99, 92];
        } else {
          rgb = terrainColor(biome, height, settings, speck);
          if (land < beachWidth) rgb = mix(rgb, [204, 187, 140], 0.45);
        }
      }
      const offset = (py * grid + pxi) * 4;
      data[offset] = rgb[0];
      data[offset + 1] = rgb[1];
      data[offset + 2] = rgb[2];
      data[offset + 3] = 255;
    }
  }
  bctx.putImageData(image, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(base, 0, 0, px, px);

  const toX = (x) => ((Number(x) + 1) / 2) * px;
  const toY = (z) => ((Number(z) + 1) / 2) * px;

  // Rivers: schematic curves from inland to the coast.
  if (settings.rivers) {
    const rng = makeRng(randomSeedValue ^ 0x51f15e);
    ctx.lineCap = 'round';
    for (let index = 0; index < 3; index += 1) {
      const angle = (index / 3) * Math.PI * 2 + rng() * 1.1;
      const startX = Math.cos(angle + 1.4) * (0.12 + rng() * 0.12);
      const startZ = Math.sin(angle + 1.4) * (0.12 + rng() * 0.12);
      const endRadius = settings.island === 'small' ? 0.72 : settings.island === 'archipelago' ? 0.55 : 0.86;
      const endX = Math.cos(angle) * endRadius;
      const endZ = Math.sin(angle) * endRadius;
      const bend = (rng() - 0.5) * 0.5;
      const controlX = (startX + endX) / 2 - Math.sin(angle) * bend;
      const controlZ = (startZ + endZ) / 2 + Math.cos(angle) * bend;
      ctx.strokeStyle = 'rgba(52, 132, 178, 0.86)';
      ctx.lineWidth = Math.max(2, px * (index === 0 ? 0.008 : 0.005));
      ctx.beginPath();
      ctx.moveTo(toX(startX), toY(startZ));
      ctx.quadraticCurveTo(toX(controlX), toY(controlZ), toX(endX), toY(endZ));
      ctx.stroke();
    }
  }

  // Roads: schematic tan curves.
  if (settings.roads) {
    const rng = makeRng(randomSeedValue ^ 0xa11ce);
    ctx.save();
    ctx.setLineDash([Math.max(4, px * 0.008), Math.max(4, px * 0.008)]);
    ctx.lineCap = 'round';
    const reach = settings.island === 'small' ? 0.28 : settings.island === 'archipelago' ? 0.25 : 0.42;
    for (let index = 0; index < 2; index += 1) {
      const a = rng() * Math.PI * 2;
      const b = a + Math.PI + (rng() - 0.5) * 0.7;
      const x1 = Math.cos(a) * reach;
      const z1 = Math.sin(a) * reach;
      const x2 = Math.cos(b) * reach;
      const z2 = Math.sin(b) * reach;
      const cx = (x1 + x2) / 2 + (rng() - 0.5) * 0.3;
      const cz = (z1 + z2) / 2 + (rng() - 0.5) * 0.3;
      ctx.strokeStyle = 'rgba(222, 204, 158, 0.82)';
      ctx.lineWidth = Math.max(2, px * 0.0038);
      ctx.beginPath();
      ctx.moveTo(toX(x1), toY(z1));
      ctx.quadraticCurveTo(toX(cx), toY(cz), toX(x2), toY(z2));
      ctx.stroke();
    }
    ctx.restore();
  }

  // Rust grid overlay and labels.
  const cells = view.gridCells;
  const cellPx = px / cells;
  ctx.strokeStyle = 'rgba(255,255,255,0.20)';
  ctx.lineWidth = 1;
  for (let index = 0; index <= cells; index += 1) {
    const line = Math.round(index * cellPx) + 0.5;
    ctx.beginPath();
    ctx.moveTo(line, 0);
    ctx.lineTo(line, px);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, line);
    ctx.lineTo(px, line);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(8,16,28,0.75)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, px - 2, px - 2);

  const labelFont = Math.max(6, Math.round(cellPx * 0.22));
  ctx.font = `600 ${labelFont}px sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  for (let row = 0; row < cells; row += 1) {
    for (let col = 0; col < cells; col += 1) {
      const label = `${rustGridColumn(col)}${row}`;
      const lx = col * cellPx + Math.max(2, labelFont * 0.3);
      const ly = row * cellPx + Math.max(1, labelFont * 0.2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(8,16,28,0.55)';
      ctx.strokeText(label, lx, ly);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.fillText(label, lx, ly);
    }
  }

  drawLegend(ctx, px);

  // Compass.
  ctx.font = `800 ${Math.max(12, Math.round(px * 0.022))}px sans-serif`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(5,8,14,0.75)';
  ctx.strokeText('N ↑', px - Math.round(px * 0.02), Math.round(px * 0.02));
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('N ↑', px - Math.round(px * 0.02), Math.round(px * 0.02));

  // Bottom badges.
  const pad = Math.round(px * 0.02);
  const badgeFont = Math.max(9, Math.round(px * 0.0145));
  ctx.font = `600 ${badgeFont}px sans-serif`;
  ctx.textBaseline = 'middle';
  const badgeHeight = Math.round(px * 0.038);
  const leftText = 'Approximate preview';
  const leftWidth = ctx.measureText(leftText).width + 18;
  ctx.fillStyle = 'rgba(8,11,18,0.92)';
  ctx.fillRect(pad, px - badgeHeight - pad, leftWidth, badgeHeight);
  ctx.fillStyle = '#e2e8f0';
  ctx.textAlign = 'center';
  ctx.fillText(leftText, pad + leftWidth / 2, px - pad - badgeHeight / 2);

  const rightText = `${view.worldSizeLabel} · ${view.gridMin}-${view.gridMax} · seed ${view.seed}`;
  const rightWidth = ctx.measureText(rightText).width + 18;
  ctx.fillStyle = 'rgba(8,11,18,0.92)';
  ctx.fillRect(px - rightWidth - pad, px - badgeHeight - pad, rightWidth, badgeHeight);
  ctx.fillStyle = '#e2e8f0';
  ctx.textAlign = 'center';
  ctx.fillText(rightText, px - pad - rightWidth / 2, px - pad - badgeHeight / 2);

  return { png: canvas.toBuffer('image/png'), view };
}
