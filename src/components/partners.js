import { MessageFlags } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { customId, modal } from '../ui/components.js';
import { ValidationError } from '../core/errors.js';
import { truncate } from '../utils/format.js';
import {
  acceptPartnerOffer,
  createPartnerOffer,
  currencyLabel,
  declinePartnerOffer,
  durationLabel,
  partnershipEndsAt,
  parseKits,
  setOfferMessage,
  validatePartnerAcceptance,
} from '../services/partner-board.js';
import { ensureBoardChannel, ensureRoleByName } from '../services/partner-board-access.js';

function offerEmbed(offer) {
  const kits = parseKits(JSON.parse(offer.kits ?? '[]').join(', '));
  return buildEmbed({
    title: `🤝 Partner offer · ${truncate(offer.server_name, 120)}`,
    color: offer.status === 'open' ? COLORS.brand : offer.status === 'accepted' ? COLORS.success : COLORS.neutral,
    fields: [
      { name: 'Population', value: `**${offer.population}** players · **${offer.queue}** in queue`, inline: true },
      { name: 'Contract', value: durationLabel(offer.duration), inline: true },
      { name: 'Currency', value: currencyLabel(offer.currency_mode), inline: true },
      {
        name: 'Kits',
        value:
          `Ours: ${parseKits(JSON.parse(offer.kits_source ?? '[]').join(', ')).join(', ') || 'none'}\n` +
          `Theirs: ${parseKits(JSON.parse(offer.kits_target ?? '[]').join(', ')).join(', ') || 'none'}`,
        inline: false,
      },
      { name: 'Role reward', value: offer.role_name || 'None', inline: true },
      { name: 'Unlock playtime', value: `${offer.min_minutes} minute(s) on the partner server`, inline: true },
      ...(offer.status === 'accepted'
        ? [
            {
              name: 'Contract ends',
              value: `<t:${Math.floor(partnershipEndsAt(offer.duration, Number(offer.accepted_at) || Date.now()) / 1000)}:D>`,
              inline: true,
            },
          ]
        : []),
      { name: 'Requirements', value: truncate(offer.requirements || 'None', 1024) },
    ],
    footer: `Offer ${offer.id} · run /partners in your server to accept${offer.status === 'accepted' ? ' · accepted' : ''}`,
  });
}

/** Rewrites the owners-only board card after an answer. */
async function editBoardPost(client, offer) {
  if (!offer?.board_channel_id || !offer?.board_message_id) return;
  try {
    const channel = await client.channels.fetch(offer.board_channel_id);
    const message = await channel?.messages?.fetch?.(offer.board_message_id);
    await message?.edit?.({ embeds: [offerEmbed(offer)], components: [] });
  } catch {
    // A deleted board card must not undo the partnership.
  }
}

function parseMinMinutes(value) {
  const number = Number(String(value ?? '').replaceAll(/[^0-9]/g, ''));
  return Number.isFinite(number) && number > 0 ? Math.min(100_000, Math.trunc(number)) : 60;
}

export default {
  id: 'partners',
  access: 'admin',
  async execute(ctx) {
    const [action, offerId] = ctx.args;
    const isOwner = ctx.guild?.ownerId && String(ctx.guild.ownerId) === String(ctx.userId);

    if (action === 'open') return ctx.panel('partners');

    if (action === 'browse') return ctx.panel('partners', { browse: true });

    if (action === 'set') {
      const key = String(offerId ?? '');
      const value = String(ctx.values?.[0] ?? '');
      if (key === 'duration') return ctx.panel('partners', { duration: value });
      if (key === 'currency') return ctx.panel('partners', { currency: value });
      const minutes = Math.max(1, Math.min(10_000, Math.trunc(Number(value) || 60)));
      return ctx.panel('partners', { minutes });
    }

    if (action === 'post') {
      if (!isOwner) throw new ValidationError('Only the server owner can post a partner offer.');

      const [duration, currency, minutesArg] = [ctx.args?.[1], ctx.args?.[2], ctx.args?.[3]];
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('partners', 'post', duration ?? '1m', currency ?? 'own', minutesArg ?? '60'),
            title: 'Post a partner offer',
            fields: [
              { id: 'kits', label: 'Kits your players get (comma list)', required: false, maxLength: 300 },
              { id: 'partnerKits', label: 'Kits their players get (comma list)', required: false, maxLength: 300 },
              { id: 'role', label: 'Role reward (optional)', required: false, maxLength: 100 },
              { id: 'requirements', label: 'Requirements (optional)', required: false, maxLength: 800 },
            ],
          }),
        );
      }

      let offer;
      try {
        offer = createPartnerOffer({
          guild: ctx.guild,
          userId: ctx.userId,
          duration: ctx.args?.[1] ?? '1m',
          currency: ctx.args?.[2] ?? 'own',
          requirements: ctx.option('requirements'),
          kits: ctx.option('kits'),
          partnerKits: ctx.option('partnerKits'),
          roleName: ctx.option('role'),
          minMinutes: parseMinMinutes(ctx.args?.[3]),
        });
      } catch (error) {
        throw new ValidationError(error.message);
      }

      const channel = await ensureBoardChannel(ctx.client, ctx.userId);
      // The board is read-only: Accept runs from /partners inside the accepting
      // server, where the bot knows which guild is accepting.
      const message = await channel.send({
        embeds: [offerEmbed(offer)],
        allowedMentions: { parse: [] },
      });
      setOfferMessage(offer.id, channel.id, message.id);

      return ctx.reply({
        embeds: [
          buildEmbed({
            title: '🤝 Offer posted',
            color: COLORS.success,
            description: `Your offer is on the server-owner board in <#${channel.id}>. Another owner can accept it there.`,
            fields: [
              { name: 'Population now', value: `${offer.population} players · ${offer.queue} queue`, inline: true },
              { name: 'Duration', value: durationLabel(offer.duration), inline: true },
              { name: 'Currency', value: currencyLabel(offer.currency_mode), inline: true },
            ],
            footer: `Offer ${offer.id}`,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (action === 'accept') {
      if (!isOwner) throw new ValidationError('Only the server owner can accept a partner offer.');

      let result;
      try {
        // Check every rule before Discord roles are created, so a refused deal
        // leaves no orphan roles behind.
        const { offer: sourceOffer } = validatePartnerAcceptance({
          id: offerId,
          guild: ctx.guild,
          userId: ctx.userId,
        });
        const roleIds = {};
        if (sourceOffer?.role_name) {
          for (const target of [sourceOffer.guild_id, ctx.guildId]) {
            const roleId = await ensureRoleByName(ctx.client, target, sourceOffer.role_name);
            if (roleId) roleIds[target] = roleId;
          }
        }
        result = acceptPartnerOffer({
          id: offerId,
          guild: ctx.guild,
          userId: ctx.userId,
          roleIds,
          actorId: ctx.userId,
        });
      } catch (error) {
        throw new ValidationError(error.message);
      }

      const offer = result.offer;
      await editBoardPost(ctx.client, offer);

      return ctx.reply({
        embeds: [
          buildEmbed({
            title: '🤝 Partnership agreed',
            color: COLORS.success,
            description: `**${offer.server_name}** and **${ctx.guild.name}** are now partners.`,
            fields: [
              { name: 'Contract', value: durationLabel(offer.duration), inline: true },
              { name: 'Currency', value: currencyLabel(offer.currency_mode), inline: true },
              { name: 'Shared kits', value: truncate(parseKits(JSON.parse(offer.kits ?? '[]').join(', ')).join(', ') || 'None', 1024) },
              {
                name: 'Unlock rule',
                value: `${offer.min_minutes} minute(s) on the partner server unlock the shared kit(s) on both servers.`,
              },
            ],
            footer: `Offer ${offer.id} · accepted`,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (action === 'close') {
      if (!isOwner) throw new ValidationError('Only the server owner can close a partner offer.');
      let offer;
      try {
        offer = declinePartnerOffer({ id: offerId, guildId: ctx.guildId, userId: ctx.userId });
      } catch (error) {
        throw new ValidationError(error.message);
      }
      await editBoardPost(ctx.client, offer);
      return ctx.reply({
        embeds: [buildEmbed({ description: `Offer **${offer.server_name}** is closed.`, color: COLORS.info })],
        flags: MessageFlags.Ephemeral,
      });
    }

    throw new ValidationError('Unknown partner action.');
  },
};
