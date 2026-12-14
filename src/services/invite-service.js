import {
  inviteSnapshot,
  inviterForUser,
  inviteSummary,
  recordInviteJoin,
  recordInviteLeave,
  saveInviteSnapshot,
  topInviters,
} from '../db/repositories/invites.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('invites');

/**
 * Finds the invite whose use count went up. More than one invite can change in
 * a busy server; the largest increase wins, which is the one join we saw.
 */
export function pickUsedInvite(previous, next) {
  let best = null;
  for (const [code, uses] of next) {
    const before = Number(previous.get(code) ?? 0);
    const delta = Number(uses) - before;
    if (delta > 0 && (!best || delta > best.delta)) best = { code: String(code), delta };
  }
  return best;
}

/** Reads the live invites and stores them as the new baseline. */
export async function refreshGuildInvites(guild) {
  if (!guild?.invites?.fetch) return null;
  const invites = await guild.invites.fetch().catch((error) => {
    log.warn(`Invite list failed for ${guild.id}: ${error.message}`);
    return null;
  });
  if (!invites) return null;

  const next = new Map();
  for (const invite of invites.values()) next.set(String(invite.code), Number(invite.uses) || 0);
  saveInviteSnapshot(guild.id, next);
  return next;
}

export async function refreshAllInvites(client) {
  let guilds = 0;
  for (const guild of client?.guilds?.cache?.values?.() ?? []) {
    if (await refreshGuildInvites(guild)) guilds += 1;
  }
  return guilds;
}

/**
 * Records a join and returns who invited the member. Returns null when the
 * bot lacks Manage Server, or when no invite count changed.
 */
export async function trackMemberJoin(member) {
  const guild = member?.guild;
  if (!guild?.id) return null;
  const previous = inviteSnapshot(guild.id);
  const invites = await guild.invites?.fetch?.().catch(() => null);
  if (!invites) return null;

  const next = new Map();
  for (const invite of invites.values()) next.set(String(invite.code), Number(invite.uses) || 0);

  let used = pickUsedInvite(previous, next);
  if (!used && guild.vanityURLCode && typeof guild.fetchVanityData === 'function') {
    const vanity = await guild.fetchVanityData().catch(() => null);
    if (vanity?.code) {
      const key = `vanity:${vanity.code}`;
      const before = Number(previous.get(key) ?? 0);
      const uses = Number(vanity.uses) || 0;
      if (uses > before) used = { code: key, delta: uses - before };
      next.set(key, uses);
    }
  }
  saveInviteSnapshot(guild.id, next);
  if (!used) return null;

  const invite = used.code.startsWith('vanity:') ? null : (invites.get(used.code) ?? null);
  const inviter = invite?.inviter ?? null;
  recordInviteJoin({
    guildId: guild.id,
    userId: member.id,
    inviterId: inviter?.id ?? null,
    code: used.code,
  });
  if (inviter?.id) {
    log.info(`Invite ${used.code} used by ${member.id}; inviter ${inviter.id} in ${guild.id}.`);
  }
  return {
    code: used.code,
    inviterId: inviter?.id ?? null,
    inviterName: inviter?.username ?? inviter?.tag ?? null,
  };
}

export async function trackMemberLeave(member) {
  if (!member?.guild?.id) return null;
  return recordInviteLeave(member.guild.id, member.id);
}

export function memberInviteSummary(guildId, userId) {
  return inviteSummary(guildId, userId);
}

export function memberInviter(guildId, userId) {
  return inviterForUser(guildId, userId);
}

export function inviteLeaderboard(guildId, limit = 10) {
  return topInviters(guildId, limit);
}
