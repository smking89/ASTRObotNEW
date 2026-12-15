export default {
  name: 'events',
  description: 'Open node spawner settings.',
  access: 'restricted',
  async execute(ctx) {
    await ctx.panel('config', { section: 'node-spawners' });
  },
};
