import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import {
  createServerBackup,
  listServerBackups,
  loadServerBackup,
  restoreServerBackup,
} from '../services/server-backup.js';
import { truncate } from '../utils/format.js';

function backupLabel(id) {
  const match = /^SRV-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(String(id ?? ''));
  return match
    ? `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]} UTC`
    : String(id ?? 'backup');
}

/**
 * /backup — admin only.
 *
 * `create` writes one local file with roles, channels, settings and panel
 * channels. `restore` rebuilds the structure and writes the settings back.
 */
export default {
  data: new SlashCommandBuilder()
    .setName('backup')
    .setDescription('Save the whole server setup to one file, or restore it.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option
        .setName('action')
        .setDescription('Create a backup, restore one, or list saved backups')
        .setRequired(true)
        .addChoices(
          { name: 'Create', value: 'create' },
          { name: 'Restore', value: 'restore' },
          { name: 'List', value: 'list' },
        ),
    )
    .addStringOption((option) =>
      option
        .setName('backup')
        .setDescription('Pick a saved backup to restore. Leave empty for the latest.')
        .setMaxLength(40)
        .setAutocomplete(true),
    ),
  access: 'admin',
  async autocomplete(ctx) {
    const focused = ctx.interaction.options.getFocused(true);
    const needle = String(focused?.value ?? '').trim().toLowerCase();
    const rows = listServerBackups(ctx.guildId)
      .map((entry) => ({ entry, label: backupLabel(entry) }))
      .filter(({ entry, label }) => !needle || `${label} ${entry}`.toLowerCase().includes(needle))
      .slice(0, 25)
      .map(({ entry, label }) => ({ name: label.slice(0, 100), value: entry.slice(0, 100) }));
    await ctx.interaction.respond(rows);
  },
  async execute(ctx) {
    const action = String(ctx.option('action'));

    if (action === 'create') {
      await ctx.defer({ ephemeral: true });
      const saved = await createServerBackup(ctx.guild);
      await ctx.edit({
        embeds: [
          buildEmbed({
            title: 'Backup saved',
            color: COLORS.success,
            description: [
              `The new backup (${backupLabel(saved.id)}) holds **${saved.roles}** roles, **${saved.categories}** categories and **${saved.channels}** channels.`,
              `It also holds the server settings, **${saved.teams}** team row(s) and **${saved.servers}** server row(s).`,
              'The file stays on the bot host under `data/backups`.',
            ].join('\n'),
            footer: 'RCON passwords are not included',
          }),
        ],
      });
      return;
    }

    if (action === 'list') {
      const backups = listServerBackups(ctx.guildId);
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: 'Server backups',
            color: COLORS.info,
            description: backups.length ? backups.slice(0, 15).map((id) => `• ${backupLabel(id)}`).join('\n') : 'No backups yet.',
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const { id, backup } = loadServerBackup(ctx.guildId, String(ctx.option('backup') ?? 'latest').trim() || 'latest');
    await ctx.defer({ ephemeral: true });
    const result = await restoreServerBackup(ctx.guild, backup, { actorId: ctx.userId });
    await ctx.edit({
      embeds: [
        buildEmbed({
          title: 'Backup restored',
          color: result.errors.length ? COLORS.warning : COLORS.success,
          description: [
            `From backup saved ${backupLabel(id)}: created **${result.rolesCreated}** roles (${result.rolesReused} reused), **${result.categoriesCreated}** categories and **${result.channelsCreated}** channels.`,
            'Server settings and panel channels were written back.',
            result.errors.length ? `⚠️ ${result.errors.length} failed:\n${truncate(result.errors.slice(0, 5).join('\n'), 900)}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        }),
      ],
    });
  },
};
