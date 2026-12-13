import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { getDb } from '../db/index.js';

/**
 * Creates a consistent SQLite snapshot while the bot is running. The file is a
 * normal .db file, so it can be restored by copying it back.
 */
export function createDatabaseBackup(label = 'manual') {
  const dir = join('data', 'backups');
  mkdirSync(dir, { recursive: true });
  const safeLabel = String(label || 'manual')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'manual';
  const name = `astrobot-${safeLabel}-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
  const target = join(dir, name);
  getDb().exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`);
  return { name, path: target, bytes: statSync(target).size, createdAt: new Date().toISOString() };
}
