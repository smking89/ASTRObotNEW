import { ValidationError } from '../../core/errors.js';
import { runtime } from '../../core/runtime.js';
import { findBooth } from '../../services/zones/box-booths.js';
import { boothView } from '../../ui/tp-views.js';

export default {
  name: 'booth',
  description: 'Point a booth teleport at your feet, or teleport to the booth.',
  access: 'restricted',
  configure(builder) {
    builder.addStringOption((option) => option.setName('name').setDescription('Booth name.').setRequired(true).setMaxLength(20));
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    const booth = await findBooth({ guildId: ctx.guildId, boothName: ctx.option('name') });
    if (!booth) throw new ValidationError(`There is no booth named **${ctx.option('name')}**.`);
    await ctx.reply(boothView({ booth }));
  },
};
