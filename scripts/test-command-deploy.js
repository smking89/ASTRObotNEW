import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { initDatabase } from '../src/db/index.js';
import { commandPayloads, deployCommands } from '../src/services/command-deploy.js';

/** Offline test for the command hash, live comparison and lock file. */
export async function testCommandDeploy() {
  // No-op when check or smoke already opened the database.
  initDatabase({ path: ':memory:' });

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'astrobot-deploy-'));
  const lockFile = path.join(folder, 'deploy.lock');
  const scope = `test:${Date.now()}:${Math.random()}`;
  const payloads = [{ name: 'preview', description: 'Show a preview', options: [] }];
  const live = [{ name: 'preview', description: 'Show a preview', options: [] }];
  let puts = 0;

  const rest = {
    get: async () => live,
    put: async () => {
      puts += 1;
    },
  };

  const run = () => deployCommands({ rest, payloads, guildId: scope, lockFile });

  try {
    // No saved hash: deploy once.
    const first = await run();
    assert.equal(first.skipped, false);
    assert.equal(first.hashMatches, false);
    assert.equal(puts, 1);

    // Same hash and same live commands: skip.
    const second = await run();
    assert.equal(second.skipped, true);
    assert.equal(puts, 1);

    // Same hash, but Discord lost the command: deploy again.
    live.length = 0;
    const third = await run();
    assert.equal(third.skipped, false);
    assert.deepEqual(third.missing, ['preview']);
    assert.equal(puts, 2);

    // Same hash, command restored but changed: deploy again and name the field.
    live.push({ name: 'preview', description: 'Old text', options: [] });
    const fourth = await run();
    assert.equal(fourth.skipped, false);
    assert.deepEqual(fourth.different, ['preview']);
    assert.deepEqual(fourth.changes, [{ name: 'preview', fields: ['description'] }]);
    assert.equal(puts, 3);

    // Same hash, an extra command in Discord: deploy again.
    live.push({ name: 'old-command', description: 'Stale', options: [] });
    const staleRun = await run();
    assert.equal(staleRun.skipped, false);
    assert.deepEqual(staleRun.stale, ['old-command']);
    assert.equal(puts, 4);
    live.pop();

    // Dry run shows the work but sends no PUT and saves nothing.
    live[0].description = 'Another text';
    const dryRun = await deployCommands({ rest, payloads, guildId: scope, lockFile, dryRun: true });
    assert.equal(dryRun.dryRun, true);
    assert.equal(dryRun.wouldDeploy, true);
    assert.deepEqual(dryRun.changes, [{ name: 'preview', fields: ['description'] }]);
    assert.equal(puts, 4);

    // A new payload changes the hash: deploy again even when live matches the old copy.
    live[0].description = 'New text';
    const fifth = await deployCommands({
      rest,
      payloads: [{ name: 'preview', description: 'New text', options: [] }],
      guildId: scope,
      lockFile,
    });
    assert.equal(fifth.skipped, false);
    assert.equal(fifth.hashMatches, false);
    assert.equal(puts, 5);

    // Force ignores the hash, as `npm run deploy` does.
    await deployCommands({ rest, payloads, guildId: scope, lockFile, force: true });
    assert.equal(puts, 6);

    // The developer-only filter applies only to global deploys.
    assert.equal(commandPayloads([{ name: 'dev' }, { name: 'preview' }], null).length, 1);
    assert.equal(commandPayloads([{ name: 'dev' }, { name: 'preview' }], '123').length, 2);

    // The lock is released after a deploy, so the next one can run.
    assert.equal(fs.existsSync(lockFile), false);

    return 10;
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const checks = await testCommandDeploy();
  console.log(`Command deploy hash test OK (${checks} checks).`);
}
