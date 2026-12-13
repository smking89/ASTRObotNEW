import { env, assertRuntimeEnv } from './config/env.js';
import { logger } from './core/logger.js';
import { lockInstance } from './core/instance-lock.js';
import { join, resolve } from 'node:path';
import { initDatabase, closeDatabase } from './db/index.js';
import { loadRegistry } from './core/loader.js';
import { registerLoaded } from './core/registry.js';
import { createClient } from './core/client.js';
import { startJobs } from './services/jobs.js';
import { runtime } from './core/runtime.js';
import { deployCommands } from './services/command-deploy.js';

/**
 * AstroBot bootstrap.
 *
 * 1. validate env
 * 2. open + migrate SQLite
 * 3. load every command / component / panel file
 * 4. attach gateway events and log in
 * 5. start background loops (RCON, scheduler, playtime, Tip4Serv webhook)
 */
async function main() {
  assertRuntimeEnv();
  // One bot per database: two would pay every reward twice.
  if (env.databasePath !== ':memory:') {
    lockInstance(join(resolve(env.databasePath, '..'), 'astrobot.lock'));
  }
  initDatabase();

  const loaded = await loadRegistry();
  registerLoaded(loaded);

  const client = createClient();
  runtime.client = client;

  const jobs = startJobs(client);
  runtime.jobs = jobs;
  runtime.rconManager = jobs.rconManager;

  const shutdown = async (signal) => {
    logger.info(`Received ${signal}; shutting down.`);
    try {
      await jobs.stop();
      await client.destroy();
      closeDatabase();
    } finally {
      process.exit(0);
    }
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => logger.error('Unhandled promise rejection', reason));
  process.on('uncaughtException', (error) => {
    // Exit instead of staying online in an unknown state. systemd restarts a
    // clean process, and the failure alert posts a message.
    logger.error('Uncaught exception; exiting for a clean restart', error);
    // Not unref'd: a boot-time fault must exit non-zero so the unit fails and
    // the alert fires.
    setTimeout(() => process.exit(1), 50);
  });

  await client.login(env.discord.token);
  logger.info(`AstroBot online in ${env.nodeEnv} mode.`);

  // Push the command tree when it changed. A failure here never blocks login.
  try {
    const result = await deployCommands({ client, payloads: loaded.payloads });
    if (result.skipped) {
      logger.info(`Commands unchanged: ${result.count} already live (${result.scope}).`);
    } else {
      // Cap each name list: a deleted command tree can be 70 names long.
      const cap = (names) => (names.length <= 5 ? names.join(', ') : `${names.slice(0, 5).join(', ')} +${names.length - 5} more`);
      const why = [
        result.missing.length ? `missing: ${cap(result.missing)}` : '',
        result.different.length ? `changed: ${cap(result.different)}` : '',
        result.stale.length ? `stale: ${cap(result.stale)}` : '',
        result.hashMatches ? '' : 'hash changed',
      ].filter(Boolean);
      logger.info(`Commands deployed on start: ${result.count} (${result.scope}) — ${why.join('; ')}.`);
    }
  } catch (error) {
    logger.error('Command auto-deploy failed; bot stays online', error);
  }
}

main().catch((error) => {
  logger.error('Fatal startup error', error);
  process.exit(1);
});
