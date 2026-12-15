import { ValidationError } from '../core/errors.js';
import { castMintedVote, mintedVoteTally } from '../services/minted-vote-service.js';

/** Minted currency removal vote buttons. */
export default {
  id: 'cvote',
  access: 'player',
  async execute(ctx) {
    const [choice] = ctx.args ?? [];
    let result;
    try {
      result = castMintedVote({ guildId: ctx.guildId, userId: ctx.userId, choice });
    } catch (error) {
      throw new ValidationError(error.message);
    }
    const { tally } = result;
    return ctx.panel('currency-vote', {
      notice: `Your **${choice === 'yes' ? 'Yes' : 'No'}** vote is recorded. Current tally: **${tally.yes}** yes, **${tally.no}** no (${Math.round(tally.percent)}% yes). At least 60% yes is needed when the vote closes.`,
    });
  },
};
