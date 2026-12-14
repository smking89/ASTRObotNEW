import { MessageFlags } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { getLink } from '../db/repositories/links.js';
import { getKitClaim, recordKitClaim } from '../db/repositories/kit-claims.js';
import {
  DEFAULT_CLAIM_MESSAGE,
  DEFAULT_COOLDOWN_MESSAGE,
  kitCooldownMs,
  kitCooldownText,
  kitMessage,
  provideKit,
  stripChatColors,
} from '../services/kit-service.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { formatCoins } from '../utils/format.js';
import { ValidationError } from '../core/errors.js';
import { parseIntStrict } from '../utils/parse.js';

/** /player-panel buttons. */
export default {
  id: 'ppanel',
  access: 'player',
  async execute(ctx) {
    const [action, indexArg] = ctx.args;

    if (action === 'open') return ctx.panel('player-panel');

    if (action === 'select') {
      return ctx.panel('player-panel', { selectedIndex: ctx.values?.[0] });
    }

    if (action === 'claim') {
      const kits = getGuildSettings(ctx.guildId).misc.kits ?? [];
      const index = parseIntStrict(indexArg ?? 0, { min: 0, max: Math.max(0, kits.length - 1), label: 'kit' });
      const kit = kits[index];

      if (!kit) throw new ValidationError('That kit no longer exists.');

      if (kit.roleId) {
        const member = await ctx.guild.members.fetch(ctx.userId).catch(() => null);
        if (!member?.roles.cache.has(kit.roleId)) throw new ValidationError('You do not have the role required for this kit.');
      }

      const link = getLink(ctx.guildId, ctx.userId);
      if (!link) throw new ValidationError('Link your console account with `/link` before claiming kits.');

      // Per-kit cooldown. Purchases and booth gifts do not use this counter.
      const cooldownMs = kitCooldownMs(kit);
      if (cooldownMs > 0) {
        const last = getKitClaim(ctx.guildId, ctx.userId, kit.name);
        const left = last ? cooldownMs - (Date.now() - Number(last.last_claimed_at)) : 0;
        if (left > 0) {
          const description = stripChatColors(
            kitMessage(kit.cooldownMessage || DEFAULT_COOLDOWN_MESSAGE, {
              kit: kit.name,
              user: `<@${ctx.userId}>`,
              time: kitCooldownText(left),
            }),
          );
          await ctx.reply({
            embeds: [buildEmbed({ description, color: COLORS.warning })],
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
      }

      const result = await provideKit({
        guildId: ctx.guildId,
        userId: ctx.userId,
        kit,
        gamertag: link.gamertag,
      });

      // The partner reward role unlocks with the kit once the playtime is met.
      if (kit.partnerRoleId && !result.refused) {
        const member = await ctx.guild.members.fetch(ctx.userId).catch(() => null);
        if (member && !member.roles.cache.has(kit.partnerRoleId)) {
          await member.roles.add(kit.partnerRoleId, 'Partner kit unlocked').catch(() => null);
        }
      }

      // A refused kit costs nothing and must not start the cooldown.
      if (result.delivered || result.queued) recordKitClaim({ guildId: ctx.guildId, userId: ctx.userId, kitKey: kit.name });

      const custom = result.delivered || result.queued
        ? stripChatColors(
            kitMessage(kit.claimMessage || DEFAULT_CLAIM_MESSAGE, {
              kit: kit.name,
              user: `<@${ctx.userId}>`,
              price: kit.price ? formatCoins(kit.price) : 'free',
            }),
          )
        : null;

      return ctx.reply({
        embeds: [
          buildEmbed({
            description:
              custom ??
              (result.refused
                ? `The server refused kit **${kit.name}**, so ${kit.price ? `${formatCoins(kit.price)} was` : 'your purchase was'} refunded. Ask staff to check the kit command.`
                : result.delivered
                  ? `Kit **${kit.name}** delivered${kit.price ? ` for ${formatCoins(kit.price)}` : ''}${result.confirmed ? '' : ' (sent, not confirmed by the server)'}.`
                  : `Kit **${kit.name}** is saved in your inventory, but it was not sent because the server is offline.`),
            color: COLORS.success,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    return ctx.panel('player-panel');
  },
};
