/**
 * Event Engine configuration schema and defaults.
 *
 * Admin settings are stored in `custom_event_configs.options` as JSON. The
 * same shape works as YAML (see docs/EVENT-ENGINE.md for an example), so an
 * owner can export/edit a JSON or YAML file and paste it into an event config.
 * Every event spawner only emits RCE-valid shortnames from ALLOWED_EVENT_ENTITIES.
 */

export const RCON_COMMAND_DELAY_MS = 200;

/** RCE-valid shortnames the Event Engine is allowed to spawn. */
export const ALLOWED_EVENT_ENTITIES = Object.freeze([
  // animals
  'bear',
  'boar',
  'chicken',
  'simpleshark',
  'stag',
  'wolf',
  'testridablehorse',
  // vehicles / world events
  'minicopter.entity',
  'scraptransporthelicopter',
  'rhib',
  'rowboat',
  'bradleyapc',
  'patrolhelicopter',
  'cargoshiptest',
  'cargoshipdynamic2',
  // loot / nodes
  'codelockedhackablecrate',
  'supply_drop',
  'stone-ore',
  'metal-ore',
  'sulfur-ore',
]);

export const EVENT_ENTITIES = Object.freeze({
  animals: Object.freeze(['bear', 'boar', 'chicken', 'simpleshark', 'stag', 'wolf', 'testridablehorse']),
  vehicles: Object.freeze([
    'minicopter.entity',
    'scraptransporthelicopter',
    'rhib',
    'rowboat',
    'bradleyapc',
    'patrolhelicopter',
    'cargoshiptest',
    'cargoshipdynamic2',
  ]),
  loot: Object.freeze(['codelockedhackablecrate', 'supply_drop', 'stone-ore', 'metal-ore', 'sulfur-ore']),
});

export const DEFAULT_GUN_LADDER = Object.freeze([
  Object.freeze({ weapon: 'rock', ammo: null, ammoQuantity: 0, label: 'Rock' }),
  Object.freeze({ weapon: 'bow.hunting', ammo: 'arrow.wooden', ammoQuantity: 32, label: 'Hunting Bow' }),
  Object.freeze({ weapon: 'pistol.revolver', ammo: 'ammo.pistol', ammoQuantity: 48, label: 'Revolver' }),
  Object.freeze({ weapon: 'smg.thompson', ammo: 'ammo.pistol', ammoQuantity: 64, label: 'Thompson' }),
  Object.freeze({ weapon: 'smg.mp5', ammo: 'ammo.pistol', ammoQuantity: 64, label: 'MP5' }),
  Object.freeze({ weapon: 'rifle.ak', ammo: 'ammo.rifle', ammoQuantity: 90, label: 'AK-47' }),
  Object.freeze({ weapon: 'rifle.l96', ammo: 'ammo.rifle', ammoQuantity: 24, label: 'L96' }),
  Object.freeze({ weapon: 'knife.combat', ammo: null, ammoQuantity: 0, label: 'Combat Knife' }),
]);

export const DEFAULT_ORE_RATIO = Object.freeze({ stone: 50, metal: 30, sulfur: 20 });

export const DEFAULT_MOST_WANTED_ITEMS = Object.freeze([
  Object.freeze({ shortname: 'rifle.ak', quantity: 1 }),
  Object.freeze({ shortname: 'ammo.rifle', quantity: 120 }),
  Object.freeze({ shortname: 'medical.syringe', quantity: 2 }),
  Object.freeze({ shortname: 'canteen', quantity: 1 }),
]);

/** Common options every custom event understands. */
export const EVENT_OPTION_DEFAULTS = Object.freeze({
  joinMessage: '{player} joined {event}. {count}/{max} players.',
  leaveMessage: '{player} left {event}. {count}/{max} players.',
  startMessage: '{event} started! Join with Quick Chat: {joinTrigger}. Leave: {leaveTrigger}.',
  endMessage: '{event} ended.{winnerText}',
  discordJoinMessage: '**{player}** joined **{event}**. **{count}** player(s) joined.',
  discordLeaveMessage: '**{player}** left **{event}**. **{count}** player(s) joined.',
  quickChatJoin: "Let's go!",
  quickChatLeave: 'No',
  globalChatJoin: true,
  reactionsEnabled: true,
  joinEmoji: '✅',
  leaveEmoji: '❌',
  repeatMinutes: 0,
  minPlayers: 0,
  maxPlayers: 0,
  playerCooldownMinutes: 60,
  lastAutoRunAt: 0,
  joinWindowMinutes: 0,
});

export const EVENT_TYPE_DEFAULTS = Object.freeze({
  node_pyramid: Object.freeze({
    layers: 3,
    spacing: 4,
    shortnames: ['stone-ore', 'metal-ore', 'sulfur-ore'],
  }),
  node_houses: Object.freeze({
    houses: [],
    oreRatio: DEFAULT_ORE_RATIO,
    nodeCount: 6,
    spacing: 2,
    openRfFrequency: 0,
    closeRfFrequency: 0,
    warningMinutes: 1,
  }),
  gun_game: Object.freeze({
    gunLadder: DEFAULT_GUN_LADDER,
    openRfFrequency: 0,
    closeRfFrequency: 0,
    clearCommand: 'inventory.clear "{user}"',
    giveCommand: 'inventory.giveto "{user}" "{shortname}" {quantity}',
    giveAmmoCommand: 'inventory.giveto "{user}" "{shortname}" {quantity}',
    advanceMessage: '{player} advanced to {weapon}! ({count} players left)',
    winnerMessage: '{player} won Gun Game with the {weapon}!',
  }),
  docked_cargo: Object.freeze({
    warningMinutes: 5,
    cargoShortname: 'cargoshipdynamic2',
  }),
  alpha_pack: Object.freeze({
    crateShortname: 'codelockedhackablecrate',
    bears: 2,
    wolves: 2,
    spawnRadius: 8,
  }),
  shark_infestation: Object.freeze({
    crateShortname: 'codelockedhackablecrate',
    sharks: 8,
    spawnRadius: 12,
  }),
  boss_madness: Object.freeze({
    bossCount: 2,
    bossType: 'bradleyapc',
    includeHelicopter: false,
    spawnRadius: 12,
    bossRewardPerKill: 250,
  }),
  most_wanted: Object.freeze({
    broadcastMinutes: 2,
    kitName: '',
    items: DEFAULT_MOST_WANTED_ITEMS,
    giveCommand: 'inventory.giveto "{user}" "{shortname}" {quantity}',
    broadcastMessage: 'MOST WANTED: {player} is at grid {grid}! Eliminate them for {prize}.',
    survivorMessage: '{player} survived Most Wanted and won {prize}!',
  }),
  fallout_nuke: Object.freeze({
    warningMinutes: 2,
    supplyDrops: 1,
    crateShortname: 'codelockedhackablecrate',
    alertMessage: 'FALLOUT WARNING: radiation storm inbound in {minutes} minute(s).',
    impactMessage: 'FALLOUT: the nuke has landed. Loot the crates before the storm clears!',
  }),
});

/** JSON-Schema-style description shown in docs and reusable for validation. */
export const EVENT_ENGINE_SCHEMA = Object.freeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'AstroBot Event Engine Config',
  type: 'object',
  properties: {
    coordinates: {
      type: 'object',
      description: 'Saved (x, y, z) points. Node houses use options.houses[] instead.',
      properties: {
        center: { $ref: '#/$defs/point' },
        start: { $ref: '#/$defs/point' },
        finish: { $ref: '#/$defs/point' },
      },
    },
    options: {
      type: 'object',
      properties: {
        joinMessage: { type: 'string' },
        leaveMessage: { type: 'string' },
        discordJoinMessage: { type: 'string' },
        discordLeaveMessage: { type: 'string' },
        quickChatJoin: { type: 'string', default: "Let's go!" },
        quickChatLeave: { type: 'string', default: 'No' },
        globalChatJoin: { type: 'boolean', default: true },
        reactionsEnabled: { type: 'boolean', default: true },
        joinEmoji: { type: 'string', default: '✅' },
        leaveEmoji: { type: 'string', default: '❌' },
        repeatMinutes: { type: 'integer', minimum: 0, maximum: 10080 },
        minPlayers: { type: 'integer', minimum: 0, maximum: 100 },
        maxPlayers: { type: 'integer', minimum: 0, maximum: 100 },
        playerCooldownMinutes: { type: 'integer', minimum: 0, maximum: 10080 },
        gunLadder: {
          type: 'array',
          items: {
            oneOf: [
              { type: 'string' },
              {
                type: 'object',
                required: ['weapon'],
                properties: {
                  weapon: { type: 'string' },
                  ammo: { type: 'string' },
                  ammoQuantity: { type: 'integer', minimum: 0 },
                  label: { type: 'string' },
                },
              },
            ],
          },
        },
        houses: {
          type: 'array',
          maxItems: 20,
          items: { $ref: '#/$defs/point' },
        },
        oreRatio: {
          type: 'object',
          properties: {
            stone: { type: 'number', minimum: 0 },
            metal: { type: 'number', minimum: 0 },
            sulfur: { type: 'number', minimum: 0 },
          },
        },
        nodeCount: { type: 'integer', minimum: 1, maximum: 30 },
        spacing: { type: 'number', minimum: 1, maximum: 20 },
        openRfFrequency: { type: 'integer', minimum: 0, maximum: 9999 },
        closeRfFrequency: { type: 'integer', minimum: 0, maximum: 9999 },
        warningMinutes: { type: 'integer', minimum: 0, maximum: 120 },
        bossCount: { type: 'integer', minimum: 1, maximum: 5 },
        bossType: { enum: ['bradleyapc', 'patrolhelicopter', 'mixed'] },
        bossRewardPerKill: { type: 'integer', minimum: 0 },
        broadcastMinutes: { type: 'integer', minimum: 1, maximum: 60 },
      },
    },
  },
  $defs: {
    point: {
      type: 'object',
      required: ['x', 'y', 'z'],
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        z: { type: 'number' },
        label: { type: 'string' },
      },
    },
  },
});

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
};

function normalizePoint(point) {
  if (!point || typeof point !== 'object') return null;
  const x = Number(point.x);
  const y = Number(point.y);
  const z = Number(point.z);
  if (![x, y, z].every(Number.isFinite)) return null;
  const result = { x, y, z };
  if (point.label) result.label = String(point.label).slice(0, 40);
  return result;
}

export function normalizeGunLadder(raw) {
  const list = Array.isArray(raw) ? raw : null;
  if (!list || list.length === 0) return DEFAULT_GUN_LADDER.map((entry) => ({ ...entry }));
  const result = [];
  for (const entry of list.slice(0, 20)) {
    if (typeof entry === 'string') {
      const weapon = entry.trim();
      if (weapon) result.push({ weapon, ammo: null, ammoQuantity: 0, label: weapon });
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    const weapon = String(entry.weapon ?? entry.shortname ?? '').trim();
    if (!weapon) continue;
    const ammo = entry.ammo ? String(entry.ammo).trim() : null;
    result.push({
      weapon,
      ammo,
      ammoQuantity: ammo ? Math.trunc(clamp(entry.ammoQuantity ?? entry.quantity ?? 32, 0, 1000, 32)) : 0,
      label: String(entry.label ?? weapon).slice(0, 40),
    });
  }
  return result.length > 0 ? result : DEFAULT_GUN_LADDER.map((entry) => ({ ...entry }));
}

export function normalizeOreRatio(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    stone: Math.max(0, Number(source.stone ?? source['stone-ore'] ?? DEFAULT_ORE_RATIO.stone) || 0),
    metal: Math.max(0, Number(source.metal ?? source['metal-ore'] ?? DEFAULT_ORE_RATIO.metal) || 0),
    sulfur: Math.max(0, Number(source.sulfur ?? source['sulfur-ore'] ?? DEFAULT_ORE_RATIO.sulfur) || 0),
  };
}

export function normalizeMostWantedItems(raw) {
  const list = Array.isArray(raw) ? raw : null;
  if (!list || list.length === 0) return DEFAULT_MOST_WANTED_ITEMS.map((entry) => ({ ...entry }));
  const result = [];
  for (const entry of list.slice(0, 20)) {
    if (typeof entry === 'string') {
      const [shortname, qty] = entry.split(':');
      if (shortname?.trim()) result.push({ shortname: shortname.trim(), quantity: Math.max(1, Number(qty) || 1) });
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    const shortname = String(entry.shortname ?? entry.item ?? '').trim();
    if (!shortname) continue;
    result.push({ shortname, quantity: Math.trunc(clamp(entry.quantity ?? entry.qty ?? 1, 1, 1000, 1)) });
  }
  return result.length > 0 ? result : DEFAULT_MOST_WANTED_ITEMS.map((entry) => ({ ...entry }));
}

export function normalizeEventOptions(type, raw, previous = {}) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const base = { ...EVENT_TYPE_DEFAULTS[type] ?? {} };
  const source = { ...previous, ...base, ...input };

  // Accept nested YAML/JSON shapes as aliases for the flat fields.
  const messages = input.messages && typeof input.messages === 'object' ? input.messages : {};
  const triggers = input.triggers && typeof input.triggers === 'object' ? input.triggers : {};
  const schedule = input.schedule && typeof input.schedule === 'object' ? input.schedule : {};
  const emotes = input.emotes && typeof input.emotes === 'object' ? input.emotes : {};

  const hasValue = (value) => value !== undefined && value !== null;
  const pick = (flatKey, ...aliases) => {
    // An explicit flat edit beats a stale nested alias kept from an earlier save.
    if (hasValue(input[flatKey])) return input[flatKey];
    for (const value of aliases) if (hasValue(value)) return value;
    return source[flatKey];
  };

  const result = {
    ...source,
    joinMessage: String(pick('joinMessage', messages.join, messages.joinGame) ?? EVENT_OPTION_DEFAULTS.joinMessage).slice(0, 220),
    leaveMessage: String(pick('leaveMessage', messages.leave, messages.leaveGame) ?? EVENT_OPTION_DEFAULTS.leaveMessage).slice(0, 220),
    startMessage: String(pick('startMessage', messages.start) ?? EVENT_OPTION_DEFAULTS.startMessage).slice(0, 220),
    endMessage: String(pick('endMessage', messages.end) ?? EVENT_OPTION_DEFAULTS.endMessage).slice(0, 220),
    discordJoinMessage: String(
      pick('discordJoinMessage', messages.discordJoin) ?? EVENT_OPTION_DEFAULTS.discordJoinMessage,
    ).slice(0, 400),
    discordLeaveMessage: String(
      pick('discordLeaveMessage', messages.discordLeave) ?? EVENT_OPTION_DEFAULTS.discordLeaveMessage,
    ).slice(0, 400),
    quickChatJoin: String(pick('quickChatJoin', triggers.quickChatJoin) ?? EVENT_OPTION_DEFAULTS.quickChatJoin).slice(0, 60),
    quickChatLeave: String(pick('quickChatLeave', triggers.quickChatLeave) ?? EVENT_OPTION_DEFAULTS.quickChatLeave).slice(0, 60),
    globalChatJoin: Boolean(pick('globalChatJoin', triggers.globalChat) ?? EVENT_OPTION_DEFAULTS.globalChatJoin),
    reactionsEnabled: Boolean(
      pick('reactionsEnabled', emotes.enabled, schedule.reactionsEnabled) ?? EVENT_OPTION_DEFAULTS.reactionsEnabled,
    ),
    joinEmoji: String(pick('joinEmoji', emotes.join) ?? EVENT_OPTION_DEFAULTS.joinEmoji).slice(0, 32),
    leaveEmoji: String(pick('leaveEmoji', emotes.leave) ?? EVENT_OPTION_DEFAULTS.leaveEmoji).slice(0, 32),
    repeatMinutes: Math.trunc(
      clamp(
        pick('repeatMinutes', triggers.repeatMinutes, schedule.repeatMinutes) ?? EVENT_OPTION_DEFAULTS.repeatMinutes,
        0,
        10080,
        EVENT_OPTION_DEFAULTS.repeatMinutes,
      ),
    ),
    minPlayers: Math.trunc(
      clamp(
        pick('minPlayers', triggers.minPlayers, schedule.minPlayers) ?? EVENT_OPTION_DEFAULTS.minPlayers,
        0,
        100,
        EVENT_OPTION_DEFAULTS.minPlayers,
      ),
    ),
    maxPlayers: Math.trunc(
      clamp(
        pick('maxPlayers', triggers.maxPlayers, schedule.maxPlayers) ?? EVENT_OPTION_DEFAULTS.maxPlayers,
        0,
        100,
        EVENT_OPTION_DEFAULTS.maxPlayers,
      ),
    ),
    playerCooldownMinutes: Math.trunc(
      clamp(
        pick('playerCooldownMinutes', triggers.playerCooldownMinutes) ?? EVENT_OPTION_DEFAULTS.playerCooldownMinutes,
        0,
        10080,
        EVENT_OPTION_DEFAULTS.playerCooldownMinutes,
      ),
    ),
    lastAutoRunAt: Number(source.lastAutoRunAt) || 0,
    joinWindowMinutes: Math.trunc(
      clamp(pick('joinWindowMinutes') ?? EVENT_OPTION_DEFAULTS.joinWindowMinutes, 0, 120, 0),
    ),
  };

  if (type === 'node_pyramid') {
    result.layers = Math.trunc(clamp(source.layers, 1, 5, 3));
    result.spacing = clamp(source.spacing, 1, 12, 4);
    result.shortnames = Array.isArray(source.shortnames)
      ? source.shortnames.filter((name) => EVENT_ENTITIES.loot.includes(name) && name.endsWith('-ore'))
      : [...EVENT_TYPE_DEFAULTS.node_pyramid.shortnames];
    if (result.shortnames.length === 0) result.shortnames = [...EVENT_TYPE_DEFAULTS.node_pyramid.shortnames];
  }

  if (type === 'node_houses') {
    result.houses = (Array.isArray(source.houses) ? source.houses : []).map(normalizePoint).filter(Boolean).slice(0, 20);
    result.oreRatio = normalizeOreRatio(source.oreRatio);
    result.nodeCount = Math.trunc(clamp(source.nodeCount, 1, 30, 6));
    result.spacing = clamp(source.spacing, 1, 20, 2);
    result.openRfFrequency = Math.trunc(clamp(source.openRfFrequency ?? source.rfOpenFrequency, 0, 9999, 0));
    result.closeRfFrequency = Math.trunc(clamp(source.closeRfFrequency ?? source.rfCloseFrequency, 0, 9999, 0));
    result.warningMinutes = Math.trunc(clamp(source.warningMinutes, 0, 120, 1));
  }

  if (type === 'gun_game') {
    result.gunLadder = normalizeGunLadder(source.gunLadder ?? source.weapons);
    result.openRfFrequency = Math.trunc(clamp(source.openRfFrequency ?? source.rfOpenFrequency, 0, 9999, 0));
    result.closeRfFrequency = Math.trunc(clamp(source.closeRfFrequency ?? source.rfCloseFrequency, 0, 9999, 0));
    result.clearCommand = String(source.clearCommand || 'inventory.clear "{user}"').slice(0, 160);
    result.giveCommand = String(source.giveCommand || 'inventory.giveto "{user}" "{shortname}" {quantity}').slice(0, 200);
    result.giveAmmoCommand = String(source.giveAmmoCommand || 'inventory.giveto "{user}" "{shortname}" {quantity}').slice(0, 200);
    result.advanceMessage = String(source.advanceMessage || EVENT_TYPE_DEFAULTS.gun_game.advanceMessage).slice(0, 220);
    result.winnerMessage = String(source.winnerMessage || EVENT_TYPE_DEFAULTS.gun_game.winnerMessage).slice(0, 220);
  }

  if (type === 'docked_cargo') {
    result.warningMinutes = Math.trunc(clamp(source.warningMinutes, 0, 120, 5));
    result.cargoShortname =
      String(source.cargoShortname || 'cargoshipdynamic2').trim() === 'cargoshiptest' ? 'cargoshiptest' : 'cargoshipdynamic2';
  }

  if (type === 'alpha_pack') {
    result.crateShortname = ['codelockedhackablecrate', 'supply_drop'].includes(source.crateShortname)
      ? source.crateShortname
      : 'codelockedhackablecrate';
    result.bears = Math.trunc(clamp(source.bears, 0, 20, 2));
    result.wolves = Math.trunc(clamp(source.wolves, 0, 20, 2));
    result.spawnRadius = clamp(source.spawnRadius, 2, 80, 8);
  }

  if (type === 'shark_infestation') {
    result.crateShortname = ['codelockedhackablecrate', 'supply_drop'].includes(source.crateShortname)
      ? source.crateShortname
      : 'codelockedhackablecrate';
    result.sharks = Math.trunc(clamp(source.sharks, 1, 40, 8));
    result.spawnRadius = clamp(source.spawnRadius, 3, 100, 12);
  }

  if (type === 'boss_madness') {
    result.bossCount = Math.trunc(clamp(source.bossCount, 1, 5, 2));
    result.bossType = ['bradleyapc', 'patrolhelicopter', 'mixed'].includes(source.bossType) ? source.bossType : 'bradleyapc';
    result.includeHelicopter = Boolean(source.includeHelicopter);
    result.spawnRadius = clamp(source.spawnRadius, 2, 100, 12);
    result.bossRewardPerKill = Math.trunc(clamp(source.bossRewardPerKill, 0, 100_000_000, 250));
  }

  if (type === 'most_wanted') {
    result.broadcastMinutes = Math.trunc(clamp(source.broadcastMinutes, 1, 60, 2));
    result.kitName = String(source.kitName ?? '').slice(0, 60);
    result.items = normalizeMostWantedItems(source.items);
    result.giveCommand = String(source.giveCommand || 'inventory.giveto "{user}" "{shortname}" {quantity}').slice(0, 200);
    result.broadcastMessage = String(source.broadcastMessage || EVENT_TYPE_DEFAULTS.most_wanted.broadcastMessage).slice(0, 220);
    result.survivorMessage = String(source.survivorMessage || EVENT_TYPE_DEFAULTS.most_wanted.survivorMessage).slice(0, 220);
  }

  if (type === 'fallout_nuke') {
    result.warningMinutes = Math.trunc(clamp(source.warningMinutes, 0, 120, 2));
    result.supplyDrops = Math.trunc(clamp(source.supplyDrops, 0, 10, 1));
    result.crateShortname = ['codelockedhackablecrate', 'supply_drop'].includes(source.crateShortname)
      ? source.crateShortname
      : 'codelockedhackablecrate';
    result.alertMessage = String(source.alertMessage || EVENT_TYPE_DEFAULTS.fallout_nuke.alertMessage).slice(0, 220);
    result.impactMessage = String(source.impactMessage || EVENT_TYPE_DEFAULTS.fallout_nuke.impactMessage).slice(0, 220);
  }

  // Store one canonical flat shape so nested aliases cannot override later edits.
  delete result.messages;
  delete result.triggers;
  delete result.schedule;
  delete result.emotes;
  return result;
}
