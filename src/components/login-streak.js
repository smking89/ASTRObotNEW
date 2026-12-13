import { TextInputStyle } from 'discord.js';
import { getGuildSettings, saveGuildSettings } from '../db/repositories/guilds.js';
import { listBadges } from '../services/badge-service.js';
import { loginStreakConfig, retryLoginStreakGrants } from '../services/login-streak-service.js';
import { customId, modal } from '../ui/components.js';
import { ValidationError } from '../core/errors.js';

const MAX_AMOUNT = 100_000_000;

/** Staff controls for the login streak milestones. */
export default {
  id: 'login-streak',
  access: 'admin',
  async execute(ctx) {
    const [action, dayArg] = ctx.args;
    const settings = getGuildSettings(ctx.guildId);
    const streak = { ...(settings.streak ?? {}) };
    const config = loginStreakConfig(settings);
    const days = Math.max(1, Number(action === 'days' ? ctx.values?.[0] : dayArg) || config.milestones[0]?.days || 7);
    const milestone = config.milestones.find((entry) => entry.days === days) ?? null;

    const save = (patch) =>
      saveGuildSettings(ctx.guildId, { streak: { ...streak, login: { ...config, ...patch } } }, { actorId: ctx.userId });
    const setMilestone = (patch) => {
      if (!milestone) throw new ValidationError('That milestone no longer exists.');
      save({
        milestones: config.milestones.map((entry) => (entry.days === days ? { ...entry, ...patch } : entry)),
      });
    };

    if (action === 'toggle') {
      save({ enabled: !config.enabled });
      return ctx.panel('login-streak', { days });
    }

    if (action === 'days') {
      return ctx.panel('login-streak', { days, tab: ctx.args.includes('extras') ? 'extras' : 'main' });
    }

    if (action === 'tab') {
      return ctx.panel('login-streak', { days, tab: ctx.args[2] === 'extras' ? 'extras' : 'main' });
    }

    if (action === 'retry') {
      const results = await retryLoginStreakGrants(ctx.client, { guildId: ctx.guildId });
      const done = results.filter((entry) => entry.pending.length === 0).length;
      const notice = results.length
        ? `Retried ${results.length} grant(s): ${done} complete, ${results.length - done} still waiting.`
        : 'No failed grant is waiting.';
      return ctx.panel('login-streak', { days, notice });
    }

    if (action === 'minutes') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('login-streak', 'minutes'),
            title: 'Login streak time',
            fields: [
              {
                id: 'minutes',
                label: 'Minutes on the server that count as a day',
                value: String(config.minutesPerDay),
                required: true,
                maxLength: 4,
              },
            ],
          }),
        );
      }
      const minutes = Math.max(1, Math.min(1440, Number(ctx.option('minutes')) || 30));
      save({ minutesPerDay: minutes });
      return ctx.panel('login-streak', { days, notice: `A day now needs ${minutes} minutes on the server.` });
    }

    if (action === 'amount') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('login-streak', 'amount', String(days)),
            title: `${days} day reward`,
            fields: [
              {
                id: 'amount',
                label: 'Currency amount (0 = no currency)',
                value: String(milestone?.amount ?? 0),
                required: true,
                maxLength: 10,
              },
            ],
          }),
        );
      }
      const amount = Math.max(0, Math.min(MAX_AMOUNT, Number(ctx.option('amount')) || 0));
      setMilestone({ amount });
      return ctx.panel('login-streak', { days });
    }

    if (action === 'kit') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('login-streak', 'kit', String(days)),
            title: `${days} day kit`,
            fields: [
              {
                id: 'kit',
                label: 'Kit name (blank to remove)',
                style: TextInputStyle.Short,
                required: false,
                maxLength: 60,
              },
            ],
          }),
        );
      }
      const kit = String(ctx.option('kit') ?? '').trim();
      setMilestone({ kit: kit || null });
      return ctx.panel('login-streak', { days });
    }

    if (action === 'currency') {
      const name = String(ctx.values?.[0] ?? '').trim();
      if (!name) throw new ValidationError('Pick a currency.');
      setMilestone({ currency: name });
      return ctx.panel('login-streak', { days, tab: 'extras' });
    }

    if (action === 'role') {
      setMilestone({ roleId: String(ctx.values?.[0] ?? '').trim() || null });
      return ctx.panel('login-streak', { days, tab: 'extras' });
    }

    if (action === 'roleclear') {
      setMilestone({ roleId: null });
      return ctx.panel('login-streak', { days, tab: 'extras' });
    }

    if (action === 'badge') {
      const value = String(ctx.values?.[0] ?? '').trim();
      const badge = value && value !== 'none' ? listBadges(ctx.guildId).find((entry) => entry.id === value) : null;
      if (value && value !== 'none' && !badge) throw new ValidationError('That badge no longer exists.');
      setMilestone({ badgeId: badge?.id ?? null });
      return ctx.panel('login-streak', { days, tab: 'extras' });
    }

    return ctx.panel('login-streak', { days });
  },
};
