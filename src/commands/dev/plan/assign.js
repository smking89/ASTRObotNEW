import { MessageFlags } from 'discord.js';
import { setManualPlan, assertGuildSeatAvailable } from '../../../services/plan-service.js';
import { DAY_MS, PLAN_CATALOG } from '../../../config/plans.js';
import { ValidationError } from '../../../core/errors.js';
import { buildEmbed } from '../../../ui/embeds.js';
import { COLORS } from '../../../config/constants.js';
import { relativeTimestamp } from '../../../utils/format.js';
import { guildChoices, guildLabel, resolveGuildInput } from '../../../utils/guild-picker.js';

export default {
  name: 'assign',
  description: 'Assign a Basic, Pro or Max plan to a guild.',
  access: 'developer',
  async autocomplete(ctx) {
    const focused = ctx.interaction.options.getFocused();
    await ctx.interaction.respond(guildChoices(focused));
  },
  configure(sub) {
    sub.addStringOption((option) =>
      option.setName('guild').setDescription('Pick the server to assign the plan to.').setRequired(true).setMaxLength(100).setAutocomplete(true),
    );
    sub.addStringOption((option) =>
      option
        .setName('plan')
        .setDescription('Plan to apply')
        .setRequired(true)
        .addChoices(
          { name: `Basic — ${PLAN_CATALOG.basic.priceLabels.monthly}`, value: 'basic' },
          { name: `Pro — ${PLAN_CATALOG.pro.priceLabels.monthly} or ${PLAN_CATALOG.pro.priceLabels.yearly}`, value: 'pro' },
          { name: `Max — ${PLAN_CATALOG.max.priceLabels.monthly} or ${PLAN_CATALOG.max.priceLabels.yearly}`, value: 'max' },
        ),
    );
    sub.addUserOption((option) => option.setName('owner').setDescription('Billing owner (required for Pro and Max seats)'));
    sub.addIntegerOption((option) =>
      option.setName('days').setDescription('Days until the plan expires (blank = no expiry)').setMinValue(1).setMaxValue(3650),
    );
  },
  async execute(ctx) {
    const input = String(ctx.option('guild') ?? '').trim();
    const guild = resolveGuildInput(input);
    if (!guild) throw new ValidationError('Pick a server from the list.');
    const guildId = String(guild.id);
    const label = guildLabel(guild);
    const planId = String(ctx.option('plan') ?? 'basic');
    const ownerId = ctx.userOption('owner')?.id ?? null;
    const days = ctx.option('days');

    if (planId !== 'basic' && !ownerId) {
      throw new ValidationError('Pro and Max need an owner so the Discord-server seat count can be enforced.');
    }

    assertGuildSeatAvailable({ ownerId, tier: planId, guildId });
    const expiresAt = days ? Date.now() + Number(days) * DAY_MS : null;
    const plan = setManualPlan({ guildId, tier: planId, expiresAt, ownerId });

    await ctx.reply({
      embeds: [
        buildEmbed({
          description: `**${label}** is now on **${plan.label}**${
            plan.expiresAt ? ` until ${relativeTimestamp(plan.expiresAt, 'D')}` : ''
          }.`,
          color: COLORS.success,
          fields: [
            { name: 'RCON servers', value: String(plan.limits.rconServers), inline: true },
            { name: 'Analytics', value: `${plan.limits.analyticsDays} days`, inline: true },
          ],
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
