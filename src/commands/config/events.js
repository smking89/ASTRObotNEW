export default {
  name: 'events',
  description: 'Manage node spawners and event settings.',
  access: 'restricted',
  async execute(ctx) {
    await ctx.panel('config', { section: 'node-spawners' });
  },
};
