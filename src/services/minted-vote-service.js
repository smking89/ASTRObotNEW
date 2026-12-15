import { COLORS } from '../config/constants.js';
import { createLogger } from '../core/logger.js';
import { runtime } from '../core/runtime.js';
import { getDb } from '../db/index.js';
import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import { buildEmbed } from '../ui/embeds.js';
import { uniqueId } from '../utils/random.js';

const log = createLogger('minted-vote');

export const MINTED_REMOVAL_THRESHOLD = 60;
export const MINTED_VOTE_DURATION_MS = 24 * 60 * 60_000;

function hydrate(row) {
  if (!row) return null;
  return {
    ...row,
    yes_votes: Number(row.yes_votes) || 0,
    no_votes: Number(row.no_votes) || 0,
    starts_at: Number(row.started_at),
    ends_at: Number(row.expires_at),
  };
}

export function getMintedVote(id) {
  return hydrate(getDb().prepare('SELECT * FROM currency_removal_votes WHERE id = ?').get(String(id)));
}

export function activeMintedVote(guildId) {
  return hydrate(
    getDb()
      .prepare("SELECT * FROM currency_removal_votes WHERE guild_id = ? AND status = 'open' ORDER BY started_at DESC LIMIT 1")
      .get(String(guildId)),
  );
}

export function latestMintedVote(guildId) {
  return hydrate(
    getDb()
      .prepare('SELECT * FROM currency_removal_votes WHERE guild_id = ? ORDER BY started_at DESC LIMIT 1')
      .get(String(guildId)),
  );
}

export function mintedVoteBallot(voteId, userId) {
  return (
    getDb()
      .prepare('SELECT * FROM currency_removal_ballots WHERE vote_id = ? AND user_id = ?')
      .get(String(voteId), String(userId)) ?? null
  );
}

export function mintedVoteTally(vote) {
  if (!vote) return { yes: 0, no: 0, total: 0, percent: 0, requiredYes: 1, passed: false };
  const rows = getDb()
    .prepare('SELECT choice, COUNT(*) AS count FROM currency_removal_ballots WHERE vote_id = ? GROUP BY choice')
    .all(String(vote.id));
  const yes = Number(rows.find((row) => row.choice === 'yes')?.count ?? 0);
  const no = Number(rows.find((row) => row.choice === 'no')?.count ?? 0);
  const total = yes + no;
  const percent = total > 0 ? (yes / total) * 100 : 0;
  const requiredYes = Math.max(1, Math.ceil((total * MINTED_REMOVAL_THRESHOLD) / 100));
  const passed = total > 0 && yes * 100 >= MINTED_REMOVAL_THRESHOLD * total;
  return { yes, no, total, percent, requiredYes, passed };
}

export function mintedRemovalStarted(guildId) {
  return Boolean(activeMintedVote(guildId));
}

export function startMintedVote({ guildId, actorId, channelId = null, now = Date.now() }) {
  const settings = getGuildSettings(guildId);
  if (!settings.economy?.minted) throw new Error('Minted currency is not enabled on this server.');
  if (activeMintedVote(guildId)) throw new Error('A minted currency removal vote is already open.');
  const id = uniqueId('cvote');
  getDb()
    .prepare(
      `INSERT INTO currency_removal_votes (id, guild_id, started_by, channel_id, status, started_at, expires_at)
       VALUES (?, ?, ?, ?, 'open', ?, ?)`,
    )
    .run(id, String(guildId), String(actorId), channelId ? String(channelId) : null, Number(now), Number(now) + MINTED_VOTE_DURATION_MS);
  return getMintedVote(id);
}

export function castMintedVote({ guildId, userId, choice, now = Date.now() }) {
  const value = String(choice ?? '').toLowerCase();
  if (!['yes', 'no'].includes(value)) throw new Error('Vote yes or no.');
  const vote = activeMintedVote(guildId);
  if (!vote) throw new Error('There is no open minted currency removal vote.');
  if (Number(now) >= Number(vote.expires_at)) throw new Error('This vote has ended.');
  getDb()
    .prepare(
      `INSERT INTO currency_removal_ballots (vote_id, guild_id, user_id, choice, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(vote_id, user_id) DO UPDATE SET choice = excluded.choice, created_at = excluded.created_at`,
    )
    .run(vote.id, String(guildId), String(userId), value, Number(now));
  const tally = mintedVoteTally(vote);
  getDb()
    .prepare('UPDATE currency_removal_votes SET yes_votes = ?, no_votes = ? WHERE id = ?')
    .run(tally.yes, tally.no, vote.id);
  return { vote: getMintedVote(vote.id), tally };
}

async function postResult(client, vote, passed, tally) {
  if (!vote.channel_id) return;
  const channel = await (client ?? runtime.client)?.channels?.fetch?.(String(vote.channel_id)).catch(() => null);
  if (!channel?.isTextBased?.()) return;
  await channel
    .send({
      embeds: [
        buildEmbed({
          title: passed ? '🗳️ Minted currency removed' : '🗳️ Removal vote failed',
          color: passed ? COLORS.danger : COLORS.neutral,
          description: passed
            ? `The server voted to turn off minted currency. **${tally.yes}** yes, **${tally.no}** no (**${Math.round(tally.percent)}%** yes). Manual minting is allowed again.`
            : `The vote to remove minted currency did not reach **${MINTED_REMOVAL_THRESHOLD}%** yes. **${tally.yes}** yes, **${tally.no}** no (**${Math.round(tally.percent)}%** yes). Minted currency stays on.`,
          footer: 'AstroBot · server vote',
        }),
      ],
      allowedMentions: { parse: [] },
    })
    .catch(() => null);
}

export async function finalizeDueMintedVotes({ client = null, now = Date.now() } = {}) {
  const rows = getDb()
    .prepare("SELECT * FROM currency_removal_votes WHERE status = 'open' AND expires_at <= ?")
    .all(Number(now));
  let finalized = 0;
  for (const row of rows) {
    const vote = hydrate(row);
    const tally = mintedVoteTally(vote);
    const passed = tally.passed;
    const claimed = getDb()
      .prepare("UPDATE currency_removal_votes SET status = ?, ended_at = ?, yes_votes = ?, no_votes = ? WHERE id = ? AND status = 'open'")
      .run(passed ? 'passed' : 'rejected', Number(now), tally.yes, tally.no, vote.id);
    if (Number(claimed.changes ?? 0) === 0) continue;
    if (passed) {
      patchGuildSetting(vote.guild_id, 'economy.minted', false, { actorId: null });
    }
    await postResult(client, vote, passed, tally);
    log.info(`Minted removal vote ${vote.id} in ${vote.guild_id} ${passed ? 'passed' : 'failed'} (${tally.yes}/${tally.total}).`);
    finalized += 1;
  }
  return finalized;
}

export function startMintedVoteLoop({ client = null, intervalMs = 60_000 } = {}) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await finalizeDueMintedVotes({ client });
    } catch (error) {
      log.warn(`Minted vote tick failed: ${error.message}`);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  const first = setTimeout(tick, 15_000);
  first.unref?.();
  return () => {
    clearInterval(timer);
    clearTimeout(first);
  };
}
