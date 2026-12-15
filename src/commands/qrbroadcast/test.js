import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { runtime } from '../../core/runtime.js';
import {
  getQrBroadcastByName,
  listQrBroadcasts,
  qrBroadcastSummary,
  testQrBroadcast,
} from '../../services/qr-broadcast-service.js';
import { truncate } from '../../utils/format.js';

/** /qrbroadcast test: send one preset immediately to check the game look. */
export default {
  name: 'test',
  description: 'Send one saved QR broadcast now to verify the in-game look.',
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
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    const saved = getQrBroadcastByName(ctx.guildId, ctx.option('name'));
    const result = await testQrBroadcast({
      guildId: ctx.guildId,
      connection,
      id: saved.id,
    });
    const preview = result.layout.preview.join('\n').replaceAll('`', "'");

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: `QR broadcast "${result.broadcast.name}" test sent`,
          description: truncate(
            [
              qrBroadcastSummary(result.broadcast),
              `\`\`\`\n${preview}\n\`\`\``,
              `Console: \`${String(result.reply ?? '').slice(0, 160) || 'no reply'}\``,
            ].join('\n'),
            3900,
          ),
          color: COLORS.success,
          footer: 'AstroBot · QR broadcasts',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
