import { ValidationError } from '../../core/errors.js';
import { getGuildSettings } from '../../db/repositories/guilds.js';
import { getHome, listHomes } from '../../db/repositories/homes.js';
import { homeSlotLimit } from '../../services/home-slots.js';
import { homeView } from '../../ui/tp-views.js';

export default {
  name: 'home',
  description: 'Save your home at your feet, or teleport back to it.',
  access: 'player',
  configure(builder) {
    builder.addIntegerOption((option) =>
      option
        .setName('slot')
        .setDescription('Home slot to open (default 1).')
        .setRequired(false)
        .setMinValue(1)
        .setMaxValue(20),
    );
  },
  async execute(ctx) {
    const settings = getGuildSettings(ctx.guildId);
    const limit = homeSlotLimit(settings, ctx.member);
    const rawSlot = ctx.option('slot');
    const requested = rawSlot === null || rawSlot === undefined || rawSlot === '' ? null : Math.max(1, Math.trunc(Number(rawSlot) || 1));
    if (requested !== null && requested > limit) {
      throw new ValidationError(`Your role allows ${limit} home slot${limit === 1 ? '' : 's'}. Pick a slot up to ${limit}.`);
    }
    await ctx.defer({ ephemeral: true });
    const homes = listHomes(ctx.guildId, ctx.userId).filter((entry) => Number(entry.slot) <= limit);
    const slot = requested ?? (homes[0] ? Number(homes[0].slot) : 1);
    await ctx.reply(
      homeView({
        home: getHome(ctx.guildId, ctx.userId, slot),
        homes,
        slot,
        slotLimit: limit,
      }),
    );
  },
};
