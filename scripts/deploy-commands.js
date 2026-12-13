import { REST, Routes } from 'discord.js';
import { assertRuntimeEnv, env } from '../src/config/env.js';
import { initDatabase, closeDatabase } from '../src/db/index.js';
import { loadRegistry } from '../src/core/loader.js';
import { logger } from '../src/core/logger.js';
import { deployCommands } from '../src/services/command-deploy.js';

/**
 * Registers the command tree for every developer guild, or globally when no
 * developer guild is set. `--dry-run` checks the main developer guild and
 * sends no PUT.
 */
async function main() {
  assertRuntimeEnv();
  initDatabase();

  const dryRun = process.argv.includes('--dry-run');
  const { payloads } = await loadRegistry();
  const rest = new REST({ version: '10' }).setToken(env.discord.token);

  if (dryRun) {
    // A dry run must not force work, or every run would report drift.
    const result = await deployCommands({ rest, payloads, dryRun: true, source: 'cli' });
    const lines = [
      ...result.missing.map((name) => `missing: /${name}`),
      ...result.changes.map((change) => `changed: /${change.name} (${change.fields.join(', ')})`),
      ...result.stale.map((name) => `stale: /${name}`),
    ];
    logger.info(`Dry run: ${result.wouldDeploy ? `${lines.length} difference(s)` : 'no differences'}. No PUT sent.`);
    for (const line of lines.slice(0, 20)) logger.info(line);
    if (lines.length > 20) logger.info(`…and ${lines.length - 20} more`);
    // CI uses this exit code to detect drift between the code and Discord.
    if (result.wouldDeploy) process.exitCode = 1;
    closeDatabase();
    return;
  }

  const targets = env.discord.devGuildIds;
  if (targets.length > 0) {
    for (const guildId of targets) {
      const result = await deployCommands({ rest, payloads, guildId, force: true, source: 'cli' });
      logger.info(`Registered ${result.count} commands to guild ${guildId}.`);
    }
    logger.info('Guild commands are live now. Global commands are separate; a guild sees both copies if both exist.');
  } else {
    const result = await deployCommands({ rest, payloads, guildId: null, force: true, source: 'cli' });
    logger.info(`Registered ${result.count} global commands. Propagation can take up to one hour.`);
    logger.warn('DISCORD_DEV_GUILD_ID is not set; /dev was not registered anywhere.');
  }

  // Older deployments may still have a global /dev that shows in every guild.
  // The runtime guard blocks it, but remove the stale entry as well.
  const globalCommands = await rest.get(Routes.applicationCommands(env.discord.clientId));
  const staleDev = globalCommands.find((command) => command.name === 'dev');
  if (staleDev) {
    await rest.delete(Routes.applicationCommand(env.discord.clientId, staleDev.id));
    logger.info('Removed the global /dev command. /dev is limited to the developer servers.');
  }

  closeDatabase();
}

main().catch((error) => {
  logger.error('Command deployment failed', error);
  process.exitCode = 1;
});
