import { ButtonStyle, MessageFlags } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, modal, navRow, row, userSelect } from '../ui/components.js';
import { getPurchase } from '../db/repositories/vip-purchases.js';
import { ValidationError } from '../core/errors.js';
import { hasAccess } from '../core/permissions.js';
import {
  claimFreeItem,
  closePurchaseTicket,
  deliverPurchase,
  openPurchaseTicket,
  refundPurchase,
  vipItemFinalPrice,
  vipStoreItems,
} from '../services/vip-store-service.js';

import { icon } from '../ui/icons.js';
/**
 * Buyer purchase buttons.
 *
 * "I paid" opens a private receipt ticket. Staff press "Delivered" in that
 * ticket, which adds the role and starts the timed-role countdown. The buyer
 * can also close their own ticket after delivery.
 */
export default {
  id: 'vip-buy',
  access: 'player',
  async execute(ctx) {
    const [action, purchaseId] = ctx.args;

    if (action === 'claim') {
      const item = vipStoreItems(ctx.guildId).find((entry) => entry.id === purchaseId);
      if (!item) throw new ValidationError('That kit is no longer in the store.');
      const member = ctx.member ?? (await ctx.guild.members.fetch(ctx.userId).catch(() => null));
      if (!member) throw new ValidationError('I could not find you in this server.');
      const result = await claimFreeItem({ guild: ctx.guild, member, item });
      const roleLine = result.roleAdded
        ? result.expiresAt
          ? `Role added. It ends <t:${Math.floor(result.expiresAt / 1000)}:R>.`
          : 'Role added with no end date.'
        : 'The role was not added. Ask staff to check my role position.';
      return ctx.reply({
        embeds: [
          buildEmbed({
            title: '🎁 Free kit claimed',
            color: COLORS.success,
            description: `**${item.name}** is yours.\n${roleLine}`,
            footer: `Purchase ${result.purchase.id}`,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (action === 'paid') {
      const item = vipStoreItems(ctx.guildId).find((entry) => entry.id === purchaseId);
      if (!item) throw new ValidationError('That kit is no longer in the store.');
      if (vipItemFinalPrice(item) === 0) throw new ValidationError('That kit is free. Press **Claim free kit**.');
      const member = ctx.member ?? (await ctx.guild.members.fetch(ctx.userId).catch(() => null));
      if (!member) throw new ValidationError('I could not find you in this server.');
      const result = await openPurchaseTicket({ guild: ctx.guild, member, item });
      const text = result.existing
        ? `You already have a ticket for this kit: <#${result.channel.id}>`
        : `Your private receipt ticket is open: <#${result.channel.id}>\nAttach the Cash App receipt **image** there. Staff will check it and give you the role.`;
      return ctx.reply({
        embeds: [
          buildEmbed({
            title: '🧾 Purchase logged',
            color: COLORS.gold,
            description: text,
            footer: `Purchase ${result.purchase.id}`,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (action === 'gift') {
      const item = vipStoreItems(ctx.guildId).find((entry) => entry.id === purchaseId);
      if (!item) throw new ValidationError('That kit is no longer in the store.');
      return ctx.reply({
        embeds: [
          buildEmbed({
            title: '🎁 Gift this kit',
            color: COLORS.gold,
            description: `Pick the member who gets **${item.name}**. You pay; the role goes to them.`,
          }),
        ],
        components: [
          row(
            userSelect({
              id: customId('vip-buy', 'giftpick', item.id),
              placeholder: 'Choose the member',
            }),
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (action === 'giftpick') {
      const item = vipStoreItems(ctx.guildId).find((entry) => entry.id === purchaseId);
      if (!item) throw new ValidationError('That kit is no longer in the store.');
      if (vipItemFinalPrice(item) === 0) throw new ValidationError('Free kits cannot be gifted. Use **Claim free kit**.');
      const recipientId = String(ctx.values?.[0] ?? '');
      if (!recipientId) throw new ValidationError('Choose a member first.');
      const member = ctx.member ?? (await ctx.guild.members.fetch(ctx.userId).catch(() => null));
      if (!member) throw new ValidationError('I could not find you in this server.');
      const result = await openPurchaseTicket({ guild: ctx.guild, member, item, giftTo: recipientId });
      return ctx.reply({
        embeds: [
          buildEmbed({
            title: '🎁 Gift ticket open',
            color: COLORS.gold,
            description: `Your ticket is <#${result.channel.id}>.\nPay $${result.purchase.price} on Cash App and attach the receipt image there. Staff will give **${item.name}** to <@${recipientId}>.`,
            footer: `Purchase ${result.purchase.id}`,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (action === 'coupon') {
      const item = vipStoreItems(ctx.guildId).find((entry) => entry.id === purchaseId);
      if (!item) throw new ValidationError('That kit is no longer in the store.');
      return ctx.modal(
        modal({
          id: customId('vip-buy', 'couponsave', item.id),
          title: `Coupon · ${item.name}`,
          fields: [{ id: 'code', label: 'Coupon code', required: true, maxLength: 24, placeholder: 'SAVE20' }],
        }),
      );
    }

    if (action === 'couponsave') {
      const item = vipStoreItems(ctx.guildId).find((entry) => entry.id === purchaseId);
      if (!item) throw new ValidationError('That kit is no longer in the store.');
      if (vipItemFinalPrice(item) === 0) throw new ValidationError('Free kits do not need a coupon.');
      const member = ctx.member ?? (await ctx.guild.members.fetch(ctx.userId).catch(() => null));
      if (!member) throw new ValidationError('I could not find you in this server.');
      const result = await openPurchaseTicket({
        guild: ctx.guild,
        member,
        item,
        couponCode: ctx.option('code'),
      });
      return ctx.reply({
        embeds: [
          buildEmbed({
            title: '🏷️ Coupon applied',
            color: COLORS.gold,
            description: `Your ticket is <#${result.channel.id}>.\nThe price is now **$${result.purchase.price}**. Pay that amount on Cash App and attach the receipt image in the ticket.`,
            footer: `Purchase ${result.purchase.id}`,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    const purchase = purchaseId ? getPurchase(purchaseId) : null;
    if (!purchase) throw new ValidationError('That purchase was not found.');

    if (action === 'refund') {
      if (!hasAccess(ctx.grants, 'staff')) throw new ValidationError('Only staff can refund a purchase.');
      if (purchase.status !== 'delivered') throw new ValidationError('Only a delivered purchase can be refunded.');
      return ctx.reply({
        embeds: [
          buildEmbed({
            title: '↩️ Refund this purchase?',
            color: COLORS.warning,
            description: `**${purchase.item_name}** for <@${purchase.gift_to ?? purchase.buyer_id}>. The role is removed and the stock goes back up.`,
          }),
        ],
        components: [
          row(
            button({
              id: customId('vip-buy', 'refundyes', purchase.id),
              label: 'Yes, refund',
              emoji: icon('back'),
              style: ButtonStyle.Danger,
            }),
            button({
              id: customId('vip-buy', 'refundno', purchase.id),
              label: 'No',
              emoji: icon('close'),
              style: ButtonStyle.Secondary,
            }),
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (action === 'refundno') {
      return ctx.reply({
        embeds: [buildEmbed({ title: 'Refund cancelled', color: COLORS.neutral, description: 'The purchase stays delivered.' })],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (action === 'refundyes') {
      if (!hasAccess(ctx.grants, 'staff')) throw new ValidationError('Only staff can refund a purchase.');
      await ctx.deferUpdate().catch(() => null);
      const result = await refundPurchase({ guild: ctx.guild, purchaseId, actorId: ctx.userId });
      await ctx.channel
        ?.send({
          embeds: [
            buildEmbed({
              title: '↩️ Purchase refunded',
              color: COLORS.neutral,
              description: `**${purchase.item_name}** was refunded by <@${ctx.userId}>. The role was removed and the stock is back.`,
            }),
          ],
        })
        .catch(() => null);
      return ctx.followUp(
        {
          embeds: [
            buildEmbed({
              title: '↩️ Refunded',
              color: COLORS.success,
              description: `${result.roleRemoved ? 'The role was removed.' : 'The member had no role to remove.'} Stock is back up.`,
            }),
          ],
          flags: MessageFlags.Ephemeral,
        },
        { ephemeral: true },
      );
    }

    if (action === 'deliver') {
      if (!hasAccess(ctx.grants, 'staff')) throw new ValidationError('Only staff can mark a purchase delivered.');
      if (purchase.status !== 'pending') throw new ValidationError('That purchase is already handled.');
      await ctx.deferUpdate().catch(() => null);
      const result = await deliverPurchase({ guild: ctx.guild, purchaseId, actorId: ctx.userId });
      const roleLine = result.roleAdded
        ? result.expiresAt
          ? `Role added. It ends <t:${Math.floor(result.expiresAt / 1000)}:R>.`
          : 'Role added with no end date.'
        : 'The role was not added. Check my role position and the kit role.';
      await ctx.channel
        ?.send({
          embeds: [
            buildEmbed({
              title: '✅ Purchase delivered',
              color: COLORS.success,
              description: `${roleLine}\nStock is now updated. Close this ticket when you are done.`,
            }),
          ],
        })
        .catch(() => null);
      return ctx.followUp(
        {
          embeds: [
            buildEmbed({
              title: '✅ Delivered',
              color: COLORS.success,
              description: `**${purchase.item_name}** for <@${purchase.gift_to ?? purchase.buyer_id}> is marked sold.\n${roleLine}`,
            }),
          ],
          flags: MessageFlags.Ephemeral,
        },
        { ephemeral: true },
      );
    }

    if (action === 'close') {
      const isBuyer = String(ctx.userId) === String(purchase.buyer_id);
      if (!isBuyer && !hasAccess(ctx.grants, 'staff')) {
        throw new ValidationError('Only the buyer or staff can close this ticket.');
      }
      await closePurchaseTicket({ guild: ctx.guild, channel: ctx.channel, purchaseId, actorId: ctx.userId });
      return ctx.reply({
        embeds: [
          buildEmbed({
            title: '🔒 Ticket closed',
            color: COLORS.neutral,
            description: 'The purchase stays in the store log. The buyer can no longer see this channel.',
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    return ctx.reply({
      embeds: [buildEmbed({ title: 'Nothing to do', color: COLORS.neutral, description: 'Use the buttons on the store card.' })],
      flags: MessageFlags.Ephemeral,
      components: [navRow({ showRefresh: false })],
    });
  },
};
