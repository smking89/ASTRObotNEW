/** Opens the developer superadmin hub. Replaces the old /superadmin-panel shortcut. */
export default {
  name: 'superadmin',
  description: 'Open the superadmin hub: developer tools, licenses, fleet, templates and analytics.',
  access: 'developer',
  async execute(ctx) {
    await ctx.panel('superadmin-hub');
  },
};
