import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { listServerBackups, loadServerBackup, restoreServerBackup } from '../src/services/server-backup.js';

/**
 * Offline test for the restore order and its settings write.
 *
 * It does not touch Discord: the structure rebuild and the settings import are
 * injected fakes. A live restore deletes real channels, so it stays a staff
 * action in the server.
 */
export async function testServerBackup() {
  const calls = [];
  const guild = { id: 'guild-1' };
  const backup = { structure: { channels: [] }, settings: { economy: { currency: 'Scrap' } } };

  const result = await restoreServerBackup(guild, backup, {
    actorId: '42',
    restore: async (target, structure, options) => {
      calls.push(['structure', target.id, structure, options.reason]);
      return { channelsCreated: 3, rolesCreated: 2 };
    },
    importConfig: (guildId, payload, options) => {
      calls.push(['settings', guildId, payload.settings.economy.currency, options.actorId]);
    },
  });

  assert.deepEqual(calls[0], ['structure', 'guild-1', { channels: [] }, 'Server backup restore by 42']);
  assert.deepEqual(calls[1], ['settings', 'guild-1', 'Scrap', '42']);
  assert.deepEqual(result, { channelsCreated: 3, rolesCreated: 2 });

  // The structure comes back before the settings are written.
  assert.ok(calls.findIndex(([kind]) => kind === 'structure') < calls.findIndex(([kind]) => kind === 'settings'));

  // A restore outside a server is refused before any work starts.
  await assert.rejects(() => restoreServerBackup(null, backup), /inside a server/);

  // Backup files: newest first, and a bad file is refused by name.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'astrobot-backup-'));
  try {
    const file = { format: 'astrobot-server-backup', version: 1, structure: { channels: [], roles: [], categories: [] } };
    fs.writeFileSync(path.join(dir, 'SRV-20260101-000000.json'), JSON.stringify(file));
    fs.writeFileSync(path.join(dir, 'SRV-20260102-000000.json'), JSON.stringify(file));
    fs.writeFileSync(path.join(dir, 'SRV-bad.json'), '{"format":"nope"}');

    assert.deepEqual(listServerBackups('g', dir), ['SRV-20260102-000000', 'SRV-20260101-000000']);
    assert.equal(loadServerBackup('g', 'latest', dir).id, 'SRV-20260102-000000');

    let badFile = false;
    try {
      loadServerBackup('g', 'SRV-bad', dir);
    } catch (error) {
      badFile = /not an AstroBot server backup/.test(error.message);
    }
    assert.ok(badFile);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  return 8;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const count = await testServerBackup();
  console.log(`Server backup restore test OK (${count} checks).`);
}
