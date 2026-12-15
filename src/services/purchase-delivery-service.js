import { grantMembership } from '../db/repositories/memberships.js';
import { DAY_MS } from '../config/plans.js';
import { createLogger } from '../core/logger.js';
import { credit } from './economy-service.js';
import { addItem } from '../db/repositories/inventory.js';
import { setPremium } from '../db/repositories/battlepass.js';
import { getLink } from '../db/repositories/links.js';
import { buildKitCommand } from './kit-service.js';
import { applyPaidPlan, guildPlan } from './plan-service.js';
import { grantSeatAddonOnce } from '../db/repositories/addon-grants.js';

const log = createLogger('purchase-delivery');

/**
 * Delivers a paid product to a Discord account. Products are passed in by the
 * caller; there is no external storefront or webhook integration.
 */
export async function deliverPurchase({
  client = null,
  rconManager = null,
  guildId,
  userId,
  product,
  transactionId = null,
  subscriptionRef = null,
}) {
  const delivered = [];

  if (product.premium || product.premiumBattlePass) {
    setPremium(guildId, userId, true);
    delivered.push('premium battle pass');
  }

  if (product.coins) {
    credit({
      guildId,
      userId,
      amount: Number(product.coins),
      kind: 'shop_purchase',
      respectCap: product.respectCap !== false,
      metadata: { transactionId, productId: product.id },
    });
    delivered.push(`${product.coins} coins`);
  }

  if (product.kit) {
    addItem({ guildId, userId, itemKey: `kit:${product.kit}`, quantity: 1, metadata: { source: 'store' } });
    const connection = rconManager?.connectionFor(guildId);
    const link = getLink(guildId, userId);
    if (connection && link?.gamertag) {
      await connection.send(buildKitCommand({ kitName: product.kit, gamertag: link.gamertag })).catch((error) => {
        log.warn(`Kit delivery over RCON failed for ${userId}`, error);
      });
    }
    delivered.push(`kit ${product.kit}`);
  }

  if (product.seatAddon) {
    const days = Math.max(1, Number(product.seatDays) || 30);
    const currentPlan = guildPlan(guildId);
    const tier = currentPlan.id === 'basic' ? 'pro' : currentPlan.id;
    // Recurring seat add-ons are one entitlement per subscription. The first
    // invoice adds the seat; later renewals reuse the same subscription id.
    const grant = grantSeatAddonOnce({
      provider: 'store',
      grantedBy: 'store',
      providerRef: String(subscriptionRef || transactionId || '').trim(),
      guildId,
      userId,
      productId: product.id,
      seats: 1,
      tier,
      expiresAt: Date.now() + days * DAY_MS,
    });
    delivered.push(grant.granted ? 'extra Discord server seat' : 'extra Discord server seat already active');
  }

  if (product.membershipTier) {
    const days = Math.max(1, Number(product.membershipDays) || 30);
    const expiresAt = Date.now() + days * 86_400_000;
    grantMembership({
      userId,
      tier: product.membershipTier,
      grantedBy: 'store',
      expiresAt,
    });
    applyPaidPlan({ guildId, tier: product.membershipTier, days, source: 'store', ownerId: userId });
    delivered.push(`${product.membershipTier} plan (${days}d)`);
  }

  if (product.roleId) {
    const guild = await client?.guilds?.fetch?.(guildId).catch(() => null);
    const member = guild ? await guild.members.fetch(userId).catch(() => null) : null;
    if (member) await member.roles.add(product.roleId, `Store purchase ${transactionId ?? ''}`.trim()).catch(() => null);
    delivered.push(`role ${product.roleId}`);
  }

  return delivered;
}
