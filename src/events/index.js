import { Events } from 'discord.js';
import { onGuildCreate } from './guild-create.js';
import { onMessageCreate } from './message-create.js';
import { createLogger } from '../core/logger.js';
import { registerMemberEvents } from './member-events.js';
import { handleEventReaction } from '../services/custom-event-service.js';

const log = createLogger('events');

/** Event post reactions: join emoji joins, leave emoji leaves, removing join leaves. */
async function onReaction(reaction, user, added) {
  if (!user || user.bot) return;
  try {
    if (reaction.partial) await reaction.fetch();
    if (reaction.message?.partial) await reaction.message.fetch();
    const guildId = reaction.message?.guild?.id ?? reaction.message?.guildId;
    if (!guildId) return;
    const result = await handleEventReaction({
      guildId,
      messageId: reaction.message.id,
      userId: user.id,
      emojiName: reaction.emoji?.name ?? reaction.emoji?.toString?.() ?? '',
      added,
      client: reaction.message?.client ?? reaction.client,
    });
    if (result?.action) log.debug(`Event reaction ${result.action} by ${user.id}.`);
  } catch (error) {
    log.warn(`Event reaction failed: ${error.message}`);
  }
}

/** Event handlers stay small; the work lives in services. */
export function registerEvents(client) {
  client.on(Events.GuildCreate, (guild) => onGuildCreate(guild).catch((error) => log.error('guildCreate failed', error)));
  client.on(Events.MessageCreate, (message) => onMessageCreate(client, message).catch((error) => log.error('messageCreate failed', error)));
  client.on(Events.MessageReactionAdd, (reaction, user) => onReaction(reaction, user, true));
  client.on(Events.MessageReactionRemove, (reaction, user) => onReaction(reaction, user, false));
  registerMemberEvents(client);
}
