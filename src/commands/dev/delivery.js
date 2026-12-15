import { MessageFlags } from 'discord.js';
import { runtime } from '../../core/runtime.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { ValidationError } from '../../core/errors.js';
import {
  UNRESOLVED_STATUSES,
  closeDelivery,
  getDelivery,
  recentDeliveries,
  sendLogged,
} from '../../services/delivery-log.js';

/**
 * Staff tools for the delivery outbox.
 *
 * `list` shows the rows that need a person. `resend` is manual on purpose: the
 * bot cannot know whether the first gift arrived, so a resend can duplicate an
 * item. `dismiss` closes a row after someone checked in game.
 */
export default {
  name: 'delivery',
  description: 'List, resend or dismiss in-game deliveries.',
  access: 'developer',
  configure(sub) {
    sub.addStringOption((option) =>
      option
        .setName('action')
        .setDescription('What to do with the delivery rows')
        .setRequired(true)
        .addChoices(
          { name: 'list', value: 'list' },
          { name: 'resend', value: 'resend' },
          { name: 'dismiss', value: 'dismiss' },
        ),
    );
    sub.addStringOption((option) =>
      option
        .setName('delivery')
        .setDescription('Pick a delivery row. Leave empty to list rows.')
        .setMaxLength(20)
        .setAutocomplete(true),
    );
  },
  async autocomplete(ctx) {
    const focused = ctx.interaction.options.getFocused(true);
    const needle = String(focused?.value ?? '').trim().toLowerCase();
    const rows = recentDeliveries({ limit: 25 })
      .filter((row) => !needle || `${row.kind} ${row.target ?? ''} ${row.status}`.toLowerCase().includes(needle))
      .slice(0, 25)
      .map((row) => ({
        name: `${row.kind} · ${row.target || 'no target'} · ${row.status} · ${row.status === 'sent' ? 'sent' : 'needs check'}`.slice(0, 100),
        value: String(row.id),
      }));
    await ctx.interaction.respond(rows);
  },
  async execute(ctx) {
    const action = String(ctx.option('action') ?? 'list');
    const id = Number(ctx.option('delivery'));

    if (action === 'list') {
      const rows = recentDeliveries({ limit: 15 });
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: 'Delivery outbox',
            color: rows.length ? COLORS.warning : COLORS.success,
            description: rows.length
              ? 'These gifts have no clear answer from the console. Check the game, then resend or dismiss.'
              : 'No delivery needs a person.',
            fields: rows.length
              ? [
                  {
                    name: 'Rows',
                    value: rows
                      .map(
                        (row) =>
                          `${row.kind} · \`${row.target || 'no target'}\` · ${row.status} · <t:${Math.floor(row.created_at / 1000)}:R>`,
                      )
                      .join('\n')
                      .slice(0, 1000),
                  },
                ]
              : [],
            footer: 'Resend only when the item is missing in game',
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!Number.isInteger(id) || id <= 0) {
      throw new ValidationError('Pick a delivery row from the list. Run `/dev delivery action:list` to see rows.');
    }

    const row = getDelivery(id);
    if (!row) throw new ValidationError('That delivery row no longer exists. Pick one from the list.');
    if (!UNRESOLVED_STATUSES.includes(row.status)) {
      throw new ValidationError(`That delivery is already ${row.status}.`);
    }

    if (action === 'dismiss') {
      closeDelivery(id, 'dismissed', `dismissed by ${ctx.userId}`);
      await ctx.reply({
        embeds: [buildEmbed({ description: 'Delivery dismissed.', color: COLORS.neutral })],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const connection = runtime.rconManager?.connectionFor(row.guild_id);
    if (!connection?.connected) {
      throw new ValidationError('The Rust server for that delivery is not connected. Try again when it is online.');
    }

    closeDelivery(id, 'resent', `resent by ${ctx.userId}`);
    const result = await sendLogged(
      {
        guildId: row.guild_id,
        userId: row.user_id,
        kind: row.kind,
        target: row.target,
        command: row.command,
        label: `resend ${row.kind}`,
      },
      connection,
    );

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: 'Delivery resent',
          color: result.status === 'failed' ? COLORS.danger : COLORS.success,
          description: `${row.kind} to \`${row.target}\` — ${result.status}.`,
          fields: [
            {
              name: 'Check the game',
              value: 'If the first copy arrived, this resend is a duplicate. Remove one if it did.',
            },
          ],
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
