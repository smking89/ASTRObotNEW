import { AttachmentBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { renderIconSheet } from '../services/icon-sheet.js';
import { buildEmbed } from '../ui/embeds.js';
import { icon } from '../ui/icons.js';

/** Staff: show every SVG icon, its application emoji id and any missing uploads. */
export default {
  data: new SlashCommandBuilder()
    .setName('icons')
    .setDescription('Show every AstroBot icon, its emoji id and any missing uploads.')
    .setDMPermission(false),
  access: 'staff',
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const sheet = await renderIconSheet();
    const embed = buildEmbed({
      title: `${icon('palette')} AstroBot icons`,
      color: sheet.missing.length > 0 ? COLORS.warning : COLORS.success,
      description:
        sheet.missing.length > 0
          ? `**${sheet.uploaded}/${sheet.count}** icons are uploaded as app emoji. Missing: ${sheet.missing.map((key) => `\`${key}\``).join(', ')}`
          : `All **${sheet.count}** icons are uploaded as app emoji. Use \`npm run icons:app\` to add missing ones.`,
      image: 'attachment://astrobot-icons.png',
      footer: 'Staff icon viewer',
    });
    await ctx.reply({
      embeds: [embed],
      files: [new AttachmentBuilder(sheet.buffer, { name: 'astrobot-icons.png' })],
      flags: MessageFlags.Ephemeral,
    });
  },
};
