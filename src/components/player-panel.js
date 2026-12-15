import { ButtonStyle, MessageFlags } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { runtime } from '../core/runtime.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, row } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { ValidationError } from '../core/errors.js';
import {
  acceptTeamSummonRequest,
  createTeamSummonRequest,
  declineTeamSummonRequest,
  executeKitClaim,
  executeTeleport,
} from '../services/action-engine.js';
import { homeSlotLimit, saveHomeHere } from '../services/tp-service.js';

function ephemeral(ctx, message, color = COLORS.warning) {
  return ctx.reply({
    embeds: [buildEmbed({ description: message, color })],
    flags: MessageFlags.Ephemeral,
  });
}

/** /player-panel buttons: teleports, team summon prompts and the old kit claim. */
export default {
  id: 'ppanel',
  access: 'player',
  async execute(ctx) {
    const [action, arg] = ctx.args;
    const connection = runtime.rconManager?.connectionFor?.(ctx.guildId) ?? null;

    if (action === 'open') return ctx.panel('player-panel');

    if (action === 'summons') return ctx.panel('summons');

    if (action === 'open-claim') return ctx.panel('claim');

    if (action === 'teammate-select') {
      return ctx.panel('player-actions', { teammateId: ctx.values?.[0] });
    }

    if (action === 'menu') {
      return ctx.panel('player-panel');
    }

    if (action === 'select') {
      return ctx.panel('player-actions', { selectedIndex: ctx.values?.[0] });
    }

    if (action === 'claim') {
      const kits = getGuildSettings(ctx.guildId).misc.kits ?? [];
      const index = Number(arg ?? 0);
      const kit = Number.isInteger(index) ? kits[index] : null;
      if (!kit) return ephemeral(ctx, 'That kit no longer exists.');
      const result = await executeKitClaim({
        guildId: ctx.guildId,
        userId: ctx.userId,
        kit,
        source: 'discord',
        member: ctx.member,
        client: ctx.client,
      });
      return ephemeral(ctx, result.message, result.ok ? COLORS.success : COLORS.warning);
    }

    if (action === 'home-slot') {
      const settings = getGuildSettings(ctx.guildId);
      const limit = homeSlotLimit(settings, ctx.member);
      const current = Math.max(1, Math.trunc(Number(arg) || 1));
      const next = current >= limit ? 1 : current + 1;
      return ctx.panel('player-actions', { homeSlot: next });
    }

    if (action === 'home-save') {
      const slot = Math.max(1, Math.trunc(Number(arg) || 1));
      await ctx.deferUpdate();
      try {
        const { position, gamertag } = await saveHomeHere({
          guildId: ctx.guildId,
          userId: ctx.userId,
          connection,
          slot,
          member: ctx.member,
          client: ctx.client,
        });
        return ctx.panel('player-actions', {
          homeSlot: slot,
          notice: `Home slot ${slot} saved for **${gamertag}** at (${Math.round(position.x * 100) / 100}, ${Math.round(position.y * 100) / 100}, ${Math.round(position.z * 100) / 100}) · +0.75 Y offset applied from server.printpos.`,
        });
      } catch (error) {
        return ctx.panel('player-actions', { homeSlot: slot, notice: `⚠️ ${error.message}` });
      }
    }

    if (action === 'home-go') {
      const slot = Math.max(1, Math.trunc(Number(arg) || 1));
      await ctx.deferUpdate();
      const result = await executeTeleport({
        guildId: ctx.guildId,
        userId: ctx.userId,
        action: 'home',
        slot,
        connection,
        source: 'discord',
        member: ctx.member,
        client: ctx.client,
      });
      if (!result.ok) return ctx.panel('player-actions', { notice: `⚠️ ${result.message}`, homeSlot: slot });
      return ctx.panel('player-actions', { notice: `✅ ${result.message}`, homeSlot: slot });
    }

    if (action === 'team-tp') {
      const targetUserId = arg && arg !== 'none' ? arg : null;
      if (!targetUserId) return ephemeral(ctx, 'Pick a linked online teammate first.');
      await ctx.deferUpdate();
      const result = await executeTeleport({
        guildId: ctx.guildId,
        userId: ctx.userId,
        action: 'team-tp',
        targetUserId,
        connection,
        source: 'discord',
        member: ctx.member,
        client: ctx.client,
      });
      if (!result.ok) return ctx.panel('player-actions', { notice: `⚠️ ${result.message}`, teammateId: targetUserId });
      return ctx.panel('player-actions', { notice: `✅ ${result.message}`, teammateId: targetUserId });
    }

    if (action === 'team-summon') {
      const targetUserId = arg && arg !== 'none' ? arg : null;
      if (!targetUserId) return ephemeral(ctx, 'Pick a linked online teammate first.');
      const result = await createTeamSummonRequest({
        guildId: ctx.guildId,
        fromUserId: ctx.userId,
        toUserId: targetUserId,
        connection,
        client: ctx.client,
        member: ctx.member,
      });
      if (!result.ok) return ephemeral(ctx, result.message);

      const promptPayload = {
        content: `<@${targetUserId}> — **${result.fromGamertag}** wants to summon you to their position.`,
        embeds: [
          buildEmbed({
            title: '📨 Summon request',
            description: `**${result.fromGamertag}** asked you to teleport to them. Press **Accept Summon** within ${result.promptSeconds ?? 60} seconds, or decline.`,
            color: COLORS.brand,
          }),
        ],
        components: [
          row(
            button({
              id: customId('ppanel', 'summon-accept', result.request.id),
              label: 'Accept Summon',
              emoji: icon('check'),
              style: ButtonStyle.Success,
            }),
            button({
              id: customId('ppanel', 'summon-decline', result.request.id),
              label: 'Decline',
              emoji: icon('close'),
              style: ButtonStyle.Danger,
            }),
          ),
        ],
        allowedMentions: { users: [String(targetUserId)] },
      };

      let sent = false;
      try {
        const channel = ctx.channel ?? (await ctx.client?.channels?.fetch?.(ctx.channelId).catch(() => null));
        if (channel?.send) {
          await channel.send(promptPayload);
          sent = true;
        }
      } catch {
        sent = false;
      }
      if (!sent) {
        try {
          const targetUser = await ctx.client?.users?.fetch?.(String(targetUserId));
          if (targetUser?.send) {
            await targetUser.send(promptPayload);
            sent = true;
          }
        } catch {
          sent = false;
        }
      }
      if (!sent) {
        return ephemeral(ctx, 'I could not send the summon prompt to that teammate. Ask them to open `/player-panel` or check their privacy settings.');
      }
      return ctx.panel('player-actions', { notice: `📨 ${result.message}`, teammateId: targetUserId });
    }

    if (action === 'summon-accept') {
      const requestId = arg;
      if (!requestId) return ephemeral(ctx, 'That summon request is missing.');
      await ctx.deferUpdate();
      const result = await acceptTeamSummonRequest({
        guildId: ctx.guildId,
        requestId,
        userId: ctx.userId,
        connection,
        client: ctx.client,
      });
      return ctx.edit({
        embeds: [
          buildEmbed({
            description: result.ok ? `✅ ${result.message}` : `⚠️ ${result.message}`,
            color: result.ok ? COLORS.success : COLORS.warning,
          }),
        ],
        components: [],
      });
    }

    if (action === 'summon-decline') {
      const requestId = arg;
      if (!requestId) return ephemeral(ctx, 'That summon request is missing.');
      const result = declineTeamSummonRequest({
        guildId: ctx.guildId,
        requestId,
        userId: ctx.userId,
      });
      if (!result.ok) return ephemeral(ctx, result.message);
      return ctx.update({
        embeds: [buildEmbed({ description: '❌ Summon declined.', color: COLORS.neutral })],
        components: [],
      });
    }

    if (action === 'kit-claim') {
      const index = Number(arg ?? 0);
      const kits = getGuildSettings(ctx.guildId).misc.kits ?? [];
      const kit = Number.isInteger(index) ? kits[index] : null;
      if (!kit) throw new ValidationError('That kit no longer exists.');
      const result = await executeKitClaim({
        guildId: ctx.guildId,
        userId: ctx.userId,
        kit,
        source: 'discord',
        member: ctx.member,
        client: ctx.client,
      });
      return ephemeral(ctx, result.message, result.ok ? COLORS.success : COLORS.warning);
    }

    return ctx.panel('player-panel');
  },
};
