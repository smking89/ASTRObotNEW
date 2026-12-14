import { MessageFlags } from 'discord.js';
import { joinAutoEvent } from '../services/auto-event-service.js';

/** Join button on the automatic kill-race card. */
export default {
  id: 'autoevent',
  access: 'player',
  async execute(ctx) {
    const [action, eventId] = ctx.args;
    if (action !== 'join') return null;

    const event = joinAutoEvent({ eventId, userId: ctx.userId });
    return ctx.reply({
      content: `You are in. Kills count until <t:${Math.floor(Number(event.ends_at) / 1000)}:R>.`,
      flags: MessageFlags.Ephemeral,
    });
  },
};
