import { TextInputStyle } from 'discord.js';
import { DEFAULT_GUN_LADDER } from '../config/event-schema.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { parseIntStrict } from '../utils/parse.js';
import {
  addNodeHousePoint,
  clearEventPoint,
  clearNodeHouses,
  createEventZonesLive,
  eventDef,
  getCustomEventConfig,
  saveCustomEventConfig,
  saveEventPoint,
} from '../services/custom-event-service.js';
import { positionForUser } from '../services/player-pose.js';
import { customId, modal } from '../ui/components.js';

async function acknowledge(ctx) {
  if (typeof ctx.deferUpdate === 'function') await ctx.deferUpdate().catch(() => null);
}

function optionalInt(value, { min, max, label }) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  return parseIntStrict(raw, { min, max, label });
}

function optionalNumber(value, { min, max, label }) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const number = Number(raw);
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new ValidationError(`${label} must be a number from ${min} to ${max}.`);
  }
  return number;
}

function parseCustomModifiers(raw, current) {
  const text = String(raw ?? '').trim();
  if (!text) return current ?? [];
  const allowed = ['collection', 'cookamount', 'cookspeed', 'craftspeed', 'crafttime', 'gather', 'loot', 'tool', 'workbenchlevel'];
  const result = [];
  for (const token of text.split(/[;\n,]+/).map((value) => value.trim()).filter(Boolean)) {
    const [item, modifier, scale] = token.split(':').map((value) => value.trim());
    if (!item || !allowed.includes(String(modifier ?? '').toLowerCase())) {
      throw new ValidationError('Use modifiers like scrap:loot:2, metal.refined:gather:2.');
    }
    const value = Number(scale ?? 1);
    if (!Number.isFinite(value) || value < 0.1 || value > 10) {
      throw new ValidationError('Modifier scale must be from 0.1 to 10.');
    }
    result.push({ item: item.slice(0, 80), modifier: modifier.toLowerCase(), scale: value });
  }
  if (result.length === 0) throw new ValidationError('Add at least one modifier as item:type:scale.');
  return result.slice(0, 30);
}

function parseRatio(raw, current) {
  const text = String(raw ?? '').trim();
  if (!text) return current;
  const parts = text.split(/[,/:\s]+/).filter(Boolean).map(Number);
  if (parts.length !== 3 || parts.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new ValidationError('Ore ratio needs three numbers: stone,metal,sulfur.');
  }
  if (parts.every((value) => value === 0)) throw new ValidationError('Ore ratio needs at least one ore above 0.');
  return { stone: parts[0], metal: parts[1], sulfur: parts[2] };
}

function parseFreqPair(raw, current) {
  const text = String(raw ?? '').trim();
  if (!text) return current;
  const parts = text.split(/[,/:\s]+/).filter(Boolean).map(Number);
  if (parts.length !== 2 || parts.some((value) => !Number.isFinite(value) || value < 0 || value > 9999)) {
    throw new ValidationError('RF field needs two numbers 0-9999: open,close.');
  }
  return { open: Math.trunc(parts[0]), close: Math.trunc(parts[1]) };
}

function parseLadder(raw, current) {
  const text = String(raw ?? '').trim();
  if (!text) return current;
  const existing = new Map((current ?? []).map((entry) => [entry.weapon, entry]));
  const defaults = new Map(DEFAULT_GUN_LADDER.map((entry) => [entry.weapon, entry]));
  const weapons = text
    .split(/[,>]+/)
    .map((value) => value.trim())
    .filter(Boolean);
  if (weapons.length === 0) throw new ValidationError('Give at least one weapon shortname for the ladder.');
  return weapons.slice(0, 20).map((weapon) => existing.get(weapon) ?? defaults.get(weapon) ?? { weapon, ammo: null, ammoQuantity: 0, label: weapon });
}

function parseItems(raw, current) {
  const text = String(raw ?? '').trim();
  if (!text) return current;
  const items = [];
  for (const token of text.split(/[,;]+/).map((value) => value.trim()).filter(Boolean)) {
    const [shortname, qty] = token.split(':');
    if (!shortname?.trim()) continue;
    items.push({ shortname: shortname.trim(), quantity: Math.max(1, Math.trunc(Number(qty) || 1)) });
  }
  if (items.length === 0) throw new ValidationError('Give at least one item as shortname:quantity.');
  return items.slice(0, 20);
}

function selectField(id, label, options, current) {
  return {
    id,
    label,
    type: 'select',
    options: options.map(([value, name]) => ({ label: name, value })),
    value: current,
  };
}

function eventSettingsFields(def, config) {
  const options = config.options ?? {};
  if (def.id === 'node_pyramid') {
    return [
      { id: 'layers', label: 'Pyramid layers (1-5)', value: String(options.layers ?? 3), maxLength: 2 },
      { id: 'spacing', label: 'Node spacing in metres (1-12)', value: String(options.spacing ?? 4), maxLength: 2 },
      {
        id: 'shortnames',
        label: 'Ore shortnames (comma separated)',
        value: (options.shortnames ?? ['stone-ore', 'metal-ore', 'sulfur-ore']).join(','),
        maxLength: 120,
      },
    ];
  }
  if (def.id === 'node_houses') {
    const ratio = options.oreRatio ?? { stone: 50, metal: 30, sulfur: 20 };
    return [
      { id: 'nodecount', label: 'Nodes per house (1-30)', value: String(options.nodeCount ?? 6), maxLength: 2 },
      { id: 'spacing', label: 'Node spacing (1-20)', value: String(options.spacing ?? 2), maxLength: 2 },
      {
        id: 'ratio',
        label: 'Ore ratio stone,metal,sulfur',
        value: `${ratio.stone},${ratio.metal},${ratio.sulfur}`,
        maxLength: 30,
      },
      {
        id: 'rf',
        label: 'RF open,close (0 = off)',
        value: `${options.openRfFrequency ?? 0},${options.closeRfFrequency ?? 0}`,
        maxLength: 24,
      },
      { id: 'warning', label: 'Warning minutes (0 = none)', value: String(options.warningMinutes ?? 1), maxLength: 3 },
    ];
  }
  if (def.id === 'gun_game') {
    return [
      {
        id: 'ladder',
        label: 'Weapon ladder (shortnames, comma separated)',
        value: (options.gunLadder ?? []).map((tier) => tier.weapon).join(','),
        maxLength: 300,
      },
      { id: 'clear', label: 'Clear command', value: options.clearCommand ?? 'inventory.clear "{user}"', maxLength: 160 },
      {
        id: 'give',
        label: 'Give command ({user} {shortname} {quantity})',
        value: options.giveCommand ?? 'inventory.giveto "{user}" "{shortname}" {quantity}',
        maxLength: 200,
      },
      { id: 'rfopen', label: 'Open RF frequency (0 = off)', value: String(options.openRfFrequency ?? 0), maxLength: 4 },
      { id: 'rfclose', label: 'Close RF frequency (0 = off)', value: String(options.closeRfFrequency ?? 0), maxLength: 4 },
    ];
  }
  if (def.id === 'alpha_pack') {
    return [
      selectField(
        'crate',
        'Crate to spawn',
        [
          ['codelockedhackablecrate', 'Code Locked Hackable Crate'],
          ['supply_drop', 'Supply Drop'],
        ],
        options.crateShortname ?? 'codelockedhackablecrate',
      ),
      { id: 'bears', label: 'Bears (0-20)', value: String(options.bears ?? 2), maxLength: 2 },
      { id: 'wolves', label: 'Wolves (0-20)', value: String(options.wolves ?? 2), maxLength: 2 },
      { id: 'radius', label: 'Guard ring radius in metres', value: String(options.spawnRadius ?? 8), maxLength: 3 },
    ];
  }
  if (def.id === 'shark_infestation') {
    return [
      selectField(
        'crate',
        'Crate to spawn',
        [
          ['codelockedhackablecrate', 'Code Locked Hackable Crate'],
          ['supply_drop', 'Supply Drop'],
        ],
        options.crateShortname ?? 'codelockedhackablecrate',
      ),
      { id: 'sharks', label: 'Sharks (1-40)', value: String(options.sharks ?? 8), maxLength: 2 },
      { id: 'radius', label: 'Shark ring radius in metres', value: String(options.spawnRadius ?? 12), maxLength: 3 },
    ];
  }
  if (def.id === 'boss_madness') {
    return [
      selectField(
        'bosstype',
        'Boss type',
        [
          ['bradleyapc', 'Bradley APC'],
          ['patrolhelicopter', 'Patrol Helicopter'],
          ['mixed', 'Mixed (APC + Helicopter)'],
        ],
        options.bossType ?? 'bradleyapc',
      ),
      { id: 'bosses', label: 'Boss count (1-5)', value: String(options.bossCount ?? 2), maxLength: 2 },
      selectField('heli', 'Add a Patrol Helicopter too?', [['no', 'No'], ['yes', 'Yes']], options.includeHelicopter ? 'yes' : 'no'),
      { id: 'radius', label: 'Spawn radius in metres', value: String(options.spawnRadius ?? 12), maxLength: 3 },
      { id: 'reward', label: 'Coins per boss kill', value: String(options.bossRewardPerKill ?? 250), maxLength: 9 },
    ];
  }
  if (def.id === 'most_wanted') {
    return [
      { id: 'broadcast', label: 'Grid broadcast every X minutes', value: String(options.broadcastMinutes ?? 2), maxLength: 3 },
      { id: 'kitname', label: 'Server kit name (blank = item list)', value: options.kitName ?? '', maxLength: 60 },
      {
        id: 'items',
        label: 'Kit items shortname:qty, comma separated',
        value: (options.items ?? []).map((item) => `${item.shortname}:${item.quantity ?? 1}`).join(','),
        maxLength: 300,
      },
      {
        id: 'give',
        label: 'Give command ({user} {shortname} {quantity})',
        value: options.giveCommand ?? 'inventory.giveto "{user}" "{shortname}" {quantity}',
        maxLength: 200,
      },
    ];
  }
  if (def.id === 'docked_cargo') {
    return [
      selectField(
        'cargo',
        'Cargo ship shortname',
        [
          ['cargoshipdynamic2', 'Container ship (verified live)'],
          ['cargoshiptest', 'Cargo Ship Test'],
        ],
        options.cargoShortname ?? 'cargoshipdynamic2',
      ),
      { id: 'warning', label: 'Countdown warnings minutes', value: String(options.warningMinutes ?? 5), maxLength: 3 },
    ];
  }
  if (def.id === 'fallout_nuke') {
    return [
      selectField(
        'crate',
        'Crate to spawn',
        [
          ['codelockedhackablecrate', 'Code Locked Hackable Crate'],
          ['supply_drop', 'Supply Drop'],
        ],
        options.crateShortname ?? 'codelockedhackablecrate',
      ),
      { id: 'drops', label: 'Supply drops (0-10)', value: String(options.supplyDrops ?? 1), maxLength: 2 },
      { id: 'warning', label: 'Countdown warnings minutes', value: String(options.warningMinutes ?? 2), maxLength: 3 },
    ];
  }
  if (def.id === 'shrinking_ring') {
    return [
      { id: 'minradius', label: 'Final radius in metres (2-50)', value: String(options.minRadius ?? 5), maxLength: 4 },
      { id: 'shrinkstep', label: 'Shrink step in metres per tick', value: String(options.shrinkStep ?? 1), maxLength: 4 },
      { id: 'shrinkinterval', label: 'Shrink every X minutes', value: String(options.shrinkIntervalMinutes ?? 2), maxLength: 3 },
      { id: 'radiation', label: 'Radiation damage (0-100)', value: String(options.radiationDamage ?? 10), maxLength: 3 },
      { id: 'warning', label: 'Warning minutes before end', value: String(options.warningMinutes ?? 1), maxLength: 3 },
    ];
  }
  if (def.id === 'timed_modifiers' || def.id === 'wipe_eve') {
    const presets = def.id === 'timed_modifiers'
      ? [
          ['scrap_rush', 'Scrap Rush (scrap loot x2)'],
          ['hqm_fever', 'HQM Fever (HQM gather x2)'],
          ['furnace_frenzy', 'Furnace Frenzy (cook amount x2)'],
          ['custom', 'Custom modifier list'],
        ]
      : [
          ['none', 'No modifiers'],
          ['scrap_rush', 'Scrap Rush (scrap loot x2)'],
          ['hqm_fever', 'HQM Fever (HQM gather x2)'],
          ['furnace_frenzy', 'Furnace Frenzy (cook amount x2)'],
          ['custom', 'Custom modifier list'],
        ];
    const base = [
      selectField('preset', 'Modifier preset', presets, options.modifierPreset ?? (def.id === 'timed_modifiers' ? 'scrap_rush' : 'none')),
      {
        id: 'custommods',
        label: 'Custom modifiers item:type:scale, comma separated',
        value: (options.customModifiers ?? []).map((entry) => `${entry.item}:${entry.modifier}:${entry.scale}`).join(', '),
        maxLength: 300,
      },
    ];
    if (def.id === 'timed_modifiers') {
      return [
        ...base,
        { id: 'warning', label: 'Warning minutes before end', value: String(options.warningMinutes ?? 1), maxLength: 3 },
      ];
    }
    return [
      { id: 'timetable', label: 'Timetable minutes:event, comma separated', value: options.timetable ?? '', maxLength: 300 },
      ...base,
      { id: 'warning', label: 'Warning minutes before wipe', value: String(options.warningMinutes ?? 5), maxLength: 3 },
      selectField('followwipe', 'Follow the next saved wipe schedule time?', [['no', 'No'], ['yes', 'Yes']], options.followWipeSchedule ? 'yes' : 'no'),
    ];
  }
  if (def.id === 'hot_zone') {
    return [
      { id: 'rotate', label: 'Rotate zone every X minutes', value: String(options.rotateMinutes ?? 5), maxLength: 3 },
      { id: 'reward', label: 'Coins per hot zone kill', value: String(options.rewardPerKill ?? 100), maxLength: 9 },
      { id: 'alert', label: 'Kill message ({player} {prize} {score})', value: options.alertMessage ?? '{player} scored a Hot Zone kill for {prize}!', maxLength: 220 },
    ];
  }
  if (def.id === 'treasure_hunt') {
    return [
      selectField('crate', 'Crate to spawn', [['codelockedhackablecrate', 'Code Locked Hackable Crate'], ['supply_drop', 'Supply Drop']], options.crateShortname ?? 'codelockedhackablecrate'),
      { id: 'hint', label: 'Hint repeat every X minutes (0 = once)', value: String(options.hintMinutes ?? 1), maxLength: 3 },
      { id: 'riddle', label: 'Riddle text', value: options.riddle ?? '', maxLength: 200 },
      { id: 'riddlemessage', label: 'Hint message ({riddle} {grid} {radius})', value: options.riddleMessage ?? '', maxLength: 240 },
    ];
  }
  if (def.id === 'vehicle_rally') {
    return [
      selectField(
        'vehicle',
        'Vehicle to spawn per player',
        [
          ['minicopter.entity', 'Minicopter'],
          ['scraptransporthelicopter', 'Scrap Transport Helicopter'],
          ['motorbike', 'Motorbike'],
          ['motorbike_sidecar', 'Motorbike with Sidecar'],
          ['pedalbike', 'Pedal Bike'],
          ['rhib', 'RHIB'],
          ['rowboat', 'Rowboat'],
          ['kayak', 'Kayak'],
          ['hotairballoon', 'Hot Air Balloon'],
        ],
        options.vehicleShortname ?? 'minicopter.entity',
      ),
      { id: 'winner', label: 'Win message ({player} {event} {time})', value: options.winnerMessage ?? '{player} won {event} in {time}!', maxLength: 220 },
    ];
  }
  return [];
}

function saveEventSettings(ctx, def, config) {
  const options = {};
  if (def.id === 'node_pyramid') {
    const layers = optionalInt(ctx.option('layers'), { min: 1, max: 5, label: 'layers' });
    const spacing = optionalInt(ctx.option('spacing'), { min: 1, max: 12, label: 'spacing' });
    const rawNames = String(ctx.option('shortnames') ?? '').trim();
    const names = rawNames ? rawNames.split(/[,\s]+/).filter(Boolean) : (config.options.shortnames ?? []);
    const allowed = ['stone-ore', 'metal-ore', 'sulfur-ore'];
    if (names.some((name) => !allowed.includes(name))) {
      throw new ValidationError('Ore shortnames must be stone-ore, metal-ore or sulfur-ore.');
    }
    options.layers = layers ?? config.options.layers ?? 3;
    options.spacing = spacing ?? config.options.spacing ?? 4;
    options.shortnames = names.length ? names : allowed;
  } else if (def.id === 'node_houses') {
    const nodeCount = optionalInt(ctx.option('nodecount'), { min: 1, max: 30, label: 'nodes per house' });
    const spacing = optionalInt(ctx.option('spacing'), { min: 1, max: 20, label: 'spacing' });
    const ratio = parseRatio(ctx.option('ratio'), config.options.oreRatio);
    const rf = parseFreqPair(ctx.option('rf'), {
      open: config.options.openRfFrequency ?? 0,
      close: config.options.closeRfFrequency ?? 0,
    });
    const warning = optionalInt(ctx.option('warning'), { min: 0, max: 120, label: 'warning minutes' });
    options.nodeCount = nodeCount ?? config.options.nodeCount ?? 6;
    options.spacing = spacing ?? config.options.spacing ?? 2;
    options.oreRatio = ratio;
    options.openRfFrequency = rf.open;
    options.closeRfFrequency = rf.close;
    options.warningMinutes = warning ?? config.options.warningMinutes ?? 1;
  } else if (def.id === 'gun_game') {
    options.gunLadder = parseLadder(ctx.option('ladder'), config.options.gunLadder);
    options.clearCommand = String(ctx.option('clear') ?? '').trim() || config.options.clearCommand;
    options.giveCommand = String(ctx.option('give') ?? '').trim() || config.options.giveCommand;
    options.openRfFrequency = optionalInt(ctx.option('rfopen'), { min: 0, max: 9999, label: 'open RF' }) ?? 0;
    options.closeRfFrequency = optionalInt(ctx.option('rfclose'), { min: 0, max: 9999, label: 'close RF' }) ?? 0;
  } else if (def.id === 'alpha_pack') {
    options.crateShortname = String(ctx.option('crate') ?? config.options.crateShortname);
    options.bears = optionalInt(ctx.option('bears'), { min: 0, max: 20, label: 'bears' }) ?? 0;
    options.wolves = optionalInt(ctx.option('wolves'), { min: 0, max: 20, label: 'wolves' }) ?? 0;
    options.spawnRadius = optionalInt(ctx.option('radius'), { min: 2, max: 80, label: 'radius' }) ?? 8;
  } else if (def.id === 'shark_infestation') {
    options.crateShortname = String(ctx.option('crate') ?? config.options.crateShortname);
    options.sharks = optionalInt(ctx.option('sharks'), { min: 1, max: 40, label: 'sharks' }) ?? 8;
    options.spawnRadius = optionalInt(ctx.option('radius'), { min: 3, max: 100, label: 'radius' }) ?? 12;
  } else if (def.id === 'boss_madness') {
    options.bossType = String(ctx.option('bosstype') ?? config.options.bossType);
    options.bossCount = optionalInt(ctx.option('bosses'), { min: 1, max: 5, label: 'boss count' }) ?? 2;
    options.includeHelicopter = String(ctx.option('heli') ?? 'no') === 'yes';
    options.spawnRadius = optionalInt(ctx.option('radius'), { min: 2, max: 100, label: 'radius' }) ?? 12;
    options.bossRewardPerKill = optionalInt(ctx.option('reward'), { min: 0, max: 100_000_000, label: 'reward' }) ?? 0;
  } else if (def.id === 'most_wanted') {
    options.broadcastMinutes = optionalInt(ctx.option('broadcast'), { min: 1, max: 60, label: 'broadcast minutes' }) ?? 2;
    options.kitName = String(ctx.option('kitname') ?? '').trim();
    options.items = parseItems(ctx.option('items'), config.options.items);
    options.giveCommand = String(ctx.option('give') ?? '').trim() || config.options.giveCommand;
  } else if (def.id === 'docked_cargo') {
    options.cargoShortname =
      String(ctx.option('cargo') ?? config.options.cargoShortname) === 'cargoshiptest' ? 'cargoshiptest' : 'cargoshipdynamic2';
    options.warningMinutes = optionalInt(ctx.option('warning'), { min: 0, max: 120, label: 'warning minutes' }) ?? 5;
  } else if (def.id === 'fallout_nuke') {
    options.crateShortname = String(ctx.option('crate') ?? config.options.crateShortname);
    options.supplyDrops = optionalInt(ctx.option('drops'), { min: 0, max: 10, label: 'supply drops' }) ?? 0;
    options.warningMinutes = optionalInt(ctx.option('warning'), { min: 0, max: 120, label: 'warning minutes' }) ?? 2;
  } else if (def.id === 'shrinking_ring') {
    options.minRadius = optionalNumber(ctx.option('minradius'), { min: 2, max: 50, label: 'final radius' }) ?? config.options.minRadius ?? 5;
    options.shrinkStep = optionalNumber(ctx.option('shrinkstep'), { min: 0.5, max: 20, label: 'shrink step' }) ?? config.options.shrinkStep ?? 1;
    options.shrinkIntervalMinutes = optionalInt(ctx.option('shrinkinterval'), { min: 1, max: 60, label: 'shrink interval' }) ?? config.options.shrinkIntervalMinutes ?? 2;
    options.radiationDamage = optionalNumber(ctx.option('radiation'), { min: 0, max: 100, label: 'radiation damage' }) ?? config.options.radiationDamage ?? 10;
    options.warningMinutes = optionalInt(ctx.option('warning'), { min: 0, max: 120, label: 'warning minutes' }) ?? config.options.warningMinutes ?? 1;
  } else if (def.id === 'timed_modifiers' || def.id === 'wipe_eve') {
    options.modifierPreset = String(ctx.option('preset') ?? config.options.modifierPreset ?? 'none');
    const customRaw = String(ctx.option('custommods') ?? '').trim();
    if (customRaw) options.customModifiers = parseCustomModifiers(customRaw, config.options.customModifiers);
    options.warningMinutes = optionalInt(ctx.option('warning'), { min: 0, max: 120, label: 'warning minutes' }) ?? config.options.warningMinutes ?? 0;
    if (def.id === 'wipe_eve') {
      options.timetable = String(ctx.option('timetable') ?? config.options.timetable ?? '').trim() || config.options.timetable;
      options.followWipeSchedule = String(ctx.option('followwipe') ?? (config.options.followWipeSchedule ? 'yes' : 'no')) === 'yes';
    }
  } else if (def.id === 'hot_zone') {
    options.rotateMinutes = optionalInt(ctx.option('rotate'), { min: 1, max: 60, label: 'rotate minutes' }) ?? config.options.rotateMinutes ?? 5;
    options.rewardPerKill = optionalInt(ctx.option('reward'), { min: 0, max: 100_000_000, label: 'kill reward' }) ?? config.options.rewardPerKill ?? 100;
    options.alertMessage = String(ctx.option('alert') ?? '').trim() || config.options.alertMessage || '{player} scored a Hot Zone kill for {prize}!';
  } else if (def.id === 'treasure_hunt') {
    options.crateShortname = String(ctx.option('crate') ?? config.options.crateShortname);
    options.hintMinutes = optionalInt(ctx.option('hint'), { min: 0, max: 60, label: 'hint minutes' }) ?? config.options.hintMinutes ?? 1;
    options.riddle = String(ctx.option('riddle') ?? '').trim() || config.options.riddle;
    options.riddleMessage = String(ctx.option('riddlemessage') ?? '').trim() || config.options.riddleMessage;
  } else if (def.id === 'vehicle_rally') {
    options.vehicleShortname = String(ctx.option('vehicle') ?? config.options.vehicleShortname);
    options.winnerMessage = String(ctx.option('winner') ?? '').trim() || config.options.winnerMessage || '{player} won {event} in {time}!';
  }
  return options;
}

/** Admin configuration buttons for one custom event. */
export default {
  id: 'events-config',
  access: 'admin',
  async execute(ctx) {
    const [action, typeArg, pointArg] = ctx.args ?? [];
    const def = eventDef(typeArg);
    if (!def || def.booth) throw new ValidationError('Choose a custom event to configure.');

    if (action === 'toggle') {
      const current = getCustomEventConfig(ctx.guildId, def.id);
      saveCustomEventConfig(ctx.guildId, def.id, { enabled: !current.enabled });
      return ctx.panel('events-config', {
        event: def.id,
        notice: `**${def.label}** is now ${current.enabled ? 'off' : 'on'}.`,
      });
    }

    if (action === 'concurrent') {
      const current = getCustomEventConfig(ctx.guildId, def.id);
      const allowConcurrent = !current.options?.allowConcurrent;
      saveCustomEventConfig(ctx.guildId, def.id, { options: { allowConcurrent } });
      return ctx.panel('events-config', {
        event: def.id,
        notice: allowConcurrent
          ? `**${def.label}**: concurrent events are now **on**. It can run beside another non-major event with different Quick Chat triggers. Major events and open lobbies still block overlap.`
          : `**${def.label}**: concurrent events are now **off**. It needs the guild to itself while active.`,
      });
    }

    if (action === 'rules') {
      const config = getCustomEventConfig(ctx.guildId, def.id);
      if (!ctx.isModal) {
        const fields = [
          { id: 'prize', label: 'Coin prize (0 = none)', value: String(config.prize), required: true, maxLength: 12 },
          { id: 'duration', label: 'Event length in minutes (1-720)', value: String(config.durationMinutes), required: true, maxLength: 4 },
          { id: 'radius', label: 'Reach radius / zone radius in metres', value: String(config.radius), required: true, maxLength: 3 },
          {
            id: 'repeat',
            label: 'Repeat every X minutes (0 = manual)',
            value: String(config.options?.repeatMinutes ?? 0),
            required: true,
            maxLength: 5,
          },
          {
            id: 'minplayers',
            label: 'Start when X players online (0 = off)',
            value: String(config.options?.minPlayers ?? 0),
            required: true,
            maxLength: 3,
          },
        ];
        return ctx.modal(
          modal({
            id: customId('events-config', 'rules', def.id),
            title: `${def.label} rules`,
            fields: fields.map((field) => ({ ...field, style: TextInputStyle.Short })),
          }),
        );
      }

      const prize = parseIntStrict(ctx.option('prize') ?? '0', { min: 0, max: 100_000_000, label: 'prize' });
      const durationMinutes = parseIntStrict(ctx.option('duration') ?? String(config.durationMinutes), {
        min: 1,
        max: 720,
        label: 'event length',
      });
      const radius = parseIntStrict(ctx.option('radius') ?? String(config.radius), { min: 1, max: 100, label: 'reach radius' });
      const repeatMinutes = parseIntStrict(ctx.option('repeat') ?? String(config.options?.repeatMinutes ?? 0), {
        min: 0,
        max: 10080,
        label: 'repeat minutes',
      });
      const minPlayers = parseIntStrict(ctx.option('minplayers') ?? String(config.options?.minPlayers ?? 0), {
        min: 0,
        max: 100,
        label: 'minimum players online',
      });
      saveCustomEventConfig(ctx.guildId, def.id, {
        prize,
        durationMinutes,
        radius,
        options: { repeatMinutes, minPlayers },
      });
      return ctx.panel('events-config', {
        event: def.id,
        notice: `Saved: prize **${prize}**, length **${durationMinutes} min**, radius **${radius} m**, repeat **${repeatMinutes === 0 ? 'manual' : `every ${repeatMinutes} min`}**, player trigger **${minPlayers === 0 ? 'off' : `${minPlayers} online`}**.`,
      });
    }

    if (action === 'messages') {
      const config = getCustomEventConfig(ctx.guildId, def.id);
      if (!ctx.isModal) {
        const options = config.options ?? {};
        const fields = [
          { id: 'joinmessage', label: 'In-game join message', value: options.joinMessage, maxLength: 200 },
          { id: 'leavemessage', label: 'In-game leave message', value: options.leaveMessage, maxLength: 200 },
          { id: 'quickjoin', label: 'Quick Chat join trigger (free phrase, not Let\'s go!)', value: options.quickChatJoin, maxLength: 60 },
          { id: 'quickleave', label: 'Quick Chat leave trigger (free phrase, not No)', value: options.quickChatLeave, maxLength: 60 },
          selectField(
            'globalchat',
            'Also accept join/leave in global chat',
            [['yes', 'Yes'], ['no', 'No']],
            options.globalChatJoin !== false ? 'yes' : 'no',
          ),
        ];
        return ctx.modal(
          modal({
            id: customId('events-config', 'messages', def.id),
            title: `${def.label} messages`,
            fields: fields.map((field) => (field.type === 'select' ? field : { ...field, style: TextInputStyle.Short })),
          }),
        );
      }
      const current = config.options ?? {};
      const options = {
        joinMessage: String(ctx.option('joinmessage') ?? '').trim() || current.joinMessage,
        leaveMessage: String(ctx.option('leavemessage') ?? '').trim() || current.leaveMessage,
        quickChatJoin: String(ctx.option('quickjoin') ?? '').trim() || current.quickChatJoin,
        quickChatLeave: String(ctx.option('quickleave') ?? '').trim() || current.quickChatLeave,
        globalChatJoin: String(ctx.option('globalchat') ?? 'yes') === 'yes',
      };
      saveCustomEventConfig(ctx.guildId, def.id, { options });
      return ctx.panel('events-config', {
        event: def.id,
        notice: `Saved messages and triggers: Quick Chat **${options.quickChatJoin}** / **${options.quickChatLeave}**.`,
      });
    }

    if (action === 'discord') {
      const config = getCustomEventConfig(ctx.guildId, def.id);
      if (!ctx.isModal) {
        const options = config.options ?? {};
        const fields = [
          { id: 'djoin', label: 'Discord join message ({player} {event} {count})', value: options.discordJoinMessage, maxLength: 300, style: TextInputStyle.Paragraph },
          { id: 'dleave', label: 'Discord leave message', value: options.discordLeaveMessage, maxLength: 300, style: TextInputStyle.Paragraph },
          { id: 'joinemoji', label: 'Join emoji reaction', value: options.joinEmoji, maxLength: 32 },
          { id: 'leaveemoji', label: 'Leave emoji reaction', value: options.leaveEmoji, maxLength: 32 },
          selectField(
            'reactions',
            'Enable emoji reaction join/leave',
            [['yes', 'Yes'], ['no', 'No']],
            options.reactionsEnabled !== false ? 'yes' : 'no',
          ),
        ];
        return ctx.modal(
          modal({
            id: customId('events-config', 'discord', def.id),
            title: `${def.label} Discord post`,
            fields,
          }),
        );
      }
      const current = config.options ?? {};
      const options = {
        discordJoinMessage: String(ctx.option('djoin') ?? '').trim() || current.discordJoinMessage,
        discordLeaveMessage: String(ctx.option('dleave') ?? '').trim() || current.discordLeaveMessage,
        joinEmoji: String(ctx.option('joinemoji') ?? '').trim() || current.joinEmoji,
        leaveEmoji: String(ctx.option('leaveemoji') ?? '').trim() || current.leaveEmoji,
        reactionsEnabled: String(ctx.option('reactions') ?? 'yes') === 'yes',
      };
      saveCustomEventConfig(ctx.guildId, def.id, { options });
      return ctx.panel('events-config', {
        event: def.id,
        notice: `Saved Discord post messages and reactions (${options.reactionsEnabled ? `${options.joinEmoji} / ${options.leaveEmoji}` : 'off'}).`,
      });
    }

    if (action === 'settings') {
      const config = getCustomEventConfig(ctx.guildId, def.id);
      const fields = eventSettingsFields(def, config);
      if (fields.length === 0) return ctx.panel('events-config', { event: def.id });
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('events-config', 'settings', def.id),
            title: `${def.label} settings`,
            fields: fields.map((field) => (field.type === 'select' ? field : { ...field, style: field.style ?? TextInputStyle.Short })),
          }),
        );
      }
      const options = saveEventSettings(ctx, def, config);
      saveCustomEventConfig(ctx.guildId, def.id, { options });
      return ctx.panel('events-config', {
        event: def.id,
        notice: `Saved **${def.label}** game settings.`,
      });
    }

    if (action === 'channel') {
      const channelId = String(ctx.values?.[0] ?? '').trim() || null;
      saveCustomEventConfig(ctx.guildId, def.id, { channelId });
      return ctx.panel('events-config', {
        event: def.id,
        notice: channelId ? `Announcements and the join/leave event post go to <#${channelId}>.` : 'Announcement channel cleared.',
      });
    }

    if (action === 'channelclear') {
      saveCustomEventConfig(ctx.guildId, def.id, { channelId: null });
      return ctx.panel('events-config', { event: def.id, notice: 'Announcement channel set to the server events default.' });
    }

    if (action === 'pos') {
      const point = def.points.find((entry) => entry.key === pointArg);
      if (!point) throw new ValidationError('That event point does not exist.');
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      await acknowledge(ctx);
      const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection });
      const { position } = pose;
      saveEventPoint({
        guildId: ctx.guildId,
        type: def.id,
        point: point.key,
        x: position.x,
        y: position.y,
        z: position.z,
      });
      return ctx.panel('events-config', {
        event: def.id,
        notice: `📍 ${point.label} saved for **${pose.gamertag}** at (${Math.round(position.x * 100) / 100}, ${Math.round(position.y * 100) / 100}, ${Math.round(position.z * 100) / 100}) from server.printpos.`,
      });
    }

    if (action === 'housepos') {
      if (def.id !== 'node_houses') throw new ValidationError('Node House points belong to the Node Houses event.');
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      await acknowledge(ctx);
      const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection });
      const { position } = pose;
      const config = getCustomEventConfig(ctx.guildId, def.id);
      const number = (config.options.houses?.length ?? 0) + 1;
      addNodeHousePoint({
        guildId: ctx.guildId,
        x: position.x,
        y: position.y,
        z: position.z,
        label: `House ${number}`,
      });
      return ctx.panel('events-config', {
        event: def.id,
        notice: `🏠 Node House ${number} saved for **${pose.gamertag}** at (${Math.round(position.x * 100) / 100}, ${Math.round(position.y * 100) / 100}, ${Math.round(position.z * 100) / 100}).`,
      });
    }

    if (action === 'clearhouses') {
      clearNodeHouses({ guildId: ctx.guildId });
      return ctx.panel('events-config', { event: def.id, notice: 'Saved Node Houses cleared.' });
    }

    if (action === 'zone') {
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      const result = await createEventZonesLive({ guildId: ctx.guildId, type: def.id, createdBy: ctx.userId, connection });
      const failureNote = result.failures.length ? ` Some in-game zone commands failed: ${result.failures.length}.` : '';
      return ctx.panel('events-config', {
        event: def.id,
        notice: result.zones.length
          ? `🗺️ Created **${result.zones.length}** real Rust zone(s) for ${def.label}: ${result.zones.map((zone) => zone.name).join(', ')}. They show in /zone list.${failureNote}`
          : `Rust zone(s) already exist for ${def.label} (${result.total} point(s) checked).`,
      });
    }

    if (action === 'zonepos') {
      const optionKey = def.id === 'hot_zone' ? 'hotZones' : def.id === 'treasure_hunt' ? 'treasurePoints' : def.id === 'vehicle_rally' ? 'checkpoints' : null;
      if (!optionKey) throw new ValidationError('That event has no extra points.');
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      await acknowledge(ctx);
      const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection });
      const config = getCustomEventConfig(ctx.guildId, def.id);
      const points = [...(config.options?.[optionKey] ?? [])];
      if (points.length >= 20) throw new ValidationError('This event can store up to 20 extra points.');
      const { position } = pose;
      const entry = {
        x: position.x,
        y: position.y,
        z: position.z,
        label: `${optionKey === 'hotZones' ? 'Hot Zone' : optionKey === 'treasurePoints' ? 'Treasure' : 'Checkpoint'} ${points.length + 1}`,
      };
      points.push(entry);
      saveCustomEventConfig(ctx.guildId, def.id, { options: { [optionKey]: points } });
      const label = optionKey === 'hotZones' ? 'Hot Zone' : optionKey === 'treasurePoints' ? 'Treasure' : 'Checkpoint';
      return ctx.panel('events-config', {
        event: def.id,
        notice: `📍 ${label} ${points.length} saved for **${pose.gamertag}** at (${Math.round(entry.x * 100) / 100}, ${Math.round(entry.y * 100) / 100}, ${Math.round(entry.z * 100) / 100}).`,
      });
    }

    if (action === 'clearpos') {
      for (const point of def.points) clearEventPoint({ guildId: ctx.guildId, type: def.id, point: point.key });
      if (def.id === 'hot_zone') saveCustomEventConfig(ctx.guildId, def.id, { options: { hotZones: [] } });
      if (def.id === 'treasure_hunt') saveCustomEventConfig(ctx.guildId, def.id, { options: { treasurePoints: [] } });
      if (def.id === 'vehicle_rally') saveCustomEventConfig(ctx.guildId, def.id, { options: { checkpoints: [] } });
      return ctx.panel('events-config', { event: def.id, notice: 'Event points cleared.' });
    }

    return ctx.panel('events-config', { event: def.id });
  },
};
