import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { deployCommands } from '../src/services/command-deploy.js';

/** Offline test for the command hash and the live-list comparison. */
export async function testCommandDeploy() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'astrobot-deploy-'));
  const stateFile = path.join(folder, 'commands-deployed.json');
  const payloads = [{ name: 'preview', description: 'Show a preview', options: [] }];
  const live = [{ name: 'preview', description: 'Show a preview', options: [] }];
  let puts = 0;

  const rest = {
    get: async () => live,
    put: async () => {
      puts += 1;
    },
  };

  const run = () => deployCommands({ rest, payloads, guildId: '1', stateFile });

  try {
    // No saved hash: deploy once.
    const first = await run();
    assert.equal(first.skipped, false);
    assert.equal(first.hashMatches, false);
    assert.equal(puts, 1);
    assert.ok(fs.existsSync(stateFile));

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

    // Same hash, command restored but changed: deploy again.
    live.push({ name: 'preview', description: 'Old text', options: [] });
    const fourth = await run();
    assert.equal(fourth.skipped, false);
    assert.deepEqual(fourth.different, ['preview']);
    assert.equal(puts, 3);

    // A new payload changes the hash: deploy again even when live matches the old copy.
    live[0].description = 'New text';
    const fifth = await deployCommands({
      rest,
      payloads: [{ name: 'preview', description: 'New text', options: [] }],
      guildId: '1',
      stateFile,
    });
    assert.equal(fifth.skipped, false);
    assert.equal(fifth.hashMatches, false);
    assert.equal(puts, 4);

    // Force ignores the hash, as `npm run deploy` does.
    await deployCommands({ rest, payloads, guildId: '1', stateFile, force: true });
    assert.equal(puts, 5);

    return 6;
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const checks = await testCommandDeploy();
  console.log(`Command deploy hash test OK (${checks} checks).`);
}
