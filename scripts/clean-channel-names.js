import { Client, GatewayIntentBits } from 'discord.js';
import { env } from '../src/config/env.js';
import { applyChannelCleanup } from '../src/services/channel-cleanup.js';

/**
 * Removes old emoji, custom icon and mangled prefixes from live categories and
 * channels so names stay clean and Discord-safe.
 *
 *   npm run channels:clean                     # dry run for the official guild
 *   npm run channels:clean -- --apply          # rename them
 *   npm run channels:clean -- --guild=ID       # choose a server
 *   npm run channels:clean -- --all --apply    # every server the bot can see
 */

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const all = args.includes('--all');
const guildArg = args.find((arg) => arg.startsWith('--guild='));
const guildId = guildArg ? guildArg.slice('--guild='.length).trim() : env.discord.officialGuildId;
if (!env.discord.token) throw new Error('DISCORD_TOKEN is required.');
if (!all && !guildId) throw new Error('Set OFFICIAL_GUILD_ID, pass --guild=<id>, or use --all.');

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
await client.login(env.discord.token);

try {
  const targets = all ? [...client.guilds.cache.values()] : [await client.guilds.fetch(guildId)];
  let failures = 0;
  for (const guild of targets) {
    await guild.channels.fetch();
    const result = await applyChannelCleanup(guild, { apply, reason: 'Clean channel names' });
    console.log(
      `${apply ? 'Renamed' : 'Would rename'} ${result.planned.length} channel(s) or category(ies) in ${guild.name ?? guild.id}:`,
    );
    for (const entry of result.planned) {
      console.log(`  ${entry.category ? 'category' : 'channel'} ${entry.id}: ${JSON.stringify(entry.oldName)} -> ${JSON.stringify(entry.newName)}`);
    }
    for (const error of result.errors) console.error(`  failed: ${error}`);
    if (result.errors.length > 0) failures += result.errors.length;
    if (apply) console.log(`Renamed ${result.renamed}/${result.planned.length}.`);
  }
  if (failures > 0) process.exitCode = 1;
} finally {
  await client.destroy();
}
