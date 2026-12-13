import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { GOAL_PERIODS, clearRevenueGoal, revenueGoalProgress, setRevenueGoal } from '../../services/revenue-goals.js';
import { licenceRevenue } from '../../services/licence-revenue.js';

const money = (value) => `$${Number(value || 0).toLocaleString('en-US')}`;
const bar = (percent) => {
  const filled = Math.max(0, Math.min(10, Math.round((percent / 100) * 10)));
  return `${'█'.repeat(filled)}${'░'.repeat(10 - filled)} ${percent}%`;
};

export default {
  name: 'revenue',
  description: 'Set or review the bot revenue goals.',
  access: 'developer',
  configure(sub) {
    sub.addStringOption((option) =>
      option
        .setName('period')
        .setDescription('Goal window')
        .addChoices(...GOAL_PERIODS.map((entry) => ({ name: entry.label, value: entry.id }))),
    );
    sub.addIntegerOption((option) => option.setName('amount').setDescription('Goal in US dollars').setMinValue(1).setMaxValue(100_000_000));
    sub.addBooleanOption((option) => option.setName('clear').setDescription('Remove this period goal'));
  },
  async execute(ctx) {
    const period = ctx.option('period');
    const amount = ctx.option('amount');

    if (period && ctx.option('clear')) {
      const removed = clearRevenueGoal({ period });
      await ctx.reply({
        embeds: [buildEmbed({ description: removed ? `Removed the **${period}** revenue goal.` : `No **${period}** goal was set.`, color: COLORS.info })],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (period && amount) setRevenueGoal({ period, amount, actorId: ctx.userId });

    const goals = revenueGoalProgress();
    const licences = licenceRevenue({});
    await ctx.reply({
      embeds: [
        buildEmbed({
          title: '💵 Revenue goals',
          color: COLORS.brand,
          description:
            'Progress counts the monthly catalogue value of licences issued in the window, plus extra server seats. It is not a payment ledger.',
          fields: [
            {
              name: 'Active licences',
              value:
                `Pro **${licences.pro}** · Max **${licences.max}** · Seats **${licences.totalSeats}**\n` +
                `MRR **${money(licences.mrr)}** · ARR **${money(licences.arr)}**`,
            },
            ...(goals.length
              ? goals.map((goal) => ({
                name: `${goal.label} · ${money(goal.earned)} of ${money(goal.amount)}`,
                  value: `${bar(goal.percent)}\n${goal.met ? '✅ Goal met.' : `${money(goal.remaining)} to go`} · last ${goal.days} days`,
                }))
              : [{ name: 'No goals set', value: 'Run `/dev revenue period:<week|month|3m|6m|year> amount:<dollars>`.' }]),
          ],
          footer: 'AstroBot platform revenue · catalogue prices',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
