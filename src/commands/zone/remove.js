import { MessageFlags } from 'discord.js';
import { listZones, removeZone } from '../../services/zone-service.js';
import { getNodeZone, listNodeZones, removeNodeZone } from '../../services/node-spawner-service.js';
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
    const staffRows = listZones(ctx.guildId).map((zone) => ({
      name: `${zone.name} · ${zone.mode}`.slice(0, 100),
      value: zone.name.slice(0, 100),
    }));
    const nodeRows = listNodeZones(ctx.guildId).map((zone) => ({
      name: `${zone.name} · node spawner ${zone.shape}/${zone.size}`.slice(0, 100),
      value: zone.name.slice(0, 100),
    }));
    const rows = [...staffRows, ...nodeRows]
      .filter((row) => !needle || row.name.toLowerCase().includes(needle))
      .slice(0, 25);
    await ctx.interaction.respond(rows);
  },
  async execute(ctx) {
    const wanted = String(ctx.option('name') ?? '').trim();
    const zone = listZones(ctx.guildId).find((entry) => entry.name.toLowerCase() === wanted.toLowerCase());
    if (zone) {
      const removed = removeZone(ctx.guildId, zone.id);
      if (!removed) throw new ValidationError(`No zone named **${zone.name}** in this server anymore.`);
      await ctx.reply({
        embeds: [buildEmbed({ description: `Zone **${zone.name}** removed.`, color: COLORS.neutral })],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const nodeZone = getNodeZone(ctx.guildId, wanted);
    if (nodeZone) {
      removeNodeZone(ctx.guildId, nodeZone.id);
      await ctx.reply({
        embeds: [buildEmbed({ description: `Node spawner **${nodeZone.name}** removed.`, color: COLORS.neutral })],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    throw new ValidationError(`No zone named **${wanted || '?'}** in this server.`);
  },
};
