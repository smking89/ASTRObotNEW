import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row } from '../ui/components.js';
import { relativeTimestamp, truncate } from '../utils/format.js';
import { listPurchases, purchaseStats } from '../db/repositories/vip-purchases.js';
import { listCoupons } from '../db/repositories/vip-coupons.js';
import {
  MAX_VIP_ITEMS,
  cashAppTagFor,
  cashAppTagIsPanelValue,
  vipItemBundle,
  vipItemDiscount,
  vipItemFinalPrice,
  vipItemPrice,
  vipItemRestockAt,
  vipItemRestockHours,
  vipItemRestockTo,
  vipItemRoleDays,
  vipItemSoldOut,
  vipItemStock,
  vipStoreItems,
  vipStoreSettings,
} from '../services/vip-store-service.js';

import { icon } from '../ui/icons.js';
const STATUS_LABEL = {
  pending: '🟡 Pending',
  delivered: '✅ Delivered',
  expired: '⌛ Expired',
  refunded: '↩️ Refunded',
};

function kitLine(item, index) {
  const base = vipItemPrice(item);
  const price = vipItemFinalPrice(item);
  const discount = vipItemDiscount(item);
  const stock = vipItemStock(item);
  const parts = [
    discount > 0 ? `$${price} (${discount}% off $${base})` : price > 0 ? `$${price}` : 'Free',
    vipItemSoldOut(item) ? 'sold out' : stock === null ? 'unlimited' : `${stock} left`,
    item.roleId ? `<@&${item.roleId}>` : 'no role',
    vipItemRoleDays(item) > 0 ? `${vipItemRoleDays(item)}d role` : 'permanent role',
  ];
  const bundle = vipItemBundle(item);
  if (bundle.length > 0) parts.push(`bundle: ${bundle.join(' + ')}`);
  return `\`${index + 1}\` **${item.name}** · ${parts.join(' · ')}`;
}

/**
 * Bot-owner VIP store editor.
 *
 * One kit is one public card in #vip-store: image, price, contents, the role
 * the buyer gets and a Cash App button. Saving a kit with an existing name
 * updates it, so a price or image change is one add.
 */
export default {
  id: 'vip-store-admin',
  async render({ ctx, params = {} }) {
    if (params.view === 'purchases') return purchaseView({ ctx, params });
    if (params.view === 'coupons') return couponView({ ctx, params });

    const items = vipStoreItems(ctx.guildId);
    const store = vipStoreSettings(ctx.guildId);
    const tag = cashAppTagFor(ctx.guildId);
    const tagIsLocal = cashAppTagIsPanelValue(ctx.guildId);
    const channel = store.channelId ? `<#${store.channelId}>` : 'Not posted yet';
    const sellable = items.filter((item) => !vipItemSoldOut(item)).length;

    const embed = buildEmbed({
      title: '💎 VIP Store',
      color: COLORS.gold,
      description:
        params.notice ??
        'Set each VIP kit once: price, stock, discount, bundle, role length and the role it gives. Post the store to publish one public card per kit in the vip-store channel.',
      fields: [
        { name: 'Channel', value: channel, inline: true },
        {
          name: 'Cash App',
          value: tag ? `**$${tag}**${tagIsLocal ? '' : ' · from CASHAPP_TAG'}` : 'Not set. Press **Cash App** to add it.',
          inline: true,
        },
        {
          name: 'Sold-out cards',
          value: store.hideSoldOut === true ? 'Hidden from the store' : 'Shown with no buy buttons',
          inline: true,
        },
        {
          name: `Kits (${sellable} for sale / ${items.length}/${MAX_VIP_ITEMS})`,
          value: truncate(items.map(kitLine).join('\n'), 1024) || 'No kits yet. Press **Add kit**.',
          inline: false,
        },
        {
          name: 'How it works',
          value: [
            'A buyer presses **Buy on Cash App** and pays the exact amount.',
            'Then the buyer presses **I paid**. The bot opens a private ticket and the buyer attaches the receipt image there.',
            'Staff check the image and press **Delivered**. The bot gives the role, drops the stock by one and starts the role timer.',
            'A timed role gets a DM reminder three days before it ends. The bot removes the role when the timer ends.',
          ].join('\n'),
          inline: false,
        },
        {
          name: 'Kits sold for coins',
          value: 'The in-game kit shop uses coins in `/shop` and `/kit-panel`. This store is for real money only.',
          inline: false,
        },
      ],
      footer: 'AstroBot panel · vip store',
    });

    return {
      embeds: [embed],
      components: [
        row(
          button({ id: customId('vip-store', 'add'), label: 'Add kit', emoji: icon('plus'), style: ButtonStyle.Success }),
          button({ id: customId('vip-store', 'cashapp'), label: 'Cash App', emoji: icon('money'), style: ButtonStyle.Primary }),
          button({
            id: customId('vip-store', 'pricing'),
            label: 'Price & stock',
            emoji: icon('badge'),
            style: ButtonStyle.Secondary,
            disabled: items.length === 0,
          }),
          button({
            id: customId('vip-store', 'remove'),
            label: 'Remove kit',
            emoji: icon('trash'),
            style: ButtonStyle.Danger,
            disabled: items.length === 0,
          }),
          button({
            id: customId('vip-store', 'post'),
            label: 'Post store',
            emoji: icon('announcements'),
            style: ButtonStyle.Primary,
            disabled: items.length === 0,
          }),
        ),
        row(
          button({
            id: customId('vip-store', 'reorder'),
            label: 'Move kit',
            emoji: icon('sort'),
            style: ButtonStyle.Secondary,
            disabled: items.length < 2,
          }),
          button({
            id: customId('vip-store', 'hide'),
            label: store.hideSoldOut === true ? 'Show sold-out kits' : 'Hide sold-out kits',
            emoji: icon('preview'),
            style: ButtonStyle.Secondary,
            disabled: items.length === 0,
          }),
          button({ id: customId('vip-store', 'check'), label: 'Check store', emoji: icon('config'), style: ButtonStyle.Secondary }),
          button({
            id: customId('vip-store', 'purchases'),
            label: 'Purchases',
            emoji: icon('card'),
            style: ButtonStyle.Secondary,
          }),
          button({
            id: customId('vip-store', 'coupons'),
            label: 'Coupons',
            emoji: icon('badge'),
            style: ButtonStyle.Secondary,
          }),
        ),
        navRow({ backPanel: 'admin-hub' }),
      ],
    };
  },
};

function couponView({ ctx, params }) {
  const coupons = listCoupons(ctx.guildId);
  const items = vipStoreItems(ctx.guildId);
  const lines = coupons.map((coupon) => {
    const uses = coupon.max_uses === null ? `${coupon.uses} used · no limit` : `${coupon.uses}/${coupon.max_uses} used`;
    const ends = coupon.expires_at ? ` · ends ${relativeTimestamp(coupon.expires_at, 'R')}` : ' · no end date';
    return `**${coupon.code}** · ${coupon.percent}% off · ${uses}${ends}`;
  });
  const restockLines = items.map((item) => {
    const hours = vipItemRestockHours(item);
    if (!hours) return `**${item.name}** · off`;
    const at = vipItemRestockAt(item);
    return `**${item.name}** · every ${hours}h to ${vipItemRestockTo(item)}${
      at > Date.now() ? ` · next ${relativeTimestamp(at, 'R')}` : ''
    }`;
  });

  const embed = buildEmbed({
    title: '🏷️ Coupons and restocks',
    color: COLORS.gold,
    description:
      params.notice ??
      'A coupon takes a percent off one kit when the buyer enters the code. A scheduled restock refills a sold-out kit on its own timer.',
    fields: [
      { name: 'Coupons', value: truncate(lines.join('\n') || 'No coupons yet.', 1024), inline: false },
      { name: 'Scheduled restocks', value: truncate(restockLines.join('\n') || 'No kits yet.', 1024), inline: false },
      {
        name: 'Rules',
        value:
          'Codes are letters and numbers only. A coupon counts one use when staff deliver the order. A restock runs every 15 minutes and posts the cards again.',
        inline: false,
      },
    ],
    footer: 'AstroBot panel · vip store coupons',
  });

  return {
    embeds: [embed],
    components: [
      row(
        button({ id: customId('vip-store', 'couponadd'), label: 'Add coupon', emoji: icon('plus'), style: ButtonStyle.Success }),
        button({
          id: customId('vip-store', 'couponremove'),
          label: 'Remove coupon',
          emoji: icon('trash'),
          style: ButtonStyle.Danger,
          disabled: coupons.length === 0,
        }),
        button({
          id: customId('vip-store', 'restock'),
          label: 'Set restock',
          emoji: icon('refresh'),
          style: ButtonStyle.Secondary,
          disabled: items.length === 0,
        }),
        button({ id: customId('vip-store', 'storeview'), label: 'Back to kits', emoji: icon('back'), style: ButtonStyle.Secondary }),
        button({ id: customId('nav', 'close'), label: 'Close', emoji: icon('close'), style: ButtonStyle.Danger }),
      ),
      navRow({ backPanel: 'admin-hub', showRefresh: false, showClose: false }),
    ],
  };
}

function purchaseView({ ctx, params }) {
  const rows = listPurchases(ctx.guildId, 12);
  const stats = purchaseStats(ctx.guildId);
  const lines = rows.map((purchase) => {
    const who = purchase.gift_to ? `<@${purchase.buyer_id}> → <@${purchase.gift_to}>` : `<@${purchase.buyer_id}>`;
    const item = truncate(purchase.item_name, 40);
    const status = STATUS_LABEL[purchase.status] ?? purchase.status;
    const channel = purchase.channel_id ? ` · <#${purchase.channel_id}>` : '';
    const coupon = purchase.coupon_code ? ` · ${purchase.coupon_code}` : '';
    return `**${item}** · $${purchase.price}${coupon} · ${who} · ${status} · ${relativeTimestamp(purchase.created_at)}${channel}`;
  });

  const embed = buildEmbed({
    title: '🧾 Store purchases',
    color: COLORS.gold,
    description:
      params.notice ??
      'Newest first. A purchase starts as pending when the buyer presses **I paid**. Staff press **Delivered** in the ticket to mark it sold.',
    fields: [
      { name: 'Sales', value: `**${stats.delivered}**`, inline: true },
      { name: 'Revenue', value: `**$${stats.revenue}**`, inline: true },
      { name: 'Pending', value: `**${stats.pending}**`, inline: true },
      { name: 'Ended roles', value: `**${stats.expired}**`, inline: true },
      { name: 'Refunded', value: `**${stats.refunded ?? 0}**`, inline: true },
      {
        name: 'Last 12',
        value: truncate(lines.join('\n') || 'No purchases yet.', 1024),
        inline: false,
      },
    ],
    footer: 'AstroBot panel · vip store purchases',
  });

  return {
    embeds: [embed],
    components: [
      row(
        button({ id: customId('vip-store', 'storeview'), label: 'Back to kits', emoji: icon('back'), style: ButtonStyle.Secondary }),
        button({ id: customId('vip-store', 'purchases'), label: 'Refresh', emoji: icon('refresh'), style: ButtonStyle.Secondary }),
        button({ id: customId('nav', 'close'), label: 'Close', emoji: icon('close'), style: ButtonStyle.Danger }),
      ),
      navRow({ backPanel: 'admin-hub', showRefresh: false, showClose: false }),
    ],
  };
}
