/**
 * The setup wizard walks these steps in order.
 *
 * The panel and the component both read this table, so a step number lives in
 * one place only: adding a function step means adding one row here.
 */
export const WIZARD_STEPS = [
  { step: 1, id: 'server', title: 'Rust server' },
  { step: 2, id: 'channels', title: 'Channels' },
  { step: 3, id: 'roles', title: 'Staff roles' },
  { step: 4, id: 'killfeed', title: 'Killfeed', feature: 'killfeed' },
  { step: 5, id: 'streak', title: 'Daily rewards', feature: 'streak' },
  { step: 6, id: 'games', title: 'Games', feature: 'games' },
  { step: 7, id: 'shop', title: 'Shop', feature: 'shop' },
  { step: 8, id: 'tickets', title: 'Tickets', feature: 'tickets' },
  { step: 9, id: 'finish', title: 'Finish' },
];

export const WIZARD_TOTAL = WIZARD_STEPS.length;

export const FEATURE_LABELS = Object.freeze({
  killfeed: 'Killfeed',
  streak: 'Daily rewards',
  games: 'Games',
  shop: 'Shop',
  tickets: 'Tickets',
});

/** The step that owns a feature toggle. */
export function stepForFeature(key) {
  return WIZARD_STEPS.find((entry) => entry.feature === key)?.step ?? 4;
}

/**
 * Staff ranks from the top down. The server owner is not here: the owner is
 * found from Discord, not from a role.
 *
 * The same raid is used by the panel and the component, so a new rank is one
 * row here plus the list in defaults.js.
 */
export const WIZARD_ROLE_TIERS = [
  {
    key: 'coowner',
    label: 'Co-Owner',
    group: 'staff',
    path: 'coOwnerRoleIds',
    grants: 'Owner tools and analytics',
  },
  { key: 'headadmin', label: 'Head admin', group: 'access', path: 'headAdminRoleIds', grants: 'Every admin panel' },
  { key: 'admin', label: 'Admin', group: 'access', path: 'adminRoleIds', grants: 'Every admin panel' },
  { key: 'mod', label: 'Moderator', group: 'access', path: 'modRoleIds', grants: 'Staff panels' },
  {
    key: 'support',
    label: 'Support',
    group: 'access',
    path: 'supportRoleIds',
    grants: 'Staff panels and tickets',
    // Ticket panels read their own list, so the Support pick fills both.
    mirror: { group: 'tickets', path: 'supportRoleIds' },
  },
];

export function roleTier(key) {
  return WIZARD_ROLE_TIERS.find((tier) => tier.key === key) ?? null;
}
