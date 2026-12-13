import { SlashCommandBuilder } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { PREVIEW_PANELS, upsertPreview } from '../services/preview-service.js';

/** Staff upload a new preview image for one player panel. */
export default {
  data: new SlashCommandBuilder()
    .setName('preview')
    .setDescription('Add or replace a screenshot in #bot-previews.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option
        .setName('panel')
        .setDescription('Which panel to preview')
        .setRequired(true)
        .addChoices(...PREVIEW_PANELS.map((entry) => ({ name: entry.label, value: entry.type }))),
    )
    .addAttachmentOption((option) =>
      option.setName('image').setDescription('PNG, JPEG, WebP or GIF under 8 MB').setRequired(true),
    )
    .addStringOption((option) =>
      option.setName('caption').setDescription('Short line under the screenshot').setRequired(false).setMaxLength(500),
    ),
  access: 'admin',
  defer: 'ephemeral',
  async execute(ctx) {
    const type = String(ctx.option('panel') ?? '');
    const image = ctx.option('image');
    const caption = ctx.option('caption');

    const { message, created } = await upsertPreview({
      guild: ctx.guild,
      type,
      image,
      caption,
      actorId: ctx.userId,
    });

    await ctx.edit({
      embeds: [
        buildEmbed({
          title: created ? 'Preview added' : 'Preview updated',
          color: COLORS.success,
          description: `[Open the post](https://discord.com/channels/${ctx.guildId}/${message.channelId}/${message.id}) in <#${message.channelId}>.`,
          footer: 'AstroBot previews',
        }),
      ],
    });
  },
};
