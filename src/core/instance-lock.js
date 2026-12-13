import { closeSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Stops a second copy of the bot from running. Two bots on one database would
 * pay every reward twice and send every RCON command twice.
 *
 * The lock is a pid file opened with `wx`. A file left by a crash is replaced
 * only when its process is gone.
 */
export function lockInstance(path) {
  mkdirSync(dirname(path), { recursive: true });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(path, 'wx');
      try {
        writeSync(fd, String(process.pid));
      } finally {
        closeSync(fd);
      }
      const release = () => {
        try {
          unlinkSync(path);
        } catch {
          // Already gone.
        }
      };
      process.once('exit', release);
      return release;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const raw = readFileSync(path, 'utf8').trim();
      if (raw === '') {
        // Another starter may be between creating the file and writing its pid.
        if (Date.now() - statSync(path).mtimeMs < 5000) {
          throw new Error('Another AstroBot is starting up. Wait five seconds and try again.');
        }
      }

      const owner = Number(raw);
      if (Number.isInteger(owner) && owner > 0 && isRunning(owner)) {
        throw new Error(
          `Another AstroBot is already running (pid ${owner}). Stop it first: systemctl --user stop astrobot`,
        );
      }
      try {
        unlinkSync(path);
      } catch {
        // Another starter removed it first; try again.
      }
    }
  }

  throw new Error(`Could not lock ${path}. Remove the file if no bot is running.`);
}

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}
