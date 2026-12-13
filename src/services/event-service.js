import { getGuildSettings, listGuilds, patchGuildSetting } from '../db/repositories/guilds.js';
import { listLinks } from '../db/repositories/links.js';
import { credit } from './economy-service.js';
import { createLogger } from '../core/logger.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { formatCoins } from '../utils/format.js';

const log = createLogger('events');

/**
 * Automatic gift drop.
 *
 * On its interval, every linked player who is online right now gets the
 * configured coins, and the guild's gift channel gets a short message. The
 * last drop time lives in guild settings, so a restart cannot pay again, and
 * one person is paid once per cycle even when they have two links or share a
 * wallet across guilds.
 */
export async function runGiftDrops({ client = null, rconManager = null, now = Date.now() } = {}) {
  const guilds = listGuilds({ limit: 1000 }).map((guild) => guild.id);
  const paidUsers = new Set();
  let drops = 0;

  for (const guildId of guilds) {
    const settings = getGuildSettings(guildId);
    const config = settings.events ?? {};
    if (config.giftEnabled !== true) continue;

    const amount = Math.max(0, Math.trunc(Number(config.giftAmount) || 0));
    if (amount <= 0) continue;

    const interval = Math.max(5, Number(config.giftIntervalMinutes) || 60) * 60_000;
    const last = Number(config.lastGiftAt) || 0;
    if (now - last < interval) continue;

    const online = new Set((rconManager?.onlinePlayers?.(guildId) ?? []).map((name) => String(name).toLowerCase()));
    if (online.size === 0) continue;

    const paidTags = new Set();
    const paid = [];
    for (const link of listLinks(guildId)) {
      const tag = String(link.gamertag ?? '').toLowerCase();
      if (!tag || !online.has(tag)) continue;
      // One pay per gamertag and per person: two links or two guilds must not
      // multiply the drop.
      if (paidTags.has(tag) || paidUsers.has(link.user_id)) continue;
      try {
        credit({ guildId, userId: link.user_id, amount, kind: 'event_gift', respectCap: false });
        paidTags.add(tag);
        paidUsers.add(link.user_id);
        paid.push(link.gamertag);
      } catch (error) {
        log.warn(`gift drop failed for ${link.gamertag}`, error);
      }
    }

    if (paid.length === 0) continue;

    patchGuildSetting(guildId, 'events.lastGiftAt', now);
    drops += 1;
    log.info(`Gift drop in ${guildId}: ${paid.length} player(s) got ${amount} each.`);

    const channelId = config.giftChannelId;
    if (channelId && client?.channels?.fetch) {
      const channel = await client.channels.fetch(channelId).catch(() => null);
      await channel
        ?.send?.({
          embeds: [
            buildEmbed({
              title: 'Gift drop',
              color: COLORS.success,
              description: `${paid.length} online player(s) each got ${formatCoins(amount, settings.economy.currency)}.`,
              fields: [{ name: 'Players', value: paid.slice(0, 15).join(', ') }],
              footer: 'Link your gamertag with /link to join the next drop',
            }),
          ],
          allowedMentions: { parse: [] },
        })
        .catch((error) => log.warn(`gift drop message failed for ${guildId}`, error));
    }
  }

  return { drops };
}
