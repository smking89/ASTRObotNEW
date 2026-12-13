import { createHash } from 'node:crypto';
import { Routes } from 'discord.js';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';

/**
 * One command deploy path for startup and `npm run deploy`.
 *
 * The last deployed payload set is hashed on disk. A restart with the same
 * commands skips the PUT, so it never races or repeats a manual deploy. A
 * failed deploy throws; startup catches it and keeps the bot online.
 */

const DEV_ONLY = new Set(['dev']);
export const defaultStateFile = path.join(path.dirname(env.databasePath), 'commands-deployed.json');

function hashPayloads(payloads) {
  return createHash('sha256').update(JSON.stringify(payloads)).digest('hex');
}

function readState(stateFile) {
  try {
    return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  } catch {
    return null;
  }
}

function writeState(stateFile, state) {
  try {
    fs.writeFileSync(stateFile, JSON.stringify(state));
  } catch {
    // A read-only data folder must not stop a working deploy.
  }
}

export function commandPayloads(payloads, guildId) {
  return guildId ? payloads : payloads.filter((payload) => !DEV_ONLY.has(payload.name));
}

function commandRoute(guildId) {
  return guildId ? Routes.applicationGuildCommands(env.discord.clientId, guildId) : Routes.applicationCommands(env.discord.clientId);
}

/** The parts of a command that must match Discord. */
function normalizeOption(option) {
  return {
    type: option.type,
    name: option.name,
    description: option.description ?? '',
    required: Boolean(option.required),
    autocomplete: Boolean(option.autocomplete),
    choices: (option.choices ?? []).map((choice) => ({ name: choice.name, value: choice.value })),
    options: (option.options ?? []).map(normalizeOption),
    channel_types: option.channel_types ?? null,
    min_value: option.min_value ?? null,
    max_value: option.max_value ?? null,
    min_length: option.min_length ?? null,
    max_length: option.max_length ?? null,
  };
}

function normalizeCommand(command) {
  return JSON.stringify({
    name: command.name,
    description: command.description ?? '',
    options: (command.options ?? []).map(normalizeOption),
    default_member_permissions: command.default_member_permissions ?? null,
    nsfw: Boolean(command.nsfw),
    // dm_permission is legacy; Discord always reports true now. Contexts carry
    // the real scope, so it is not compared.
    contexts: command.contexts ?? [0, 1, 2],
    integration_types: command.integration_types ?? [0],
  });
}

/** Commands Discord currently has, for missing and changed checks. */
async function liveCommands({ client, rest, guildId }) {
  const api = rest ?? client?.rest;
  if (!api) throw new Error('A client or REST instance is required.');
  return (await api.get(commandRoute(guildId))) ?? [];
}

/** Registers commands for one guild, or globally when no guild is set. */
export async function deployCommands({ client = null, rest = null, payloads, guildId = env.discord.devGuildId, force = false, stateFile = defaultStateFile }) {
  const body = commandPayloads(payloads, guildId);
  const scope = guildId ? `guild:${guildId}` : 'global';
  const hash = hashPayloads(body);
  const state = readState(stateFile);

  // The hash shortcuts the normal restart, but Discord is checked every time:
  // a command deleted by hand is restored even when the code did not change.
  const hashMatches = state?.scope === scope && state?.hash === hash;
  const live = await liveCommands({ client, rest, guildId });
  const liveByName = new Map(live.map((command) => [command.name, command]));
  const missing = body.filter((payload) => !liveByName.has(payload.name)).map((payload) => payload.name);
  const different = body
    .filter((payload) => {
      const current = liveByName.get(payload.name);
      return current && normalizeCommand(current) !== normalizeCommand(payload);
    })
    .map((payload) => payload.name);
  const stale = live.filter((command) => !body.some((payload) => payload.name === command.name)).map((command) => command.name);

  if (!force && hashMatches && !missing.length && !different.length && !stale.length) {
    return { skipped: true, count: body.length, scope };
  }

  const api = rest ?? client?.rest;
  if (!api) throw new Error('A client or REST instance is required.');
  await api.put(commandRoute(guildId), { body });

  writeState(stateFile, { scope, hash, count: body.length, at: Date.now() });
  return { skipped: false, count: body.length, scope, hashMatches, missing, different, stale };
}
