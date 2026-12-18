import { ButtonStyle, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { button, customId, row } from '../ui/components.js';
import { ValidationError } from '../core/errors.js';
import { listSnapshots, loadSnapshot, restoreStructure } from '../services/guild-snapshot.js';
import { relativeTimestamp, truncate } from '../utils/format.js';

import { icon } from '../ui/icons.js';
function snapshotLabel(id) {
  const match = /^AB-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(String(id ?? ''));
  return match
    ? `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]} UTC`
    : String(id ?? 'backup');
}

/**
 * /nuke — server owner only.
 *
 * The command never wipes on its own: it answers with a red confirm button so a
 * mistyped slash command cannot flatten a live server. A snapshot of every
 * role, category and channel is taken right before the wipe, and the backup
 * picker puts it back.
 */
export default {
  data: new SlashCommandBuilder()
    .setName('nuke')
    .setDescription('Server owner only: wipe the server, or restore a pre-nuke backup.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option
        .setName('restore')
        .setDescription('Pick a backup to restore. Leave empty to wipe and save a new backup.')
        .setRequired(false)
        .setMaxLength(40)
        .setAutocomplete(true),
    ),
  access: 'admin',
  async autocomplete(ctx) {
    const focused = ctx.interaction.options.getFocused(true);
    const needle = String(focused?.value ?? '').trim().toLowerCase();
    const rows = listSnapshots(ctx.guildId)
      .map((id) => ({ id, label: snapshotLabel(id) }))
      .filter(({ id, label }) => !needle || `${label} ${id}`.toLowerCase().includes(needle))
      .slice(0, 25)
      .map(({ id, label }) => ({ name: label.slice(0, 100), value: id }));
    await ctx.interaction.respond(rows);
  },
  async execute(ctx) {
    if (String(ctx.guild?.ownerId) !== String(ctx.userId)) {
      throw new ValidationError('Only the server owner can use /nuke.');
    }

    const restoreId = String(ctx.option('restore') ?? '').trim();

    if (restoreId) {
      const { id, snapshot } = loadSnapshot(ctx.guildId, restoreId);
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: '↩️ Restoring backup',
            color: COLORS.info,
            description: `Rebuilding **${snapshot.roles?.length ?? 0}** roles, **${snapshot.categories?.length ?? 0}** categories and **${snapshot.channels?.length ?? 0}** channels from the backup saved ${relativeTimestamp(Date.parse(snapshot.capturedAt), 'R')}.`,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });

      const result = await restoreStructure(ctx.guild, snapshot, { reason: `Backup restore by ${ctx.userId}` });

      await ctx
        .edit({
          embeds: [
            buildEmbed({
              title: '✅ Backup restored',
              color: COLORS.success,
              description: [
                `Created **${result.rolesCreated}** roles (${result.rolesReused} already existed), **${result.categoriesCreated}** categories and **${result.channelsCreated}** channels.`,
                result.errors.length ? `⚠️ ${result.errors.length} failed:\n${truncate(result.errors.slice(0, 5).join('\n'), 900)}` : '',
              ]
                .filter(Boolean)
                .join('\n'),
            }),
          ],
        })
        .catch(() => null);
      return;
    }

    return ctx.reply({
      embeds: [
        buildEmbed({
          title: '☢️ Nuke this server?',
          color: COLORS.danger,
          description:
            'This permanently deletes **every channel, category and role** the bot can remove, including the channel you are in. Members keep their accounts, but every role assignment is lost.\n\nA full backup is saved first. After the wipe you can restore it from the new backup card or pick it with `/nuke`.',
          footer: 'Only the server owner can confirm',
        }),
      ],
      components: [
        row(
          button({
            id: customId('nuke', 'confirm'),
            label: 'NUKE SERVER',
            emoji: icon('game_scratch_radiation'),
            style: ButtonStyle.Danger,
          }),
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
