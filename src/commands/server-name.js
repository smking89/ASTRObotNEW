import { SlashCommandBuilder, MessageFlags } from 'discord.js';
import { patchGuildSetting } from '../db/repositories/guilds.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { ValidationError } from '../core/errors.js';

/** /server-name — owner-set display name used on the card and in bot commands. */
export default {
  data: new SlashCommandBuilder()
    .setName('server-name')
    .setDescription('Set the display name for this server in AstroBot.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option
        .setName('name')
        .setDescription('For example: Astro 3X. Blank uses the Discord server name.')
        .setMaxLength(40)
        .setRequired(false),
    )
    .addBooleanOption((option) => option.setName('reset').setDescription('Use the Discord server name again')),
  access: 'admin',
  async execute(ctx) {
    const raw = ctx.option('reset') ? '' : ctx.option('name');
    if (raw === null || raw === undefined) {
      return ctx.reply({
        embeds: [
          buildEmbed({
            title: '🏷️ Server name',
            color: COLORS.brand,
            description:
              'Give this server a name. The welcome card and developer commands show it, so you can tell your servers apart.\nUse `/server-name name:Astro 3X`. Send a blank name to use the Discord server name again.',
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    const name = String(raw ?? '').trim().slice(0, 40);
    if (name && name.length < 2) throw new ValidationError('Use at least two characters, or leave it blank.');
    patchGuildSetting(ctx.guildId, 'serverName', name, { actorId: ctx.userId });

    return ctx.reply({
      embeds: [
        buildEmbed({
          title: '🏷️ Server name saved',
          color: COLORS.success,
          description: name
            ? `This server now shows as **${name}** on the welcome card and in commands.`
            : 'This server uses the Discord server name again.',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
