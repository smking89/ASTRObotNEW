import { ButtonStyle, ChannelType, PermissionFlagsBits } from 'discord.js';
import { env } from '../config/env.js';
import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { button, customId, linkButton, row } from '../ui/components.js';
import { relativeTimestamp, truncate } from '../utils/format.js';
import { createLogger } from '../core/logger.js';
import { ValidationError } from '../core/errors.js';
import * as purchases from '../db/repositories/vip-purchases.js';
import * as coupons from '../db/repositories/vip-coupons.js';
import { listGuilds } from '../db/repositories/guilds.js';
import { trackAction } from './analytics-tracker.js';

const log = createLogger('vip-store');

export const VIP_STORE_MARKER = 'AstroBot · vip store';
export const VIP_STORE_CHANNEL = 'vip-store';
export const MAX_VIP_ITEMS = 10;
export const ROLE_DAY_DEFAULT = 0;

const DAY_MS = 86_400_000;

// The card id rides in the footer as invisible characters, so the visible
// footer stays one plain copyright line and the bot can still find its cards.
const MARK_START = '\u2063';
const MARK_ZERO = '\u200b';
const MARK_ONE = '\u200c';

/** Turns a kit id into invisible footer characters. */
export function encodeVipItemId(id) {
  const bits = [...String(id)]
    .map((char) => char.charCodeAt(0).toString(2).padStart(8, '0'))
    .join('');
  return `${MARK_START}${[...bits].map((bit) => (bit === '1' ? MARK_ONE : MARK_ZERO)).join('')}${MARK_START}`;
}

/**
 * The kit id inside a card footer. It does not name the brand, so a
 * white-label rename still finds the cards the bot posted before the rename.
 * Cards from an older version keep the plain `vip store · <id>` marker.
 */
export function vipItemIdFromFooter(text) {
  const raw = String(text ?? '');
  const hidden = raw.match(new RegExp(`${MARK_START}([${MARK_ZERO}${MARK_ONE}]+)${MARK_START}`));
  if (hidden) {
    const bits = [...hidden[1]].map((char) => (char === MARK_ONE ? '1' : '0')).join('');
    let id = '';
    for (let index = 0; index + 8 <= bits.length; index += 8) {
      id += String.fromCharCode(Number.parseInt(bits.slice(index, index + 8), 2));
    }
    if (id) return id;
  }
  const legacy = raw.match(/vip store · ([A-Za-z0-9_-]+)/);
  return legacy ? legacy[1] : null;
}

export function vipStoreSettings(guildId) {
  return getGuildSettings(guildId)?.vipStore ?? {};
}

export function vipStoreItems(guildId) {
  return (vipStoreSettings(guildId).items ?? [])
    .filter((item) => item && item.id && item.name)
    .slice(0, MAX_VIP_ITEMS);
}

/** The tag set in /vip-store wins; CASHAPP_TAG is only a fallback. */
export function cashAppTagFor(guildId) {
  const local = String(vipStoreSettings(guildId).cashAppTag ?? '').trim().replace(/^\$+/, '');
  const fallback = String(env.cashAppTag ?? '').trim().replace(/^\$+/, '');
  return local || fallback;
}

/** True when the tag comes from the panel, not from the env fallback. */
export function cashAppTagIsPanelValue(guildId) {
  return Boolean(String(vipStoreSettings(guildId).cashAppTag ?? '').trim());
}

/** Cash App opens the payment page with the amount already filled in. */
export function cashAppPayUrl(guildId, amount = 0) {
  const tag = cashAppTagFor(guildId);
  if (!tag) return null;
  const value = Math.round(Number(amount) || 0);
  return `https://cash.app/$${tag}${value > 0 ? `/${value}` : ''}`;
}

export function vipItemPrice(item) {
  return Math.max(0, Math.round(Number(item?.price) || 0));
}

export function vipItemDiscount(item) {
  return Math.max(0, Math.min(90, Math.round(Number(item?.discountPercent) || 0)));
}

/** The price after the discount. Bundles use their own single price. */
export function vipItemFinalPrice(item) {
  const base = vipItemPrice(item);
  return Math.max(0, Math.round(base * (1 - vipItemDiscount(item) / 100)));
}

export function vipItemStock(item) {
  if (item?.stock === null || item?.stock === undefined || item?.stock === '') return null;
  const value = Math.trunc(Number(item.stock));
  return Number.isFinite(value) ? Math.max(0, value) : null;
}

export function vipItemSoldOut(item) {
  const stock = vipItemStock(item);
  return stock !== null && stock <= 0;
}

export function vipItemRoleDays(item) {
  return Math.max(0, Math.min(3650, Math.trunc(Number(item?.roleDays) || 0)));
}

export function vipItemBundle(item) {
  return Array.isArray(item?.bundleItems) ? item.bundleItems.filter((name) => String(name ?? '').trim()).slice(0, 8) : [];
}

/** Scheduled restock: 0 hours means off. */
export function vipItemRestockHours(item) {
  return Math.max(0, Math.min(720, Math.trunc(Number(item?.restockHours) || 0)));
}

export function vipItemRestockTo(item) {
  return Math.max(1, Math.min(100_000, Math.trunc(Number(item?.restockTo) || 5)));
}

export function vipItemRestockAt(item) {
  return Math.max(0, Math.trunc(Number(item?.restockAt) || 0));
}

/** A coupon code is valid only inside its guild and before it runs out. */
export function couponFor(guildId, code) {
  const coupon = coupons.findCoupon(guildId, code);
  if (!coupon) throw new ValidationError('That coupon code is not valid, has expired, or has no uses left.');
  return coupon;
}

function couponPrice(price, percent) {
  return Math.max(0, Math.round(Number(price) * (1 - Math.max(0, Math.min(90, Number(percent) || 0)) / 100)));
}

/** One public card: image, price, role, contents and the Cash App button. */
export function vipItemPayload({ guildId, item }) {
  const base = vipItemPrice(item);
  const price = vipItemFinalPrice(item);
  const discount = vipItemDiscount(item);
  const stock = vipItemStock(item);
  const soldOut = vipItemSoldOut(item);
  const restockAt = vipItemRestockAt(item);
  const restockHours = vipItemRestockHours(item);
  const role = item.roleId ? `<@&${item.roleId}>` : 'Staff choose the role after payment';
  const free = price === 0;
  const url = free ? null : cashAppPayUrl(guildId, price);

  const priceText =
    discount > 0 && base > price
      ? `~~$${base}~~ **$${price}** · ${discount}% off`
      : `**$${price}**`;

  const fields = [
    { name: 'Price', value: priceText, inline: true },
    { name: 'Role', value: role, inline: true },
    {
      name: 'Stock',
      value: soldOut
        ? restockHours > 0 && restockAt > Date.now()
          ? `❌ Sold out · restocks <t:${Math.floor(restockAt / 1000)}:R>`
          : restockHours > 0
            ? `❌ Sold out · restocks every ${restockHours}h`
            : '❌ Sold out'
        : stock === null
          ? 'Unlimited'
          : `**${stock}** left`,
      inline: true,
    },
  ];

  const bundle = vipItemBundle(item);
  if (bundle.length > 0) {
    fields.push({ name: 'Bundle includes', value: truncate(bundle.map((name) => `• ${name}`).join('\n'), 1000), inline: false });
  }
  if (item.contents) fields.push({ name: 'What you get', value: truncate(item.contents, 1000), inline: false });

  const roleDays = vipItemRoleDays(item);
  if (roleDays > 0) fields.push({ name: 'Role length', value: `**${roleDays}** day(s), then it is removed`, inline: true });

  fields.push({
    name: 'How to buy',
    value: soldOut
      ? 'This kit is sold out. Ask staff when it comes back.'
      : free
        ? 'Press **Claim free kit**. The bot gives the role at once. No payment and no ticket.'
        : url
          ? 'Press **Buy on Cash App** and pay. Then press **I paid** and attach your receipt image in the private ticket. Staff give you the role.'
          : 'Press **I paid** and attach your receipt image in the private ticket. Staff will send the payment link.',
    inline: false,
  });

  const components = [];
  if (!soldOut) {
    const buttons = [];
    if (free) {
      buttons.push(
        button({
          id: customId('vip-buy', 'claim', item.id),
          label: 'Claim free kit',
          emoji: '🎁',
          style: ButtonStyle.Success,
        }),
      );
    } else {
      if (url) buttons.push(linkButton({ label: `Buy on Cash App · $${price}`, url, emoji: '💵' }));
      buttons.push(
        button({
          id: customId('vip-buy', 'paid', item.id),
          label: 'I paid · open ticket',
          emoji: '🧾',
          style: ButtonStyle.Primary,
        }),
        button({
          id: customId('vip-buy', 'gift', item.id),
          label: 'Gift this kit',
          emoji: '🎁',
          style: ButtonStyle.Secondary,
        }),
        button({
          id: customId('vip-buy', 'coupon', item.id),
          label: 'Coupon code',
          emoji: '🏷️',
          style: ButtonStyle.Secondary,
        }),
      );
    }
    if (buttons.length > 0) components.push(row(...buttons));
  }

  const embed = buildEmbed({
    title: `💎 ${item.name}`,
    color: soldOut ? COLORS.neutral : COLORS.gold,
    fields,
    image: item.imageUrl || null,
  });
  const footer = embed.data.footer ?? {};
  embed.setFooter({
    text: `${footer.text ?? ''}${encodeVipItemId(item.id)}`,
    ...(footer.icon_url ? { iconURL: footer.icon_url } : {}),
  });

  return { embeds: [embed], components };
}

async function findOrCreateChannel(guild) {
  const store = vipStoreSettings(guild.id);
  const savedId = String(store.channelId ?? '').trim();
  if (savedId) {
    const cached = guild.channels.cache.get(savedId);
    if (cached) return cached;
    const fetched = await guild.channels.fetch(savedId).catch(() => null);
    if (fetched) return fetched;
  }

  // Iterate the cache: a real client has a Collection, a test may pass a Map.
  const named = [...guild.channels.cache.values()].find(
    (channel) => channel.type === ChannelType.GuildText && channel.name === VIP_STORE_CHANNEL,
  );
  if (named) return named;

  const base = {
    name: VIP_STORE_CHANNEL,
    type: ChannelType.GuildText,
    topic: 'VIP kits: image, contents, price and the role each kit gives.',
    reason: 'AstroBot VIP store',
  };
  const everyone = guild.roles?.everyone?.id;
  if (!everyone) return guild.channels.create(base);

  try {
    // Players read the cards; only the bot and staff post in the channel.
    return await guild.channels.create({
      ...base,
      permissionOverwrites: [
        {
          id: everyone,
          allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
          deny: [PermissionFlagsBits.SendMessages],
        },
      ],
    });
  } catch (error) {
    log.warn(`VIP store overwrites failed, creating a plain channel: ${error.message}`);
    return guild.channels.create(base);
  }
}

/**
 * Posts one card per kit and removes the cards of deleted kits. The footer
 * marker holds the kit id, so pressing Post store again edits the same cards
 * instead of stacking new ones. Sold-out kits are hidden when the owner asks.
 */
export async function deployVipStore({ guild, actorId = null, fresh = false } = {}) {
  if (!guild?.id) throw new Error('The store needs a server.');
  const items = vipStoreItems(guild.id);
  if (items.length === 0) throw new Error('Add a kit before you post the store.');
  const hideSoldOut = vipStoreSettings(guild.id).hideSoldOut === true;
  const visible = hideSoldOut ? items.filter((item) => !vipItemSoldOut(item)) : items;

  const channel = await findOrCreateChannel(guild);
  if (!channel?.isTextBased?.()) throw new Error('I could not open the VIP store channel.');

  const botId = guild.members?.me?.id ?? guild.client?.user?.id ?? null;
  const existing = new Map();
  const recent = channel.messages?.fetch ? await channel.messages.fetch({ limit: 50 }).catch(() => null) : null;
  for (const message of recent?.values?.() ?? []) {
    const itemId = vipItemIdFromFooter(message.embeds?.[0]?.footer?.text);
    if (!itemId) continue;
    if (botId && message.author?.id && message.author.id !== botId) continue;
    existing.set(itemId, message);
  }

  const keep = new Set(visible.map((item) => item.id));
  let posted = 0;
  let edited = 0;
  let removed = 0;

  // A fresh post deletes every card first, so it must not edit or send here.
  if (!fresh) {
    for (const item of visible) {
      const payload = {
        ...vipItemPayload({ guildId: guild.id, item }),
        allowedMentions: { parse: [] },
      };
      const message = existing.get(item.id);
      try {
        if (message) {
          await message.edit(payload);
          edited += 1;
        } else {
          await channel.send(payload);
          posted += 1;
        }
      } catch (error) {
        log.warn(`VIP store card failed for ${item.name}: ${error.message}`);
      }
    }
  }

  for (const [id, message] of existing) {
    if (!fresh && keep.has(id)) continue;
    try {
      await message.delete();
      removed += 1;
    } catch {
      // A card the bot cannot delete stays; it does no harm.
    }
  }

  if (fresh) {
    // A reorder must change the channel order, so every card is posted again.
    for (const item of visible) {
      try {
        await channel.send({ ...vipItemPayload({ guildId: guild.id, item }), allowedMentions: { parse: [] } });
        posted += 1;
      } catch (error) {
        log.warn(`VIP store repost failed for ${item.name}: ${error.message}`);
      }
    }
  }

  if (String(vipStoreSettings(guild.id).channelId ?? '') !== String(channel.id)) {
    patchGuildSetting(guild.id, 'vipStore.channelId', channel.id, { actorId });
  }

  return { channelId: channel.id, posted, edited, removed, total: visible.length };
}

/* ── Purchase tickets ─────────────────────────────────────────────────────── */

function purchaseStaffRoleIds(settings) {
  return [
    ...new Set(
      [settings.tickets?.staffRoleId, ...(settings.tickets?.supportRoleIds ?? []), settings.tickets?.botOwnerRoleId].filter(Boolean),
    ),
  ];
}

function purchaseEmbed({ purchase, item, settings }) {
  const roleDays = vipItemRoleDays(item);
  const fields = [
    { name: 'Item', value: purchase.item_name, inline: true },
    {
      name: 'Price',
      value: `**$${purchase.price}**${purchase.coupon_code ? ` · coupon ${purchase.coupon_code}` : ''}`,
      inline: true,
    },
    { name: 'Buyer', value: `<@${purchase.buyer_id}>`, inline: true },
    ...(purchase.gift_to ? [{ name: 'Gift for', value: `<@${purchase.gift_to}>`, inline: true }] : []),
    { name: 'Role', value: purchase.role_id ? `<@&${purchase.role_id}>` : 'Staff choose the role', inline: true },
    { name: 'Role length', value: roleDays > 0 ? `${roleDays} day(s)` : 'Permanent', inline: true },
    { name: 'Purchase ID', value: `\`${purchase.id}\``, inline: true },
    {
      name: 'Receipt',
      value:
        '**Attach the Cash App receipt image in this channel.** Drag the image here or press the plus button. Do not paste a link. Staff check the image and press **Delivered**.',
      inline: false,
    },
  ];
  if (settings.tickets?.supportCategoryId) fields.push({ name: 'Store', value: 'Staff close this ticket after delivery.', inline: false });
  return buildEmbed({
    title: '🧾 VIP purchase · waiting for staff',
    color: COLORS.gold,
    description: `Thanks, <@${purchase.buyer_id}>. Your purchase is logged as **pending**. Staff will check the receipt image and give ${purchase.gift_to ? `the role to <@${purchase.gift_to}>` : 'you the role'}.`,
    fields,
  });
}

/** Creates the private receipt channel for one store purchase. */
export async function openPurchaseTicket({ guild, member, item, giftTo = null, couponCode = null }) {
  if (!guild?.id || !member?.id) throw new ValidationError('The purchase ticket needs a server member.');
  if (vipItemSoldOut(item)) throw new ValidationError('That kit is sold out.');

  let recipient = null;
  if (giftTo) {
    if (String(giftTo) === String(member.id)) throw new ValidationError('You cannot gift a kit to yourself.');
    recipient = await guild.members.fetch(giftTo).catch(() => null);
    if (!recipient || recipient.user?.bot) throw new ValidationError('I could not find that member in this server.');
  }

  const coupon = couponCode ? couponFor(guild.id, couponCode) : null;
  const price = couponPrice(vipItemFinalPrice(item), coupon?.percent ?? 0);

  const pending = giftTo || coupon ? null : purchases.pendingPurchase(guild.id, member.id, item.id);
  if (pending?.channel_id) {
    const channel =
      guild.channels.cache.get(pending.channel_id) ??
      (await guild.channels.fetch?.(pending.channel_id).catch(() => null));
    if (channel) return { purchase: pending, channel, existing: true };
  }

  const settings = getGuildSettings(guild.id);
  const staffRoles = purchaseStaffRoleIds(settings);
  const purchase = purchases.createPurchase({
    guildId: guild.id,
    itemId: item.id,
    itemName: item.name,
    price,
    buyerId: member.id,
    buyerName: member.user?.username ?? member.displayName ?? null,
    roleId: item.roleId ?? null,
    giftTo: recipient?.id ?? null,
    couponCode: coupon?.code ?? null,
    note: coupon ? `coupon ${coupon.code} (-${coupon.percent}%)` : null,
  });
  const allow = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.AttachFiles,
    PermissionFlagsBits.EmbedLinks,
  ];
  const overwrites = [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    { id: member.id, allow },
    ...staffRoles.map((roleId) => ({
      id: roleId,
      allow: [...allow, PermissionFlagsBits.ManageMessages],
    })),
  ];
  if (guild.members.me) overwrites.push({ id: guild.members.me.id, allow: [...allow, PermissionFlagsBits.ManageMessages] });

  const username = String(member.user?.username ?? 'buyer').toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 40);
  let channel;
  try {
    channel = await guild.channels.create({
      name: `receipt-${item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30)}-${username}`.slice(0, 100),
      type: ChannelType.GuildText,
      ...(settings.tickets?.supportCategoryId ? { parent: settings.tickets.supportCategoryId } : {}),
      topic: `VIP purchase ${purchase.id} · ${item.name}`,
      permissionOverwrites: overwrites,
      reason: `VIP purchase ${purchase.id}`,
    });
  } catch (error) {
    // No channel, no ticket: cancel the row and keep the coupon use free.
    purchases.cancelPurchase(purchase.id, { note: `ticket channel failed: ${error.message}` });
    throw new ValidationError('I could not open the receipt channel. Ask staff to check my channel permissions.');
  }
  purchases.setPurchaseChannel(purchase.id, channel.id);
  trackAction({ guildId: guild.id, module: 'Store', action: 'vip-store:ticket', userId: member.id });

  const mention = staffRoles.map((roleId) => `<@&${roleId}>`).join(' ');
  let posted = true;
  await channel
    .send({
      ...(mention ? { content: mention } : {}),
      embeds: [purchaseEmbed({ purchase, item, settings })],
      components: [
        row(
          ...(purchase.price > 0 && cashAppPayUrl(guild.id, purchase.price)
            ? [
                linkButton({
                  label: `Pay $${purchase.price} on Cash App`,
                  url: cashAppPayUrl(guild.id, purchase.price),
                  emoji: '💵',
                }),
              ]
            : []),
          button({
            id: customId('vip-buy', 'deliver', purchase.id),
            label: 'Delivered',
            emoji: '✅',
            style: ButtonStyle.Success,
          }),
          button({
            id: customId('vip-buy', 'refund', purchase.id),
            label: 'Refund',
            emoji: '↩️',
            style: ButtonStyle.Secondary,
          }),
          button({
            id: customId('vip-buy', 'close', purchase.id),
            label: 'Close ticket',
            emoji: '🔒',
            style: ButtonStyle.Danger,
          }),
        ),
      ],
      allowedMentions: { roles: staffRoles },
    })
    .catch((error) => {
      posted = false;
      log.warn(`purchase ticket card failed: ${error.message}`);
    });

  return { purchase: purchases.getPurchase(purchase.id), channel, existing: false };
}

/** A free kit is delivered at once: no payment, no receipt and no ticket. */
export async function claimFreeItem({ guild, member, item }) {
  if (vipItemFinalPrice(item) > 0) throw new ValidationError('That kit is not free. Use the Cash App button.');
  if (vipItemSoldOut(item)) throw new ValidationError('That free kit is sold out.');
  if (purchases.activePurchase(guild.id, member.id, item.id)) {
    throw new ValidationError('You already have this free kit. It is still active.');
  }

  const role = item.roleId ? guild.roles?.cache?.get?.(item.roleId) : null;
  if (item.roleId && !role) throw new ValidationError('The role for this kit is missing. Ask staff to fix the kit.');
  const me = guild.members?.me;
  if (role && me?.roles?.highest && role.position >= me.roles.highest.position) {
    throw new ValidationError(`I cannot give **${role.name}**. Staff must move my role above it.`);
  }

  const purchase = purchases.createPurchase({
    guildId: guild.id,
    itemId: item.id,
    itemName: item.name,
    price: 0,
    buyerId: member.id,
    buyerName: member.user?.username ?? member.displayName ?? null,
    roleId: item.roleId ?? null,
  });
  const result = await deliverPurchase({ guild, purchaseId: purchase.id, actorId: member.id });
  if (!result.roleAdded) {
    // Do not take stock or block a retry when the role never arrived.
    const stock = vipItemStock(item);
    if (stock !== null) {
      const next = vipStoreItems(guild.id).map((entry) =>
        entry.id === item.id ? { ...entry, stock: vipItemStock(entry) + 1 } : entry,
      );
      patchGuildSetting(guild.id, 'vipStore.items', next, { actorId: member.id });
    }
    purchases.cancelPurchase(purchase.id, { note: 'free claim role failed' });
    throw new ValidationError('I could not give the role. Ask staff to move my role above the kit role, then claim again.');
  }
  return result;
}

/** Staff delivered the role. Stock drops by one and a timed role gets an end date. */
export async function deliverPurchase({ guild, purchaseId, actorId = null }) {
  const purchase = purchases.getPurchase(purchaseId);
  if (!purchase) throw new ValidationError('That purchase was not found.');
  if (purchase.status !== 'pending') throw new ValidationError('That purchase is not waiting for delivery.');

  const item = vipStoreItems(guild.id).find((entry) => entry.id === purchase.item_id) ?? null;
  const targetId = purchase.gift_to ?? purchase.buyer_id;
  let roleAdded = false;
  let expiresAt = null;

  if (purchase.role_id) {
    const member = await guild.members.fetch(targetId).catch(() => null);
    if (member) {
      roleAdded = await member.roles
        .add(purchase.role_id, `VIP purchase ${purchase.id}`)
        .then(() => true)
        .catch((error) => {
          log.warn(`VIP role add failed for ${targetId}: ${error.message}`);
          return false;
        });
      const days = vipItemRoleDays(item);
      if (roleAdded && days > 0) expiresAt = Date.now() + days * DAY_MS;
    }
  }

  const updated = purchases.markDelivered(purchaseId, { actorId, expiresAt });
  // Count one coupon use on delivery, and only once. A failed role add is not
  // a delivered sale, so it does not use up the code.
  if (
    updated &&
    purchase.coupon_code &&
    (roleAdded || !purchase.role_id) &&
    purchases.claimCouponCount(purchaseId)
  ) {
    coupons.countCouponUse(guild.id, purchase.coupon_code);
  }

  const stock = vipItemStock(item);
  if (item && stock !== null) {
    const restockHours = vipItemRestockHours(item);
    const next = vipStoreItems(guild.id).map((entry) => {
      if (entry.id !== item.id) return entry;
      const left = Math.max(0, vipItemStock(entry) - 1);
      return {
        ...entry,
        stock: left,
        // Start the restock clock only when the kit hits zero.
        restockAt: left === 0 && restockHours > 0 ? Date.now() + restockHours * 3_600_000 : 0,
      };
    });
    patchGuildSetting(guild.id, 'vipStore.items', next, { actorId });
  }

  if (purchase.gift_to) {
    const user = await guild.client?.users?.fetch?.(purchase.gift_to).catch(() => null);
    await user
      ?.send?.({
        embeds: [
          buildEmbed({
            title: '🎁 A gift arrived',
            color: roleAdded || !purchase.role_id ? COLORS.success : COLORS.warning,
            description:
              roleAdded || !purchase.role_id
                ? `<@${purchase.buyer_id}> gifted you **${purchase.item_name}**. Staff delivered it to your account.`
                : `<@${purchase.buyer_id}> gifted you **${purchase.item_name}**. I could not add the role yet. Staff will fix it.`,
          }),
        ],
      })
      .catch(() => null);
  }

  trackAction({ guildId: guild.id, module: 'Store', action: 'vip-store:sale', userId: purchase.buyer_id });
  return { purchase: updated, roleAdded, expiresAt, targetId };
}

/** Staff refund: remove the role, put the stock back and mark the row refunded. */
export async function refundPurchase({ guild, purchaseId, actorId = null } = {}) {
  const purchase = purchases.getPurchase(purchaseId);
  if (!purchase) throw new ValidationError('That purchase was not found.');
  if (purchase.status !== 'delivered') throw new ValidationError('Only a delivered purchase can be refunded.');

  const targetId = purchase.gift_to ?? purchase.buyer_id;
  let roleRemoved = false;
  if (purchase.role_id) {
    const member = await guild.members.fetch(targetId).catch(() => null);
    if (member) {
      roleRemoved = await member.roles
        .remove(purchase.role_id, `VIP refund ${purchase.id}`)
        .then(() => true)
        .catch((error) => {
          log.warn(`VIP role remove failed for ${targetId}: ${error.message}`);
          return false;
        });
    }
  }

  const item = vipStoreItems(guild.id).find((entry) => entry.id === purchase.item_id) ?? null;
  if (item && vipItemStock(item) !== null) {
    const next = vipStoreItems(guild.id).map((entry) =>
      entry.id === item.id
        ? { ...entry, stock: vipItemStock(entry) + 1, restockAt: 0 }
        : entry,
    );
    patchGuildSetting(guild.id, 'vipStore.items', next, { actorId });
  }

  const updated = purchases.markRefunded(purchaseId, { actorId });
  if (!updated) throw new ValidationError('That purchase is not delivered.');
  const user = await guild.client?.users?.fetch?.(targetId).catch(() => null);
  await user
    ?.send?.({
      embeds: [
        buildEmbed({
          title: '↩️ Purchase refunded',
          color: COLORS.neutral,
          description: `Staff refunded **${purchase.item_name}**. The role was removed and the stock is back.`,
        }),
      ],
    })
    .catch(() => null);

  trackAction({ guildId: guild.id, module: 'Store', action: 'vip-store:refund', userId: purchase.buyer_id });
  return { purchase: updated, roleRemoved, targetId };
}

/** Refills sold-out kits that have a restock timer. Runs on the job loop. */
export async function tickVipRestocks({ client = null, now = Date.now() } = {}) {
  let restocked = 0;
  for (const guild of listGuilds({ limit: 250 })) {
    const items = vipStoreItems(guild.id);
    if (items.length === 0) continue;
    let changed = false;
    const next = items.map((item) => {
      if (!vipItemSoldOut(item)) return item;
      const hours = vipItemRestockHours(item);
      if (!hours) return item;
      const at = vipItemRestockAt(item);
      if (at && at > now) return item;
      changed = true;
      restocked += 1;
      return { ...item, stock: vipItemRestockTo(item), restockAt: 0 };
    });
    if (!changed) continue;
    patchGuildSetting(guild.id, 'vipStore.items', next, { actorId: null });
    if (vipStoreSettings(guild.id).channelId) {
      const discordGuild =
        client?.guilds?.cache?.get(guild.id) ?? (await client?.guilds?.fetch?.(guild.id).catch(() => null));
      if (discordGuild) await deployVipStore({ guild: discordGuild }).catch(() => null);
    }
  }
  return { restocked };
}

/** Soft-closes a purchase ticket: the buyer loses access, the log stays. */
export async function closePurchaseTicket({ guild, channel, purchaseId, actorId = null }) {
  purchases.closePurchase(purchaseId, { actorId });
  const purchase = purchases.getPurchase(purchaseId);
  if (channel) {
    if (!String(channel.name ?? '').startsWith('closed-')) {
      await channel.setName(`closed-${channel.name}`.slice(0, 100)).catch(() => null);
    }
    if (purchase?.buyer_id) {
      await channel.permissionOverwrites
        .edit(purchase.buyer_id, { ViewChannel: false, SendMessages: false })
        .catch(() => null);
    }
  }
  return purchase;
}

/** One report for the Check store button: channel, cards, tag, roles, hierarchy. */
export async function checkVipStore({ guild } = {}) {
  const items = vipStoreItems(guild.id);
  const store = vipStoreSettings(guild.id);
  const problems = [];
  const notes = [];

  if (!cashAppTagFor(guild.id)) problems.push('Cash App tag is not set. Paid cards have no payment link.');
  if (!store.channelId) problems.push('The store is not posted. Press **Post store**.');

  const bot = guild.members?.me ?? null;
  for (const item of items) {
    const role = item.roleId ? guild.roles?.cache?.get(item.roleId) : null;
    if (!role) {
      problems.push(`**${item.name}**: role is missing or was deleted.`);
      continue;
    }
    if (bot?.roles?.highest?.position !== undefined && bot.roles.highest.position <= role.position) {
      problems.push(`**${item.name}**: move the bot role above **${role.name}**.`);
    }
  }

  let cards = 0;
  if (store.channelId) {
    const channel =
      guild.channels?.cache?.get(store.channelId) ?? (await guild.channels?.fetch?.(store.channelId).catch(() => null));
    const messages = await channel?.messages?.fetch?.({ limit: 50 }).catch(() => null);
    for (const message of messages?.values?.() ?? []) {
      if (vipItemIdFromFooter(message.embeds?.[0]?.footer?.text)) cards += 1;
    }
    if (cards === 0) problems.push('No store cards found in the channel. Press **Post store**.');
    if (cards > items.length) problems.push(`${cards} cards are posted for ${items.length} kits. Press **Post store** to clean up.`);
  }

  const stats = purchases.purchaseStats(guild.id);
  if (stats.pending > 0) notes.push(`${stats.pending} purchase(s) wait for delivery.`);
  if (store.hideSoldOut === true) notes.push('Sold-out kits are hidden.');
  if (items.some((item) => vipItemSoldOut(item)) && store.hideSoldOut !== true) notes.push('Some kits are sold out and still show.');
  return { problems, notes, cards, items: items.length, stats };
}

/** Reminder DMs three days out, then removes the role when the term ends. */
export async function tickVipPurchases({ client = null, now = Date.now() } = {}) {
  const reminders = purchases.dueReminders(now);
  for (const purchase of reminders) {
    const settings = getGuildSettings(purchase.guild_id);
    const storeId = settings.vipStore?.channelId;
    // A gift reminder goes to the member who holds the role.
    const holderId = purchase.gift_to ?? purchase.buyer_id;
    const user = await client?.users?.fetch?.(holderId).catch(() => null);
    if (!user) continue;
    await user
      .send({
        embeds: [
          buildEmbed({
            title: '💎 VIP role renewal',
            color: COLORS.gold,
            description: [
              `Your **${purchase.item_name}** role ends ${relativeTimestamp(purchase.expires_at, 'R')}.`,
              storeId ? `Renew in <#${storeId}> before it ends.` : 'Open a support ticket to renew it.',
            ].join('\n'),
          }),
        ],
      })
      .catch(() => null);
    purchases.markReminded(purchase.id, now);
  }

  const expired = purchases.dueExpired(now);
  for (const purchase of expired) {
    const guild = client?.guilds?.cache?.get(purchase.guild_id) ?? (await client?.guilds?.fetch?.(purchase.guild_id).catch(() => null));
    const targetId = purchase.gift_to ?? purchase.buyer_id;
    const member = guild ? await guild.members.fetch(targetId).catch(() => null) : null;
    if (member && purchase.role_id) {
      await member.roles.remove(purchase.role_id, `VIP role expired ${purchase.id}`).catch(() => null);
    }
    purchases.markExpired(purchase.id, now);
    const user = await client?.users?.fetch?.(targetId).catch(() => null);
    await user
      ?.send?.({
        embeds: [
          buildEmbed({
            title: '💎 VIP role ended',
            color: COLORS.neutral,
            description: `Your **${purchase.item_name}** role has ended. Open a ticket to renew it.`,
          }),
        ],
      })
      .catch(() => null);
  }

  return { reminders: reminders.length, expired: expired.length };
}
