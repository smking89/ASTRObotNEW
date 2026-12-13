import { ValidationError } from '../core/errors.js';
import { assertDevGuild } from '../core/dev-guild.js';

/** Entry point for superadmin-only panel buttons. */
export const DEV_PANELS = new Set([
  'dev',
  'license',
  'analytics',
  'status',
  'server',
  'config',
  'templates',
  'announcements',
  'market-admin',
  'wipe',
  'polls',
  'superadmin-hub',
]);

export default {
  id: 'openpanel-dev',
  access: 'player',
  async execute(ctx) {
    assertDevGuild(ctx);
    if (!ctx.grants?.has?.('developer')) throw new ValidationError('That panel is for the platform operator only.');
    const panelId = String(ctx.args?.[0] ?? '').trim();
    if (!DEV_PANELS.has(panelId)) throw new ValidationError('That panel is not available from this button.');
    return ctx.panel(panelId);
  },
};
