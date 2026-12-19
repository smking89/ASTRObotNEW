import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { initDatabase, closeDatabase } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrations.js';
import { loadRegistry } from '../src/core/loader.js';
import { logger } from '../src/core/logger.js';
import { featureCatalogueIssues } from '../src/services/panel-deploy.js';
import { PUBLIC_PANELS } from '../src/components/panel-open.js';
import { STAFF_PANELS } from '../src/components/panel-open-admin.js';
import { DEV_PANELS } from '../src/components/panel-open-dev.js';
import { testCommandDeploy } from './test-command-deploy.js';
import { testPanelLimits } from './test-panel-limits.js';
import { testUcordStats } from './test-ucord-stats.js';
import { testUcordRewards } from './test-ucord-rewards.js';
import { testUcordSurfaces } from './test-ucord-surfaces.js';
import { testUndoPanels } from './test-undo-panels.js';
import { testUcordAutomations } from './test-ucord-automations.js';
import { testLoginStreak } from './test-login-streak.js';
import { testSetupWizard } from './test-setup-wizard.js';
import { testJourney } from './test-journey.js';

/**
 * Boot-time validation without a Discord connection:
 *  - every command/component/panel module imports cleanly
 *  - the command tree is deployable (names, descriptions, nesting, limits)
 *  - component ids and panel ids are unique
 *  - every migration applies once and is safe to repeat
 */
const errors = [];

function expect(condition, message) {
  if (!condition) errors.push(message);
}

/**
 * Migrations run twice here.
 *
 * 1. All files on a fresh database, then the runner again: the second pass
 *    must apply nothing, or a restart would repeat a schema change.
 * 2. Each file a second time on the migrated schema: it must either leave the
 *    schema alone or stop with an "already applied" error. Any other error
 *    means the file is broken.
 */
const ALREADY_APPLIED = /duplicate column name|already exists/i;
// A drop migration may refuse a second run because its target is already gone,
// and only that reason, and only for the file named here.
const REPEAT_MAY_REFUSE = new Map([['008_drop_battlemetrics_id.sql', /no such column/i]]);

function validateMigrations() {
  const schemaSql = readFileSync(new URL('../src/db/schema.sql', import.meta.url), 'utf8');
  const files = readdirSync(new URL('../src/db/migrations/', import.meta.url))
    .filter((file) => file.endsWith('.sql'))
    .sort();

  // 1. The runner: every file once, then nothing.
  const db = new DatabaseSync(':memory:');
  db.exec(schemaSql);

  const first = runMigrations(db);
  const second = runMigrations(db);

  expect(first.length === files.length, `Migrations: ${first.length}/${files.length} ran on a fresh database.`);
  expect(second.length === 0, `Migrations re-ran on the second pass: ${second.join(', ')}.`);

  const recorded = new Set(db.prepare('SELECT name FROM schema_migrations').all().map((row) => row.name));
  for (const file of files) expect(recorded.has(file), `Migration ${file} is not recorded in schema_migrations.`);
  db.close();

  // 2. Every file a second time, on the state that file first met. A repeat
  //    must change nothing, or stop cleanly as already applied.
  const scratch = new DatabaseSync(':memory:');
  scratch.exec(schemaSql);
  let unchanged = 0;
  let refused = 0;
  for (const file of files) {
    const sql = readFileSync(new URL(`../src/db/migrations/${file}`, import.meta.url), 'utf8');
    scratch.exec(sql);

    const before = schemaFingerprint(scratch);
    try {
      scratch.exec(sql);
      unchanged += 1;
      expect(schemaFingerprint(scratch) === before, `${file}: a second run changed the schema.`);
    } catch (error) {
      refused += 1;
      const allowed = ALREADY_APPLIED.test(error.message) || REPEAT_MAY_REFUSE.get(file)?.test(error.message);
      expect(allowed, `${file}: a second run failed with "${error.message}".`);
    }
  }
  scratch.close();

  logger.info(
    `Migrations: ${files.length} files · second pass ${second.length} · repeats ${unchanged} unchanged, ${refused} refused`,
  );
}

/** The schema as text, to see if a repeated migration changed it. */
function schemaFingerprint(db) {
  return db
    .prepare('SELECT name, sql FROM sqlite_master ORDER BY name')
    .all()
    .map((row) => `${row.name}:${row.sql ?? ''}`)
    .join('\n');
}

function validatePayload(payload, command) {
  expect(payload.name === payload.name.toLowerCase(), `/${payload.name}: name must be lowercase.`);
  expect(payload.description.length > 0 && payload.description.length <= 100, `/${payload.name}: description must be 1-100 chars.`);

  const options = payload.options ?? [];
  const hasSubcommands = options.some((option) => option.type === 1);
  const hasGroups = options.some((option) => option.type === 2);

  expect(!(hasSubcommands || hasGroups) || options.every((option) => option.type === 1 || option.type === 2), `/${payload.name}: cannot mix subcommands with top-level options.`);

  if (hasGroups) {
    for (const group of options.filter((option) => option.type === 2)) {
      expect((group.options ?? []).every((option) => option.type === 1), `/${payload.name} ${group.name}: groups may only contain subcommands.`);
    }
  }

  expect(!command.subcommands || command.subcommands.size <= 25, `/${payload.name}: more than 25 subcommand entries.`);

  for (const sub of command.subcommands?.values() ?? []) {
    expect(!sub.name.includes(' '), `/${payload.name}: invalid subcommand name "${sub.name}".`);
  }
}

async function main() {
  // A memory database: the check must never touch the live file of a running bot.
  initDatabase({ path: ':memory:' });

  const { commands, components, panels, payloads } = await loadRegistry();

  for (const [name, command] of commands) {
    expect(command.name === name, `Command collection key ${name} does not match data.name ${command.name}.`);
    validatePayload(command.data, command);
    if (!command.execute && !command.panel && !command.subcommands) {
      errors.push(`/${name}: has no execute handler, panel or subcommands.`);
    }
  }

  expect(payloads.length <= 100, `Too many top-level commands: ${payloads.length}/100.`);
  for (const issue of featureCatalogueIssues()) errors.push(issue);

  validateMigrations();

  try {
    await testCommandDeploy();
    logger.info('Command deploy hash test passed.');
  } catch (error) {
    errors.push(`Command deploy test: ${error.message}`);
  }

  try {
    await testPanelLimits();
    logger.info('Panel limit test passed.');
  } catch (error) {
    errors.push(`Panel limit test: ${error.message}`);
  }

  for (const [name, test] of [
    ['UCORD stats', testUcordStats],
    ['UCORD rewards', testUcordRewards],
    ['UCORD surfaces', testUcordSurfaces],
    ['UCORD automations', testUcordAutomations],
    ['Login streak', testLoginStreak],
    ['Setup wizard', testSetupWizard],
    ['Astro Journey', testJourney],
    ['Undo panels', testUndoPanels],
  ]) {
    try {
      const count = await test();
      logger.info(`${name} test passed (${count} checks).`);
    } catch (error) {
      errors.push(`${name} test: ${error.message}`);
    }
  }

  for (const [id, panel] of panels) {
    expect(typeof panel.render === 'function', `Panel ${id} has no render().`);
  }

  // Every id a posted button may open must exist in the panel registry. A typo
  // would pass the loader and then open nothing when someone clicks.
  for (const [label, ids] of [
    ['Public', PUBLIC_PANELS],
    ['Staff', STAFF_PANELS],
    ['Developer', DEV_PANELS],
  ]) {
    for (const id of ids) expect(panels.has(id), `${label} panel button id "${id}" has no matching panel.`);
  }

  logger.info(`Commands: ${commands.size} · components: ${components.size} · panels: ${panels.size}`);
  logger.info(`Top-level payloads: ${payloads.length}`);

  if (errors.length > 0) {
    console.error(`\n${errors.length} validation error(s):`);
    for (const error of errors) console.error(` - ${error}`);
    process.exitCode = 1;
  } else {
    console.log('\nAstroBot structure OK.');
  }

  closeDatabase();
}

main().catch((error) => {
  logger.error('Check failed', error);
  process.exitCode = 1;
});
