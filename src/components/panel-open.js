import { ValidationError } from '../core/errors.js';

/**
 * Public entry point for the static panel cards a template posts.
 *
 * Buttons only carry a panel id, never user data, and only public interactive
 * panels are allowed. Admin/setup panels stay behind their own commands.
 * The ids are the `id` each file in src/panels exports; `npm run check`
 * verifies every id in this set against the panel registry.
 */
export const PUBLIC_PANELS = new Set([
  'play',
  'jackpot',
  'team',
  'claim',
  'player-panel',
  'player-profile',
  'battle-pass',
  'leaderboards',
  'bounty',
  'shop',
  'lfg',
  'support',
  'market',
  'freeroles',
  'hub',
  'checkout',
  'history',
  'timeline',
  'referral',
  'progression',
]);

export default {
  id: 'openpanel',
  access: 'player',
  async execute(ctx) {
    const panelId = String(ctx.args?.[0] ?? '').trim();
    if (!PUBLIC_PANELS.has(panelId)) throw new ValidationError('That panel is not available from this button.');
    return ctx.panel(panelId);
  },
};
