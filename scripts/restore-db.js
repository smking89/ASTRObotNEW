import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

/**
 * Replaces the live database with a backup. Stop the bot first: the script
 * refuses while the lock file names a live process.
 *
 *   npm run restore-db                 # newest data/backups/pre-migrate-*.db
 *   npm run restore-db -- --from path  # one named file
 *   npm run restore-db -- --dry-run    # check the file, change nothing
 */
const ROOT = fileURLToPath(new URL('..', import.meta.url));

function arg(name, fallback = null) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1] ?? fallback;
}

function fail(message) {
  console.error(`restore-db: ${message}`);
  process.exit(1);
}

function newestBackup(dir) {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir)
    .filter((file) => /^pre-(?:migrate|restore)-.*\.db$/.test(file))
    .map((file) => ({ file, at: statSync(join(dir, file)).mtimeMs }))
    .sort((a, b) => a.at - b.at);
  return files.length ? join(dir, files.at(-1).file) : null;
}

/** The pid that holds the bot lock, or null when no bot runs. */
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

function sqlString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function main() {
  const databasePath = arg('to', process.env.DATABASE_PATH || join(ROOT, 'data/astrobot.db'));
  const backupsDir = join(dirname(databasePath), 'backups');
  const source = arg('from', newestBackup(backupsDir));
  const dryRun = process.argv.includes('--dry-run');

  if (!source) fail(`no backup found in ${backupsDir}`);
  if (!existsSync(source)) fail(`backup not found: ${source}`);
  if (statSync(source).size === 0) fail(`backup is empty: ${source}`);
  if (resolve(source) === resolve(databasePath)) fail('source and target are the same file');

  const owner = liveOwner(join(dirname(databasePath), 'astrobot.lock'));
  if (owner) fail(`the bot is running (pid ${owner}). Stop it first: systemctl --user stop astrobot`);

  mkdirSync(dirname(databasePath), { recursive: true });

  const check = new DatabaseSync(source, { readOnly: true });
  const integrity = String(Object.values(check.prepare('PRAGMA integrity_check').get() ?? {})[0]);
  const migrations = check.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n;
  check.close();
  if (integrity !== 'ok') fail(`backup failed its integrity check: ${integrity}`);

  console.log(`source: ${source}`);
  console.log(`target: ${databasePath}`);
  console.log(`migrations in backup: ${migrations}`);
  if (dryRun) {
    console.log('dry run: nothing changed.');
    return;
  }

  if (existsSync(databasePath)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const keep = join(backupsDir, `pre-restore-${stamp}.db`);
    const live = new DatabaseSync(databasePath);
    live.exec(`VACUUM INTO ${sqlString(keep)}`);
    live.close();
    console.log(`current database saved to ${keep}`);
  }

  // Build the new file beside the old one, then swap. A crash before the swap
  // leaves the live database untouched.
  const staged = `${databasePath}.restoring`;
  if (existsSync(staged)) rmSync(staged);
  const from = new DatabaseSync(source, { readOnly: true });
  from.exec(`VACUUM INTO ${sqlString(staged)}`);
  from.close();

  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(databasePath + suffix)) rmSync(databasePath + suffix);
  }
  renameSync(staged, databasePath);

  const restored = new DatabaseSync(databasePath, { readOnly: true });
  const rows = restored.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n;
  restored.close();
  console.log(`restored ${rows} migration(s). Start the bot: systemctl --user start astrobot`);
}

try {
  main();
} catch (error) {
  fail(error.message);
}
