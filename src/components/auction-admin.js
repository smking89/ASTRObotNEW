import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import { modal, customId } from '../ui/components.js';
import { parseIntStrict } from '../utils/parse.js';
import { ValidationError } from '../core/errors.js';
import { cancelAuction } from '../services/shop-auction-service.js';
import { notifyRefund } from '../services/shop-auction-notify.js';

/** Staff auction controls: cancel a live auction, mark or unmark products. */
export default {
  id: 'auctionadm',
  access: 'restricted',
  async execute(ctx) {
    const [action, target] = ctx.args;
    const settings = getGuildSettings(ctx.guildId);
    const products = settings.shop.products ?? [];

    if (action === 'select') {
      return ctx.panel('auction-admin', { selected: ctx.values?.[0] });
    }

    if (action === 'cancel') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('auctionadm', 'cancel', target),
            title: 'Cancel this auction?',
            fields: [
              {
                id: 'confirm',
                label: 'Type CANCEL to refund the high bid',
                placeholder: 'CANCEL',
                required: true,
                maxLength: 10,
              },
            ],
          }),
        );
      }
      if (String(ctx.option('confirm') ?? '').trim().toUpperCase() !== 'CANCEL') {
        throw new ValidationError('Type CANCEL to end the auction.');
      }
      const auction = cancelAuction({ guildId: ctx.guildId, id: target });
      if (auction.high_bidder && auction.high_bid > 0) {
        const product = products.find((entry) => String(entry.id) === String(auction.product_id));
        notifyRefund({
          client: ctx.client,
          guildId: ctx.guildId,
          userId: auction.high_bidder,
          productName: product?.name ?? auction.product_id,
          amount: auction.high_bid,
          reason: 'staff cancelled the auction',
          currency: settings.economy?.currency ?? 'coins',
        }).catch(() => null);
      }
      return ctx.panel('auction-admin', {
        notice: `Auction cancelled. ${auction.high_bid > 0 ? `**${auction.high_bid}** returned to the high bidder.` : 'There were no bids.'}`,
      });
    }

    if (action === 'markpick') {
      const product = products.find((entry) => String(entry.id) === String(ctx.values?.[0]));
      if (!product) throw new ValidationError('That product is no longer in the shop.');
      return ctx.modal(
        modal({
          id: customId('auctionadm', 'mark', product.id),
          title: `Mark ${String(product.name ?? 'item').slice(0, 40)} as an auction`,
          fields: [
            {
              id: 'minBid',
              label: 'Minimum bid (blank = price)',
              placeholder: String(product.price ?? 1),
              required: false,
              maxLength: 12,
            },
          ],
        }),
      );
    }

    if (action === 'mark') {
      const product = products.find((entry) => String(entry.id) === String(target));
      if (!product) throw new ValidationError('That product is no longer in the shop.');

      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('auctionadm', 'mark', target),
            title: `Mark ${String(product.name ?? 'item').slice(0, 40)} as an auction`,
            fields: [
              {
                id: 'minBid',
                label: 'Minimum bid (blank = price)',
                placeholder: String(product.price ?? 1),
                required: false,
                maxLength: 12,
              },
            ],
          }),
        );
      }

      const minBid = String(ctx.option('minBid') ?? '').trim()
        ? parseIntStrict(ctx.option('minBid'), { min: 1, max: 100_000_000, label: 'minimum bid' })
        : Math.max(1, Math.trunc(Number(product.price) || 1));

      const next = products.map((entry) =>
        String(entry.id) === String(target) ? { ...entry, mode: 'auction', minBid } : entry,
      );
      const { settings: updated } = patchGuildSetting(ctx.guildId, 'shop.products', next, { actorId: ctx.userId });
      ctx.guildConfig = updated;
      return ctx.panel('auction-admin', {
        notice: `**${product.name ?? product.id}** is now an auction. Bids open at **${minBid}**.`,
      });
    }

    if (action === 'unmark') {
      const product = products.find((entry) => String(entry.id) === String(ctx.values?.[0]));
      if (!product) throw new ValidationError('That product is no longer in the shop.');
      const next = products.map((entry) => {
        if (String(entry.id) !== String(product.id)) return entry;
        const { mode, minBid, ...rest } = entry;
        return rest;
      });
      const { settings: updated } = patchGuildSetting(ctx.guildId, 'shop.products', next, { actorId: ctx.userId });
      ctx.guildConfig = updated;
      return ctx.panel('auction-admin', { notice: `**${product.name ?? product.id}** is back to a buy-now price.` });
    }

    return ctx.panel('auction-admin');
  },
};
