import { credit } from './economy-service.js';
import { createLogger } from '../core/logger.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { formatCoins } from '../utils/format.js';

const log = createLogger('events');

/** Streak counters per guild and user: `${guildId}:${userId}`. */
const streaks = new Map();

/** `"3:250,5:500,10:1500"` -> `[{ kills: 3, coins: 250 }, ...]` */
export function parseRewards(text) {
  return String(text ?? '')
    .split(',')
    .map((part) => part.split(':').map((value) => Number.parseInt(value.trim(), 10)))
    .filter(([kills, coins]) => Number.isFinite(kills) && kills > 0 && Number.isFinite(coins) && coins > 0)
    .map(([kills, coins]) => ({ kills, coins }))
    .sort((a, b) => a.kills - b.kills);
}

async function announce({ client, settings, server, text }) {
  const channelId = settings.events?.eventChannelId;
  if (!channelId || !client?.channels?.fetch) return;
  const channel = await client.channels.fetch(channelId).catch(() => null);
  await channel
    ?.send?.({
      embeds: [buildEmbed({ title: 'Killstreak', description: text, color: COLORS.success })],
      allowedMentions: { parse: [] },
    })
    .catch(() => null);
  await server?.send?.(`say ${text}`).catch(() => null);
}

/**
 * Counts a player kill for the killer, resets the victim's streak, and pays the
 * configured reward when a streak reaches a tier. One payment per tier per run,
 * so a 10 streak pays 3, 5 and 10 once each.
 */
export async function recordKillStreak({ guildId, killerId, victimId, killerName, npc = false, settings, server = null, client = null }) {
  const config = settings?.events ?? {};
  if (victimId) streaks.delete(`${guildId}:${victimId}`);
  if (npc || !killerId || config.killstreakEnabled !== true) return null;

  const key = `${guildId}:${killerId}`;
  const entry = streaks.get(key) ?? { count: 0, awarded: new Set() };
  entry.count += 1;
  streaks.set(key, entry);

  // Pay every tier this streak has passed and not paid yet. A missed kill event
  // or a failed credit then costs nothing: the next kill pays the tier.
  const rewards = parseRewards(config.killstreakRewards);
  const due = rewards.filter((tier) => tier.kills <= entry.count && !entry.awarded.has(tier.kills));
  if (due.length === 0) return { count: entry.count };

  const coins = due.reduce((total, tier) => total + tier.coins, 0);
  let paid = false;
  try {
    credit({ guildId, userId: killerId, amount: coins, kind: 'event_killstreak', respectCap: false });
    for (const tier of due) entry.awarded.add(tier.kills);
    paid = true;
  } catch (error) {
    log.warn(`killstreak reward failed for ${killerId}`, error);
  }

  log.info(`${killerName ?? killerId} reached a ${entry.count} kill streak in ${guildId}${paid ? ` (+${coins})` : ''}.`);
  if (paid) {
    const amount = formatCoins(coins, settings.economy?.currency);
    await announce({
      client,
      settings,
      server,
      text: `${killerName ?? 'A player'} is on a ${entry.count} kill streak! +${amount}`,
    });
  }
  return { count: entry.count, coins: paid ? coins : 0 };
}
