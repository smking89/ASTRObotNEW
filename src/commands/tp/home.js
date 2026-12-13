import { getHome } from '../../db/repositories/homes.js';
import { homeView } from '../../ui/tp-views.js';

export default {
  name: 'home',
  description: 'Save your home at your feet, or teleport back to it.',
  access: 'player',
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    await ctx.reply(homeView({ home: getHome(ctx.guildId, ctx.userId) }));
  },
};
