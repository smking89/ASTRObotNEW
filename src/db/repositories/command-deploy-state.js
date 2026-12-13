import { getDb } from '../index.js';

/** Last command hash saved for a scope such as `guild:123` or `global`. */
export function getDeployState(scope) {
  return getDb().prepare('SELECT * FROM command_deploy_state WHERE scope = ?').get(String(scope)) ?? null;
}

export function saveDeployState({ scope, hash, count }) {
  getDb()
    .prepare(
      `INSERT INTO command_deploy_state (scope, hash, count, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(scope) DO UPDATE SET
         hash = excluded.hash,
         count = excluded.count,
         updated_at = excluded.updated_at`,
    )
    .run(String(scope), String(hash), Number(count), Date.now());
}
