import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { inviteLeaderboard, memberInviteSummary, memberInviter } from '../services/invite-service.js';

/** /invites — your invite count and the server leaderboard. */
export default {
  data: new SlashCommandBuilder()
    .setName('invites')
    .setDescription('See your invites and the server invite leaderboard.')
    .setDMPermission(false),
  access: 'player',
  async execute(ctx) {
    const mine = memberInviteSummary(ctx.guildId, ctx.userId);
    const inviter = memberInviter(ctx.guildId, ctx.userId);
    const top = inviteLeaderboard(ctx.guildId, 10);
    const rows = top.map(
      (entry, index) =>
        `**${index + 1}.** <@${entry.inviterId}> · **${entry.active}** active · ${entry.joins} joined · ${entry.leaves} left`,
    );

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: '📨 Invites',
          color: COLORS.brand,
          fields: [
            {
              name: 'You',
              value: mine.joins
                ? `**${mine.active}** active · ${mine.joins} joined · ${mine.leaves} left${mine.rank ? ` · rank #${mine.rank}` : ''}`
                : 'No tracked invites yet. Share an invite link.',
              inline: false,
            },
            {
              name: 'Who invited you',
              value: inviter?.inviter_id ? `<@${inviter.inviter_id}>` : 'No inviter is recorded for your join.',
              inline: false,
            },
            { name: 'Top inviters', value: rows.join('\n').slice(0, 1024) || 'No invites tracked yet.', inline: false },
            {
              name: 'How it counts',
              value: 'A join counts for the invite whose uses went up. Leaving removes it from the active total.',
              inline: false,
            },
          ],
          footer: 'AstroBot · invites',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
