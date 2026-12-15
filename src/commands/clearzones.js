import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { clearServerZones, filterZoneNames, listServerZones } from '../services/zones/zone-cleanup.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';

/** /clearzones: read the live zone list, then delete all or only a prefix. */
export default {
  data: new SlashCommandBuilder()
    .setName('clearzones')
    .setDescription('Admin: delete custom zones. Give a prefix to delete only those.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option
        .setName('prefix')
        .setDescription('Only zones whose name starts with this text, for example sign_')
        .setRequired(false)
        .setMaxLength(40),
    )
    .addBooleanOption((option) =>
      option.setName('confirm').setDescription('Needed to delete every zone when no prefix is given.').setRequired(false),
    ),
  access: 'admin',
  cooldownMs: 15_000,
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });

    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    const prefix = String(ctx.option('prefix') ?? '').trim();
    const { raw, names } = await listServerZones({ guildId: ctx.guildId, connection });

    if (names.length === 0) {
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: 'No custom zones found',
            description: raw
              ? `The console said: \`${String(raw).slice(0, 300)}\``
              : 'The console sent an empty list. Check `zones.listcustomzones` by hand.',
            color: COLORS.neutral,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const targets = filterZoneNames(names, prefix);
    const listText = (items) =>
      items
        .slice(0, 25)
        .map((name) => `\`${name}\``)
        .join(', ') + (items.length > 25 ? ` and ${items.length - 25} more` : '');

    if (targets.length === 0) {
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: 'No zone matches that prefix',
            description: `Found ${names.length} zone(s), none starts with \`${prefix}\`.`,
            color: COLORS.neutral,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // Deleting everything is a big step: no prefix needs the confirm flag.
    if (!prefix && ctx.option('confirm') !== true) {
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: `This would delete ${targets.length} zone(s)`,
            description: [
              listText(targets),
              '',
              'Run it with `confirm:True`, or give a `prefix` such as `sign_` to delete only those.',
            ].join('\n'),
            color: COLORS.warning,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const { removed, failures } = await clearServerZones({ guildId: ctx.guildId, connection, names: targets });

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: `Deleted ${removed.length} of ${targets.length} zone(s)`,
          description: [
            removed.length > 0 ? `Removed: ${listText(removed)}` : 'Nothing was removed.',
            failures.length > 0 ? `${failures.length} stayed. First: \`${failures[0].slice(0, 200)}\`` : null,
            failures.length > 0 ? 'Run the command again, or remove the zone by hand.' : null,
          ]
            .filter(Boolean)
            .join('\n'),
          color: failures.length === 0 ? COLORS.success : COLORS.warning,
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
