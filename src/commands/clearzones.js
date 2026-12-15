import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { clearServerZones, filterZoneNames, listServerZones, matchZoneName } from '../services/zones/zone-cleanup.js';
import { clearNodeZones, resetNodeZoneTimers } from '../services/node-spawner-service.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';

/**
 * /clearzones: read the live zone list, then delete one zone, all zones with a
 * prefix, or every zone. Staff may remove zones; a full wipe needs an admin.
 */
export default {
  data: new SlashCommandBuilder()
    .setName('clearzones')
    .setDescription('Staff: list custom zones and delete one, a prefix, or all of them.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option.setName('name').setDescription('Delete exactly this zone, for example sign_mark_0001').setRequired(false).setMaxLength(48),
    )
    .addStringOption((option) =>
      option
        .setName('prefix')
        .setDescription('Delete only zones whose name starts with this text, for example sign_')
        .setRequired(false)
        .setMaxLength(40),
    )
    .addBooleanOption((option) => option.setName('list').setDescription('Show every zone name. Nothing is deleted.').setRequired(false))
    .addBooleanOption((option) =>
      option.setName('confirm').setDescription('Needed to delete every zone when no name or prefix is given.').setRequired(false),
    )
    .addBooleanOption((option) =>
      option.setName('reset_node_timers').setDescription('Reset every node spawner timer to wait one full interval.').setRequired(false),
    )
    .addBooleanOption((option) =>
      option.setName('node_zones').setDescription('Remove every configured node spawner zone.').setRequired(false),
    ),
  access: 'restricted',
  cooldownMs: 10_000,
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });

    if (ctx.option('reset_node_timers') === true) {
      const count = resetNodeZoneTimers(ctx.guildId);
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: 'Node spawner timers reset',
            description: count > 0 ? `Reset ${count} node zone timer(s). Each zone now waits one full interval.` : 'No node spawner zones are configured.',
            color: COLORS.success,
          }),
        ],
      });
      return;
    }

    if (ctx.option('node_zones') === true) {
      const count = clearNodeZones(ctx.guildId);
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: 'Node spawner zones removed',
            description: count > 0 ? `Removed ${count} configured node zone(s).` : 'No node spawner zones are configured.',
            color: COLORS.neutral,
          }),
        ],
      });
      return;
    }

    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    const name = String(ctx.option('name') ?? '').trim();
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

    const listText = (items, limit = 25) =>
      items
        .slice(0, limit)
        .map((entry) => `\`${entry}\``)
        .join(', ') + (items.length > limit ? ` and ${items.length - limit} more` : '');

    if (ctx.option('list')) {
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: `Custom zones (${names.length})`,
            description: [listText(names, 80), '', 'Delete one with `/clearzones name:…`.'].join('\n'),
            color: COLORS.brand,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    let targets;
    if (name) {
      const match = matchZoneName(names, name);
      if (!match) throw new ValidationError(`No zone named \`${name}\` on this server. Use \`/clearzones list:True\` to see the names.`);
      targets = [match];
    } else if (prefix) {
      targets = filterZoneNames(names, prefix);
      if (targets.length === 0) throw new ValidationError(`Found ${names.length} zone(s), none starts with \`${prefix}\`.`);
    } else {
      const admin = Boolean(ctx.grants?.has?.('admin'));
      if (!admin) throw new ValidationError('Only an admin can delete every zone. Give a `name` or a `prefix` to delete fewer.');
      if (ctx.option('confirm') !== true) {
        await ctx.reply({
          embeds: [
            buildEmbed({
              title: `This would delete ${names.length} zone(s)`,
              description: [
                listText(names),
                '',
                'Monument and safe zones are in this list too. Run it with `confirm:True`, or give a `name` or a `prefix` to delete fewer.',
              ].join('\n'),
              color: COLORS.warning,
            }),
          ],
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      targets = names;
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
