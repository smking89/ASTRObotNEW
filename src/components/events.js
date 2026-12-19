import { ValidationError } from '../core/errors.js';
import {
  activeCustomEvent,
  advanceRallyCheckpoint,
  claimTreasureEvent,
  eventDef,
  finishBridgeEvent,
  finishCustomEvent,
  joinEventPlayer,
  leaveEventPlayer,
  stopBoothEvent,
} from '../services/custom-event-service.js';
import { cancelEventLobby, startConfiguredEvent } from '../services/event-lobby-service.js';

function requireAdmin(ctx) {
  if (!ctx.grants?.has?.('admin') && !ctx.grants?.has?.('restricted')) {
    throw new ValidationError('Only staff can configure or start server events.');
  }
}

async function acknowledge(ctx) {
  if (typeof ctx.deferUpdate === 'function') await ctx.deferUpdate().catch(() => null);
}

/** Events panel actions: join, leave, finish, and admin run/configure buttons. */
export default {
  id: 'events',
  access: 'player',
  async execute(ctx) {
    const [action, arg] = ctx.args ?? [];

    if (action === 'pick') {
      return ctx.panel('events', { event: ctx.values?.[0] ?? 'node_pyramid' });
    }

    if (action === 'refresh') {
      return ctx.panel('events', { event: eventDef(arg)?.id ?? 'node_pyramid' });
    }

    if (action === 'join') {
      const type = eventDef(arg)?.id;
      if (!type) throw new ValidationError('Unknown event type.');
      const result = await joinEventPlayer({
        guildId: ctx.guildId,
        type,
        userId: ctx.userId,
        client: ctx.client,
        source: 'discord',
      });
      return ctx.panel('events', {
        event: type,
        notice: result.alreadyJoined
          ? `You are already in the running **${eventDef(type).label}** event.`
          : result.active
            ? `You joined the running **${eventDef(type).label}** event.${result.moved ? ' You were teleported to the event point.' : ''}`
            : `You joined the next **${eventDef(type).label}** event.`,
      });
    }

    if (action === 'leave') {
      const type = eventDef(arg)?.id;
      if (!type) throw new ValidationError('Unknown event type.');
      const result = await leaveEventPlayer({
        guildId: ctx.guildId,
        type,
        userId: ctx.userId,
        client: ctx.client,
        source: 'discord',
      });
      return ctx.panel('events', {
        event: type,
        notice: result.removed ? `You left **${eventDef(type).label}**.` : `You were not in **${eventDef(type).label}**.`,
      });
    }

    if (action === 'finish') {
      await acknowledge(ctx);
      const result = await finishBridgeEvent({
        guildId: ctx.guildId,
        userId: ctx.userId,
        client: ctx.client,
      });
      return ctx.panel('events', {
        event: 'bridge_building',
        notice: `🏁 You reached the finish point (${Math.round(result.distance)} m away). ${
          result.paid > 0 ? `You won **${result.paid}** coins.` : 'You won the event.'
        }`,
      });
    }

    if (action === 'claim') {
      await acknowledge(ctx);
      const result = await claimTreasureEvent({
        guildId: ctx.guildId,
        userId: ctx.userId,
        client: ctx.client,
      });
      return ctx.panel('events', {
        event: 'treasure_hunt',
        notice: `🗺️ Treasure claimed (${Math.round(result.distance)} m away). ${
          result.paid > 0 ? `You won **${result.paid}** coins.` : 'You won the Treasure Hunt.'
        }`,
      });
    }

    if (action === 'checkpoint') {
      await acknowledge(ctx);
      const result = await advanceRallyCheckpoint({
        guildId: ctx.guildId,
        userId: ctx.userId,
        client: ctx.client,
      });
      const notice = result.eventEnded
        ? `🏁 Rally finished! Winner: <@${result.winnerId}>${result.paid > 0 ? ` won **${result.paid}** coins.` : '.'}`
        : result.finished
          ? `🏁 You finished the rally in **${(Number(result.elapsedMs) / 1000).toFixed(1)}s**. Waiting for other players.`
          : `📍 Checkpoint **${result.checkpoint}/${result.total}** reached (${Math.round(result.distance)} m away).`;
      return ctx.panel('events', { event: 'vehicle_rally', notice });
    }

    if (action === 'config') {
      requireAdmin(ctx);
      const type = eventDef(arg)?.id;
      if (!type) throw new ValidationError('Unknown event type.');
      if (type === 'booth') return ctx.panel('the-booth');
      return ctx.panel('events-config', { event: type });
    }

    if (action === 'start') {
      requireAdmin(ctx);
      const type = eventDef(arg)?.id;
      if (!type) throw new ValidationError('Unknown event type.');
      await acknowledge(ctx);
      const result = await startConfiguredEvent({
        guildId: ctx.guildId,
        type,
        actorId: ctx.userId,
        client: ctx.client,
      });
      const label = eventDef(type).label;
      const notice = type === 'booth'
        ? `🎲 **${label}** round started.`
        : result.lobby
          ? `🟡 **${label}** lobby is open · **${result.event.participants.length}** joined · closes <t:${Math.floor(Number(result.event.ends_at) / 1000)}:R>.`
          : `▶️ **${label}** started · **${result.event.participants.length}** joined · **${result.spawned}** entity spawn(s) · **${result.teleported}** teleport(s).`;
      return ctx.panel('events', { event: type, notice });
    }

    if (action === 'stop') {
      requireAdmin(ctx);
      const type = eventDef(arg)?.id;
      if (!type) throw new ValidationError('Unknown event type.');
      await acknowledge(ctx);
      if (type === 'booth') {
        const round = stopBoothEvent(ctx.guildId);
        return ctx.panel('events', {
          event: type,
          notice: `⏹️ Booth round stopped: **${round.outcomes.length}** roll(s).`,
        });
      }
      const active = activeCustomEvent(ctx.guildId, type);
      if (active?.event_type === type && active.status === 'lobby_open') {
        const cancelled = await cancelEventLobby({
          guildId: ctx.guildId,
          actorId: ctx.userId,
          client: ctx.client,
          reason: 'admin',
        });
        return ctx.panel('events', {
          event: type,
          notice: cancelled
            ? `⏹️ **${eventDef(type).label}** lobby cancelled (${cancelled.count}/${cancelled.min} joined).`
            : `**${eventDef(type).label}** lobby is already closed.`,
        });
      }
      await finishCustomEvent({
        guildId: ctx.guildId,
        actorId: ctx.userId,
        client: ctx.client,
        type,
      });
      return ctx.panel('events', {
        event: type,
        notice: `⏹️ **${eventDef(type).label}** ended with no winner.`,
      });
    }

    if (action === 'winner') {
      requireAdmin(ctx);
      const type = eventDef(arg)?.id;
      if (!type) throw new ValidationError('Choose the event you want to end.');
      const active = activeCustomEvent(ctx.guildId, type);
      if (!active) throw new ValidationError('That custom event is not running.');
      return ctx.panel('events', {
        event: type,
        pickWinner: true,
      });
    }

    if (action === 'winnerpick') {
      requireAdmin(ctx);
      const type = eventDef(arg)?.id;
      if (!type) throw new ValidationError('Choose the event you want to end.');
      const active = activeCustomEvent(ctx.guildId, type);
      if (!active) throw new ValidationError('That custom event is not running.');
      const winnerId = String(ctx.values?.[0] ?? '').trim();
      if (!winnerId) throw new ValidationError('Pick the winner from the list.');
      await acknowledge(ctx);
      const result = await finishCustomEvent({
        guildId: ctx.guildId,
        type,
        winnerId,
        actorId: ctx.userId,
        client: ctx.client,
      });
      return ctx.panel('events', {
        event: type,
        notice: `🏆 **${eventDef(type).label}** ended. Winner: <@${winnerId}>${
          result.paid > 0 ? ` won **${result.paid}** coins.` : '.'
        }`,
      });
    }

    return ctx.panel('events', { event: eventDef(arg)?.id ?? 'node_pyramid' });
  },
};
