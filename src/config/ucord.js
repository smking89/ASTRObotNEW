/**
 * UCORD capability registry.
 *
 * UCORD is the intelligence layer inside AstroBot. It may only enable an event
 * type when a real source supplies it. RCON console lines are parsed by the
 * existing telemetry router and are the only verified source in this build.
 * GPORTAL and NITRADO provider APIs are not connected yet, so their rows stay
 * empty and say so, rather than pretending every event is available.
 */

export const UCORD_EVENT_TYPES = Object.freeze([
  'player_kill',
  'player_death',
  'player_connected',
  'player_disconnected',
  'raid_damage',
  'world_event',
  'admin_action',
]);

/** Telemetry kinds that UCORD stores. Chat is left out on purpose. */
export const RCON_EVENT_MAP = Object.freeze({
  kill: { type: 'player_kill', player: 'killer', target: 'victim' },
  suicide: { type: 'player_death', player: 'victim' },
  environment: { type: 'player_death', player: 'victim' },
  join: { type: 'player_connected', player: 'player' },
  leave: { type: 'player_disconnected', player: 'player' },
  damage: { type: 'raid_damage', player: 'attacker', target: 'owner' },
  pve: { type: 'world_event', player: null },
  admin: { type: 'admin_action', player: 'player' },
});

const RCON_EVENTS = ['player_kill', 'player_death', 'player_connected', 'player_disconnected', 'raid_damage', 'world_event', 'admin_action'];

export const UCORD_PROVIDERS = Object.freeze([
  {
    id: 'rcon',
    label: 'RCON console',
    status: 'verified',
    events: RCON_EVENTS,
    note: 'Only lines the console actually prints are stored. No position, damage amount or weapon is invented.',
  },
  {
    id: 'gportal',
    label: 'GPORTAL',
    status: 'unavailable',
    events: [],
    note: 'No API key is available for GPORTAL, so no adapter is built. RCON console lines stay the only source.',
  },
  {
    id: 'nitrado',
    label: 'NITRADO',
    status: 'unavailable',
    events: [],
    note: 'No API key is available for NITRADO, so no adapter is built. RCON console lines stay the only source.',
  },
]);

export function providerCapabilities(providerId) {
  return UCORD_PROVIDERS.find((provider) => provider.id === providerId) ?? null;
}

/** One line per connected provider for staff panels. */
export function capabilityLines() {
  return UCORD_PROVIDERS.filter((provider) => provider.status === 'verified').map(
    (provider) => `**${provider.label}** · verified · ${provider.events.length} event type(s)`,
  );
}

/** One short line for providers that cannot be used, or null when all work. */
export function providerGapLine() {
  const missing = UCORD_PROVIDERS.filter((provider) => provider.status !== 'verified');
  if (missing.length === 0) return null;
  return `${missing.map((provider) => provider.label).join(' and ')}: no API keys, so not connected.`;
}
