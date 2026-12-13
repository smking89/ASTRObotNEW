import { createHash, randomUUID } from 'node:crypto';
import { Routes } from 'discord.js';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';
import { getDeployState, saveDeployState } from '../db/repositories/command-deploy-state.js';
import { saveDeployHistory } from '../db/repositories/command-deploy-history.js';
import { sendStaffAlert } from './staff-alerts.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('command-deploy');

/**
 * One command deploy path for startup, `npm run deploy` and `/dev deploy`.
 *
 * - A hash in the database skips the PUT when nothing changed.
 * - Discord's live list is checked every time, so a hand-deleted command returns.
 * - A lock file stops startup and a manual deploy from running together.
 * - Each API call has a timeout and one retry on 429.
 */

const DEV_ONLY = new Set(['dev']);
const DEFAULT_TIMEOUT_MS = 15_000;
const LOCK_WAIT_MS = 30_000;
const LOCK_STALE_MS = 2 * 60_000;
// Discord's wait can be longer than ten minutes for a busy channel. Honour it.
const MAX_RETRY_WAIT_MS = 15 * 60_000;
// A long wait is invisible in a quiet log, so staff get one alert.
const LONG_WAIT_ALERT_MS = 60_000;
export const defaultLockFile = path.join(path.dirname(env.databasePath), 'command-deploy.lock');

const sleep = (ms) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  timer.unref?.();
});

function hashPayloads(payloads) {
  return createHash('sha256').update(JSON.stringify(payloads)).digest('hex');
}

export function commandPayloads(payloads, guildId) {
  return guildId ? payloads : payloads.filter((payload) => !DEV_ONLY.has(payload.name));
}

function commandRoute(guildId) {
  return guildId ? Routes.applicationGuildCommands(env.discord.clientId, guildId) : Routes.applicationCommands(env.discord.clientId);
}

function timeoutAfter(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} took longer than ${Math.round(ms / 1000)}s.`)), ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function retryWaitMs(error) {
  if (error?.status !== 429 && error?.httpStatus !== 429) return null;
  const value = Number(error?.rawError?.retry_after ?? error?.retryAfter ?? error?.rawError?.retryAfter);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.min(value * 1000 + 250, MAX_RETRY_WAIT_MS);
}

/**
 * Builds the 429 notice. A custom callback wins, so tests stay offline.
 */
function waitAlerter({ client, guildId, onLongWait, longWaitAlertMs }) {
  return async ({ waitMs, label }) => {
    if (waitMs < longWaitAlertMs) return;
    if (onLongWait) return onLongWait({ waitMs, label, guildId });
    if (!client?.isReady?.()) return;
    await sendStaffAlert(client, {
      title: 'Command deploy is waiting on Discord',
      description: `${label} hit a rate limit. The deploy waits about ${Math.max(1, Math.ceil(waitMs / 60_000))} minute(s), then tries again.`,
      fields: [{ name: 'Server', value: client.guilds.cache.get(guildId)?.name ?? 'Every server', inline: true }],
    });
  };
}

/** Runs an API call with a timeout and one retry after a 429 wait. */
async function apiCall(work, { timeoutMs, label, notifyWait = null }) {
  try {
    return await timeoutAfter(work(), timeoutMs, label);
  } catch (error) {
    const wait = retryWaitMs(error);
    if (wait === null) throw error;
    if (notifyWait) Promise.resolve(notifyWait({ waitMs: wait, label })).catch(() => {});
    await sleep(wait);
    return timeoutAfter(work(), timeoutMs, label);
  }
}

function readLock(lockFile) {
  try {
    const raw = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    return { pid: Number(raw.pid), token: String(raw.token ?? '') };
  } catch {
    return null;
  }
}

/** A lock whose process is gone can be taken. A live pid keeps its lock. */
function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function restoreParked(parked, lockFile) {
  try {
    fs.linkSync(parked, lockFile);
  } catch {
    // A newer owner holds the path. Keep the parked file: the owner that was
    // moved keeps running, and a lock file that might be live is never deleted.
    return;
  }
  fs.rmSync(parked, { force: true });
}

/**
 * Takes a lock away only when its owner is gone.
 *
 * The rename is atomic, so two processes that both see the dead owner cannot
 * both take the lock. A lock that turned out to be live goes back.
 */
function stealLock(lockFile, seenToken) {
  const parked = `${lockFile}.stale-${process.pid}-${Date.now()}`;
  try {
    fs.renameSync(lockFile, parked);
  } catch {
    return false; // Another process moved it first.
  }

  const owner = readLock(parked);
  if (owner && processAlive(owner.pid)) {
    restoreParked(parked, lockFile);
    return false;
  }
  if (seenToken && owner?.token && owner.token !== seenToken) {
    // A different lock replaced the one we checked between read and rename.
    restoreParked(parked, lockFile);
    return false;
  }

  fs.rmSync(parked, { force: true });
  return true;
}

function releaseLock(lockFile, token) {
  const owner = readLock(lockFile);
  // Only the owner removes the file, so a late release cannot free a newer lock.
  if (owner && owner.token !== token) return;
  fs.rmSync(lockFile, { force: true });
}

/** Waits for the deploy lock. Returns a release function, or null when busy too long. */
async function acquireLock(lockFile, waitMs) {
  const token = `${process.pid}:${randomUUID()}`;
  const start = Date.now();
  while (true) {
    try {
      const fd = fs.openSync(lockFile, 'wx');
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, token, at: Date.now() }));
      fs.closeSync(fd);
      return () => releaseLock(lockFile, token);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const owner = readLock(lockFile);
      if (owner && !processAlive(owner.pid)) {
        stealLock(lockFile, owner.token);
        continue;
      }
      if (!owner) {
        // A lock from an older build or a damaged file: age is the only signal.
        let age;
        try {
          age = Date.now() - fs.statSync(lockFile).mtimeMs;
        } catch {
          continue; // The lock was released between open and stat.
        }
        if (age > LOCK_STALE_MS) {
          stealLock(lockFile, null);
          continue;
        }
      }
      if (Date.now() - start > waitMs) return null;
      await sleep(200);
    }
  }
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
  return {
    name: command.name,
    description: command.description ?? '',
    options: (command.options ?? []).map(normalizeOption),
    default_member_permissions: command.default_member_permissions ?? null,
    nsfw: Boolean(command.nsfw),
    // dm_permission is legacy; Discord always reports true now. Contexts carry
    // the real scope, so it is not compared.
    contexts: command.contexts ?? [0, 1, 2],
    integration_types: command.integration_types ?? [0],
  };
}

/** Field names that differ between the live command and the local payload. */
function changedFields(current, payload) {
  const live = normalizeCommand(current);
  const local = normalizeCommand(payload);
  return Object.keys(local).filter((key) => JSON.stringify(live[key]) !== JSON.stringify(local[key]));
}

/** Commands Discord currently has, for missing and changed checks. */
async function liveCommands({ client, rest, guildId, timeoutMs, notifyWait }) {
  const api = rest ?? client?.rest;
  if (!api) throw new Error('A client or REST instance is required.');
  return (
    (await apiCall(() => api.get(commandRoute(guildId)), { timeoutMs, label: 'Live command list', notifyWait })) ?? []
  );
}

/**
 * Registers commands for one guild, or globally when no guild is set.
 *
 * `dryRun` reads and compares but sends no PUT.
 */
export async function deployCommands({
  client = null,
  rest = null,
  payloads,
  guildId = env.discord.devGuildId,
  force = false,
  dryRun = false,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  lockFile = defaultLockFile,
  actorId = null,
  source = 'startup',
  longWaitAlertMs = LONG_WAIT_ALERT_MS,
  onLongWait = null,
  lockWaitMs = LOCK_WAIT_MS,
}) {
  const body = commandPayloads(payloads, guildId);
  const scope = guildId ? `guild:${guildId}` : 'global';
  // One alert per deploy, even when both the read and the write wait.
  let waitAlerted = false;
  const notifyOnce = async (info) => {
    if (waitAlerted || info.waitMs < longWaitAlertMs) return;
    waitAlerted = true;
    await waitAlerter({ client, guildId, onLongWait, longWaitAlertMs })(info);
  };
  const hash = hashPayloads(body);
  const state = getDeployState(scope);
  const hashMatches = Boolean(state && state.hash === hash);

  // The hash shortcuts the normal restart, but Discord is checked every time:
  // a command deleted by hand is restored even when the code did not change.
  const live = await liveCommands({ client, rest, guildId, timeoutMs, notifyWait: notifyOnce });
  const liveByName = new Map(live.map((command) => [command.name, command]));
  const missing = body.filter((payload) => !liveByName.has(payload.name)).map((payload) => payload.name);
  const changes = body
    .filter((payload) => {
      const current = liveByName.get(payload.name);
      return current && JSON.stringify(normalizeCommand(current)) !== JSON.stringify(normalizeCommand(payload));
    })
    .map((payload) => ({ name: payload.name, fields: changedFields(liveByName.get(payload.name), payload) }));
  const different = changes.map((change) => change.name);
  const stale = live.filter((command) => !body.some((payload) => payload.name === command.name)).map((command) => command.name);
  // Drift means Discord and the code disagree. A missing hash is not drift: a
  // fresh checkout would otherwise fail every dry run.
  const drifted = missing.length > 0 || changes.length > 0 || stale.length > 0;
  const wouldDeploy = force || !hashMatches || drifted;

  if (dryRun) {
    return { dryRun: true, skipped: false, wouldDeploy: drifted, count: body.length, scope, hashMatches, missing, different, stale, changes };
  }

  if (!wouldDeploy) {
    // A clean dry run still reports the empty diff, so CI can read every field.
    return dryRun
      ? {
          dryRun: true,
          skipped: false,
          wouldDeploy: false,
          count: body.length,
          scope,
          hashMatches,
          missing: [],
          different: [],
          stale: [],
          changes: [],
        }
      : { skipped: true, count: body.length, scope };
  }

  const release = await acquireLock(lockFile, lockWaitMs);
  if (!release) throw new Error('Another command deploy is still running. Try again in a minute.');

  try {
    // The lock is taken after a slow read, so check Discord again: the other
    // deploy may have finished while this one waited.
    const latest = await liveCommands({ client, rest, guildId, timeoutMs, notifyWait: notifyOnce });
    const latestNames = new Map(latest.map((command) => [command.name, command]));
    const stillMissing = body.filter((payload) => !latestNames.has(payload.name)).map((payload) => payload.name);
    const stillDifferent = body
      .filter((payload) => {
        const current = latestNames.get(payload.name);
        return current && JSON.stringify(normalizeCommand(current)) !== JSON.stringify(normalizeCommand(payload));
      })
      .map((payload) => payload.name);
    const stillStale = latest
      .filter((command) => !body.some((payload) => payload.name === command.name))
      .map((command) => command.name);
    const latestState = getDeployState(scope);
    const latestHashMatches = Boolean(latestState && latestState.hash === hash);

    if (!force && latestHashMatches && stillMissing.length === 0 && stillDifferent.length === 0 && stillStale.length === 0) {
      return { skipped: true, count: body.length, scope };
    }

    // The pre-lock change list can be out of date after a wait, so the history
    // row and the reply use the state that the PUT is based on.
    const sendChanges = body
      .filter((payload) => latestNames.has(payload.name))
      .map((payload) => ({ name: payload.name, fields: changedFields(latestNames.get(payload.name), payload) }))
      .filter((change) => change.fields.length > 0);

    const api = rest ?? client?.rest;
    if (!api) throw new Error('A client or REST instance is required.');
    await apiCall(() => api.put(commandRoute(guildId), { body }), {
      timeoutMs,
      label: 'Command deploy',
      notifyWait: notifyOnce,
    });
    saveDeployState({ scope, hash, count: body.length });
    try {
      saveDeployHistory({ scope, guildId, actorId, source, changes: sendChanges, count: body.length });
    } catch (error) {
      log.warn(`Could not save deploy history: ${error.message}`);
    }

    return { skipped: false, count: body.length, scope, hashMatches, missing, different, stale, changes: sendChanges };
  } finally {
    release();
  }
}
