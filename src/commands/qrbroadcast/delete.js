import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import {
  deleteQrBroadcast,
  getQrBroadcastByName,
  listQrBroadcasts,
  qrBroadcastSummary,
} from '../../services/qr-broadcast-service.js';

/** /qrbroadcast delete: remove a saved preset and stop its timer. */
export default {
  name: 'delete',
  description: 'Remove a saved QR broadcast and stop its timer.',
  configure(sub) {
    sub.addStringOption((option) =>
      option
        .setName('name')
        .setDescription('Pick a saved QR broadcast by name. Start typing to search.')
        .setRequired(true)
        .setMaxLength(60)
        .setAutocomplete(true),
    );
  },
  async autocomplete(ctx) {
    const focused = ctx.interaction.options.getFocused(true);
    const query = String(focused.value ?? '').toLowerCase();
    const rows = listQrBroadcasts(ctx.guildId)
      .filter((row) => row.name.toLowerCase().includes(query))
      .slice(0, 25)
      .map((row) => ({
        name: `${row.name} · ${row.hud_mode === 'zone' ? 'Zone Banner' : 'Top-Right QR'} · ${row.enabled ? 'on' : 'paused'}`.slice(0, 100),
        value: row.name.slice(0, 100),
      }));
    await ctx.interaction.respond(rows);
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const saved = getQrBroadcastByName(ctx.guildId, ctx.option('name'));
    const broadcast = deleteQrBroadcast({ guildId: ctx.guildId, id: saved.id });
    await ctx.reply({
      embeds: [
        buildEmbed({
          description: `QR broadcast **${broadcast.name}** removed.\n${qrBroadcastSummary(broadcast)}`,
          color: COLORS.neutral,
          footer: 'AstroBot · QR broadcasts',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
