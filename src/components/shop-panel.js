import { MessageFlags } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { getLink } from '../db/repositories/links.js';
import { runtime } from '../core/runtime.js';
import { balances, credit, debit } from '../services/economy-service.js';
import { addItem } from '../db/repositories/inventory.js';
import { deliverItemProduct, itemProductTarget } from '../services/shop-delivery.js';
import { provideKit } from '../services/kit-service.js';
import { combatLockFor } from '../services/combat-service.js';
import { adjustStock, applyRestock, isSoldOut } from '../services/shop-stock.js';
import { countPurchasesSince, recordPurchase } from '../db/repositories/shop.js';
import { maybeAlertLowStock } from '../services/shop-alerts.js';
import { createLogger } from '../core/logger.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { formatCoins } from '../utils/format.js';
import { ValidationError } from '../core/errors.js';
import { modal, customId } from '../ui/components.js';
import { parseIntStrict } from '../utils/parse.js';
import { bidOnProduct, minimumBid, getOpenAuction, productMinimumBid, notifyOutbidResult } from '../services/shop-auction-service.js';

const log = createLogger('shop');

/**
 * Purchases that are still being processed, keyed guild:user:product, with the
 * start time. An old entry never blocks a buyer: it expires after ten seconds,
 * so a failed step cannot lock a member out of a product until a restart.
 */
const purchasesInFlight = new Map();
const PURCHASE_GUARD_MS = 10_000;

/** /shop panel buttons. */
export default {
  id: 'shop',
  access: 'player',
  async execute(ctx) {
    const [action, productId, categoryArg] = ctx.args;
    const settings = getGuildSettings(ctx.guildId);
    const products = applyRestock(ctx.guildId, settings.shop.products ?? []);

    if (action === 'cat') {
      return ctx.panel('shop', { category: ctx.values?.[0] });
    }

    if (action === 'search') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('shop', 'search'),
            title: 'Search the shop catalog',
            fields: [
              {
                id: 'query',
                label: 'Item name or category',
                placeholder: 'assault rifle, explosives…',
                required: true,
                maxLength: 100,
              },
            ],
          }),
        );
      }

      const query = String(ctx.option('query') ?? '').trim();
      if (query.length < 2) throw new ValidationError('Type at least two characters to search the catalog.');
      return ctx.panel('shop', { query });
    }

    if (action === 'select') {
      return ctx.panel('shop', { selected: ctx.values?.[0], category: categoryArg || undefined });
    }

    if (action === 'bid') {
      if (!settings.shop.enabled) throw new ValidationError('The shop is currently disabled.');

      const product = products.find((entry) => String(entry.id) === String(productId));
      if (!product || product.mode !== 'auction') throw new ValidationError('That product is not an auction.');
      if (isSoldOut(product)) throw new ValidationError('That product is sold out. Check back after a restock.');

      if (product.requiredRoleId) {
        const member = await ctx.guild.members.fetch(ctx.userId).catch(() => null);
        if (!member?.roles?.cache?.has?.(product.requiredRoleId)) {
          throw new ValidationError(`That product requires the <@&${product.requiredRoleId}> role.`);
        }
      }

      const auction = getOpenAuction(ctx.guildId, product.id);
      const minimum = auction ? minimumBid(auction) : productMinimumBid(product);

      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('shop', 'bid', product.id),
            title: `Bid on ${String(product.name ?? 'item').slice(0, 40)}`,
            fields: [
              {
                id: 'amount',
                label: `Bid amount (minimum ${minimum})`,
                placeholder: String(minimum),
                required: true,
                maxLength: 12,
              },
            ],
          }),
        );
      }

      const amount = parseIntStrict(ctx.option('amount'), { min: minimum, max: 100_000_000, label: 'bid' });
      const placed = bidOnProduct({ guildId: ctx.guildId, userId: ctx.userId, product, amount, settings });

      // Tell the player who just lost the top spot that their coins are back.
      notifyOutbidResult({
        client: ctx.client,
        guildId: ctx.guildId,
        result: placed,
        productName: product.name,
        currency: settings.economy?.currency ?? 'coins',
      }).catch(() => null);

      return ctx.reply({
        embeds: [
          buildEmbed({
            title: 'Bid placed',
            description: `**${product.name}** at ${formatCoins(placed.high_bid)}. The clock ends <t:${Math.floor(placed.closes_at / 1000)}:R>. If someone outbids you, the coins go back to your wallet.`,
            color: COLORS.success,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (action === 'buy') {
      if (!settings.shop.enabled) throw new ValidationError('The shop is currently disabled.');

      const product = products.find((entry) => String(entry.id) === String(productId));
      if (!product) throw new ValidationError('That product is no longer available.');
      if (product.mode === 'auction') throw new ValidationError('That product is an auction. Use the bid button.');
      if (isSoldOut(product)) throw new ValidationError('That product is sold out. Check back after a restock.');

      if (product.requiredRoleId) {
        const member = await ctx.guild.members.fetch(ctx.userId).catch(() => null);
        if (!member?.roles?.cache?.has?.(product.requiredRoleId)) {
          throw new ValidationError(`That product requires the <@&${product.requiredRoleId}> role.`);
        }
      }

      if (product.limitPerMember) {
        const windowHours = Math.max(1, Number(product.limitWindowHours) || 24);
        const used = countPurchasesSince(ctx.guildId, ctx.userId, product.id, Date.now() - windowHours * 3_600_000);
        if (used >= Number(product.limitPerMember)) {
          throw new ValidationError(
            `Purchase limit reached for **${product.name}** — ${product.limitPerMember} per ${windowHours}h. Try again later or ask an admin for a restock.`,
          );
        }
      }

      const price = Math.max(0, Number(product.price) || 0);
      const isItem = Boolean(product.shortname);

      // Combat Lock and delivery preconditions are checked before any debit,
      // so a locked buyer gets the exact timer and never needs a refund.
      if (isItem || product.kit) {
        const lock = combatLockFor({ guildId: ctx.guildId, userId: ctx.userId, feature: 'kits', settings });
        if (lock) throw new ValidationError(lock.message);
      }
      if (isItem) itemProductTarget(ctx.guildId, ctx.userId);

      const account = balances(ctx.guildId, ctx.userId);
      if (account.wallet < price) throw new ValidationError(`You need ${formatCoins(price - account.wallet)} more.`);

      // Two quick presses must not charge twice: the first purchase is still
      // waiting for the console while the second arrives.
      const purchaseKey = `${ctx.guildId}:${ctx.userId}:${product.id}`;
      const startedAt = purchasesInFlight.get(purchaseKey);
      if (startedAt && Date.now() - startedAt < PURCHASE_GUARD_MS) {
        throw new ValidationError('That purchase is already processing. Wait for the receipt.');
      }
      purchasesInFlight.set(purchaseKey, Date.now());
      if (purchasesInFlight.size > 500) {
        for (const [key, at] of purchasesInFlight) {
          if (Date.now() - at >= PURCHASE_GUARD_MS) purchasesInFlight.delete(key);
        }
      }

      // Acknowledge before the charge: the console reply can take a few seconds,
      // and a failed ack after the debit would take coins with no delivery.
      if (isItem) await ctx.defer({ ephemeral: true });

      if (price > 0) debit({ guildId: ctx.guildId, userId: ctx.userId, amount: price, kind: 'shop_purchase' });

      const delivered = [];

      if (isItem) {
        try {
          const result = await deliverItemProduct({
            guildId: ctx.guildId,
            userId: ctx.userId,
            product,
            actor: {
              id: ctx.userId,
              member: ctx.member ?? null,
              grants: ctx.grants ?? null,
              guild: ctx.guild ?? null,
              client: ctx.client ?? null,
            },
          });
          delivered.push(
            result.confirmation === 'confirmed'
              ? `**x${result.quantity} ${product.name}** to \`${result.gamertag}\` in game (server confirmed)`
              : `**x${result.quantity} ${product.name}** to \`${result.gamertag}\` in game (sent, not confirmed by the server)`,
          );
        } catch (error) {
          purchasesInFlight.delete(purchaseKey);
          if (price > 0) {
            credit({ guildId: ctx.guildId, userId: ctx.userId, amount: price, kind: 'shop_refund', respectCap: false });
          }
          log.warn(`Item delivery failed for ${ctx.userId}; refunded ${price}`, error);
          if (error instanceof ValidationError && (/Combat Locked/i.test(error.message) || /^Admin Scope/.test(error.message))) throw error;
          throw new ValidationError('The server rejected the delivery, so your purchase was refunded. Try again in a moment.');
        }
      }

      if (product.coins) {
        credit({ guildId: ctx.guildId, userId: ctx.userId, amount: Number(product.coins), kind: 'shop_coins', respectCap: false });
        delivered.push(formatCoins(product.coins));
      }

      if (product.kit) {
        const kit = (settings.misc.kits ?? []).find(
          (entry) => String(entry.name).toLowerCase() === String(product.kit).toLowerCase(),
        );
        if (kit) {
          let result;
          try {
            result = await provideKit({
              guildId: ctx.guildId,
              userId: ctx.userId,
              kit: { ...kit, price: 0 },
              gamertag: getLink(ctx.guildId, ctx.userId)?.gamertag ?? null,
              connection: runtime.rconManager?.connectionFor?.(ctx.guildId) ?? null,
              actorId: ctx.userId,
              actorMember: ctx.member ?? null,
              actorGrants: ctx.grants ?? null,
              guild: ctx.guild ?? null,
              client: ctx.client ?? null,
              source: 'Shop purchase',
            });
          } catch (error) {
            purchasesInFlight.delete(purchaseKey);
            if (price > 0) {
              credit({ guildId: ctx.guildId, userId: ctx.userId, amount: price, kind: 'shop_refund', respectCap: false });
            }
            log.warn(`Kit delivery failed for ${ctx.userId}; refunded ${price}`, error);
            throw new ValidationError('The kit could not be delivered, so your purchase was refunded.');
          }
          if (result.refused) {
            purchasesInFlight.delete(purchaseKey);
            if (price > 0) {
              credit({ guildId: ctx.guildId, userId: ctx.userId, amount: price, kind: 'shop_refund', respectCap: false });
            }
            throw new ValidationError('The server refused the kit delivery, so your purchase was refunded.');
          }
          delivered.push(result.delivered ? `kit \`${kit.name}\` in game` : `kit \`${kit.name}\` queued`);
        } else {
          addItem({ guildId: ctx.guildId, userId: ctx.userId, itemKey: `kit:${product.kit}`, quantity: 1, metadata: { productId: product.id } });
          delivered.push(`kit \`${product.kit}\``);
        }
      }

      if (product.roleId) {
        const member = await ctx.guild.members.fetch(ctx.userId).catch(() => null);
        if (member) await member.roles.add(product.roleId, `Shop purchase: ${product.name}`).catch(() => null);
        delivered.push(`role <@&${product.roleId}>`);
      }

      if (delivered.length === 0) delivered.push('order recorded (no auto-delivery configured)');

      // Stock only comes off after delivery succeeds, so a failed item delivery
      // never consumes a unit.
      const remaining = adjustStock(ctx.guildId, product.id, -1);
      await maybeAlertLowStock({ client: ctx.client, guildId: ctx.guildId, product, stock: remaining });
      recordPurchase({
        guildId: ctx.guildId,
        userId: ctx.userId,
        productId: product.id,
        quantity: product.quantity ?? 1,
        price,
      });
      purchasesInFlight.delete(purchaseKey);

      return ctx.reply({
        embeds: [
          buildEmbed({
            title: 'Purchase complete',
            description: `Bought **${product.name}** for ${formatCoins(price)}.\nDelivered: ${delivered.join(', ')}.`,
            color: COLORS.success,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    return ctx.panel('shop');
  },
};
