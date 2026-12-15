import { MessageFlags } from 'discord.js';
import { ValidationError } from '../core/errors.js';
import {
  getCustomEvent,
  joinEventPlayer,
  leaveEventPlayer,
} from '../services/custom-event-service.js';

/** Join/leave buttons on an event post in the announcement channel. */
export default {
  id: 'eventpost',
  access: 'player',
  async execute(ctx) {
    const [action, eventId] = ctx.args ?? [];
    const row = getCustomEvent(eventId);
    if (!row) throw new ValidationError('That event no longer exists.');
    if (action === 'join') {
      if (row.status !== 'running' && row.status !== 'lobby_open') {
        return ctx.reply({
          content: row.status === 'cancelled' ? 'That event was cancelled.' : 'That event has ended.',
          flags: MessageFlags.Ephemeral,
        });
      }
      const result = await joinEventPlayer({
        guildId: ctx.guildId,
        type: row.event_type,
        userId: ctx.userId,
        client: ctx.client,
        source: 'discord',
      });
      let content = result.alreadyJoined
        ? 'You are already in this event.'
        : result.lobby
          ? result.started
            ? 'You joined the lobby and the match is starting now.'
            : 'You joined the lobby.'
          : `You joined this event.${result.moved ? ' You were teleported to the event point.' : ''}`;
      if (result.lobby && !result.started && result.event?.ends_at) {
        content += ` Closes <t:${Math.floor(Number(result.event.ends_at) / 1000)}:R>.`;
      }
      return ctx.reply({ content, flags: MessageFlags.Ephemeral });
    }
    if (action === 'leave') {
      if (row.status !== 'running' && row.status !== 'lobby_open') {
        return ctx.reply({ content: 'That event is no longer open.', flags: MessageFlags.Ephemeral });
      }
      const result = await leaveEventPlayer({
        guildId: ctx.guildId,
        type: row.event_type,
        userId: ctx.userId,
        client: ctx.client,
        eventId: row.id,
        source: 'discord',
      });
      return ctx.reply({
        content: result.removed ? 'You left this event.' : 'You were not in this event.',
        flags: MessageFlags.Ephemeral,
      });
    }
    return null;
  },
};
