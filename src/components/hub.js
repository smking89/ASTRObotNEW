import { ValidationError } from '../core/errors.js';
import { assertDevGuild } from '../core/dev-guild.js';
import { hasAccess, hasOwnerAdminAccess } from '../core/permissions.js';
import { HUB_SETS } from '../config/panel-hub.js';

// Older hub cards pass 'player' or 'admin' as the first argument.
const LEGACY_HUBS = { player: 'hub', staff: 'staff-hub', admin: 'admin-hub' };

/** Hub dropdown: opens a destination that belongs to this hub at its tier. */
export default {
  id: 'hub',
  access: 'player',
  async execute(ctx) {
    const target = String(ctx.values?.[0] ?? ctx.args?.[0] ?? '').trim();
    const raw = String(ctx.args?.[1] ?? 'hub');
    const hubId = HUB_SETS[raw] ? raw : LEGACY_HUBS[raw] ?? 'hub';
    const hub = HUB_SETS[hubId];

    if (!hub.destinations.some((entry) => entry.id === target)) {
      throw new ValidationError('That panel is not available from this menu.');
    }
    const allowed =
      hubId === 'owner-hub'
        ? hasOwnerAdminAccess(ctx)
        : hubId === 'astro-dev'
          ? hasAccess(ctx.grants, 'official') || ctx.grants?.has?.('developer')
          : hasAccess(ctx.grants, hub.tier);
    if (!allowed) throw new ValidationError('That menu is for a higher staff tier.');
    // Developer administration stays inside the developer allowlist and a
    // developer guild, even when the option is visible in the Astro panel.
    if (hubId === 'astro-dev' && target === 'dev') {
      assertDevGuild(ctx);
      if (!ctx.grants?.has?.('developer')) {
        throw new ValidationError('That panel is for the platform operator only.');
      }
    }

    // Acknowledge the select at once. Some panels read the database or RCON and
    // take longer than Discord's 3 second window, which shows "did not respond
    // in time" and discards the choice.
    await ctx.deferUpdate();
    return ctx.panel(target);
  },
};
