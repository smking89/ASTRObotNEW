import { getDb } from '../db/index.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { createLogger } from '../core/logger.js';
import { normalizeStructureName } from './template-builder.js';

const log = createLogger('analytics:alerts');
const WEEK = 7 * 86_400_000;

/** Staff channel for insights: review channel, mod log, then the staff hub. */
function alertChannelId(settings, guild) {
  const configured = settings?.staff?.reviewChannelId ?? settings?.channels?.modLog ?? settings?.channels?.broadcasts;
  if (configured) return configured;
  const hub = guild?.channels?.cache?.find?.(
    (channel) => /staff[- ]?hub|staff/i.test(normalizeStructureName(channel.name)) && channel.isTextBased?.(),
  );
  return hub?.id ?? null;
}

function lastSent(guildId, kind) {
  try {
    return Number(
      getDb().prepare('SELECT last_sent_at FROM analytics_alerts WHERE guild_id = ? AND kind = ?').get(String(guildId), kind)
        ?.last_sent_at,
    );
  } catch {
    return 0;
  }
}

function markSent(guildId, kind, at) {
  getDb()
    .prepare(
      `INSERT INTO analytics_alerts (guild_id, kind, last_sent_at) VALUES (?, ?, ?)
       ON CONFLICT (guild_id, kind) DO UPDATE SET last_sent_at = excluded.last_sent_at`,
    )
    .run(String(guildId), kind, at);
}

/**
 * Weekly drop-off report. A linked player who has not spawned for 48 hours in
 * the current wipe is a churn risk; the alert groups them so staff can reach
 * out before they leave for good.
 */
export async function runDropOffAlerts({ client, now = Date.now() } = {}) {
  if (!client?.guilds?.cache) return 0;
  const db = getDb();
  let sent = 0;

  for (const guild of client.guilds.cache.values()) {
    try {
      if (now - lastSent(guild.id, 'drop-off') < WEEK) continue;
      const settings = getGuildSettings(guild.id);
      const channelId = alertChannelId(settings, guild);
      if (!channelId) continue;

      const idle = db
        .prepare(
          `SELECT p.user_id, l.gamertag, p.last_playtime_at
           FROM players p JOIN player_links l ON l.user_id = p.user_id AND l.guild_id = p.guild_id
           WHERE p.guild_id = ? AND p.last_playtime_at IS NOT NULL
             AND p.last_playtime_at < ? AND p.last_playtime_at >= ?
           ORDER BY p.last_playtime_at ASC LIMIT 20`,
        )
        .all(guild.id, now - 48 * 3_600_000, now - 30 * 86_400_000);
      if (idle.length === 0) continue;

      const channel = await guild.channels.fetch(channelId).catch(() => null);
      if (!channel?.isTextBased?.()) continue;

      await channel.send({
        embeds: [
          buildEmbed({
            title: '⚠️ Drop-off watch',
            color: COLORS.warning,
            description: `${idle.length} linked player(s) have not played for 48 hours or more. A quick ping can bring them back.`,
            fields: [
              {
                name: 'Players',
                value: idle
                  .slice(0, 10)
                  .map((row) => `<@${row.user_id}> · **${row.gamertag}** · last seen <t:${Math.floor(Number(row.last_playtime_at) / 1000)}:R>`)
                  .join('\n')
                  .slice(0, 1024),
              },
            ],
            footer: 'AstroBot weekly server intelligence · run /analytics for the full picture',
          }),
        ],
        allowedMentions: { parse: [] },
      });
      markSent(guild.id, 'drop-off', now);
      sent += 1;
    } catch (error) {
      log.warn(`Drop-off alert failed for ${guild.id}: ${error.message}`);
    }
  }
  return sent;
}
