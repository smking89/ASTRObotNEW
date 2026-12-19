import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

/**
 * Clears all Astro Journey data (journey_* tables) after saving a backup.
 * Legacy passport_progress and community data are not touched.
 *
 *   npm run reset:journey -- --yes
 *   npm run reset:journey -- --yes --db path/to/other.db
 */
const ROOT = fileURLToPath(new URL('..', import.meta.url));

function arg(name, fallback = null) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1] ?? fallback;
}

function fail(message) {
  console.error(`reset-journey: ${message}`);
  process.exit(1);
}

function sqlString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function liveOwner(lockPath) {
  if (!existsSync(lockPath)) return null;
  const pid = Number(readFileSync(lockPath, 'utf8').trim());
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

function main() {
  const confirmed = process.argv.includes('--yes');
  if (!confirmed || process.argv.includes('--help')) {
    console.log('Usage: npm run reset:journey -- --yes [--db path/to/astrobot.db]');
    console.log('This deletes all journey_* rows after writing a backup. Stop the bot first.');
    process.exit(confirmed ? 0 : 1);
  }

  const databasePath = resolve(arg('db', process.env.DATABASE_PATH || join(ROOT, 'data/astrobot.db')));
  if (!existsSync(databasePath)) fail(`database not found: ${databasePath}`);
  const owner = liveOwner(join(dirname(databasePath), 'astrobot.lock'));
  if (owner) fail(`the bot is running (pid ${owner}). Stop it first: systemctl --user stop astrobot`);

  const db = new DatabaseSync(databasePath);
  try {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'journey_%' ORDER BY name")
      .all()
      .map((row) => String(row.name));
    if (tables.length === 0) {
      console.log('No Astro Journey tables found. Nothing to reset.');
      return;
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupDir = join(dirname(databasePath), 'backups');
    mkdirSync(backupDir, { recursive: true });
    const backup = join(backupDir, `reset-journey-${stamp}.db`);
    db.exec(`VACUUM INTO ${sqlString(backup)}`);

    db.exec('BEGIN');
    try {
      for (const table of tables) {
        db.exec(`DELETE FROM "${table.replace(/"/g, '""')}"`);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    console.log(`Backup saved: ${backup}`);
    console.log(`Cleared ${tables.length} Astro Journey table(s): ${tables.join(', ')}`);
  } finally {
    db.close();
  }
}

try {
  main();
} catch (error) {
  fail(error.message);
}
