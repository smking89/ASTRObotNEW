import { getGuildSettings, listGuilds, patchGuildSetting } from '../db/repositories/guilds.js';
import { listLinks } from '../db/repositories/links.js';
import { placeBounty } from '../db/repositories/bounties.js';
import { balances, credit, debit } from './economy-service.js';
import { TREASURY_ID } from './marketplace-service.js';
import { assertBountyAllowed } from './voucher-service.js';
import { createLogger } from '../core/logger.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { formatCoins } from '../utils/format.js';

const log = createLogger('events');

/**
 * Automatic bounty.
 *
 * On its interval, one linked player who is online gets a free bounty on their
 * head and the event channel is told. Opt-in, and the timer is saved in guild
 * settings so a restart does not place a second bounty straight away.
 */
export async function runAutoBounties({ client = null, rconManager = null, now = Date.now() } = {}) {
  const guildIds = listGuilds({ limit: 1000 }).map((guild) => guild.id);
  let placed = 0;

  for (const guildId of guildIds) {
    const settings = getGuildSettings(guildId);
    const config = settings.events ?? {};
    if (config.autoBountyEnabled !== true) continue;

    const amount = Math.max(1, Math.trunc(Number(config.autoBountyAmount) || 500));
    const interval = Math.max(5, Number(config.autoBountyIntervalMinutes) || 120) * 60_000;
    const last = Number(config.lastAutoBountyAt) || 0;
    if (now - last < interval) continue;

    const online = new Set((rconManager?.onlinePlayers?.(guildId) ?? []).map((name) => String(name).toLowerCase()));
    if (online.size === 0) continue;

    const candidates = listLinks(guildId).filter((link) => {
      const tag = String(link.gamertag ?? '').toLowerCase();
      return tag && online.has(tag);
    });
    if (candidates.length === 0) continue;

    const target = candidates[Math.floor(Math.random() * candidates.length)];
    try {
      // The bounty is paid from the market treasury, so the event never mints
      // coins. An empty treasury skips the bounty instead of going negative.
      if (settings.bounties?.enabled === false) continue;
      // Fund check first: a bounty with no coins behind it must not burn a
      // player's bounty shield.
      if (balances(guildId, TREASURY_ID).wallet < amount) continue;
      assertBountyAllowed(guildId, target.user_id);
      debit({ guildId, userId: TREASURY_ID, amount, kind: 'bounty_escrow' });
      try {
        placeBounty({ guildId, targetId: target.user_id, placedBy: 'auto', amount });
      } catch (error) {
        // The row failed, so the coins go back to the treasury.
        credit({ guildId, userId: TREASURY_ID, amount, kind: 'bounty_refund', respectCap: false });
        throw error;
      }
    } catch (error) {
      log.warn(`auto bounty failed in ${guildId}`, error);
      continue;
    }

    patchGuildSetting(guildId, 'events.lastAutoBountyAt', now);
    placed += 1;
    log.info(`Auto bounty in ${guildId}: ${amount} on ${target.gamertag}.`);

    const text = `A bounty of ${formatCoins(amount, settings.economy.currency)} is on ${target.gamertag}. Hunt them down.`;
    const channelId = config.eventChannelId;
    if (channelId && client?.channels?.fetch) {
      const channel = await client.channels.fetch(channelId).catch(() => null);
      await channel
        ?.send?.({
          embeds: [buildEmbed({ title: 'Bounty placed', description: text, color: COLORS.warning })],
          allowedMentions: { parse: [] },
        })
        .catch(() => null);
    }
  }

  return { placed };
}
