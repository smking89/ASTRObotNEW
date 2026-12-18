import { ensureGuild } from '../db/repositories/guilds.js';
import { clearGlobalCommands, deployCommands } from '../services/command-deploy.js';
import { registry } from '../core/registry.js';
import { env } from '../config/env.js';
import { createLogger } from '../core/logger.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';

const log = createLogger('events:guild');

/** Registers a guild on join and nudges the owner through install approval. */
export async function onGuildCreate(guild) {
  ensureGuild({ id: guild.id, name: guild.name, icon: guild.icon });
  log.info(`Joined guild ${guild.name} (${guild.id}).`);

  // Commands are registered per guild. A new server gets them at once, so the
  // list is not empty until the next restart. A failure never blocks the join.
  try {
    const result = await deployCommands({
      client: guild.client,
      payloads: registry.payloads,
      guildId: guild.id,
      source: 'guild-join',
    });
    log.info(`Commands for ${guild.name}: ${result.skipped ? 'already live' : 'deployed'} (${result.count}).`);
    // Global commands would show beside the guild commands as duplicates.
    const cleared = await clearGlobalCommands({ client: guild.client, source: 'guild-join' });
    if (!cleared.skipped) log.info('Removed old global commands so this server does not show duplicate slash commands.');
  } catch (error) {
    log.warn(`Command deploy failed for ${guild.name}: ${error.message}`);
  }

  if (!env.runtime.enforceGuildApproval) return;

  const owner = await guild.fetchOwner().catch(() => null);
  if (!owner) return;

  await owner
    .send({
      embeds: [
        buildEmbed({
          title: 'AstroBot needs approval',
          description:
            'Thanks for adding AstroBot! This server still needs to be approved before commands are unlocked.\n\n' +
            'An AstroBot developer can approve it in the Developer Panel, or you can open a ticket in the official server.',
          color: COLORS.warning,
          footer: guild.name,
        }),
      ],
    })
    .catch(() => null);
}
