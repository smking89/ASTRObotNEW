import { Client, GatewayIntentBits, Partials, Events } from 'discord.js';
import { env } from '../config/env.js';
import { setBrandLogoUrl } from '../config/branding.js';
import { setEmbedChannelLookup } from '../ui/embeds.js';
import { logger } from './logger.js';
import { attachRouter } from './router.js';
import { registerEvents } from '../events/index.js';
import { clearStatsChannelState, deleteStatsRenameAt } from '../db/repositories/player-stats.js';

/**
 * Gateway intents:
 *  - Guilds / GuildMembers for permissions, boost detection and team features
 *  - GuildMessages + MessageContent for Frank's keyword FAQ listener
 *    (MessageContent is privileged: enable it in the developer portal)
 */
export function createClient() {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildMessageReactions,
      GatewayIntentBits.GuildModeration,
      GatewayIntentBits.GuildVoiceStates,
    ],
    partials: [Partials.Channel, Partials.Message, Partials.Reaction, Partials.User],
    allowedMentions: { parse: ['users'], repliedUser: false },
  });

  attachRouter(client);
  registerEvents(client);

  client.once(Events.ClientReady, (ready) => {
    // The avatar doubles as the default footer icon, so the logo only needs to
    // be uploaded once in the developer portal unless BRAND_LOGO_URL overrides it.
    // 256px keeps the footer mark crisp on high-DPI clients and gives any
    // larger brand surface (portal, docs) a usable avatar URL too.
    setBrandLogoUrl(ready.user.displayAvatarURL({ extension: 'png', size: 256 }));
    setEmbedChannelLookup(({ guildId } = {}) => {
      const channels = new Map();
      if (guildId) {
        const guild = ready.guilds.cache.get(String(guildId));
        for (const channel of guild?.channels?.cache?.values() ?? []) {
          if (channel?.name) channels.set(channel.name.toLowerCase(), channel.id);
        }
        return channels;
      }
      // Outside a guild scope, only link names that are unique across every
      // guild. A repeated name could point at a channel the server cannot see.
      const seen = new Map();
      for (const guild of ready.guilds.cache.values()) {
        for (const channel of guild.channels?.cache?.values() ?? []) {
          if (!channel?.name) continue;
          const key = channel.name.toLowerCase();
          const current = seen.get(key);
          if (!current) seen.set(key, { id: channel.id, unique: true });
          else if (String(current.id) !== String(channel.id)) current.unique = false;
        }
      }
      for (const [key, value] of seen) {
        if (value.unique) channels.set(key, value.id);
      }
      return channels;
    });

    logger.info(`Logged in as ${ready.user.tag} across ${ready.guilds.cache.size} guild(s).`);
    if (!env.discord.officialGuildId) logger.warn('OFFICIAL_GUILD_ID is not set - /leaderboards official is disabled.');
    if (!env.encryptionKey) logger.warn('BOT_ENCRYPTION_KEY is not set - RCON passwords are stored unencrypted.');
  });

  client.on(Events.Error, (error) => logger.error('Gateway error', error));
  client.on(Events.Warn, (message) => logger.warn(`Gateway warning: ${message}`));
  // A deleted stats channel must not leave its message id or rename time behind.
  client.on(Events.ChannelDelete, (channel) => {
    try {
      clearStatsChannelState(channel.id);
      deleteStatsRenameAt(channel.id);
    } catch {
      // The database can be closed during shutdown.
    }
  });

  return client;
}
