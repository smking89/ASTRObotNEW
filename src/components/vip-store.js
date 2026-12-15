import { MessageFlags, TextInputStyle } from 'discord.js';
import { patchGuildSetting } from '../db/repositories/guilds.js';
import { removeCoupon, saveCoupon } from '../db/repositories/vip-coupons.js';
import { customId, modal, stringSelect, row } from '../ui/components.js';
import { parseIntStrict } from '../utils/parse.js';
import { ValidationError } from '../core/errors.js';
import { uniqueId } from '../utils/random.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { truncate } from '../utils/format.js';
import {
  MAX_VIP_ITEMS,
  deployVipStore,
  vipItemBundle,
  vipItemDiscount,
  vipItemPrice,
  vipItemRoleDays,
  vipItemStock,
  checkVipStore,
  vipStoreItems,
  vipStoreSettings,
} from '../services/vip-store-service.js';

function readImage(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ValidationError('Image must be a full link that starts with https://.');
  }
  if (!/^https?:$/.test(url.protocol)) {
    throw new ValidationError('Image must be a full link that starts with https://.');
  }
  return value.slice(0, 300);
}

function readRole(ctx, raw) {
  const input = String(raw ?? '').trim();
  if (!input) throw new ValidationError('Pick the role this kit hands out.');
  const roles = ctx.guild?.roles?.cache;
  const cleaned = input.replace(/[<@&>]/g, '');
  const wantedName = input.replace(/^@/, '').toLowerCase();
  const role =
    roles?.get?.(cleaned) ??
    roles?.find?.((entry) => String(entry.name ?? '').toLowerCase() === wantedName);
  if (!role) {
    throw new ValidationError('I cannot find that role in this server. Use the role name or @role mention.');
  }
  return role.id;
}

function optionalInt(raw, { min, max, label }) {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  const number = parseIntStrict(value, { min, max, label });
  return number;
}

function pricingModal(item) {
  return modal({
    id: customId('vip-store', 'pricingsave', item.id),
    title: `Pricing · ${item.name}`,
    fields: [
      {
        id: 'price',
        label: 'Price in US dollars',
        placeholder: '25',
        required: true,
        value: vipItemPrice(item),
      },
      {
        id: 'discount',
        label: 'Discount percent (0-90)',
        placeholder: '0',
        value: vipItemDiscount(item),
      },
      {
        id: 'stock',
        label: 'Stock (blank = unlimited)',
        placeholder: '10',
        value: vipItemStock(item) ?? '',
      },
      {
        id: 'roledays',
        label: 'Role days (0 = permanent)',
        placeholder: '30',
        value: vipItemRoleDays(item),
      },
      {
        id: 'bundle',
        label: 'Bundle kit names, comma separated',
        placeholder: 'Starter kit, VIP role',
        value: vipItemBundle(item).join(', '),
        style: TextInputStyle.Paragraph,
        maxLength: 300,
      },
    ],
  });
}

/** /vip-store editor buttons. */
export default {
  id: 'vip-store',
  access: 'restricted',
  async execute(ctx) {
    const [action, targetId] = ctx.args;
    const items = vipStoreItems(ctx.guildId);

    if (action === 'cashapp') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('vip-store', 'cashapp'),
            title: 'Set your Cash App tag',
            fields: [
              {
                id: 'tag',
                label: 'Cash App tag',
                placeholder: '$YourTag',
                required: true,
                maxLength: 21,
              },
            ],
          }),
        );
      }

      const tag = String(ctx.option('tag') ?? '').trim().replace(/^\$+/, '');
      if (!/^[A-Za-z][A-Za-z0-9]{0,19}$/.test(tag)) {
        throw new ValidationError('Use a Cash App tag such as $YourTag. Letters and numbers only.');
      }
      patchGuildSetting(ctx.guildId, 'vipStore.cashAppTag', tag, { actorId: ctx.userId });
      return ctx.panel('vip-store-admin', {
        notice: `Cash App tag set to **$${tag}**. Press **Post store** to update the cards.`,
      });
    }

    if (action === 'add') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('vip-store', 'add'),
            title: 'Add or change a VIP kit',
            fields: [
              { id: 'name', label: 'Kit name', required: true, maxLength: 60 },
              { id: 'price', label: 'Price in US dollars (0 = free)', placeholder: '25', required: true },
              { id: 'role', label: 'Role the buyer gets', placeholder: 'Role name or @role', required: true, maxLength: 100 },
              { id: 'image', label: 'Image link (optional)', placeholder: 'https://...', required: false, maxLength: 300 },
              {
                id: 'contents',
                label: 'What it comes with',
                placeholder: 'Kit name in game, gear, extra role, perks...',
                required: false,
                maxLength: 1000,
                style: TextInputStyle.Paragraph,
              },
            ],
          }),
        );
      }

      const name = String(ctx.option('name') ?? '').trim().slice(0, 60);
      if (!name) throw new ValidationError('Give the kit a name.');
      const price = parseIntStrict(ctx.option('price'), { min: 0, max: 100_000, label: 'price' });
      const roleId = readRole(ctx, ctx.option('role'));
      const imageUrl = readImage(ctx.option('image'));
      const contents = String(ctx.option('contents') ?? '').trim().slice(0, 1000);

      const index = items.findIndex((item) => String(item.name).toLowerCase() === name.toLowerCase());
      if (index < 0 && items.length >= MAX_VIP_ITEMS) {
        throw new ValidationError(`The store holds ${MAX_VIP_ITEMS} kits. Remove one before you add another.`);
      }

      const previous = index >= 0 ? items[index] : null;
      const item = {
        id: previous?.id ?? uniqueId('vip'),
        name,
        price,
        roleId,
        imageUrl,
        contents,
        // A rename or image change must not reset stock, discount or timer.
        discountPercent: vipItemDiscount(previous),
        stock: vipItemStock(previous),
        roleDays: vipItemRoleDays(previous),
        bundleItems: vipItemBundle(previous),
      };
      const next = index >= 0 ? items.map((entry, position) => (position === index ? item : entry)) : [...items, item];

      patchGuildSetting(ctx.guildId, 'vipStore.items', next, { actorId: ctx.userId });
      return ctx.panel('vip-store-admin', {
        notice: `Kit **${name}** saved. Press **Price & stock** to set stock, discount, bundle and role days. Then press **Post store**.`,
      });
    }

    if (action === 'pricing') {
      if (items.length === 0) throw new ValidationError('Add a kit first.');
      const chosen = String(ctx.values?.[0] ?? '');
      if (!chosen) {
        return ctx.reply({
          embeds: [
            buildEmbed({
              title: '🏷️ Price and stock',
              color: COLORS.gold,
              description: 'Pick a kit. Then set price, discount, stock, role days and bundle names.',
            }),
          ],
          components: [
            row(
              stringSelect({
                id: customId('vip-store', 'pricing'),
                placeholder: 'Choose a kit',
                options: items.map((item) => ({
                  label: item.name,
                  value: item.id,
                  description: `$${vipItemPrice(item)} · ${vipItemStock(item) === null ? 'unlimited' : `${vipItemStock(item)} left`}`,
                })),
              }),
            ),
          ],
          flags: MessageFlags.Ephemeral,
        });
      }
      const item = items.find((entry) => entry.id === chosen);
      if (!item) throw new ValidationError('That kit is no longer in the store.');
      return ctx.modal(pricingModal(item));
    }

    if (action === 'pricingsave') {
      const item = items.find((entry) => entry.id === targetId);
      if (!item) throw new ValidationError('That kit is no longer in the store.');
      const price = parseIntStrict(ctx.option('price'), { min: 0, max: 100_000, label: 'price' });
      const discount = optionalInt(ctx.option('discount'), { min: 0, max: 90, label: 'discount' }) ?? 0;
      const stock = optionalInt(ctx.option('stock'), { min: 0, max: 100_000, label: 'stock' });
      const roleDays = optionalInt(ctx.option('roledays'), { min: 0, max: 3650, label: 'role days' }) ?? 0;
      const bundleItems = String(ctx.option('bundle') ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
        .slice(0, 8);
      const next = items.map((entry) => {
        if (entry.id !== item.id) return entry;
        const hours = Number(entry.restockHours) || 0;
        return {
          ...entry,
          price,
          discountPercent: discount,
          stock,
          roleDays,
          bundleItems,
          restockAt: stock === 0 && hours > 0 ? Date.now() + hours * 3_600_000 : 0,
        };
      });
      patchGuildSetting(ctx.guildId, 'vipStore.items', next, { actorId: ctx.userId });
      return ctx.panel('vip-store-admin', {
        notice: `**${item.name}**: $${price}${discount > 0 ? ` (${discount}% off)` : ''}, ${
          stock === null ? 'unlimited stock' : `${stock} in stock`
        }, ${roleDays > 0 ? `${roleDays} day role` : 'permanent role'}. Press **Post store**.`,
      });
    }

    if (action === 'remove') {
      if (!ctx.isModal) {
        if (items.length === 0) throw new ValidationError('There are no kits to remove.');
        return ctx.modal(
          modal({
            id: customId('vip-store', 'remove'),
            title: 'Remove a VIP kit',
            fields: [{ id: 'index', label: `Kit number (1-${items.length})`, required: true }],
          }),
        );
      }

      const position = parseIntStrict(ctx.option('index'), { min: 1, max: items.length, label: 'kit number' }) - 1;
      const removed = items[position];
      patchGuildSetting(
        ctx.guildId,
        'vipStore.items',
        items.filter((_, index) => index !== position),
        { actorId: ctx.userId },
      );
      return ctx.panel('vip-store-admin', {
        notice: `Kit **${removed.name}** removed. Press **Post store** to take its card down.`,
      });
    }

    if (action === 'reorder') {
      if (!ctx.isModal) {
        if (items.length < 2) throw new ValidationError('Add two kits before you move one.');
        return ctx.modal(
          modal({
            id: customId('vip-store', 'reorder'),
            title: 'Move a VIP kit',
            fields: [
              { id: 'from', label: `Move from (1-${items.length})`, required: true },
              { id: 'to', label: `Move to (1-${items.length})`, required: true },
            ],
          }),
        );
      }
      const from = parseIntStrict(ctx.option('from'), { min: 1, max: items.length, label: 'from' }) - 1;
      const to = parseIntStrict(ctx.option('to'), { min: 1, max: items.length, label: 'to' }) - 1;
      const next = [...items];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      patchGuildSetting(ctx.guildId, 'vipStore.items', next, { actorId: ctx.userId });

      let notice = `**${moved.name}** moved to position ${to + 1}.`;
      if (vipStoreSettings(ctx.guildId).channelId) {
        await ctx.deferUpdate().catch(() => null);
        const result = await deployVipStore({ guild: ctx.guild, actorId: ctx.userId, fresh: true }).catch(() => null);
        if (result) notice += ` ${result.posted} cards posted again in the new order.`;
      }
      return ctx.panel('vip-store-admin', { notice });
    }

    if (action === 'hide') {
      const next = !(vipStoreSettings(ctx.guildId).hideSoldOut === true);
      patchGuildSetting(ctx.guildId, 'vipStore.hideSoldOut', next, { actorId: ctx.userId });
      let notice = next ? 'Sold-out kits are hidden from the store.' : 'Sold-out kits show with no buy buttons.';
      if (vipStoreSettings(ctx.guildId).channelId) {
        await ctx.deferUpdate().catch(() => null);
        const result = await deployVipStore({ guild: ctx.guild, actorId: ctx.userId }).catch(() => null);
        if (result) notice += ` ${result.removed} cards removed.`;
      }
      return ctx.panel('vip-store-admin', { notice });
    }

    if (action === 'check') {
      await ctx.deferUpdate().catch(() => null);
      const report = await checkVipStore({ guild: ctx.guild });
      const head = report.problems.length
        ? `⚠️ Store check found **${report.problems.length}** problem(s).`
        : '✅ Store check passed.';
      return ctx.panel('vip-store-admin', {
        notice: truncate(
          [
            head,
            ...report.problems.map((line) => `• ${line}`),
            ...report.notes.map((line) => `• ${line}`),
            `${report.items} kit(s) · ${report.cards} card(s) · $${report.stats.revenue} from ${report.stats.delivered} sale(s).`,
          ].join('\n'),
          3500,
        ),
      });
    }

    if (action === 'purchases') return ctx.panel('vip-store-admin', { view: 'purchases' });
    if (action === 'storeview') return ctx.panel('vip-store-admin');
    if (action === 'coupons') return ctx.panel('vip-store-admin', { view: 'coupons' });

    if (action === 'couponadd') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('vip-store', 'couponadd'),
            title: 'Add or change a coupon',
            fields: [
              { id: 'code', label: 'Coupon code', placeholder: 'SAVE20', required: true, maxLength: 24 },
              { id: 'percent', label: 'Percent off (1-90)', placeholder: '20', required: true },
              { id: 'maxuses', label: 'Max uses (blank = no limit)', placeholder: '50', required: false },
              { id: 'days', label: 'Valid days (blank = no end)', placeholder: '30', required: false },
            ],
          }),
        );
      }
      const coupon = saveCoupon(ctx.guildId, {
        code: ctx.option('code'),
        percent: parseIntStrict(ctx.option('percent'), { min: 1, max: 90, label: 'percent' }),
        maxUses: optionalInt(ctx.option('maxuses'), { min: 1, max: 100_000, label: 'max uses' }),
        days: optionalInt(ctx.option('days'), { min: 1, max: 3650, label: 'valid days' }) ?? 0,
        actorId: ctx.userId,
      });
      return ctx.panel('vip-store-admin', {
        view: 'coupons',
        notice: `Coupon **${coupon.code}** saves **${coupon.percent}%**. Buyers press **Coupon code** on the kit card.`,
      });
    }

    if (action === 'couponremove') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('vip-store', 'couponremove'),
            title: 'Remove a coupon',
            fields: [{ id: 'code', label: 'Coupon code', required: true, maxLength: 24 }],
          }),
        );
      }
      const removed = removeCoupon(ctx.guildId, ctx.option('code'));
      if (!removed) throw new ValidationError('That coupon code is not active.');
      return ctx.panel('vip-store-admin', { view: 'coupons', notice: 'Coupon removed.' });
    }

    if (action === 'restock') {
      if (items.length === 0) throw new ValidationError('Add a kit first.');
      const chosen = String(ctx.values?.[0] ?? '');
      if (!chosen) {
        return ctx.reply({
          embeds: [
            buildEmbed({
              title: '🔄 Scheduled restock',
              color: COLORS.gold,
              description: 'Pick a kit. Set how many hours after it sells out it refills, and how many it refills to.',
            }),
          ],
          components: [
            row(
              stringSelect({
                id: customId('vip-store', 'restock'),
                placeholder: 'Choose a kit',
                options: items.map((item) => ({
                  label: item.name,
                  value: item.id,
                  description: vipItemStock(item) === null ? 'unlimited stock' : `${vipItemStock(item)} left`,
                })),
              }),
            ),
          ],
          flags: MessageFlags.Ephemeral,
        });
      }
      const item = items.find((entry) => entry.id === chosen);
      if (!item) throw new ValidationError('That kit is no longer in the store.');
      return ctx.modal(
        modal({
          id: customId('vip-store', 'restocksave', item.id),
          title: `Restock · ${item.name}`,
          fields: [
            {
              id: 'hours',
              label: 'Hours after sell-out (0 = off)',
              placeholder: '24',
              required: true,
              value: Number(item.restockHours) || 0,
            },
            {
              id: 'quantity',
              label: 'Restock to how many',
              placeholder: '10',
              required: true,
              value: Number(item.restockTo) || 10,
            },
          ],
        }),
      );
    }

    if (action === 'restocksave') {
      const item = items.find((entry) => entry.id === targetId);
      if (!item) throw new ValidationError('That kit is no longer in the store.');
      const hours = parseIntStrict(ctx.option('hours'), { min: 0, max: 720, label: 'hours' });
      const quantity = parseIntStrict(ctx.option('quantity'), { min: 1, max: 100_000, label: 'quantity' });
      const next = items.map((entry) =>
        entry.id === item.id ? { ...entry, restockHours: hours, restockTo: quantity, restockAt: 0 } : entry,
      );
      patchGuildSetting(ctx.guildId, 'vipStore.items', next, { actorId: ctx.userId });
      return ctx.panel('vip-store-admin', {
        view: 'coupons',
        notice:
          hours > 0
            ? `**${item.name}** refills to **${quantity}** every **${hours}h** after it sells out.`
            : `Scheduled restock for **${item.name}** is off.`,
      });
    }

    if (action === 'post') {
      // Editing up to ten cards can pass the 3 second window.
      await ctx.deferUpdate();
      const result = await deployVipStore({ guild: ctx.guild, actorId: ctx.userId });
      return ctx.panel('vip-store-admin', {
        notice: `Store published in <#${result.channelId}>: ${result.posted} new, ${result.edited} updated, ${result.removed} removed.`,
      });
    }

    return ctx.panel('vip-store-admin');
  },
};
