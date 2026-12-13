import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { ensureGuildIcons } from '../services/icon-upload.js';
import { ICON_ART } from '../ui/icon-art.js';

/** Admin: upload any missing AstroBot SVG icons to this server. */
export default {
  data: new SlashCommandBuilder()
    .setName('icon-repair')
    .setDescription('Upload missing AstroBot icons to this server.')
    .setDMPermission(false),
  access: 'admin',
  async execute(ctx) {
    // A cold server needs up to 46 uploads, well past Discord's 3-second window.
    await ctx.defer({ ephemeral: true });

    const limit = [50, 100, 150, 250][Number(ctx.guild?.premiumTier) || 0] ?? 50;
    const before = ctx.guild?.emojis?.cache?.size ?? 0;
    const result = await ensureGuildIcons(ctx.guild);
    const after = ctx.guild?.emojis?.cache?.size ?? before;
    const wanted = Object.keys(ICON_ART).length;

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: '🎨 Icon repair',
          color: result.total >= wanted ? COLORS.success : COLORS.warning,
          description:
            result.uploaded > 0
              ? `Uploaded **${result.uploaded}** icon(s).`
              : 'No new icons were needed, or nothing could be uploaded.',
          fields: [
            { name: 'Icons on this server', value: `**${result.total}/${wanted}**`, inline: true },
            { name: 'Emoji slots', value: `**${after}/${limit}** used`, inline: true },
            {
              name: 'If icons are still plain',
              value:
                'The bot needs the **Manage Expressions** permission. It also needs a free emoji slot. Panels keep plain emoji until both are true.',
            },
          ],
          footer: 'AstroBot icon repair',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
