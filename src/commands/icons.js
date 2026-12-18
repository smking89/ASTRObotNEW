import { AttachmentBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { env } from '../config/env.js';
import { renderIconSheet } from '../services/icon-sheet.js';
import { checkIconFreshness, iconFreshnessIssues } from '../services/icon-freshness.js';
import { buildEmbed } from '../ui/embeds.js';
import { icon } from '../ui/icons.js';

/** Staff: show every SVG icon, its application emoji id and any upload issues. */
export default {
  data: new SlashCommandBuilder()
    .setName('icons')
    .setDescription('Show every AstroBot icon, its emoji id and any stale or missing uploads.')
    .setDMPermission(false),
  access: 'staff',
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });

    let freshness = null;
    let checkError = null;
    try {
      freshness = await checkIconFreshness({
        token: env.discord.token,
        appId: env.discord.clientId,
      });
    } catch (error) {
      checkError = error.message;
    }

    const sheet = await renderIconSheet({ stale: freshness?.stale ?? [] });
    const issues = freshness ? iconFreshnessIssues(freshness) : [];
    if (checkError) issues.unshift(`Live check failed: ${checkError}`);
    const extra = freshness?.extraLive?.length
      ? `Unused live app emoji: ${freshness.extraLive.join(', ')}`
      : '';
    const allGood = issues.length === 0 && sheet.missing.length === 0 && sheet.stale.length === 0;

    const embed = buildEmbed({
      title: `${icon('palette')} AstroBot icons`,
      color: allGood ? COLORS.success : COLORS.warning,
      description: allGood
        ? `All **${sheet.count}** icons are uploaded and match the local SVG art.${extra ? `\n${extra}` : ''}`
        : [
            `**${sheet.fresh}/${sheet.count}** icons are fresh.`,
            ...issues.map((issue) => `• ${issue}`),
            extra,
          ]
            .filter(Boolean)
            .join('\n'),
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
