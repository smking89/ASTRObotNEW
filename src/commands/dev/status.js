import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { MessageFlags } from 'discord.js';
import { getDb } from '../../db/index.js';
import { env } from '../../config/env.js';
import { runtime } from '../../core/runtime.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { DELIVERY_STATUSES, deliveryCounts, recentDeliveries, unresolvedCount } from '../../services/delivery-log.js';
import { getPreviewHealthRun } from '../../db/repositories/preview-health.js';

/**
 * One screen for the questions an operator asks first: is the process up, is
 * the server connected, what did the bot deliver, and when was the last backup.
 */
export default {
  name: 'status',
  description: 'Show uptime, RCON state, delivery counts and the last backup.',
  access: 'developer',
  async execute(ctx) {
    const uptime = process.uptime();
    const hours = Math.floor(uptime / 3600);
    const minutes = Math.floor((uptime % 3600) / 60);

    const connections = [...(runtime.rconManager?.connections?.values?.() ?? [])];
    const rconLines = connections.length
      ? connections.map((connection) => `${connection.label ?? connection.serverId}: ${connection.connected ? 'connected' : 'offline'}`)
      : ['no server configured'];

    const counts = deliveryCounts({ sinceMs: 7 * 86_400_000 });
    const deliveryLine = DELIVERY_STATUSES.map((status) => `${status} ${counts[status] ?? 0}`).join(' · ');

    const unresolved = recentDeliveries({ limit: 5 });
    // Counted without the 7 day window, so an older row still shows here.
    const unresolvedTotal = unresolvedCount();
    const lines = unresolved.map(
      (row) =>
        `#${row.id} ${row.kind} \`${row.target || 'no target'}\` · ${row.status} · <t:${Math.floor(row.created_at / 1000)}:R>`,
    );
    if (unresolvedTotal > unresolved.length) lines.push(`…and ${unresolvedTotal - unresolved.length} more`);
    const unresolvedValue = lines.length ? lines.join('\n') : 'none';

    const db = getDb();
    const migrations = db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n;
    const guilds = db.prepare('SELECT COUNT(*) AS n FROM guilds').get().n;
    const pending = unresolvedTotal;

    const previewRun = getPreviewHealthRun(ctx.guildId);
    const previewLine = previewRun
      ? `${previewRun.issue_count === 0 ? '✅ OK' : `⚠️ ${previewRun.issue_count} issue(s)`} · <t:${Math.floor(previewRun.checked_at / 1000)}:R>${previewRun.auto_fixed ? ' · index rebuilt' : ''}`
      : 'not checked yet';

    const backupsDir = join(dirname(env.databasePath), 'backups');
    const backups = existsSync(backupsDir)
      ? readdirSync(backupsDir).filter((file) => file.endsWith('.db')).sort()
      : [];

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: 'AstroBot status',
          color: pending > 0 ? COLORS.warning : COLORS.success,
          fields: [
            { name: 'Uptime', value: `${hours}h ${minutes}m`, inline: true },
            { name: 'Guilds', value: String(guilds), inline: true },
            { name: 'Migrations', value: String(migrations), inline: true },
            { name: 'RCON', value: rconLines.join('\n').slice(0, 1000) },
            { name: 'Preview health', value: previewLine },
            { name: 'Deliveries (7 days)', value: deliveryLine },
            { name: 'Needs a check (any age)', value: unresolvedValue.slice(0, 1000) },
            { name: 'Last backup', value: backups.length ? backups.at(-1) : 'none yet' },
          ],
          footer: 'Delivery rows marked unconfirmed are not resent: check the game first',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
