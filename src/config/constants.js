/**
 * Shared constants. Access tiers live in core/permissions.js; only presentation
 * and protocol constants belong here.
 */

export const COMPONENT_PREFIX = 'ab';

/** Hard limits imposed by Discord, mirrored so the loader can validate early. */
export const DISCORD_LIMITS = Object.freeze({
  commandNameMax: 32,
  commandDescriptionMax: 100,
  subcommandsPerParent: 25,
  subcommandGroupsPerParent: 25,
  optionsPerCommand: 25,
  embedTitleMax: 256,
  embedFieldValueMax: 1024,
  embedDescriptionMax: 4096,
  embedFooterMax: 2048,
  embedFieldsMax: 25,
  embedTotalMax: 6000,
  embedsPerMessage: 10,
  actionRowsMax: 5,
  buttonsPerRowMax: 5,
  selectOptionsMax: 25,
  buttonLabelMax: 80,
  customIdMax: 100,
});

export const COLORS = Object.freeze({
  brand: 0x8b5cf6,
  success: 0x22c55e,
  warning: 0xf59e0b,
  danger: 0xef4444,
  info: 0x38bdf8,
  neutral: 0x2b2d31,
  gold: 0xfbbf24,
  bank: 0x14b8a6,
});

export const EMOJI = Object.freeze({
  coin: '🪙',
  bank: '🏦',
  wallet: '👛',
  kill: '💀',
  shield: '🛡️',
  clock: '⏱️',
  passport: '🪪',
  team: '🤝',
  lfg: '📣',
  trophy: '🏆',
  game: '🎮',
  shop: '🛒',
  lock: '🔒',
  check: '✅',
  cross: '❌',
});

export const TIME = Object.freeze({
  second: 1000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
});

export const WEEKDAYS = Object.freeze([
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
]);


/** Passed as a bitfield to every reply that must stay private to the caller. */
export const EPHEMERAL = 1 << 6;
