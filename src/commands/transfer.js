import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { seatSummary, transferGuildSeat } from '../services/plan-service.js';
import { ValidationError } from '../core/errors.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { relativeTimestamp } from '../utils/format.js';

export default {
  data: new SlashCommandBuilder()
    .setName('transfer')
    .setDescription('Move your Astro subscription from another server to this one.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option
        .setName('from')
        .setDescription('Pick the server to move the subscription from. Leave blank to choose from a list.')
        .setMaxLength(22)
        .setAutocomplete(true),
    ),
  access: 'restricted',
  async autocomplete(ctx) {
    const focused = ctx.interaction.options.getFocused(true);
    const needle = String(focused?.value ?? '').trim().toLowerCase();
    const rows = seatSummary(ctx.userId)
      .seats.filter((seat) => String(seat.id) !== String(ctx.guildId))
      .map((seat) => ({ seat, label: seat.name || 'Unnamed server' }))
      .filter(({ label }) => !needle || label.toLowerCase().includes(needle))
      .slice(0, 25)
      .map(({ seat, label }) => ({ name: label.slice(0, 100), value: String(seat.id) }));
    await ctx.interaction.respond(rows);
  },
  async execute(ctx) {
    if (ctx.guild?.ownerId !== ctx.userId) {
      throw new ValidationError('Only the server owner can move a subscription to this server.');
    }

    const fromGuildId = String(ctx.option('from') ?? '').trim();
    if (!fromGuildId) return ctx.panel('plan', { transferPicker: true });
    if (!/^\d{15,22}$/.test(fromGuildId)) throw new ValidationError('Pick a server from the list.');

    const result = transferGuildSeat({ guildId: ctx.guildId, userId: ctx.userId, fromGuildId });
    const sourceName = result.source.name || 'your other server';

    await ctx.reply({
      embeds: [
        buildEmbed({
          description: `Moved **${result.plan.label}** from ${sourceName} to this server. Your seat is now in use here.`,
          color: COLORS.success,
          fields: [
            { name: 'Seats in use', value: `${result.summary.used}/${result.summary.seatLimit}`, inline: true },
            {
              name: 'Expires',
              value: result.summary.lifetime
                ? 'Never'
                : result.summary.expiresAt
                  ? relativeTimestamp(result.summary.expiresAt, 'R')
                  : 'No expiry',
              inline: true,
            },
          ],
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
