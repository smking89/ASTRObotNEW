import { assertAdminScopeOwner } from '../../services/admin-scope.js';

/** /admin-scope panel: opens the Owner-only configuration panel. */
export default {
  name: 'panel',
  description: 'Open the Admin Scope configuration panel.',
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    await assertAdminScopeOwner(ctx);
    return ctx.panel('admin-scope');
  },
};
