import { env } from '../config/env.js';
import { ValidationError } from './errors.js';

/** The developer panel and its buttons only work in the developer server. */
export function isDevGuild(guildId) {
  return Boolean(env.discord.devGuildId && guildId === env.discord.devGuildId);
}

export function assertDevGuild(ctx) {
  if (!isDevGuild(ctx?.guildId)) {
    throw new ValidationError('The developer panel is only available in the developer server.');
  }
}
