import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import {
  getQrBroadcastByName,
  listQrBroadcasts,
  qrBroadcastSummary,
  toggleQrBroadcast,
} from '../../services/qr-broadcast-service.js';

/** /qrbroadcast toggle: pause or resume a saved preset. */
export default {
  name: 'toggle',
  description: 'Pause or resume a saved QR broadcast timer.',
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
    const broadcast = toggleQrBroadcast({ guildId: ctx.guildId, id: saved.id });
    const state = broadcast.enabled
      ? `Resumed. Next send: <t:${Math.floor(Number(broadcast.next_run_at) / 1000)}:R>.`
      : 'Paused. The timer will not send it.';
    await ctx.reply({
      embeds: [
        buildEmbed({
          title: `QR broadcast "${broadcast.name}" ${broadcast.enabled ? 'enabled' : 'paused'}`,
          description: `${qrBroadcastSummary(broadcast)}\n${state}`,
          color: broadcast.enabled ? COLORS.success : COLORS.neutral,
          footer: 'AstroBot · QR broadcasts',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
