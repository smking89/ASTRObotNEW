import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect } from '../ui/components.js';
import {
  CURRENCY_MODES,
  PARTNER_DURATIONS,
  currencyLabel,
  durationLabel,
  listOffersForGuild,
  listOpenOffers,
  listPartnerAgreements,
  partnershipEnded,
} from '../services/partner-board.js';

import { icon } from '../ui/icons.js';
const isOwner = (ctx) => Boolean(ctx.guild?.ownerId && String(ctx.guild.ownerId) === String(ctx.userId));

export default {
  id: 'partners',
  ephemeral: true,
  async render({ ctx, params = {} }) {
    const minutes = Math.max(1, Math.min(10_000, Number(params.minutes) || 60));
    const duration = PARTNER_DURATIONS.some((entry) => entry.id === params.duration) ? params.duration : '1m';
    const currency = CURRENCY_MODES.some((entry) => entry.id === params.currency) ? params.currency : 'own';
    const mine = listOffersForGuild(ctx.guildId);
    const agreements = listPartnerAgreements(ctx.guildId);
    const open = listOpenOffers(25);

    if (params.browse) {
      const others = open.filter((offer) => String(offer.guild_id) !== String(ctx.guildId)).slice(0, 5);
      const embed = buildEmbed({
        title: '🤝 Open partner offers',
        color: COLORS.brand,
        description: others.length
          ? 'Accepting an offer agrees to its terms. Only the owner of your server can accept.'
          : 'No other server has an open offer right now.',
        fields: others.map((offer) => ({
          name: `${offer.server_name} · ${durationLabel(offer.duration)}`,
          value:
            `Population **${offer.population}** · Queue **${offer.queue}**\n` +
            `Currency: **${currencyLabel(offer.currency_mode)}** · Their kits: ${JSON.parse(offer.kits_source ?? '[]').join(', ') || 'none'}` +
            `${offer.role_name ? ` · Role: ${offer.role_name}` : ''}\n` +
            `${offer.requirements || 'No extra requirements.'}`,
        })),
        footer: 'Partner board · dev server channel',
      });

      const controls = [];
      if (isOwner(ctx) && others.length > 0) {
        controls.push(
          row(
            ...others.map((offer) =>
              button({
                id: customId('partners', 'accept', offer.id),
                label: `Accept ${offer.server_name}`.slice(0, 80),
                emoji: icon('lfg'),
                style: ButtonStyle.Success,
              }),
            ),
          ),
        );
      }
      controls.push(row(button({ id: customId('partners', 'open'), label: 'Back to partners', emoji: icon('back') })));
      return { embeds: [embed], components: controls };
    }

    const embed = buildEmbed({
      title: '🤝 Partnerships',
      color: COLORS.brand,
      description: isOwner(ctx)
        ? `Post an offer to the server-owner board in the dev server. Another owner can accept it. Your server can hold more than one partnership.\nYour next offer: **${durationLabel(duration)}** · **${currencyLabel(currency)}** · kits unlock after **${minutes}** minute(s) on the partner server.`
        : 'Only the server owner can post or accept partner offers.',
      fields: [
        {
          name: 'Your offers',
          value:
            mine
              .slice(0, 8)
              .map(
                (offer) =>
                  `**${offer.server_name}** · ${durationLabel(offer.duration)} · ${currencyLabel(offer.currency_mode)} · ${offer.status}`,
              )
              .join('\n') || 'No offers yet.',
        },
        {
          name: 'Active partnerships',
          value:
            agreements
              .slice(0, 8)
              .map(
                (offer) =>
                  `**${offer.server_name}** · ${durationLabel(offer.duration)} · ${currencyLabel(offer.currency_mode)} · ${new Set([...JSON.parse(offer.kits_source ?? '[]'), ...JSON.parse(offer.kits_target ?? '[]')]).size} shared kit(s)` +
                  `${partnershipEnded(offer) ? ' · ended' : ''}`,
              )
              .join('\n') || 'No active partnerships.',
        },
        {
          name: 'How the terms work',
          value:
            'Both owners agree on the currency (one shared minted currency or separate currencies), the shared kits, and the playtime a player needs on the partner server before a kit unlocks.',
        },
      ],
      footer: 'Server owners only · boards live in the dev server',
    });

    const controls = [
      row(
        stringSelect({
          id: customId('partners', 'set', 'duration'),
          placeholder: `Contract: ${durationLabel(duration)}`,
          options: PARTNER_DURATIONS.map((entry) => ({ label: entry.label, value: entry.id, default: entry.id === duration })),
        }),
      ),
      row(
        stringSelect({
          id: customId('partners', 'set', 'currency'),
          placeholder: `Currency: ${currencyLabel(currency)}`,
          options: CURRENCY_MODES.map((entry) => ({ label: entry.label, value: entry.id, default: entry.id === currency })),
        }),
      ),
      row(
        stringSelect({
          id: customId('partners', 'set', 'minutes'),
          placeholder: `Unlock playtime: ${minutes} minute(s)`,
          options: [30, 60, 360, 1440].map((value) => ({
            label: value >= 1440 ? `${value / 1440} day(s)` : value >= 60 ? `${value / 60} hour(s)` : `${value} minutes`,
            value: String(value),
            default: value === minutes,
          })),
        }),
      ),
      row(
        button({
          id: customId('partners', 'post', duration, currency, String(minutes)),
          label: 'Post offer',
          emoji: icon('edit'),
          style: ButtonStyle.Success,
          disabled: !isOwner(ctx),
        }),
        button({ id: customId('partners', 'browse'), label: 'Browse offers', emoji: icon('search') }),
        button({ id: customId('partners', 'open'), label: 'Refresh', emoji: icon('refresh') }),
      ),
      ...(isOwner(ctx) && mine.some((offer) => offer.status === 'open')
        ? [
            row(
              ...mine
                .filter((offer) => offer.status === 'open')
                .slice(0, 4)
                .map((offer) =>
                  button({
                    id: customId('partners', 'close', offer.id),
                    label: `Close ${offer.server_name}`.slice(0, 80),
                    emoji: icon('close'),
                    style: ButtonStyle.Danger,
                  }),
                ),
            ),
          ]
        : []),
      navRow({ backPanel: 'server' }),
    ];

    return { embeds: [embed], components: controls };
  },
};
