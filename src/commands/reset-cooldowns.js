import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { clearCooldowns, cooldownSummary } from '../services/cooldown-service.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';

export default {
  data: new SlashCommandBuilder()
    .setName('reset-cooldowns')
    .setDescription('Wipe cooldown timers for one player or all players.')
    .setDMPermission(false)
    .addUserOption((option) => option.setName('player').setDescription('Player whose cooldowns to wipe'))
    .addBooleanOption((option) => option.setName('all').setDescription('Wipe cooldowns for every player in this server')),
  access: 'admin',
  async execute(ctx) {
    const player = ctx.userOption('player');
    const all = Boolean(ctx.option('all'));
    if (player && all) throw new ValidationError('Pick one player or set all to true, not both.');
    if (!player && !all) throw new ValidationError('Pick a player or set all to true.');

    const result = clearCooldowns({
      guildId: ctx.guildId,
      userId: player?.id ?? null,
      all,
    });
    const target = all ? 'all players' : `<@${player.id}>`;
    const text = `Wiped cooldown timers for ${target}: ${cooldownSummary(result)}.`;
    return ctx.reply({
      embeds: [
        buildEmbed({
          title: '⏱️ Cooldowns reset',
          description: text,
          color: COLORS.success,
          footer: 'AstroBot · admin tool',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
