import { ButtonStyle, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { createPendingBatch, destructiveCommands, runRconBatch, splitRconCommands } from '../services/rcon-batch.js';
import { interceptRconAdminScope } from '../services/admin-scope.js';
import { button, customId, row } from '../ui/components.js';
import { truncate } from '../utils/format.js';

import { icon } from '../ui/icons.js';
const MAX_COMMANDS = 50;

/**
 * /rcon — administrators send one console command or a batch in order.
 * A batch with a destructive command stops here and waits for a button press.
 */
export default {
  data: new SlashCommandBuilder()
    .setName('rcon')
    .setDescription('Admin: run console commands on the Rust server, one per line.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option
        .setName('commands')
        .setDescription('One command per line, or separate them with a semicolon (max 50).')
        .setRequired(true)
        .setMaxLength(2000),
    ),
  access: 'admin',
  cooldownMs: 3000,
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });

    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    const commands = splitRconCommands(ctx.option('commands'));
    if (commands.length === 0) throw new ValidationError('Give at least one command.');
    if (commands.length > MAX_COMMANDS) throw new ValidationError(`That is ${commands.length} commands. The limit is ${MAX_COMMANDS}.`);

    const scope = await interceptRconAdminScope({
      guildId: ctx.guildId,
      connection,
      commands,
      actorId: ctx.userId,
      actorMember: ctx.member,
      actorGrants: ctx.grants,
      guild: ctx.guild,
      client: ctx.client,
    });
    if (scope?.blocked) {
      const kind = scope.violation?.violationType === 'kit' ? 'kit' : 'item';
      const target = scope.violation?.kitName ?? scope.violation?.itemShortname ?? 'restricted';
      throw new ValidationError(
        `Admin Scope blocked this batch: unauthorized restricted ${kind} (${target}). Case ${scope.caseId}. No commands were sent.`,
      );
    }

    const dangerous = destructiveCommands(commands);
    if (dangerous.length > 0) {
      const token = createPendingBatch({ guildId: ctx.guildId, userId: ctx.userId, commands });
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: '⚠️ Confirm destructive commands',
            description: [
              'This batch stops the server or removes players and items:',
              ...dangerous.map((command) => `• \`${truncate(command, 120)}\``),
              '',
              `The batch has **${commands.length}** command(s) in total. Nothing has run yet.`,
              'Press **Run batch anyway** to send all of them, or **Cancel**.',
            ].join('\n'),
            color: COLORS.warning,
            footer: 'This confirmation expires in 10 minutes',
          }),
        ],
        components: [
          row(
            button({ id: customId('rcon', 'confirm', token), label: 'Run batch anyway', emoji: icon('game_scratch_radiation'), style: ButtonStyle.Danger }),
            button({ id: customId('rcon', 'cancel', token), label: 'Cancel', style: ButtonStyle.Secondary }),
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await ctx.reply({ ...(await runRconBatch({ guildId: ctx.guildId, connection, commands })), flags: MessageFlags.Ephemeral });
  },
};
