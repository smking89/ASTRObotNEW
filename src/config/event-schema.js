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
  'motorbike',
  'motorbike_sidecar',
  'pedalbike',
  'pedaltrike',
  'kayak',
  'hotairballoon',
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
    'motorbike',
    'motorbike_sidecar',
    'pedalbike',
    'pedaltrike',
    'kayak',
    'hotairballoon',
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

export const DEFAULT_MODIFIER_PRESETS = Object.freeze({
  scrap_rush: Object.freeze([
    Object.freeze({ item: 'scrap', modifier: 'loot', scale: 2 }),
  ]),
  hqm_fever: Object.freeze([
    Object.freeze({ item: 'metal.refined', modifier: 'gather', scale: 2 }),
  ]),
  furnace_frenzy: Object.freeze([
    Object.freeze({ item: 'metal.refined', modifier: 'cookamount', scale: 2 }),
    Object.freeze({ item: 'sulfur.ore', modifier: 'cookamount', scale: 2 }),
  ]),
  custom: Object.freeze([]),
  none: Object.freeze([]),
});

export const ALLOWED_MODIFIER_TYPES = Object.freeze([
  'collection',
  'cookamount',
  'cookspeed',
  'craftspeed',
  'crafttime',
  'gather',
  'loot',
  'tool',
  'workbenchlevel',
]);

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
  quickChatJoin: 'Good Job',
  quickChatLeave: 'Nice',
  globalChatJoin: true,
  reactionsEnabled: true,
  joinEmoji: '✅',
  leaveEmoji: '❌',
  intervalMinutes: 0,
  minServerPlayers: 0,
  triggerMode: 'AND',
  surgeCooldownMinutes: 15,
  allowConcurrent: false,
  requiresLobby: false,
  lobbyDurationSeconds: 120,
  minParticipants: 2,
  maxParticipants: 0,
  cancelRetryMinutes: 15,
  lastRunCooldownMinutes: 0,
  lastRunWasCancelled: false,
  // Legacy aliases kept in sync by normalizeEventOptions().
  repeatMinutes: 0,
  minPlayers: 0,
  maxPlayers: 0,
  playerCooldownMinutes: 60,
  lastAutoRunAt: 0,
  joinWindowMinutes: 0,
  lobbyOpenMessage: '{event} lobby is open! Join with Quick Chat: {joinTrigger} or Discord. {count}/{max} joined — min {min} needed. {seconds}s left.',
  lobbyCancelMessage: '{event} cancelled — not enough players joined ({count}/{min}).',
  lobbyStartedMessage: '{event} lobby is full — starting now!',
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
  shrinking_ring: Object.freeze({
    minRadius: 5,
    shrinkStep: 1,
    shrinkIntervalMinutes: 2,
    radiationDamage: 10,
    warningMinutes: 1,
  }),
  timed_modifiers: Object.freeze({
    modifierPreset: 'scrap_rush',
    customModifiers: [],
    warningMinutes: 1,
  }),
  hot_zone: Object.freeze({
    rotateMinutes: 5,
    rewardPerKill: 100,
    hotZones: [],
  }),
  treasure_hunt: Object.freeze({
    crateShortname: 'codelockedhackablecrate',
    hintMinutes: 1,
    riddle: 'Look where the old roads bend and the grid meets the sea.',
    riddleMessage: 'Treasure Hunt: {riddle} Grid {grid}. Claim the treasure in /events within {radius} m!',
    treasurePoints: [],
  }),
  vehicle_rally: Object.freeze({
    vehicleShortname: 'minicopter.entity',
    checkpoints: [],
  }),
  wipe_eve: Object.freeze({
    timetable: '10:event_airdrop,5:event_cargoheli,1:event_cargoship',
    warningMinutes: 5,
    modifierPreset: 'none',
    customModifiers: [],
    followWipeSchedule: false,
    alertMessage: 'WIPE EVE: {event} in {minutes} minute(s).',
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
        quickChatJoin: { type: 'string', default: 'Good Job' },
        quickChatLeave: { type: 'string', default: 'Nice' },
        globalChatJoin: { type: 'boolean', default: true },
        reactionsEnabled: { type: 'boolean', default: true },
        joinEmoji: { type: 'string', default: '✅' },
        leaveEmoji: { type: 'string', default: '❌' },
        intervalMinutes: { type: 'integer', minimum: 0, maximum: 10080 },
        interval_minutes: { type: 'integer', minimum: 0, maximum: 10080 },
        minServerPlayers: { type: 'integer', minimum: 0, maximum: 100 },
        min_server_players: { type: 'integer', minimum: 0, maximum: 100 },
        triggerMode: { enum: ['AND', 'OR'] },
        trigger_mode: { enum: ['AND', 'OR'] },
        surgeCooldownMinutes: { type: 'integer', minimum: 0, maximum: 10080 },
        allowConcurrent: { type: 'boolean' },
        allow_concurrent: { type: 'boolean' },
        requiresLobby: { type: 'boolean' },
        requires_lobby: { type: 'boolean' },
        lobbyDurationSeconds: { type: 'integer', minimum: 5, maximum: 3600 },
        lobby_duration_seconds: { type: 'integer', minimum: 5, maximum: 3600 },
        minParticipants: { type: 'integer', minimum: 1, maximum: 100 },
        min_participants: { type: 'integer', minimum: 1, maximum: 100 },
        maxParticipants: { type: 'integer', minimum: 0, maximum: 100 },
        max_participants: { type: 'integer', minimum: 0, maximum: 100 },
        cancelRetryMinutes: { type: 'integer', minimum: 0, maximum: 10080 },
        cancel_retry_minutes: { type: 'integer', minimum: 0, maximum: 10080 },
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
        minRadius: { type: 'number', minimum: 2, maximum: 50 },
        shrinkStep: { type: 'number', minimum: 0.5, maximum: 20 },
        shrinkIntervalMinutes: { type: 'integer', minimum: 1, maximum: 60 },
        radiationDamage: { type: 'number', minimum: 0, maximum: 100 },
        modifierPreset: { enum: ['scrap_rush', 'hqm_fever', 'furnace_frenzy', 'custom', 'none'] },
        customModifiers: { type: 'array', items: { type: 'string' } },
        rotateMinutes: { type: 'integer', minimum: 1, maximum: 60 },
        rewardPerKill: { type: 'integer', minimum: 0 },
        hotZones: { type: 'array', maxItems: 20, items: { $ref: '#/$defs/point' } },
        hintMinutes: { type: 'integer', minimum: 0, maximum: 60 },
        riddle: { type: 'string' },
        riddleMessage: { type: 'string' },
        treasurePoints: { type: 'array', maxItems: 20, items: { $ref: '#/$defs/point' } },
        vehicleShortname: { type: 'string' },
        checkpoints: { type: 'array', maxItems: 20, items: { $ref: '#/$defs/point' } },
        timetable: { type: 'string' },
        followWipeSchedule: { type: 'boolean' },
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

export function normalizeModifierList(raw) {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[;\n]+/) : [];
  const result = [];
  for (const entry of list.slice(0, 30)) {
    if (typeof entry === 'string') {
      const [item, modifier, scale] = entry.split(/[:|]/).map((part) => part.trim());
      const type = String(modifier ?? '').toLowerCase();
      if (!item || !ALLOWED_MODIFIER_TYPES.includes(type)) continue;
      result.push({
        item: item.slice(0, 80),
        modifier: type,
        scale: Math.max(0.1, Math.min(10, Number(scale) || 1)),
      });
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    const item = String(entry.item ?? entry.shortname ?? '').trim();
    const type = String(entry.modifier ?? entry.type ?? '').toLowerCase();
    if (!item || !ALLOWED_MODIFIER_TYPES.includes(type)) continue;
    result.push({
      item: item.slice(0, 80),
      modifier: type,
      scale: Math.max(0.1, Math.min(10, Number(entry.scale ?? entry.value) || 1)),
    });
  }
  return result;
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

const CANONICAL_OPTION_KEYS = new Set([
  'joinMessage',
  'leaveMessage',
  'startMessage',
  'endMessage',
  'discordJoinMessage',
  'discordLeaveMessage',
  'quickChatJoin',
  'quickChatLeave',
  'globalChatJoin',
  'reactionsEnabled',
  'joinEmoji',
  'leaveEmoji',
  'intervalMinutes',
  'minServerPlayers',
  'triggerMode',
  'surgeCooldownMinutes',
  'allowConcurrent',
  'requiresLobby',
  'lobbyDurationSeconds',
  'minParticipants',
  'maxParticipants',
  'cancelRetryMinutes',
  'lastRunCooldownMinutes',
  'lastRunWasCancelled',
  'lastAutoRunAt',
  'playerCooldownMinutes',
  'joinWindowMinutes',
  'lobbyOpenMessage',
  'lobbyCancelMessage',
  'lobbyStartedMessage',
  'openRfFrequency',
  'closeRfFrequency',
  'warningMinutes',
  'layers',
  'spacing',
  'shortnames',
  'houses',
  'oreRatio',
  'nodeCount',
  'gunLadder',
  'clearCommand',
  'giveCommand',
  'giveAmmoCommand',
  'advanceMessage',
  'winnerMessage',
  'cargoShortname',
  'crateShortname',
  'bears',
  'wolves',
  'spawnRadius',
  'sharks',
  'bossCount',
  'bossType',
  'includeHelicopter',
  'bossRewardPerKill',
  'broadcastMinutes',
  'kitName',
  'items',
  'broadcastMessage',
  'survivorMessage',
  'supplyDrops',
  'alertMessage',
  'impactMessage',
  'minRadius',
  'shrinkStep',
  'shrinkIntervalMinutes',
  'radiationDamage',
  'modifierPreset',
  'customModifiers',
  'modifiers',
  'rotateMinutes',
  'rewardPerKill',
  'hotZones',
  'hintMinutes',
  'riddle',
  'riddleMessage',
  'treasurePoints',
  'vehicleShortname',
  'checkpoints',
  'timetable',
  'followWipeSchedule',
]);

const OPTION_ALIASES = Object.freeze({
  repeatMinutes: 'intervalMinutes',
  repeat_minutes: 'intervalMinutes',
  interval_minutes: 'intervalMinutes',
  minPlayers: 'minServerPlayers',
  min_players: 'minServerPlayers',
  min_server_players: 'minServerPlayers',
  maxPlayers: 'maxParticipants',
  max_players: 'maxParticipants',
  max_participants: 'maxParticipants',
  trigger_mode: 'triggerMode',
  surge_cooldown_minutes: 'surgeCooldownMinutes',
  allow_concurrent: 'allowConcurrent',
  requires_lobby: 'requiresLobby',
  lobby_duration_seconds: 'lobbyDurationSeconds',
  min_participants: 'minParticipants',
  cancel_retry_minutes: 'cancelRetryMinutes',
  player_cooldown_minutes: 'playerCooldownMinutes',
  last_run_cooldown_minutes: 'lastRunCooldownMinutes',
  last_run_was_cancelled: 'lastRunWasCancelled',
  last_auto_run_at: 'lastAutoRunAt',
  join_window_minutes: 'joinWindowMinutes',
  join_message: 'joinMessage',
  leave_message: 'leaveMessage',
  start_message: 'startMessage',
  end_message: 'endMessage',
  discord_join_message: 'discordJoinMessage',
  discord_leave_message: 'discordLeaveMessage',
  quick_chat_join: 'quickChatJoin',
  quick_chat_leave: 'quickChatLeave',
  global_chat_join: 'globalChatJoin',
  reactions_enabled: 'reactionsEnabled',
  join_emoji: 'joinEmoji',
  leave_emoji: 'leaveEmoji',
  lobby_open_message: 'lobbyOpenMessage',
  lobby_cancel_message: 'lobbyCancelMessage',
  lobby_started_message: 'lobbyStartedMessage',
  open_rf_frequency: 'openRfFrequency',
  rf_open_frequency: 'openRfFrequency',
  rfOpenFrequency: 'openRfFrequency',
  close_rf_frequency: 'closeRfFrequency',
  rf_close_frequency: 'closeRfFrequency',
  rfCloseFrequency: 'closeRfFrequency',
  warning_minutes: 'warningMinutes',
  ore_ratio: 'oreRatio',
  node_count: 'nodeCount',
  gun_ladder: 'gunLadder',
  weapons: 'gunLadder',
  clear_command: 'clearCommand',
  give_command: 'giveCommand',
  give_ammo_command: 'giveAmmoCommand',
  advance_message: 'advanceMessage',
  winner_message: 'winnerMessage',
  cargo_shortname: 'cargoShortname',
  crate_shortname: 'crateShortname',
  spawn_radius: 'spawnRadius',
  boss_count: 'bossCount',
  boss_type: 'bossType',
  include_helicopter: 'includeHelicopter',
  boss_reward_per_kill: 'bossRewardPerKill',
  broadcast_minutes: 'broadcastMinutes',
  kit_name: 'kitName',
  broadcast_message: 'broadcastMessage',
  survivor_message: 'survivorMessage',
  supply_drops: 'supplyDrops',
  alert_message: 'alertMessage',
  impact_message: 'impactMessage',
  min_radius: 'minRadius',
  shrink_step: 'shrinkStep',
  shrink_interval_minutes: 'shrinkIntervalMinutes',
  radiation_damage: 'radiationDamage',
  modifier_preset: 'modifierPreset',
  custom_modifiers: 'customModifiers',
  rotate_minutes: 'rotateMinutes',
  reward_per_kill: 'rewardPerKill',
  hot_zones: 'hotZones',
  hint_minutes: 'hintMinutes',
  riddle_message: 'riddleMessage',
  treasure_points: 'treasurePoints',
  vehicle_shortname: 'vehicleShortname',
  follow_wipe_schedule: 'followWipeSchedule',
});

const NESTED_GROUP_ALIASES = Object.freeze({
  messages: {
    join: 'joinMessage',
    joinGame: 'joinMessage',
    join_game: 'joinMessage',
    leave: 'leaveMessage',
    leaveGame: 'leaveMessage',
    leave_game: 'leaveMessage',
    start: 'startMessage',
    end: 'endMessage',
    discordJoin: 'discordJoinMessage',
    discord_join: 'discordJoinMessage',
    discordLeave: 'discordLeaveMessage',
    discord_leave: 'discordLeaveMessage',
  },
  triggers: {
    quickChatJoin: 'quickChatJoin',
    quick_chat_join: 'quickChatJoin',
    quickChatLeave: 'quickChatLeave',
    quick_chat_leave: 'quickChatLeave',
    globalChat: 'globalChatJoin',
    global_chat: 'globalChatJoin',
    globalChatJoin: 'globalChatJoin',
    global_chat_join: 'globalChatJoin',
    intervalMinutes: 'intervalMinutes',
    interval_minutes: 'intervalMinutes',
    repeatMinutes: 'intervalMinutes',
    repeat_minutes: 'intervalMinutes',
    minPlayers: 'minServerPlayers',
    min_players: 'minServerPlayers',
    minServerPlayers: 'minServerPlayers',
    min_server_players: 'minServerPlayers',
    maxPlayers: 'maxParticipants',
    max_players: 'maxParticipants',
    maxParticipants: 'maxParticipants',
    max_participants: 'maxParticipants',
    triggerMode: 'triggerMode',
    trigger_mode: 'triggerMode',
    surgeCooldownMinutes: 'surgeCooldownMinutes',
    surge_cooldown_minutes: 'surgeCooldownMinutes',
    allowConcurrent: 'allowConcurrent',
    allow_concurrent: 'allowConcurrent',
    playerCooldownMinutes: 'playerCooldownMinutes',
    player_cooldown_minutes: 'playerCooldownMinutes',
    requiresLobby: 'requiresLobby',
    requires_lobby: 'requiresLobby',
    lobbyDurationSeconds: 'lobbyDurationSeconds',
    lobby_duration_seconds: 'lobbyDurationSeconds',
    minParticipants: 'minParticipants',
    min_participants: 'minParticipants',
    cancelRetryMinutes: 'cancelRetryMinutes',
    cancel_retry_minutes: 'cancelRetryMinutes',
  },
  schedule: {
    reactionsEnabled: 'reactionsEnabled',
    reactions_enabled: 'reactionsEnabled',
    intervalMinutes: 'intervalMinutes',
    interval_minutes: 'intervalMinutes',
    repeatMinutes: 'intervalMinutes',
    repeat_minutes: 'intervalMinutes',
    minPlayers: 'minServerPlayers',
    min_players: 'minServerPlayers',
    minServerPlayers: 'minServerPlayers',
    min_server_players: 'minServerPlayers',
    maxPlayers: 'maxParticipants',
    max_players: 'maxParticipants',
    maxParticipants: 'maxParticipants',
    max_participants: 'maxParticipants',
    triggerMode: 'triggerMode',
    trigger_mode: 'triggerMode',
    surgeCooldownMinutes: 'surgeCooldownMinutes',
    surge_cooldown_minutes: 'surgeCooldownMinutes',
    allowConcurrent: 'allowConcurrent',
    allow_concurrent: 'allowConcurrent',
  },
  emotes: {
    enabled: 'reactionsEnabled',
    reactionsEnabled: 'reactionsEnabled',
    join: 'joinEmoji',
    joinEmoji: 'joinEmoji',
    leave: 'leaveEmoji',
    leaveEmoji: 'leaveEmoji',
  },
});

/**
 * Turns nested YAML/JSON aliases and snake_case keys into the canonical flat
 * option shape. Priority: explicit camelCase > snake_case/legacy alias >
 * nested group alias > other fields. Only explicitly given fields are returned,
 * so a nested edit never erases unrelated saved settings.
 */
export function canonicalizeEventOptionInput(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result = {};
  const set = (key, value) => {
    if (value !== undefined && value !== null) result[key] = value;
  };
  for (const [key, value] of Object.entries(raw)) {
    if (key in NESTED_GROUP_ALIASES) continue;
    if (Object.prototype.hasOwnProperty.call(OPTION_ALIASES, key)) continue;
    set(key, value);
  }
  for (const [groupKey, mapping] of Object.entries(NESTED_GROUP_ALIASES)) {
    const group = raw[groupKey];
    if (!group || typeof group !== 'object' || Array.isArray(group)) continue;
    for (const [key, value] of Object.entries(group)) {
      const mapped = mapping[key];
      if (mapped) set(mapped, value);
    }
  }
  for (const [key, value] of Object.entries(raw)) {
    if (key in NESTED_GROUP_ALIASES) continue;
    const mapped = OPTION_ALIASES[key];
    if (mapped) set(mapped, value);
  }
  for (const key of CANONICAL_OPTION_KEYS) {
    if (Object.prototype.hasOwnProperty.call(raw, key)) set(key, raw[key]);
  }
  return result;
}

export function normalizeEventOptions(type, raw, previous = {}) {
  const input = canonicalizeEventOptionInput(raw);
  const prev = canonicalizeEventOptionInput(previous);
  const base = { ...EVENT_TYPE_DEFAULTS[type] ?? {} };
  const source = { ...prev, ...base, ...input };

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
    intervalMinutes: Math.trunc(
      clamp(
        pick(
          'intervalMinutes',
          input.interval_minutes,
          triggers.intervalMinutes,
          triggers.interval_minutes,
          schedule.intervalMinutes,
          schedule.interval_minutes,
          input.repeatMinutes,
          triggers.repeatMinutes,
          schedule.repeatMinutes,
          source.intervalMinutes,
          source.interval_minutes,
          source.repeatMinutes,
        ) ?? EVENT_OPTION_DEFAULTS.intervalMinutes,
        0,
        10080,
        EVENT_OPTION_DEFAULTS.intervalMinutes,
      ),
    ),
    minServerPlayers: Math.trunc(
      clamp(
        pick(
          'minServerPlayers',
          input.min_server_players,
          triggers.minServerPlayers,
          triggers.min_server_players,
          schedule.minServerPlayers,
          schedule.min_server_players,
          input.minPlayers,
          triggers.minPlayers,
          schedule.minPlayers,
          source.minServerPlayers,
          source.min_server_players,
          source.minPlayers,
        ) ?? EVENT_OPTION_DEFAULTS.minServerPlayers,
        0,
        100,
        EVENT_OPTION_DEFAULTS.minServerPlayers,
      ),
    ),
    triggerMode:
      String(
        pick(
          'triggerMode',
          input.trigger_mode,
          triggers.triggerMode,
          triggers.trigger_mode,
          schedule.triggerMode,
          schedule.trigger_mode,
          source.triggerMode,
          source.trigger_mode,
        ) ?? EVENT_OPTION_DEFAULTS.triggerMode,
      ).toUpperCase() === 'OR'
        ? 'OR'
        : 'AND',
    surgeCooldownMinutes: Math.trunc(
      clamp(
        pick('surgeCooldownMinutes', input.surge_cooldown_minutes, triggers.surgeCooldownMinutes, triggers.surge_cooldown_minutes, source.surgeCooldownMinutes, source.surge_cooldown_minutes) ?? EVENT_OPTION_DEFAULTS.surgeCooldownMinutes,
        0,
        10080,
        EVENT_OPTION_DEFAULTS.surgeCooldownMinutes,
      ),
    ),
    allowConcurrent: Boolean(
      pick('allowConcurrent', input.allow_concurrent, triggers.allowConcurrent, triggers.allow_concurrent, source.allowConcurrent, source.allow_concurrent) ?? EVENT_OPTION_DEFAULTS.allowConcurrent,
    ),
    requiresLobby: Boolean(
      pick(
        'requiresLobby',
        input.requires_lobby,
        triggers.requiresLobby,
        triggers.requires_lobby,
        source.requiresLobby,
        source.requires_lobby,
      ) ?? (type === 'gun_game' || type === 'bridge_building'),
    ),
    lobbyDurationSeconds: Math.trunc(
      clamp(
        pick('lobbyDurationSeconds', input.lobby_duration_seconds, triggers.lobbyDurationSeconds, triggers.lobby_duration_seconds, source.lobbyDurationSeconds, source.lobby_duration_seconds) ?? EVENT_OPTION_DEFAULTS.lobbyDurationSeconds,
        5,
        3600,
        EVENT_OPTION_DEFAULTS.lobbyDurationSeconds,
      ),
    ),
    minParticipants: Math.trunc(
      clamp(
        pick('minParticipants', input.min_participants, triggers.minParticipants, triggers.min_participants, source.minParticipants, source.min_participants) ?? EVENT_OPTION_DEFAULTS.minParticipants,
        1,
        100,
        EVENT_OPTION_DEFAULTS.minParticipants,
      ),
    ),
    maxParticipants: Math.trunc(
      clamp(
        pick(
          'maxParticipants',
          input.max_participants,
          triggers.maxParticipants,
          triggers.max_participants,
          schedule.maxParticipants,
          schedule.max_participants,
          input.maxPlayers,
          triggers.maxPlayers,
          schedule.maxPlayers,
          source.maxParticipants,
          source.max_participants,
          source.maxPlayers,
        ) ?? EVENT_OPTION_DEFAULTS.maxParticipants,
        0,
        100,
        EVENT_OPTION_DEFAULTS.maxParticipants,
      ),
    ),
    cancelRetryMinutes: Math.trunc(
      clamp(
        pick('cancelRetryMinutes', input.cancel_retry_minutes, triggers.cancelRetryMinutes, triggers.cancel_retry_minutes, source.cancelRetryMinutes, source.cancel_retry_minutes) ?? EVENT_OPTION_DEFAULTS.cancelRetryMinutes,
        0,
        10080,
        EVENT_OPTION_DEFAULTS.cancelRetryMinutes,
      ),
    ),
    lastRunCooldownMinutes: Math.trunc(
      clamp(
        pick('lastRunCooldownMinutes', source.lastRunCooldownMinutes) ?? EVENT_OPTION_DEFAULTS.lastRunCooldownMinutes,
        0,
        10080,
        EVENT_OPTION_DEFAULTS.lastRunCooldownMinutes,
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
    lastRunWasCancelled: Boolean(source.lastRunWasCancelled),
    lastAutoRunAt: Number(source.lastAutoRunAt) || 0,
    joinWindowMinutes: Math.trunc(
      clamp(pick('joinWindowMinutes') ?? EVENT_OPTION_DEFAULTS.joinWindowMinutes, 0, 120, 0),
    ),
    lobbyOpenMessage: String(pick('lobbyOpenMessage', source.lobbyOpenMessage) ?? EVENT_OPTION_DEFAULTS.lobbyOpenMessage).slice(0, 220),
    lobbyCancelMessage: String(pick('lobbyCancelMessage', source.lobbyCancelMessage) ?? EVENT_OPTION_DEFAULTS.lobbyCancelMessage).slice(0, 400),
    lobbyStartedMessage: String(pick('lobbyStartedMessage', source.lobbyStartedMessage) ?? EVENT_OPTION_DEFAULTS.lobbyStartedMessage).slice(0, 220),
  };
  // Keep legacy option keys in sync for existing panels and tests.
  result.repeatMinutes = result.intervalMinutes;
  result.minPlayers = result.minServerPlayers;
  result.maxPlayers = result.maxParticipants;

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

  if (type === 'shrinking_ring') {
    result.minRadius = clamp(source.minRadius, 2, 50, 5);
    result.shrinkStep = clamp(source.shrinkStep, 0.5, 20, 1);
    result.shrinkIntervalMinutes = Math.trunc(clamp(source.shrinkIntervalMinutes, 1, 60, 2));
    result.radiationDamage = clamp(source.radiationDamage, 0, 100, 10);
    result.warningMinutes = Math.trunc(clamp(source.warningMinutes, 0, 120, 1));
  }

  if (type === 'timed_modifiers') {
    const preset = Object.prototype.hasOwnProperty.call(DEFAULT_MODIFIER_PRESETS, String(source.modifierPreset))
      ? String(source.modifierPreset)
      : 'scrap_rush';
    result.modifierPreset = preset;
    result.customModifiers = normalizeModifierList(source.customModifiers ?? source.modifiers);
    result.modifiers = preset === 'custom'
      ? result.customModifiers.map((entry) => ({ ...entry }))
      : (DEFAULT_MODIFIER_PRESETS[preset] ?? []).map((entry) => ({ ...entry }));
    result.warningMinutes = Math.trunc(clamp(source.warningMinutes, 0, 120, 1));
  }

  if (type === 'hot_zone') {
    result.rotateMinutes = Math.trunc(clamp(source.rotateMinutes, 1, 60, 5));
    result.rewardPerKill = Math.trunc(clamp(source.rewardPerKill, 0, 100_000_000, 100));
    result.hotZones = (Array.isArray(source.hotZones) ? source.hotZones : []).map(normalizePoint).filter(Boolean).slice(0, 20);
  }

  if (type === 'treasure_hunt') {
    result.crateShortname = ['codelockedhackablecrate', 'supply_drop'].includes(source.crateShortname)
      ? source.crateShortname
      : 'codelockedhackablecrate';
    result.hintMinutes = Math.trunc(clamp(source.hintMinutes, 0, 60, 1));
    result.riddle = String(source.riddle || EVENT_TYPE_DEFAULTS.treasure_hunt.riddle).slice(0, 200);
    result.riddleMessage = String(source.riddleMessage || EVENT_TYPE_DEFAULTS.treasure_hunt.riddleMessage).slice(0, 240);
    result.treasurePoints = (Array.isArray(source.treasurePoints) ? source.treasurePoints : [])
      .map(normalizePoint)
      .filter(Boolean)
      .slice(0, 20);
  }

  if (type === 'vehicle_rally') {
    const vehicles = ['minicopter.entity', 'scraptransporthelicopter', 'rhib', 'rowboat', 'motorbike', 'motorbike_sidecar', 'pedalbike', 'pedaltrike', 'kayak', 'hotairballoon'];
    result.vehicleShortname = vehicles.includes(source.vehicleShortname) ? source.vehicleShortname : 'minicopter.entity';
    result.checkpoints = (Array.isArray(source.checkpoints) ? source.checkpoints : [])
      .map(normalizePoint)
      .filter(Boolean)
      .slice(0, 20);
  }

  if (type === 'wipe_eve') {
    result.timetable = String(source.timetable || EVENT_TYPE_DEFAULTS.wipe_eve.timetable).slice(0, 300);
    result.warningMinutes = Math.trunc(clamp(source.warningMinutes, 0, 120, 5));
    result.followWipeSchedule = Boolean(source.followWipeSchedule);
    const preset = Object.prototype.hasOwnProperty.call(DEFAULT_MODIFIER_PRESETS, String(source.modifierPreset))
      ? String(source.modifierPreset)
      : 'none';
    result.modifierPreset = preset;
    result.customModifiers = normalizeModifierList(source.customModifiers ?? source.modifiers);
    result.modifiers = preset === 'none'
      ? []
      : preset === 'custom'
        ? result.customModifiers.map((entry) => ({ ...entry }))
        : (DEFAULT_MODIFIER_PRESETS[preset] ?? []).map((entry) => ({ ...entry }));
    result.alertMessage = String(source.alertMessage || EVENT_TYPE_DEFAULTS.wipe_eve.alertMessage).slice(0, 220);
  }

  // Store one canonical flat shape so nested aliases cannot override later edits.
  delete result.messages;
  delete result.triggers;
  delete result.schedule;
  delete result.emotes;
  return result;
}
