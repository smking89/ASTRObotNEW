import 'dotenv/config';
import { Client, GatewayIntentBits, Events, PermissionFlagsBits } from 'discord.js';
import { env } from '../src/config/env.js';
import { initDatabase, closeDatabase } from '../src/db/index.js';
import { getPresetTemplate } from '../src/config/server-templates.js';
import { applyGuildTemplate, undoTemplateRollback } from '../src/services/template-service.js';
import { getOpenTemplateRollback } from '../src/db/repositories/template-rollbacks.js';
import { normalizeStructureName } from '../src/services/template-builder.js';

/**
 * Proves template undo on a real Discord guild.
 *
 *   npm run test:undo-live -- --guild <id> --yes
 *   npm run test:undo-live -- --guild <id> --preset rust-community --yes
 *
 * The run wipes the target guild, applies a preset, then puts the copy back.
 * Every channel message in that guild is lost, so the script refuses the live
 * AstroBot guild and any guild without an explicit `--yes`.
 *
 * The database is in memory: the live bot keeps its own file, and the undo copy
 * only needs to live for this one run.
 */
const LIVE_GUILD = '1581164219141853186';

function arg(name, fallback = null) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1] ?? fallback;
}

function fail(message) {
  console.error(`test:undo-live: ${message}`);
  process.exit(1);
}

function names(values) {
  return [...values].map((entry) => `${entry.type}:${normalizeStructureName(entry.name)}`).sort();
}

function snapshot(guild) {
  return {
    channels: names(guild.channels.cache.values()),
    roles: [...guild.roles.cache.values()]
      .filter((role) => role.name !== '@everyone' && !role.managed)
      .map((role) => normalizeStructureName(role.name))
      .sort(),
  };
}

function compare(label, before, after) {
  const missing = before.filter((entry) => !after.includes(entry));
  const extra = after.filter((entry) => !before.includes(entry));
  console.log(`  ${label}: ${before.length} before, ${after.length} after`);
  if (missing.length) console.log(`    missing: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ` +${missing.length - 10}` : ''}`);
  if (extra.length) console.log(`    extra:   ${extra.slice(0, 10).join(', ')}${extra.length > 10 ? ` +${extra.length - 10}` : ''}`);
  return missing.length === 0 && extra.length === 0;
}

async function main() {
  const guildId = arg('guild');
  const presetId = arg('preset', 'rust-community');
  const confirmed = process.argv.includes('--yes');

  if (!guildId) fail('pass --guild <id>. Use a throwaway server, never the live one.');
  if (guildId === LIVE_GUILD) fail('that is the live AstroBot guild. Use a throwaway test server.');
  if (!confirmed) fail('this wipes the target guild. Add --yes when you are sure.');

  const template = getPresetTemplate(presetId);
  if (!template) fail(`unknown preset "${presetId}".`);

  initDatabase({ path: ':memory:' });
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });
  await client.login(env.discord.token);
  if (!client.isReady()) await new Promise((resolve) => client.once(Events.ClientReady, resolve));

  try {
    const guild = await client.guilds.fetch(guildId);
    const me = await guild.members.fetch(client.user.id);
    const permissions = me.permissions;
    const missing = [
      ['Manage Channels', PermissionFlagsBits.ManageChannels],
      ['Manage Roles', PermissionFlagsBits.ManageRoles],
    ].filter(([, flag]) => !permissions.has(flag)).map(([label]) => label);
    if (missing.length) fail(`the bot is missing ${missing.join(' and ')} in that guild.`);

    console.log(`Guild: ${guild.name} (${guild.id}), members: ${guild.memberCount}`);
    console.log(`Preset: ${template.name} (${template.id})`);
    console.log('This wipes the guild, applies the preset, then undoes it.\n');

    const before = snapshot(guild);
    console.log(`Before: ${before.channels.length} channels, ${before.roles.length} roles`);

    console.log('\n1. Apply with wipe (saves an undo copy)');
    const applied = await applyGuildTemplate(guild, template.payload, { wipe: true });
    if (!applied.rollback?.id) fail('the apply did not save an undo copy.');
    console.log(`   undo copy: ${applied.rollback.id}`);
    if (applied.errors?.length) console.log(`   apply warnings: ${applied.errors.slice(0, 5).join(' | ')}`);

    await guild.channels.fetch();
    await guild.roles.fetch();
    const appliedState = snapshot(guild);
    console.log(`   after apply: ${appliedState.channels.length} channels, ${appliedState.roles.length} roles`);

    console.log('\n2. Undo');
    const undo = await undoTemplateRollback(guild, applied.rollback.id);
    if (undo.errors?.length) console.log(`   undo warnings: ${undo.errors.slice(0, 5).join(' | ')}`);

    await guild.channels.fetch();
    await guild.roles.fetch();
    const after = snapshot(guild);

    console.log('\n3. Compare with the layout before the apply');
    const channelsOk = compare('channels', before.channels, after.channels);
    const rolesOk = compare('roles', before.roles, after.roles);

    const copy = getOpenTemplateRollback(guild.id);
    const claimed = copy === null;
    console.log(`  undo copy claimed: ${claimed ? 'yes' : 'no'}`);

    const ok = channelsOk && rolesOk && claimed;
    console.log(`\n${ok ? 'PASS' : 'FAIL'}: live undo ${ok ? 'returned the previous layout' : 'did not return the previous layout'}.`);
    if (!ok) process.exitCode = 1;
  } finally {
    await client.destroy();
    closeDatabase();
  }
}

main().catch((error) => {
  console.error(`test:undo-live failed: ${error?.message ?? error}`);
  process.exitCode = 1;
});
