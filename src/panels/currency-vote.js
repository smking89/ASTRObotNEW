import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import {
  MINTED_REMOVAL_THRESHOLD,
  MINTED_VOTE_DURATION_MS,
  activeMintedVote,
  mintedVoteBallot,
  mintedVoteTally,
} from '../services/minted-vote-service.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row } from '../ui/components.js';
import { relativeTimestamp } from '../utils/format.js';

import { icon } from '../ui/icons.js';
/** Server vote panel for removing minted currency (>= 60% yes). */
export default {
  id: 'currency-vote',
  async render({ ctx, params = {} }) {
    const settings = getGuildSettings(ctx.guildId);
    const minted = Boolean(settings.economy.minted);
    const vote = activeMintedVote(ctx.guildId);
    const tally = vote ? mintedVoteTally(vote) : null;
    const ballot = vote ? mintedVoteBallot(vote.id, ctx.userId) : null;

    const fields = [
      { name: 'Minted currency', value: minted ? '**On** · earned only' : '**Off** · manual giving allowed', inline: true },
      { name: 'Required yes votes', value: `**${MINTED_REMOVAL_THRESHOLD}%** of cast votes`, inline: true },
    ];

    if (vote && tally) {
      fields.push(
        { name: 'Vote status', value: `Open · ends ${relativeTimestamp(vote.expires_at, 'R')}`, inline: true },
        { name: 'Yes', value: `**${tally.yes}** (${Math.round(tally.percent)}%)`, inline: true },
        { name: 'No', value: `**${tally.no}**`, inline: true },
        { name: 'Total votes', value: `**${tally.total}**`, inline: true },
        { name: 'Your vote', value: ballot ? (ballot.choice === 'yes' ? '✅ Yes' : '❌ No') : 'Not voted yet', inline: true },
      );
    }

    const embed = buildEmbed({
      title: '🗳️ Minted currency vote',
      color: minted ? COLORS.gold : COLORS.neutral,
      description:
        params.notice ??
        (minted
          ? vote
            ? 'Vote **Yes** to remove minted currency from this server, or **No** to keep it. Minted currency cannot be given manually; players must earn it. A vote passes only when at least 60% of cast votes are Yes.'
            : 'Minted currency is on. Only the server owner can start a removal vote from `/shop-mint`. A vote lasts 24 hours and needs at least 60% yes votes to pass.'
          : 'Minted currency is off on this server. There is nothing to vote on.'),
      fields,
      footer: `Vote window: ${Math.round(MINTED_VOTE_DURATION_MS / 3_600_000)}h · one vote per player · votes can be changed`,
    });

    const controls = [];
    if (vote && minted) {
      controls.push(
        row(
          button({
            id: customId('cvote', 'yes'),
            label: 'Vote Yes (remove)',
            emoji: icon('check'),
            style: ButtonStyle.Danger,
          }),
          button({
            id: customId('cvote', 'no'),
            label: 'Vote No (keep)',
            emoji: icon('close'),
            style: ButtonStyle.Secondary,
          }),
        ),
      );
    }
    controls.push(navRow({ backPanel: 'hub', showRefresh: true, refreshArgs: ['currency-vote'] }));

    return { embeds: [embed], components: controls };
  },
};
