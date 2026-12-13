import { REST, Routes } from 'discord.js';
import { assertRuntimeEnv, env } from '../src/config/env.js';
import { initDatabase, closeDatabase } from '../src/db/index.js';
import { loadRegistry } from '../src/core/loader.js';
import { logger } from '../src/core/logger.js';
import { deployCommands } from '../src/services/command-deploy.js';

/**
 * Registers the command tree. Uses DISCORD_DEV_GUILD_ID for instant updates when
 * present, otherwise registers globally. `/dev` stays in the developer guild.
 */
async function main() {
  assertRuntimeEnv();
  initDatabase();

  const { payloads } = await loadRegistry();
  const rest = new REST({ version: '10' }).setToken(env.discord.token);

  const result = await deployCommands({ rest, payloads, force: true });
  if (env.discord.devGuildId) {
    logger.info(`Registered ${result.count} commands to guild ${env.discord.devGuildId}.`);
    logger.info('Guild commands are live now. Global commands are separate; a guild sees both copies if both exist.');
  } else {
    logger.info(`Registered ${result.count} global commands. Propagation can take up to one hour.`);
    logger.warn('DISCORD_DEV_GUILD_ID is not set; /dev was not registered anywhere.');
  }

  // Older deployments may still have a global /dev that shows in every guild.
  // The runtime guard blocks it, but remove the stale entry as well.
  const globalCommands = await rest.get(Routes.applicationCommands(env.discord.clientId));
  const staleDev = globalCommands.find((command) => command.name === 'dev');
  if (staleDev) {
    await rest.delete(Routes.applicationCommand(env.discord.clientId, staleDev.id));
    logger.info('Removed the global /dev command. /dev is limited to the developer server.');
  }

  closeDatabase();
}

main().catch((error) => {
  logger.error('Command deployment failed', error);
  process.exitCode = 1;
});
