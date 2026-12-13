import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';

/**
 * The deploy lock file.
 *
 * It stops startup, `npm run deploy` and `/dev deploy` from sending the same
 * PUT at the same time. The lock is a JSON file with the owner's pid and a
 * token, not an OS `flock`, so a crash leaves a file that the next run can
 * take after checking that the pid is gone.
 */

const LOCK_STALE_MS = 2 * 60_000;
export const sleep = (ms) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });

export const defaultLockFile = path.join(path.dirname(env.databasePath), 'command-deploy.lock');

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
  } catch (error) {
    // A newer owner already holds the path. Keep the parked file: the owner
    // that was moved keeps running, and a lock that might be live is not deleted.
    if (error.code === 'EEXIST') return false;
    // No hard links on this filesystem: copy the lock back without overwriting.
    try {
      fs.copyFileSync(parked, lockFile, fs.constants.COPYFILE_EXCL);
    } catch {
      return false;
    }
  }
  fs.rmSync(parked, { force: true });
  return true;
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
    // If the lock cannot go back, stop this deploy instead of running beside
    // the live owner: two PUTs at once are exactly what the lock prevents.
    if (!restoreParked(parked, lockFile)) {
      throw new Error('Could not restore the live deploy lock. No deploy was started.');
    }
    return false;
  }
  if (seenToken && owner?.token && owner.token !== seenToken) {
    // A different lock replaced the one we checked between read and rename.
    if (!restoreParked(parked, lockFile)) {
      throw new Error('Could not restore the newer deploy lock. No deploy was started.');
    }
    return false;
  }

  fs.rmSync(parked, { force: true });
  return true;
}

function releaseLock(lockFile, token) {
  const owner = readLock(lockFile);
  // Only the owner removes the file. A missing or damaged file is left alone,
  // so a late release cannot free a newer lock.
  if (!owner || owner.token !== token) return;
  fs.rmSync(lockFile, { force: true });
}

/** Waits for the deploy lock. Returns a release function, or null when busy too long. */
export async function acquireLock(lockFile, waitMs) {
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
