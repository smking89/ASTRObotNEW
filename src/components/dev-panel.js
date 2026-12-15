import { MessageFlags } from 'discord.js';
import { approveGuild, getGuild, listGuilds } from '../db/repositories/guilds.js';
import { licenseCounts, listAllLicenses } from '../db/repositories/licenses.js';
import { registry } from '../core/registry.js';
import { runtime } from '../core/runtime.js';
import { modal, customId } from '../ui/components.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { codeBlock, formatDuration, formatNumber, truncate } from '../utils/format.js';
import { ValidationError } from '../core/errors.js';
import { assertDevGuild } from '../core/dev-guild.js';
import { guildLabel, resolveGuildInput } from '../utils/guild-picker.js';

/** /dev panel buttons. */
export default {
  id: 'dev',
  access: 'developer',
  async execute(ctx) {
    assertDevGuild(ctx);
    const [action] = ctx.args;

    if (action === 'pending') {
      const pending = listGuilds({ approved: false, limit: 20 });
      return ctx.reply({
        embeds: [
          buildEmbed({
            title: 'Pending guild approvals',
            color: COLORS.warning,
            description:
              truncate(pending.map((guild) => guild.name ?? 'unknown').join('\n'), 4000) ||
              'No guilds waiting for approval.',
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (action === 'approve') {
      if (!ctx.isModal) {
        const current = getGuild(ctx.guildId) ?? { id: ctx.guildId, name: ctx.guild?.name };
        return ctx.modal(
          modal({
            id: customId('dev', 'approve'),
            title: 'Approve a server',
            fields: [{ id: 'guild', label: 'Server name', value: guildLabel(current).slice(0, 100), required: true }],
          }),
        );
      }

      const guild = resolveGuildInput(ctx.option('guild'));
      if (!guild) throw new ValidationError('Pick a server from the list.');

      approveGuild(guild.id, ctx.userId);
      return ctx.panel('dev', { notice: `Server **${guildLabel(guild)}** approved.` });
    }

    if (action === 'licenses') {
      const licenses = listAllLicenses({ limit: 20 });
      const counts = licenseCounts();
      return ctx.reply({
        embeds: [
          buildEmbed({
            title: 'License inventory',
            color: COLORS.brand,
            description:
              truncate(
                licenses
                  .map((license) => `\`${license.key}\` · ${license.tier} · ${license.status} · ${license.owner_id ? `<@${license.owner_id}>` : 'unassigned'}`)
                  .join('\n'),
                4000,
              ) || 'No licenses issued.',
            fields: [{ name: 'Counts', value: counts.map((row) => `${row.status}: ${row.count}`).join(' · ') || 'none' }],
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (action === 'diagnostics') {
      const memory = process.memoryUsage();
      const connections = runtime.rconManager ? [...runtime.rconManager.connections.values()] : [];
      const offline = connections.filter((connection) => !connection.connected).map((connection) => connection.label);
      // Short lines only. A full JSON dump is hard to read and can pass the
      // embed limit, so the panel shows the counts and the offline names.
      const lines = [
        `uptime    ${formatDuration(Date.now() - registry.startedAt)}`,
        `guilds    ${ctx.client.guilds.cache.size}`,
        `registry  ${registry.commands.size} commands · ${registry.components.size} components · ${registry.panels.size} panels`,
        `sessions  ${registry.sessions.size}`,
        `rcon      ${connections.length - offline.length}/${connections.length} connected${offline.length ? ` · offline: ${offline.slice(0, 5).join(', ')}` : ''}`,
        `memory    ${Math.round(memory.rss / 1024 / 1024)} MB rss · ${Math.round(memory.heapUsed / 1024 / 1024)} MB heap`,
        `node      ${process.version}`,
      ];

      return ctx.reply({
        embeds: [
          buildEmbed({
            title: 'Diagnostics',
            color: COLORS.info,
            description: codeBlock(lines.join('\n'), 'yaml'),
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    return ctx.panel('dev');
  },
};

export { formatNumber };
