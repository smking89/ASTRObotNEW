import { ValidationError } from '../core/errors.js';
import { assertDevGuild } from '../core/dev-guild.js';
import { HUB_ASTRO_DESTINATIONS, HUB_DEV_DESTINATIONS } from '../config/panel-hub.js';
import { STAFF_PANELS } from './panel-open-admin.js';
import { DEV_PANELS } from './panel-open-dev.js';

/** Entry point for the Astro Staff & Dev Panel buttons and dropdown. */
export const ASTRO_PANELS = new Set([
  ...DEV_PANELS,
  ...STAFF_PANELS,
  ...HUB_ASTRO_DESTINATIONS.map((entry) => entry.id),
  ...HUB_DEV_DESTINATIONS.map((entry) => entry.id),
  'astro-hub',
  'astro-dev',
]);

export default {
  id: 'openpanel-astro',
  access: 'player',
  async execute(ctx) {
    const panelId = String(ctx.args?.[0] ?? '').trim();
    const developer = Boolean(ctx.grants?.has?.('developer'));
    const official = Boolean(ctx.grants?.has?.('official'));
    if (!developer && !official) {
      throw new ValidationError('That panel is for Astro staff and developers only.');
    }
    // Developer administration is still limited to the developer allowlist and
    // a developer guild. Astro staff only see the platform tools.
    if (panelId === 'dev' || panelId === 'superadmin-hub') {
      assertDevGuild(ctx);
      if (!developer) throw new ValidationError('That panel is for the platform operator only.');
    }
    if (!ASTRO_PANELS.has(panelId)) {
      throw new ValidationError('That panel is not available from this button.');
    }
    return ctx.panel(panelId);
  },
};
