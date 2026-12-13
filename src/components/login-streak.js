import { TextInputStyle } from 'discord.js';
import { getGuildSettings, saveGuildSettings } from '../db/repositories/guilds.js';
import { listBadges } from '../services/badge-service.js';
import { loginStreakConfig, payStuckLoginStreakGrant, retryLoginStreakGrants } from '../services/login-streak-service.js';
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
      const tab = ctx.args[2] === 'extras' || ctx.args[2] === 'failed' ? ctx.args[2] : 'main';
      return ctx.panel('login-streak', { days, tab });
    }

    if (action === 'stuck') {
      return ctx.panel('login-streak', { days, tab: 'failed', stuck: String(ctx.values?.[0] ?? '') });
    }

    if (action === 'paynow') {
      const userId = String(ctx.args[2] ?? '');
      const stuckDays = Number(ctx.args[3]) || 0;
      const streakStart = String(ctx.args[4] ?? '');
      if (!userId || !stuckDays || !streakStart) throw new ValidationError('Pick a stuck grant first.');
      const result = await payStuckLoginStreakGrant(ctx.client, {
        guildId: ctx.guildId,
        userId,
        milestone: stuckDays,
        streakStart,
      });
      const missing = result?.pending ?? [];
      return ctx.panel('login-streak', {
        days,
        tab: 'failed',
        notice: missing.length
          ? `Pay now left ${missing.join(', ')} unpaid. Check the log, then pay by hand.`
          : 'The grant is paid. The player has the full reward now.',
      });
    }

    if (action === 'retries') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('login-streak', 'retries'),
            title: 'Retry and reminder settings',
            fields: [
              {
                id: 'attempts',
                label: 'Tries before a grant is stuck (1-10)',
                value: String(config.retryAttempts),
                required: true,
                maxLength: 2,
              },
              {
                id: 'every',
                label: 'Minutes between tries (1-60)',
                value: String(config.retryEveryMinutes),
                required: true,
                maxLength: 2,
              },
              {
                id: 'reminders',
                label: 'Remind one day before (yes/no)',
                value: config.remindersEnabled ? 'yes' : 'no',
                required: true,
                maxLength: 3,
              },
            ],
          }),
        );
      }
      const attempts = Math.max(1, Math.min(10, Math.trunc(Number(ctx.option('attempts')) || 5)));
      const every = Math.max(1, Math.min(60, Math.trunc(Number(ctx.option('every')) || 5)));
      const answer = String(ctx.option('reminders') ?? '').trim().toLowerCase();
      const remindersEnabled = !['no', 'n', 'off', 'false'].includes(answer);
      save({ retryAttempts: attempts, retryEveryMinutes: every, remindersEnabled });
      return ctx.panel('login-streak', {
        days,
        notice: `A failed grant now gets ${attempts} tries, ${every} min apart. Reminders are ${remindersEnabled ? 'on' : 'off'}.`,
      });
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
              {
                id: 'reset',
                label: 'Day reset hour, 0-23',
                value: String(config.resetHour ?? 0),
                required: true,
                maxLength: 2,
              },
              {
                id: 'offset',
                label: 'Server offset from UTC in minutes',
                value: String(config.utcOffsetMinutes ?? 0),
                required: true,
                maxLength: 4,
              },
            ],
          }),
        );
      }
      const minutes = Math.max(1, Math.min(1440, Number(ctx.option('minutes')) || 30));
      const resetHour = Math.max(0, Math.min(23, Math.trunc(Number(ctx.option('reset')) || 0)));
      const utcOffsetMinutes = Math.max(-720, Math.min(840, Math.trunc(Number(ctx.option('offset')) || 0)));
      save({ minutesPerDay: minutes, resetHour, utcOffsetMinutes });
      const abs = Math.abs(utcOffsetMinutes);
      const offsetText =
        utcOffsetMinutes === 0
          ? 'UTC'
          : `UTC${utcOffsetMinutes < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
      return ctx.panel('login-streak', {
        days,
        notice: `A day now needs ${minutes} minutes and starts at ${String(resetHour).padStart(2, '0')}:00 ${offsetText}.`,
      });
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
