import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createLogger } from '../core/logger.js';

const log = createLogger('db:migrations');

/**
 * Versioned schema migrations.
 *
 * schema.sql creates the base tables idempotently; anything added after a
 * deployment ships as a numbered .sql file here. Each file runs exactly once
 * inside a transaction and is recorded in schema_migrations.
 */

const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/', import.meta.url));

/**
 * Copies the database before a schema change, because a migration can drop a
 * table and that cannot be undone. Uses VACUUM INTO: a consistent copy while the
 * database is open. Returns the copy path, or null when there is nothing to do.
 */
function backupBeforeMigrate(db, pending, appliedCount) {
  if (pending.length === 0 || appliedCount === 0) return null;
  let file = null;
  try {
    file = db.prepare('PRAGMA database_list').all().find((row) => row.name === 'main')?.file;
  } catch {
    return null;
  }
  if (!file || file === ':memory:' || !existsSync(file) || statSync(file).size === 0) return null;

  const dir = join(dirname(file), 'backups');
  // The pid suffix keeps two backups in the same second apart.
  const stamp = `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`;
  const target = join(dir, `pre-migrate-${stamp}.db`);
  try {
    // Inside the try: a read-only folder must reach the caller as "no backup".
    mkdirSync(dir, { recursive: true });
    db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  } catch (error) {
    log.warn(`could not back up before ${pending.join(', ')}: ${error.message}`);
    return null;
  }
  pruneBackups(dir);
  log.info(`backup before ${pending.length} migration(s): ${target}`);
  return target;
}

/** Keeps the ten newest copies made before a migration or a restore. */
function pruneBackups(dir, keep = 10) {
  try {
    const copies = readdirSync(dir)
      .filter((file) => /^pre-(?:migrate|restore)-.*\.db$/.test(file))
      .sort();
    for (const old of copies.slice(0, Math.max(0, copies.length - keep))) {
      unlinkSync(join(dir, old));
    }
  } catch (error) {
    log.warn(`could not prune old backups: ${error.message}`);
  }
}

export function runMigrations(db) {
  db.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       name TEXT PRIMARY KEY,
       applied_at INTEGER NOT NULL
     )`,
  );

  if (!existsSync(MIGRATIONS_DIR)) return [];

  const applied = new Set(db.prepare('SELECT name FROM schema_migrations').all().map((row) => row.name));
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  const pending = files.filter((file) => !applied.has(file));
  const pendingSql = new Map(pending.map((file) => [file, readFileSync(join(MIGRATIONS_DIR, file), 'utf8')]));
  const destructive = [...pendingSql.values()].some((sql) => /\bdrop\s+(?:table|column)\b/i.test(sql));
  // A fresh database has nothing to lose, so it needs no preparative copy.
  const fresh = applied.size === 0;
  const backup = backupBeforeMigrate(db, pending, applied.size);
  if (destructive && !fresh && !backup) {
    throw new Error(
      `Refusing to run ${pending.join(', ')}: it drops a table or column and no backup could be written. ` +
        'Free disk space or fix the permissions of the database folder, then start again.',
    );
  }

  const appliedNow = [];
  for (const file of files) {
    if (applied.has(file)) continue;

    const sql = pendingSql.get(file);
    db.exec('BEGIN');
    try {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(file, Date.now());
      db.exec('COMMIT');
      appliedNow.push(file);
    } catch (error) {
      db.exec('ROLLBACK');
      throw new Error(`Migration ${file} failed: ${error.message}`);
    }
  }

  return appliedNow;
}
