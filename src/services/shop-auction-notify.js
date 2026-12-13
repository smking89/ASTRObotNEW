import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { formatCoins } from '../utils/format.js';
import { createLogger } from '../core/logger.js';
import { getPref } from '../db/repositories/prefs.js';

const log = createLogger('shop:auction');

/** Players can turn auction DMs off with `/notifications auction_dms:false`. */
export function auctionDmsEnabled(guildId, userId) {
  return getPref(guildId, userId, 'auctionDms', 'on') !== 'off';
}

/**
 * Direct messages about an auction.
 *
 * Every send is best-effort: a closed DM or a deleted user must never stop a
 * settlement, a refund or a staff cancel. The bot log keeps a debug line.
 */

async function send(client, userId, payload, { guildId = null } = {}) {
  if (!client?.users?.fetch || !userId) return false;
  if (guildId && !auctionDmsEnabled(guildId, userId)) return false;
  try {
    const user = await client.users.fetch(String(userId));
    await user.send(payload);
    return true;
  } catch (error) {
    log.debug(`Auction DM to ${userId} skipped: ${error.message}`);
    return false;
  }
}

function guildName(client, guildId) {
  return client?.guilds?.cache?.get?.(String(guildId))?.name ?? 'the server';
}

export async function notifyOutbid({ client, guildId, userId, productName, amount, currency = 'coins' }) {
  return send(client, userId, {
    embeds: [
      buildEmbed({
        title: 'You were outbid',
        description: `**${productName}** on ${guildName(client, guildId)} went above your bid.\n**${formatCoins(amount, currency)}** is back in your wallet. Open the shop to bid again.`,
        color: COLORS.warning,
      }),
    ],
  }, { guildId });
}

export async function notifyWon({ client, guildId, userId, productName, amount, currency = 'coins', note = null }) {
  return send(client, userId, {
    embeds: [
      buildEmbed({
        title: 'You won the auction',
        description: [`**${productName}** on ${guildName(client, guildId)} is yours for **${formatCoins(amount, currency)}**.`, note].filter(Boolean).join('\n'),
        color: COLORS.success,
      }),
    ],
  }, { guildId });
}

export async function notifyRefund({ client, guildId, userId, productName, amount, reason, currency = 'coins' }) {
  return send(client, userId, {
    embeds: [
      buildEmbed({
        title: 'Auction bid refunded',
        description: [
          `Your bid on **${productName}** (${guildName(client, guildId)}) was refunded.`,
          `**${formatCoins(amount, currency)}** is back in your wallet.`,
          reason ? `Reason: ${reason}.` : null,
        ]
          .filter(Boolean)
          .join('\n'),
        color: COLORS.neutral,
      }),
    ],
  }, { guildId });
}

export async function notifyRecovered({ client, guildId, userId, productName, amount, currency = 'coins' }) {
  return send(client, userId, {
    embeds: [
      buildEmbed({
        title: 'Auction delivery was cut off',
        description: [
          `The bot restarted while delivering **${productName}** from ${guildName(client, guildId)}.`,
          'The delivery was already sent, so check your inventory in game.',
          `Paid: **${formatCoins(amount, currency)}**. If the item is missing, open a ticket.`,
        ].join('\n'),
        color: COLORS.warning,
      }),
    ],
  }, { guildId });
}
