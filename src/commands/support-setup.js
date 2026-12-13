import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { ensureSupportStructure } from '../services/ticket-service.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';

/** Creates or repairs the AstroBot ticket layout in this server. */
export default {
  data: new SlashCommandBuilder()
    .setName('support-setup')
    .setDescription('Create the AstroBot ticket roles, channels, categories and panels.')
    .setDMPermission(false),
  access: 'admin',
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const result = await ensureSupportStructure(ctx.guild, { actorId: ctx.userId });

    const state = (entry) => (entry.created ? 'created' : 'existing');
    const panelState = (stateName) =>
      stateName === 'posted' ? 'posted' : stateName === 'unknown' ? 'not checked' : 'updated';

    await ctx.edit({
      embeds: [
        buildEmbed({
          title: '🎫 AstroBot support setup',
          color: COLORS.success,
          description: [
            `**Roles** · @${result.roles.botOwner.role.name} (${state(result.roles.botOwner)}), @${result.roles.staff.role.name} (${state(result.roles.staff)})`,
            `**Server owner** · ${result.roles.ownerHasRole ? 'has' : 'missing'} @${result.roles.botOwner.role.name}${result.roles.ownerAssigned ? ' (assigned now)' : ''}`,
            `**Setup user** · ${result.roles.actorHasRole ? 'has' : 'missing'} @${result.roles.botOwner.role.name}${result.roles.actorAssigned ? ' (assigned now)' : ''}`,
            `**Support category** · ${result.categories.support.channel.name} (${state(result.categories.support)})`,
            `**Public** · <#${result.channels.player.channel.id}> · panel ${panelState(result.panels.player)}`,
            `**Private** · <#${result.channels.botOwner.channel.id}> · panel ${panelState(result.panels.botOwner)}`,
            '**Tickets** · every ticket opens under the support category, and a closed ticket stays there as a private channel.',
            ...(result.retiredCategories.length
              ? [`**Old ticket categories** · removed (${result.retiredCategories.join(', ')}). Their channels moved to Support.`]
              : []),
            ...(result.keptCategories.length
              ? [`**Left in place** · ${result.keptCategories.join(', ')} still holds a channel. Move it by hand, then run the setup again.`]
              : []),
            '',
            'The setup tries to give the server owner and the setup user the **Bot Owner** role. Give it to any other verified bot owners. Give the **Staff** role to ticket staff. Only bot owners and admins can see a closed ticket; the bot-owner channel stays private to Bot Owners.',
          ].join('\n'),
          footer: 'AstroBot · support setup',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
