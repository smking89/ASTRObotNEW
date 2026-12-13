import { getGuildSettings } from '../db/repositories/guilds.js';
import { getLinkByGamertag } from '../db/repositories/links.js';
import { activeBountiesFor, claimBounties } from '../db/repositories/bounties.js';
import { credit } from './economy-service.js';
import { awardXp } from './progression-service.js';
import { awardBadge } from './badge-service.js';
import { claimUcordReward, getPlayerStat } from '../db/repositories/ucord-stats.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { formatCoins } from '../utils/format.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('ucord-rewards');

/**
 * Rewards that follow one confirmed UCORD event.
 *
 * Every payout claims `ucord_reward_log` first, keyed by the event id plus the
 * reward kind, so a duplicate line or a retry can never pay twice. The whole
 * call is wrapped in try/catch: a failed reward must never block the RCON
 * reader or the killfeed.
 *
 * Kill coins and kill XP already come from the telemetry settleKill/awardXp
 * path, so this handler pays bounties (the shared claim closes the rows) and
 * only adds kill XP when a guild sets `ucord.killXp` above zero. Session XP and
 * milestone badges are new and safe to award here.
 */
const SESSION_XP_FALLBACK = 2;

const MILESTONES = Object.freeze([
  { badgeId: 'first_blood', kills: 1 },
  { badgeId: 'hunter', kills: 100 },
]);

const rewardId = (eventId, kind) => `${eventId}#${kind}`;

/** Sends a short alert when the guild has a channel and the bot is available. */
async function sendAlert(client, channelId, embed) {
  if (!client?.channels?.fetch || !channelId) return false;
  const channel = await client.channels.fetch(String(channelId)).catch(() => null);
  if (!channel?.send) return false;
  await channel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
  return true;
}

/** Pays every active bounty on the victim, once per kill event. */
async function payBounty(event, { config, client, result }) {
  const killer = getLinkByGamertag(event.guildId, event.playerName);
  const victim = getLinkByGamertag(event.guildId, event.targetPlayerName);
  if (!killer?.user_id || !victim?.user_id) return;

  const active = activeBountiesFor(event.guildId, victim.user_id);
  if (active.length === 0) return;

  const total = active.reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
  if (!claimUcordReward({ eventId: rewardId(event.eventId, 'bounty'), guildId: event.guildId, kind: 'bounty', amount: total })) {
    return;
  }

  // claimBounties closes the rows in one transaction, so the legacy kill
  // settlement cannot pay the same bounty a second time.
  const claimed = claimBounties({ guildId: event.guildId, targetId: victim.user_id, claimedBy: killer.user_id });
  if (claimed.total <= 0) return;

  const paid = credit({ guildId: event.guildId, userId: killer.user_id, amount: claimed.total, kind: 'bounty_claim' });
  result.paid += Number(paid.credited ?? 0);

  await sendAlert(
    client,
    config?.channels?.killfeed ?? config?.channels?.modLog,
    buildEmbed({
      title: 'Bounty paid',
      description: `**${event.playerName}** killed **${event.targetPlayerName}** and claimed ${formatCoins(
        paid.credited ?? claimed.total,
        config?.economy?.currency,
      )} from ${claimed.count} bounty${claimed.count === 1 ? '' : 'ies'}.`,
      color: COLORS.success,
    }),
  );
}

/** Kill XP is opt-in here, because the telemetry path already awards it. */
async function grantKillXp(event, { config, result }) {
  const xp = Math.trunc(Number(config?.ucord?.killXp) || 0);
  if (xp <= 0) return;
  const link = getLinkByGamertag(event.guildId, event.playerName);
  if (!link?.user_id) return;
  if (!claimUcordReward({ eventId: rewardId(event.eventId, 'xp'), guildId: event.guildId, kind: 'kill_xp', amount: xp })) return;

  awardXp({ guildId: event.guildId, userId: link.user_id, xp });
  result.xp += xp;
}

/** Session XP: the RCON join line is the first verified moment of a session. */
async function grantSessionXp(event, { config, result }) {
  const xp = Math.trunc(Number(config?.ucord?.sessionXp ?? SESSION_XP_FALLBACK));
  if (xp <= 0) return;
  const link = getLinkByGamertag(event.guildId, event.playerName);
  if (!link?.user_id) return;
  if (!claimUcordReward({ eventId: rewardId(event.eventId, 'session_xp'), guildId: event.guildId, kind: 'session_xp', amount: xp })) return;

  awardXp({ guildId: event.guildId, userId: link.user_id, xp });
  result.xp += xp;
}

/** Unlocks built-in badges when verified lifetime kills reach a milestone. */
async function grantMilestones(event, { result, errors }) {
  const link = getLinkByGamertag(event.guildId, event.playerName);
  if (!link?.user_id) return;

  const stat = getPlayerStat(event.guildId, event.playerName, { layer: 'lifetime' });
  // The stats step usually runs first, so this kill is already counted. If it
  // failed, a direct kill still counts as one rather than losing the badge.
  const kills = Number(stat?.kills ?? (event.type === 'player_kill' ? 1 : 0));

  for (const milestone of MILESTONES) {
    if (kills < milestone.kills) continue;
    if (!claimUcordReward({
      eventId: rewardId(event.eventId, `badge-${milestone.badgeId}`),
      guildId: event.guildId,
      kind: 'badge',
    })) {
      continue;
    }
    try {
      const awarded = awardBadge({ guildId: event.guildId, userId: link.user_id, badgeId: milestone.badgeId });
      if (awarded?.created) result.badges.push(milestone.badgeId);
    } catch (error) {
      errors.push(`badge ${milestone.badgeId}: ${error.message}`);
    }
  }
}

/**
 * Runs every reward for one confirmed UCORD event. Never throws.
 * Returns what was paid so a caller can log or test it.
 */
export async function handleUcordRewards(event, { client = null, settings = null } = {}) {
  const result = { paid: 0, xp: 0, badges: [], skipped: null, errors: [] };
  if (!event?.guildId || !event?.eventId) {
    result.skipped = 'missing event id';
    return result;
  }
  if (event.verification === 'inferred') {
    result.skipped = 'inferred';
    return result;
  }

  const config = settings ?? getGuildSettings(event.guildId);
  const errors = result.errors;

  try {
    if (event.type === 'player_kill') {
      if (event.payload?.npc === true) {
        result.skipped = 'npc kill';
        return result;
      }
      await payBounty(event, { config, client, result }).catch((error) => errors.push(`bounty: ${error.message}`));
      await grantKillXp(event, { config, result }).catch((error) => errors.push(`kill xp: ${error.message}`));
      await grantMilestones(event, { result, errors }).catch((error) => errors.push(`milestone: ${error.message}`));
      return result;
    }

    if (event.type === 'player_connected') {
      await grantSessionXp(event, { config, result }).catch((error) => errors.push(`session xp: ${error.message}`));
      return result;
    }

    result.skipped = event.type;
    return result;
  } catch (error) {
    // Last line of defence: a reward fault must never reach the RCON reader.
    errors.push(error.message);
    log.warn(`UCORD rewards failed for ${event.type}`, error);
    return result;
  }
}
