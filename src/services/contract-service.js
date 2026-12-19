import { ValidationError } from '../core/errors.js';
import { getDb, transaction } from '../db/index.js';
import { getLink } from '../db/repositories/links.js';
import { uniqueId } from '../utils/random.js';
import { credit, debit } from './economy-service.js';

const clampInt = (value, min, max, fallback) => {
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
};

function hydrateContract(row) {
  if (!row) return null;
  return {
    ...row,
    reward: Number(row.reward) || 0,
    radius: Number(row.radius) || 12,
    expiresAt: Number(row.expires_at) || 0,
    createdAt: Number(row.created_at) || 0,
  };
}

export function listContracts(guildId, { status = null, limit = 20 } = {}) {
  const rows = status
    ? getDb()
        .prepare('SELECT * FROM contracts WHERE guild_id = ? AND status = ? ORDER BY created_at DESC LIMIT ?')
        .all(String(guildId), String(status), clampInt(limit, 1, 50, 20))
    : getDb()
        .prepare("SELECT * FROM contracts WHERE guild_id = ? AND status IN ('open', 'accepted') ORDER BY created_at DESC LIMIT ?")
        .all(String(guildId), clampInt(limit, 1, 50, 20));
  return rows.map(hydrateContract);
}

export function getContract(guildId, contractId) {
  return hydrateContract(
    getDb().prepare('SELECT * FROM contracts WHERE guild_id = ? AND id = ?').get(String(guildId), String(contractId)),
  );
}

/** Escrows the reward from the creator, then lists an open contract. */
export function createContract({
  guildId,
  creatorId,
  kind,
  title,
  description = null,
  targetUserId = null,
  targetName = null,
  x = null,
  y = null,
  z = null,
  radius = 12,
  reward,
  ttlMinutes = 120,
  now = Date.now(),
} = {}) {
  const normalizedKind = String(kind ?? '').toLowerCase();
  if (!['bounty', 'visit'].includes(normalizedKind)) throw new ValidationError('Contract kind must be bounty or visit.');
  const cleanTitle = String(title ?? '').trim().slice(0, 80);
  if (!cleanTitle) throw new ValidationError('Give the contract a title.');
  const amount = clampInt(reward, 1, 1_000_000_000, 0);
  if (amount <= 0) throw new ValidationError('Reward must be at least 1 coin.');
  const ttl = clampInt(ttlMinutes, 10, 1440, 120);

  let resolvedTargetId = targetUserId ? String(targetUserId) : null;
  let resolvedTargetName = String(targetName ?? '').trim().replace(/^@/, '').slice(0, 60) || null;
  if (normalizedKind === 'bounty') {
    if (resolvedTargetId && !resolvedTargetName) resolvedTargetName = getLink(guildId, resolvedTargetId)?.gamertag ?? null;
    if (!resolvedTargetId && resolvedTargetName) {
      resolvedTargetId = getDb()
        .prepare(
          `SELECT user_id FROM player_links WHERE guild_id = ? AND LOWER(gamertag) = LOWER(?) LIMIT 1`,
        )
        .get(String(guildId), resolvedTargetName)?.user_id ?? null;
    }
    if (!resolvedTargetName) throw new ValidationError('Add a target gamertag for the bounty.');
    if (resolvedTargetId && String(resolvedTargetId) === String(creatorId)) {
      throw new ValidationError('You cannot place a bounty on yourself.');
    }
  } else {
    const coords = [x, y, z].map(Number);
    if (!coords.every(Number.isFinite)) throw new ValidationError('Visit contracts need a saved position.');
    resolvedTargetId = null;
    resolvedTargetName = null;
  }

  const id = uniqueId('contract');
  transaction(() => {
    debit({ guildId, userId: creatorId, amount, kind: 'contract_escrow' });
    getDb()
      .prepare(
        `INSERT INTO contracts
          (id, guild_id, creator_id, kind, title, description, target_user_id, target_name,
           target_x, target_y, target_z, radius, reward, status, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
      )
      .run(
        id,
        String(guildId),
        String(creatorId),
        normalizedKind,
        cleanTitle,
        description ? String(description).slice(0, 400) : null,
        resolvedTargetId,
        resolvedTargetName,
        normalizedKind === 'visit' ? Number(x) : null,
        normalizedKind === 'visit' ? Number(y) : null,
        normalizedKind === 'visit' ? Number(z) : null,
        normalizedKind === 'visit' ? clampInt(radius, 3, 500, 12) : 0,
        amount,
        Number(now) + ttl * 60_000,
        Number(now),
      );
  });
  return getContract(guildId, id);
}

export function acceptContract({ guildId, contractId, userId, now = Date.now() } = {}) {
  const contract = getContract(guildId, contractId);
  if (!contract) throw new ValidationError('That contract does not exist.');
  if (contract.status !== 'open') throw new ValidationError('That contract is not open.');
  if (Number(contract.expires_at) <= Number(now)) {
    expireContracts({ now });
    throw new ValidationError('That contract has expired.');
  }
  if (String(contract.creator_id) === String(userId)) throw new ValidationError('You cannot accept your own contract.');
  if (contract.kind === 'bounty' && String(contract.target_user_id) === String(userId)) {
    throw new ValidationError('You cannot accept a bounty on yourself.');
  }
  const changed = getDb()
    .prepare(
      `UPDATE contracts SET status = 'accepted', hunter_id = ?, accepted_at = ?
       WHERE id = ? AND guild_id = ? AND status = 'open'`,
    )
    .run(String(userId), Number(now), contract.id, String(guildId));
  if (Number(changed.changes ?? 0) === 0) throw new ValidationError('That contract was already taken.');
  return getContract(guildId, contract.id);
}

function completeContract(contract, hunterId, now) {
  return transaction(() => {
    const changed = getDb()
      .prepare(
        `UPDATE contracts SET status = 'completed', completed_at = ?
         WHERE id = ? AND guild_id = ? AND status = 'accepted' AND hunter_id = ?`,
      )
      .run(Number(now), contract.id, String(contract.guild_id), String(hunterId));
    if (Number(changed.changes ?? 0) === 0) return null;
    const paid = credit({
      guildId: contract.guild_id,
      userId: hunterId,
      amount: contract.reward,
      kind: 'event_contract_reward',
      respectCap: false,
      metadata: { contractId: contract.id, kind: contract.kind },
    }).credited;
    return { ...contract, status: 'completed', completed_at: Number(now), paid };
  });
}

/** Bounty hook: a hunter kills the target of an accepted bounty they hold. */
export function handleContractKill({ guildId, killerId, killerGamertag = null, victimId = null, victimGamertag = null, now = Date.now() } = {}) {
  if (!guildId || !killerId) return [];
  const victimName = String(victimGamertag ?? '').trim().toLowerCase();
  const killerName = String(killerGamertag ?? '').trim().toLowerCase();
  const rows = getDb()
    .prepare(
      `SELECT * FROM contracts
       WHERE guild_id = ? AND kind = 'bounty' AND status = 'accepted' AND hunter_id = ? AND expires_at > ?`,
    )
    .all(String(guildId), String(killerId), Number(now))
    .map(hydrateContract);
  const completed = [];
  for (const contract of rows) {
    const byId = contract.target_user_id && String(contract.target_user_id) === String(victimId);
    const byName = !contract.target_user_id && contract.target_name && contract.target_name.toLowerCase() === victimName;
    if (!byId && !byName) continue;
    if (contract.target_name && killerName && contract.target_name.toLowerCase() === killerName) continue;
    const done = completeContract(contract, killerId, now);
    if (done) completed.push(done);
  }
  return completed;
}

/** Visit hook: called after live position check. */
export function completeVisitContract({ guildId, contractId, userId, distance = null, now = Date.now() } = {}) {
  const contract = getContract(guildId, contractId);
  if (!contract) throw new ValidationError('That contract does not exist.');
  if (contract.kind !== 'visit') throw new ValidationError('That contract is not a visit job.');
  if (contract.status !== 'accepted' || String(contract.hunter_id) !== String(userId)) {
    throw new ValidationError('Accept that visit contract before you verify it.');
  }
  if (Number(contract.expires_at) <= Number(now)) {
    expireContracts({ now });
    throw new ValidationError('That contract has expired.');
  }
  const reach = Number(distance);
  if (!Number.isFinite(reach) || reach > Number(contract.radius)) {
    throw new ValidationError('You are too far from the visit point.');
  }
  const done = completeContract(contract, userId, now);
  if (!done) throw new ValidationError('That contract is already finished.');
  return { ...done, distance: reach };
}

export function cancelContract({ guildId, contractId, actorId, isAdmin = false, now = Date.now() } = {}) {
  const contract = getContract(guildId, contractId);
  if (!contract) throw new ValidationError('That contract does not exist.');
  if (!['open', 'accepted'].includes(contract.status)) throw new ValidationError('Only open or accepted contracts can be cancelled.');
  if (!isAdmin && String(contract.creator_id) !== String(actorId)) throw new ValidationError('Only the creator or staff can cancel this contract.');
  transaction(() => {
    const changed = getDb()
      .prepare(`UPDATE contracts SET status = 'cancelled', completed_at = ? WHERE id = ? AND guild_id = ? AND status IN ('open', 'accepted')`)
      .run(Number(now), contract.id, String(guildId));
    if (Number(changed.changes ?? 0) === 0) throw new ValidationError('That contract already closed.');
    credit({
      guildId: contract.guild_id,
      userId: contract.creator_id,
      amount: contract.reward,
      kind: 'contract_refund',
      respectCap: false,
      metadata: { contractId: contract.id },
    });
  });
  return { ...contract, status: 'cancelled', refunded: contract.reward };
}

/** Expires stale contracts and returns escrow to creators. */
export function expireContracts({ now = Date.now() } = {}) {
  const rows = getDb()
    .prepare("SELECT * FROM contracts WHERE status IN ('open', 'accepted') AND expires_at <= ?")
    .all(Number(now))
    .map(hydrateContract);
  let expired = 0;
  for (const contract of rows) {
    const done = transaction(() => {
      const changed = getDb()
        .prepare("UPDATE contracts SET status = 'expired', completed_at = ? WHERE id = ? AND status IN ('open', 'accepted')")
        .run(Number(now), contract.id);
      if (Number(changed.changes ?? 0) === 0) return false;
      credit({
        guildId: contract.guild_id,
        userId: contract.creator_id,
        amount: contract.reward,
        kind: 'contract_refund',
        respectCap: false,
        metadata: { contractId: contract.id, expired: true },
      });
      return true;
    });
    if (done) expired += 1;
  }
  return expired;
}

/** Wipe reset: visit jobs point at old-map coordinates, so refund and close them. */
export function refundVisitContractsOnWipe({ guildId, now = Date.now() } = {}) {
  const rows = getDb()
    .prepare("SELECT * FROM contracts WHERE guild_id = ? AND kind = 'visit' AND status IN ('open', 'accepted')")
    .all(String(guildId))
    .map(hydrateContract);
  let closed = 0;
  for (const contract of rows) {
    const done = transaction(() => {
      const changed = getDb()
        .prepare("UPDATE contracts SET status = 'cancelled', completed_at = ? WHERE id = ? AND status IN ('open', 'accepted')")
        .run(Number(now), contract.id);
      if (Number(changed.changes ?? 0) === 0) return false;
      credit({
        guildId: contract.guild_id,
        userId: contract.creator_id,
        amount: contract.reward,
        kind: 'contract_refund',
        respectCap: false,
        metadata: { contractId: contract.id, wipe: true },
      });
      return true;
    });
    if (done) closed += 1;
  }
  return closed;
}
