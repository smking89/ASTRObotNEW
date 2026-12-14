import { SlashCommandBuilder, MessageFlags } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { ensurePlatformRoles, syncAllLinkRoles } from '../services/platform-role-service.js';

export default {
  data: new SlashCommandBuilder()
    .setName('link-roles')
    .setDescription('Create the Linked, Unlinked, Xbox, PlayStation and Steam roles, then apply them to members.')
    .setDMPermission(false)
    .addBooleanOption((option) =>
      option.setName('refresh-icons').setDescription('Replace a role icon the owner set with the AstroBot logo'),
    ),
  access: 'admin',
  async execute(ctx) {
    // Four role creates plus a member sweep can pass the 3 second window.
    await ctx.defer({ ephemeral: true });
    const roles = await ensurePlatformRoles({
      guild: ctx.guild,
      actorId: ctx.userId,
      refreshIcons: Boolean(ctx.option('refresh-icons')),
    });
    const result = await syncAllLinkRoles({ guild: ctx.guild });

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: '🔗 Link roles',
          color: COLORS.success,
          description: [
            roles.created.length > 0 ? `Created: ${roles.created.join(', ')}.` : 'No new roles were needed.',
            roles.reused.length > 0 ? `Reused: ${roles.reused.join(', ')}.` : '',
            roles.iconsUpdated?.length > 0 ? `Updated icons: ${roles.iconsUpdated.join(', ')}.` : '',
            `Applied: **${result.linked}** linked, **${result.unlinked}** unlinked${result.failed > 0 ? `, **${result.failed}** failed` : ''}.`,
            roles.icons
              ? 'The console roles keep their logo icons. A custom icon the owner set is not replaced unless you pass refresh-icons:true.'
              : 'This server is below boost tier 2, so Discord does not show role icons. The roles still work.',
            'The bot adds **Linked** and **Xbox**, **PlayStation** or **Steam** when a player links. It adds **Unlinked** when a player unlinks.',
            'Put the bot role above these five roles, or it cannot give them.',
          ].join('\n'),
          footer: 'AstroBot · /link-roles',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
