import { closePost, getPost, listByOwner } from '../../db/repositories/lfg.js';
import { ValidationError } from '../../core/errors.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { MessageFlags } from 'discord.js';

export default {
  name: 'close',
  description: 'Close your active LFG post.',
  access: 'player',
  configure(sub) {
    sub.addStringOption((option) =>
      option
        .setName('post')
        .setDescription('Pick one of your listings. Leave empty for your newest.')
        .setMaxLength(40)
        .setAutocomplete(true),
    );
  },
  async autocomplete(ctx) {
    const focused = ctx.interaction.options.getFocused(true);
    const needle = String(focused?.value ?? '').trim().toLowerCase();
    const rows = listByOwner(ctx.guildId, ctx.userId)
      .filter((post) => !needle || post.title.toLowerCase().includes(needle))
      .slice(0, 25)
      .map((post) => ({ name: String(post.title).slice(0, 100), value: String(post.id) }));
    await ctx.interaction.respond(rows);
  },
  async execute(ctx) {
    const id = ctx.option('post');
    let post = id ? getPost(id.trim()) : listByOwner(ctx.guildId, ctx.userId)[0];

    if (!post) throw new ValidationError('You have no open listing to close.');
    if (post.owner_id !== ctx.userId) throw new ValidationError('That listing is not yours.');

    closePost(post.id);
    await ctx.reply({
      embeds: [buildEmbed({ description: `Closed **${post.title}**.`, color: COLORS.neutral })],
      flags: MessageFlags.Ephemeral,
    });
  },
};
