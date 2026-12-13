import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { initDatabase } from '../src/db/index.js';
import { listDeployHistory } from '../src/db/repositories/command-deploy-history.js';
import { commandPayloads, deployCommands } from '../src/services/command-deploy.js';
import { acquireLock } from '../src/services/deploy-lock.js';
import { deployToGuilds } from '../src/services/startup-deploy.js';
import { env } from '../src/config/env.js';

const checks = { n: 0 };
const is = (actual, expected) => {
  assert.deepEqual(actual, expected);
  checks.n += 1;
};
const truthy = (value) => {
  assert.ok(value);
  checks.n += 1;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rateLimited = (seconds) => {
  const error = new Error('rate limited');
  error.status = 429;
  error.rawError = { retry_after: seconds };
  return error;
};

/** Offline test for the hash, live comparison, lock, retry and guild queue. */
export async function testCommandDeploy() {
  // No-op when check or smoke already opened the database.
  initDatabase({ path: ':memory:' });

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'astrobot-deploy-'));
  const lockFile = path.join(folder, 'deploy.lock');
  const scope = `test:${Date.now()}:${Math.random()}`;
  const payloads = [{ name: 'preview', description: 'Show a preview', options: [] }];
  const live = [{ name: 'preview', description: 'Show a preview', options: [] }];
  let puts = 0;

  // The PUT replaces the live list, like Discord does.
  const rest = {
    get: async () => live.map((command) => ({ ...command })),
    put: async (_route, { body }) => {
      puts += 1;
      live.length = 0;
      live.push(...body.map((command) => ({ ...command })));
    },
  };

  const run = () => deployCommands({ rest, payloads, guildId: scope, lockFile });
  // Every wait inside the service is unref'd, so this test needs its own handle
  // to stay alive while a lock wait, retry or timeout is pending.
  const keepAlive = setInterval(() => {}, 1000);

  try {
    // No saved hash: deploy once.
    const first = await run();
    is(first.skipped, false);
    is(first.hashMatches, false);
    is(puts, 1);

    // History row: scope, source, and an empty change list on the first send.
    const history = listDeployHistory(`guild:${scope}`, 5);
    is(history.length, 1);
    is(history[0].source, 'startup');
    is(history[0].command_count, 1);
    is(history[0].changes, []);

    // Same hash and same live commands: skip.
    const second = await run();
    is(second.skipped, true);
    is(puts, 1);

    // Same hash, but Discord lost the command: deploy again.
    live.length = 0;
    const third = await run();
    is(third.skipped, false);
    is(third.missing, ['preview']);
    is(puts, 2);

    // Same hash, command restored but changed: deploy again and name the field.
    live.length = 0;
    live.push({ name: 'preview', description: 'Old text', options: [] });
    const fourth = await run();
    is(fourth.skipped, false);
    is(fourth.different, ['preview']);
    is(fourth.changes, [{ name: 'preview', fields: ['description'] }]);
    is(puts, 3);

    // Same hash, an extra command in Discord: deploy again.
    live.push({ name: 'old-command', description: 'Stale', options: [] });
    const staleRun = await run();
    is(staleRun.skipped, false);
    is(staleRun.stale, ['old-command']);
    is(puts, 4);

    // Dry run shows the work but sends no PUT and saves nothing.
    live[0].description = 'Another text';
    const dryRun = await deployCommands({ rest, payloads, guildId: scope, lockFile, dryRun: true });
    is(dryRun.dryRun, true);
    is(dryRun.wouldDeploy, true);
    is(dryRun.changes, [{ name: 'preview', fields: ['description'] }]);
    is(puts, 4);

    // A new payload changes the hash: deploy again even when live matches the old copy.
    live[0].description = 'New text';
    const fifth = await deployCommands({
      rest,
      payloads: [{ name: 'preview', description: 'New text', options: [] }],
      guildId: scope,
      lockFile,
    });
    is(fifth.skipped, false);
    is(fifth.hashMatches, false);
    is(puts, 5);

    // Force ignores the hash, as `npm run deploy` does.
    await deployCommands({ rest, payloads, guildId: scope, lockFile, force: true });
    is(puts, 6);

    // The deploy reports the actor and keeps every changed field.
    await deployCommands({
      rest,
      payloads,
      guildId: scope,
      lockFile,
      force: true,
      actorId: '4242',
      source: 'command',
    });
    const latest = listDeployHistory(`guild:${scope}`, 1)[0];
    is(latest.actor_id, '4242');
    is(latest.source, 'command');

    // A dry run on matching state reports no drift and still returns every list.
    const cleanDry = await deployCommands({ rest, payloads, guildId: scope, lockFile, dryRun: true });
    is(cleanDry.wouldDeploy, false);
    is(cleanDry.changes, []);
    is(cleanDry.missing, []);
    is(cleanDry.stale, []);

    // A fresh checkout has no saved hash. Matching commands are still no drift.
    const freshDry = await deployCommands({
      rest,
      payloads,
      guildId: `fresh:${Date.now()}`,
      lockFile,
      dryRun: true,
    });
    is(freshDry.wouldDeploy, false);
    is(freshDry.hashMatches, false);

    // /dev is for the developer servers only: not global, not a normal server.
    is(commandPayloads([{ name: 'dev' }, { name: 'preview' }], null).length, 1);
    is(commandPayloads([{ name: 'dev' }, { name: 'preview' }], '123').length, 1);
    for (const guildId of env.discord.devGuildIds) {
      is(commandPayloads([{ name: 'dev' }, { name: 'preview' }], guildId).length, 2);
    }

    // The lock is released after a deploy, so the next one can run.
    is(fs.existsSync(lockFile), false);

    // Two deploys at once: the second waits, then finds nothing to do.
    const lockedLive = [];
    let lockedPuts = 0;
    const slowRest = {
      get: async () => lockedLive.map((command) => ({ ...command })),
      put: async (_route, { body }) => {
        lockedPuts += 1;
        await sleep(150);
        lockedLive.length = 0;
        lockedLive.push(...body.map((command) => ({ ...command })));
      },
    };
    const lockScope = `lock:${Date.now()}`;
    const firstRun = deployCommands({ rest: slowRest, payloads, guildId: lockScope, lockFile, force: true });
    await sleep(30);
    const secondRun = deployCommands({ rest: slowRest, payloads, guildId: lockScope, lockFile });
    const [one, two] = await Promise.all([firstRun, secondRun]);
    is(one.skipped, false);
    is(two.skipped, true);
    is(lockedPuts, 1);
    is(fs.existsSync(lockFile), false);

    // A lock held by a live process is never stolen, even when it looks old.
    const liveLock = path.join(folder, 'live.lock');
    fs.writeFileSync(liveLock, JSON.stringify({ pid: process.pid, token: 'live-owner' }));
    let busy = false;
    try {
      await deployCommands({
        rest,
        payloads,
        guildId: `busy:${Date.now()}`,
        lockFile: liveLock,
        force: true,
        lockWaitMs: 250,
      });
    } catch (error) {
      busy = /still running/.test(error.message);
    }
    truthy(busy);
    is(fs.existsSync(liveLock), true);
    fs.rmSync(liveLock, { force: true });

    // A lock left by a dead process is taken at once.
    const deadLock = path.join(folder, 'dead.lock');
    fs.writeFileSync(deadLock, JSON.stringify({ pid: 2147483647, token: 'dead-owner', at: Date.now() }));
    const stolen = await deployCommands({
      rest,
      payloads,
      guildId: `deadlock:${Date.now()}`,
      lockFile: deadLock,
      force: true,
    });
    is(stolen.skipped, false);
    is(fs.existsSync(deadLock), false);

    // A late release keeps a newer owner's lock, and a damaged lock stays put.
    const raceLock = path.join(os.tmpdir(), `astrobot-lock-race-${Date.now()}.lock`);
    const releaseA = await acquireLock(raceLock, 50);
    fs.writeFileSync(raceLock, JSON.stringify({ pid: process.pid, token: 'newer-owner' }));
    releaseA();
    is(fs.existsSync(raceLock), true);
    fs.writeFileSync(raceLock, 'not json');
    releaseA();
    is(fs.existsSync(raceLock), true);
    fs.rmSync(raceLock, { force: true });

    // A one-time 429 waits and retries, and a long wait raises one alert.
    let attempts = 0;
    let waitAlerts = 0;
    const flakyRest = {
      get: async () => [],
      put: async () => {
        attempts += 1;
        if (attempts === 1) throw rateLimited(0.05);
      },
    };
    const retried = await deployCommands({
      rest: flakyRest,
      payloads,
      guildId: `retry:${Date.now()}`,
      lockFile,
      force: true,
      longWaitAlertMs: 100,
      onLongWait: () => {
        waitAlerts += 1;
      },
    });
    is(retried.skipped, false);
    is(attempts, 2);
    is(waitAlerts, 1);

    // When both the read and the write wait, staff still get one alert.
    let getCalls = 0;
    let writeCalls = 0;
    let bothAlerts = 0;
    const bothRest = {
      get: async () => {
        getCalls += 1;
        if (getCalls === 1) throw rateLimited(0.05);
        return [];
      },
      put: async () => {
        writeCalls += 1;
        if (writeCalls === 1) throw rateLimited(0.05);
      },
    };
    const both = await deployCommands({
      rest: bothRest,
      payloads,
      guildId: `both:${Date.now()}`,
      lockFile,
      force: true,
      longWaitAlertMs: 100,
      onLongWait: () => {
        bothAlerts += 1;
      },
    });
    is(both.skipped, false);
    is(bothAlerts, 1);

    // The alert threshold is exact: below it is silent, at it there is one alert.
    const alertsAt = async (threshold) => {
      let alertCount = 0;
      let calls = 0;
      const rest = {
        get: async () => [],
        put: async () => {
          calls += 1;
          if (calls === 1) throw rateLimited(0.05);
        },
      };
      await deployCommands({
        rest,
        payloads,
        guildId: `alert:${threshold}:${Date.now()}`,
        lockFile,
        force: true,
        longWaitAlertMs: threshold,
        onLongWait: () => {
          alertCount += 1;
        },
      });
      return alertCount;
    };
    is(await alertsAt(301), 0);
    is(await alertsAt(300), 1);

    // A slow Discord call hits the timeout instead of hanging the deploy.
    let slowFailed = false;
    try {
      await deployCommands({
        rest: { get: () => new Promise(() => {}), put: async () => {} },
        payloads,
        guildId: `slow:${Date.now()}`,
        lockFile,
        timeoutMs: 1100,
      });
    } catch (error) {
      slowFailed = /took longer than/.test(error.message);
    }
    truthy(slowFailed);
    is(fs.existsSync(lockFile), false);

    // The startup queue tries every guild in order and keeps going after a failure.
    const order = [];
    const queue = await deployToGuilds({
      targets: ['g1', 'g2', 'g3'],
      gapMs: 5,
      deploy: async (guildId) => {
        order.push(guildId);
        if (guildId === 'g2') throw new Error('boom');
        return { skipped: true, count: 1 };
      },
    });
    is(order, ['g1', 'g2', 'g3']);
    is(queue.results.length, 2);
    is(queue.failures.length, 1);
    is(queue.failures[0].guildId, 'g2');

    return checks.n;
  } finally {
    clearInterval(keepAlive);
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const count = await testCommandDeploy();
  console.log(`Command deploy test OK (${count} checks).`);
}
