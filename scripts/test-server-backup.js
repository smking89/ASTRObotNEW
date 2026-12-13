import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { restoreServerBackup } from '../src/services/server-backup.js';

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

  return 3;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const count = await testServerBackup();
  console.log(`Server backup restore test OK (${count} checks).`);
}
