import { SlashCommandBuilder } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { postUpdate } from '../services/changelog-service.js';

/** Staff publish a release or hotfix in #bot-updates. */
export default {
  data: new SlashCommandBuilder()
    .setName('changelog')
    .setDescription('Post a release or hotfix in #bot-updates.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option
        .setName('type')
        .setDescription('Update or hotfix')
        .setRequired(true)
        .addChoices({ name: 'Update', value: 'update' }, { name: 'Hotfix', value: 'hotfix' }),
    )
    .addStringOption((option) =>
      option.setName('notes').setDescription('What changed. One line per change.').setRequired(true).setMaxLength(4000),
    )
    .addStringOption((option) =>
      option.setName('version').setDescription('Version number, for example 1.2.0').setRequired(false).setMaxLength(20),
    ),
  access: 'admin',
  defer: 'ephemeral',
  async execute(ctx) {
    const kind = String(ctx.option('type') ?? 'update');
    const notes = String(ctx.option('notes') ?? '');
    const version = String(ctx.option('version') ?? '').trim() || '1.0.0';

    const message = await postUpdate({ guild: ctx.guild, kind, version, notes, actorId: ctx.userId });
    await ctx.edit({
      embeds: [
        buildEmbed({
          title: kind === 'hotfix' ? 'Hotfix posted' : 'Update posted',
          color: COLORS.success,
          description: `[Open the post](https://discord.com/channels/${ctx.guildId}/${message.channelId}/${message.id}).`,
          footer: 'AstroBot updates',
        }),
      ],
    });
  },
};
