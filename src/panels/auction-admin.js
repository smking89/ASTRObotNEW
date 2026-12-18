import { ButtonStyle } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect } from '../ui/components.js';
import { formatCoins, truncate } from '../utils/format.js';
import { listAuctionHistory, listOpenAuctions, minimumBid } from '../services/shop-auction-service.js';

import { icon } from '../ui/icons.js';
/** Staff view of the auction shop: live bids, history, and product mode marks. */
export default {
  id: 'auction-admin',
  async render({ ctx, params }) {
    const settings = getGuildSettings(ctx.guildId);
    const currency = settings.economy?.currency ?? 'coins';
    const products = settings.shop.products ?? [];
    const live = listOpenAuctions(ctx.guildId);
    const history = listAuctionHistory(ctx.guildId);
    const auctionProducts = products.filter((product) => product.mode === 'auction');
    const buyNow = products.filter((product) => product.mode !== 'auction');
    const selected = live.find((auction) => String(auction.id) === String(params.selected)) ?? null;
    const productOf = (auction) => products.find((product) => String(product.id) === String(auction.product_id));

    const fields = [
      {
        name: 'Live auctions',
        value:
          truncate(
            live
              .slice(0, 12)
              .map((auction) => {
                const product = productOf(auction);
                const bid = auction.high_bid > 0 ? `high ${formatCoins(auction.high_bid, currency)}` : `opens ${formatCoins(auction.min_bid, currency)}`;
                return `**${product?.name ?? auction.product_id}** · ${bid} · ends <t:${Math.floor(auction.closes_at / 1000)}:R>`;
              })
              .join('\n'),
            1024,
          ) || 'No live auctions. A bid opens one.',
      },
      {
        name: 'Recent results',
        value:
          truncate(
            history
              .slice(0, 6)
              .map((auction) => {
                const product = productOf(auction);
                return `${auction.status === 'won' ? '✅' : auction.status === 'failed' ? '↩️' : '✖️'} **${product?.name ?? auction.product_id}** · ${auction.high_bid} · ${auction.status}`;
              })
              .join('\n'),
            1024,
          ) || 'Nothing closed yet.',
      },
      { name: 'Auction products', value: `${auctionProducts.length} of ${products.length}`, inline: true },
    ];

    if (selected) {
      const product = productOf(selected);
      fields.push({
        name: 'Selected auction',
        value: `${product?.name ?? selected.product_id} · high ${selected.high_bid}${selected.high_bidder ? ` by <@${selected.high_bidder}>` : ''} · next bid ${minimumBid(selected)} · ends <t:${Math.floor(selected.closes_at / 1000)}:R>`,
      });
      if (selected.high_bidder) fields.push({ name: 'High bidder', value: `<@${selected.high_bidder}>`, inline: true });
    }

    const embed = buildEmbed({
      title: '🔨 Auction admin',
      color: COLORS.gold,
      description:
        params.notice ??
        'Cancel a live auction, or mark a product as an auction. Marked products show **🔨 AUCTION** in the shop admin list.',
      fields,
      footer: settings.shop?.auctionMode ? 'Quick setup builds auctions' : 'Quick setup builds buy-now products',
    });

    const controls = [];

    if (live.length > 0) {
      controls.push(
        row(
          stringSelect({
            id: customId('auctionadm', 'select'),
            placeholder: 'Choose a live auction',
            options: live.slice(0, 25).map((auction) => ({
              label: truncate(productOf(auction)?.name ?? auction.product_id, 100),
              value: String(auction.id),
              description: truncate(`high ${auction.high_bid} · ends in ${Math.max(0, Math.round((auction.closes_at - Date.now()) / 60000))} min`, 100),
              default: selected?.id === auction.id,
            })),
          }),
        ),
      );
    }

    if (buyNow.length > 0) {
      controls.push(
        row(
          stringSelect({
            id: customId('auctionadm', 'markpick'),
            placeholder: 'Mark a buy-now product as an auction',
            options: buyNow.slice(0, 25).map((product) => ({
              label: truncate(product.name ?? product.id, 100),
              value: String(product.id),
              description: truncate(`price ${product.price ?? 0}`, 100),
            })),
          }),
        ),
      );
    }

    if (auctionProducts.length > 0) {
      controls.push(
        row(
          stringSelect({
            id: customId('auctionadm', 'unmark'),
            placeholder: 'Turn an auction product back to buy now',
            options: auctionProducts.slice(0, 25).map((product) => ({
              label: truncate(product.name ?? product.id, 100),
              value: String(product.id),
              description: truncate(`min bid ${product.minBid ?? product.price ?? 0}`, 100),
            })),
          }),
        ),
      );
    }

    controls.push(
      row(
        button({
          id: customId('auctionadm', 'cancel', selected?.id ?? 'none'),
          label: 'Cancel selected auction',
          emoji: icon('close'),
          style: ButtonStyle.Danger,
          disabled: !selected,
        }),
        button({ id: customId('nav', 'refresh', 'auction-admin'), label: 'Refresh', emoji: icon('refresh') }),
      ),
      navRow({ backPanel: 'shop-admin', refreshArgs: ['auction-admin'] }),
    );

    return { embeds: [embed], components: controls };
  },
};
