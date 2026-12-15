import { MessageFlags } from 'discord.js';
import { listZones, removeZone } from '../../services/zone-service.js';
import { ValidationError } from '../../core/errors.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';

export default {
  name: 'remove',
  description: 'Remove a zone by its name.',
  configure(sub) {
    sub.addStringOption((option) =>
      option
        .setName('name')
        .setDescription('Pick a zone by name. Start typing to search.')
        .setRequired(true)
        .setMaxLength(60)
        .setAutocomplete(true),
    );
  },
  async autocomplete(ctx) {
    const focused = ctx.interaction.options.getFocused(true);
    const needle = String(focused?.value ?? '').trim().toLowerCase();
    const rows = listZones(ctx.guildId)
      .filter((zone) => !needle || zone.name.toLowerCase().includes(needle))
      .slice(0, 25)
      .map((zone) => ({
        name: `${zone.name} · ${zone.mode}`.slice(0, 100),
        value: zone.name.slice(0, 100),
      }));
    await ctx.interaction.respond(rows);
  },
  async execute(ctx) {
    const wanted = String(ctx.option('name') ?? '').trim();
    const zone = listZones(ctx.guildId).find((entry) => entry.name.toLowerCase() === wanted.toLowerCase());
    if (!zone) throw new ValidationError(`No zone named **${wanted || '?'}** in this server.`);

    const removed = removeZone(ctx.guildId, zone.id);
    if (!removed) throw new ValidationError(`No zone named **${zone.name}** in this server anymore.`);

    await ctx.reply({
      embeds: [buildEmbed({ description: `Zone **${zone.name}** removed.`, color: COLORS.neutral })],
      flags: MessageFlags.Ephemeral,
    });
  },
};
