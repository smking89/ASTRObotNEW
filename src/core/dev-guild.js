import { env } from '../config/env.js';
import { ValidationError } from './errors.js';

/** The developer panel and its buttons only work in a developer server. */
export function isDevGuild(guildId) {
  return Boolean(guildId && env.discord.devGuildIds.includes(String(guildId)));
}

export function assertDevGuild(ctx) {
  if (!isDevGuild(ctx?.guildId)) {
    throw new ValidationError('The developer panel is only available in the developer server.');
  }
}
