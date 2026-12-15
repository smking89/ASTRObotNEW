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
      if (row.status !== 'running') {
        return ctx.reply({ content: 'That event has ended.', flags: MessageFlags.Ephemeral });
      }
      const result = await joinEventPlayer({
        guildId: ctx.guildId,
        type: row.event_type,
        userId: ctx.userId,
        client: ctx.client,
        source: 'discord',
      });
      return ctx.reply({
        content: result.alreadyJoined
          ? 'You are already in this event.'
          : `You joined this event.${result.moved ? ' You were teleported to the event point.' : ''}`,
        flags: MessageFlags.Ephemeral,
      });
    }
    if (action === 'leave') {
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
