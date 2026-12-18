import { Events } from 'discord.js';
import { env, assertRuntimeEnv } from './config/env.js';
import { COLORS } from './config/constants.js';
import { logger } from './core/logger.js';
import { lockInstance } from './core/instance-lock.js';
import { join, resolve } from 'node:path';
import { initDatabase, closeDatabase } from './db/index.js';
import { loadRegistry } from './core/loader.js';
import { registerLoaded } from './core/registry.js';
import { createClient } from './core/client.js';
import { startJobs } from './services/jobs.js';
import { runtime } from './core/runtime.js';
import { clearGlobalCommands, deployCommands } from './services/command-deploy.js';
import { deployToGuilds } from './services/startup-deploy.js';
import { restartNoticeOn, restartNoticeText, sendStaffAlert } from './services/staff-alerts.js';
import { releaseRollbackClaims } from './db/repositories/template-rollbacks.js';
import { backfillZoneHudGeneratedMessages } from './services/zone-hud-service.js';

/**
 * AstroBot bootstrap.
 *
 * 1. validate env
 * 2. open + migrate SQLite
 * 3. load every command / component / panel file
 * 4. attach gateway events and log in
 * 5. start background loops (RCON, scheduler, playtime, events, votes)
 */
async function main() {
  assertRuntimeEnv();
  // One bot per database: two would pay every reward twice.
  if (env.databasePath !== ':memory:') {
    lockInstance(join(resolve(env.databasePath, '..'), 'astrobot.lock'));
  }
  initDatabase();

  // A template undo cannot be running at boot. Release any claim a crash left
  // behind, so the saved copy stays usable instead of locked for good.
  const releasedClaims = releaseRollbackClaims();
  if (releasedClaims > 0) {
    logger.warn(`Released ${releasedClaims} unfinished template undo claim(s) from a previous run.`);
  }

  // Old HUD templates stored before migration 098 get their native message filled in.
  const filledHudMessages = backfillZoneHudGeneratedMessages();
  if (filledHudMessages > 0) {
    logger.info(`Stored generated message for ${filledHudMessages} existing HUD template(s).`);
  }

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
      if (restartNoticeOn(client)) {
        await sendStaffAlert(client, {
          kind: 'shutdown',
          description: `The bot received ${signal}. Commands stay registered.`,
          color: COLORS.warning,
        });
      }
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
  // Guild names and channels can still be filling in right after login. Wait for
  // ready once, so deploy labels and staff alerts never fall back to an id.
  if (!client.isReady()) {
    await new Promise((resolve) => client.once(Events.ClientReady, resolve));
  }
  logger.info(`AstroBot online in ${env.nodeEnv} mode.`);

  // Push the command tree to every guild the bot is in when it changed. A
  // failure here never blocks login. Cap name lists: a deleted tree can be 70
  // names long.
  const cap = (names) => (names.length <= 5 ? names.join(', ') : `${names.slice(0, 5).join(', ')} +${names.length - 5} more`);
  const targets = client.guilds.cache.size > 0 ? [...client.guilds.cache.keys()] : [null];
  const deployFailures = [];

  // One guild at a time with a short gap: a restart in many servers must not
  // hammer Discord's rate limit with a tight loop.
  const deployed = await deployToGuilds({
    targets,
    deploy: (guildId) => deployCommands({ client, payloads: loaded.payloads, guildId, source: 'startup' }),
  });

  for (const { guildId, result } of deployed.results) {
    const label = guildId ? client.guilds.cache.get(guildId)?.name ?? guildId : 'global';
    if (result.skipped) {
      logger.info(`Commands unchanged: ${result.count} already live (${result.scope}) in ${label}.`);
    } else {
      const why = [
        result.missing.length ? `missing: ${cap(result.missing)}` : '',
        result.changes.length ? `changed: ${cap(result.changes.map((change) => change.name))}` : '',
        result.stale.length ? `stale: ${cap(result.stale)}` : '',
        result.hashMatches ? '' : 'hash changed',
      ].filter(Boolean);
      logger.info(`Commands deployed on start: ${result.count} (${result.scope}) in ${label} — ${why.join('; ')}.`);
    }
  }

  for (const failure of deployed.failures) {
    const label = failure.guildId ? client.guilds.cache.get(failure.guildId)?.name ?? 'this server' : 'global';
    logger.error(`Command auto-deploy failed for ${failure.guildId ?? 'global'}; bot stays online: ${failure.message}`);
    deployFailures.push(`${label}: ${failure.message}`);
  }

  // Guild commands are used at runtime. Remove old global commands so every
  // server does not show two copies of each slash command.
  if (client.guilds.cache.size > 0) {
    try {
      const cleared = await clearGlobalCommands({ client, source: 'startup' });
      if (!cleared.skipped) logger.info('Removed global commands so slash commands are not shown twice.');
    } catch (error) {
      logger.warn(`Global command cleanup failed: ${error.message}`);
    }
  }

  // One restart notice for staff. A deploy failure gets its own message.
  try {
    if (deployFailures.length > 0) {
      await sendStaffAlert(client, {
        kind: 'deployFailed',
        description: `The bot is online, but some commands did not deploy:\n${deployFailures.slice(0, 5).map((line) => `• ${line}`).join('\n')}`,
        fields: [{ name: 'Fix', value: 'Run `npm run deploy` and check the log.', inline: false }],
      });
    } else {
      // A quiet server can turn the restart notice off. Deploy failures above
      // always post. The line is a summary: the per-server detail stays in the
      // log, so a notice never lists other communities.
      if (restartNoticeOn(client)) {
        const changed = deployed.results.filter((entry) => !entry.result.skipped).length;
        // Counts can differ between servers, so the line shows the real range
        // instead of the largest number.
        const live = deployed.results.map((entry) => Number(entry.result.count) || 0);
        await sendStaffAlert(client, {
          kind: 'restart',
          description: restartNoticeText({ changed, unchanged: deployed.results.length - changed, live }),
          color: COLORS.success,
        });
      }
    }
  } catch (error) {
    logger.warn(`Restart notice failed: ${error.message}`);
  }
}

main().catch((error) => {
  logger.error('Fatal startup error', error);
  process.exit(1);
});
