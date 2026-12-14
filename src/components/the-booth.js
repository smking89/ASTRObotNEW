import { TextInputStyle } from 'discord.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { parseIntStrict } from '../utils/parse.js';
import {
  endTheBoothRound,
  readTheBooth,
  saveTheBooth,
  startTheBoothRound,
} from '../services/the-booth-service.js';
import { customId, modal } from '../ui/components.js';

/** /the-booth panel buttons. Every setting is saved as a pick, not typed. */
export default {
  id: 'the-booth',
  access: 'restricted',
  async execute(ctx) {
    const [action] = ctx.args;

    if (action === 'toggle') {
      const config = await readTheBooth(ctx.guildId);
      await saveTheBooth(ctx.guildId, { enabled: !config.enabled });
      return ctx.panel('the-booth', { notice: config.enabled ? 'The Booth is **off**.' : 'The Booth is **on**.' });
    }

    // Select values look like `the-booth:booth:name`; keep only the name.
    const pickNames = () =>
      (ctx.values ?? []).map((value) => String(value).split(':').slice(2).join(':')).filter(Boolean);

    if (action === 'booths') {
      const picked = pickNames();
      await saveTheBooth(ctx.guildId, { booths: picked });
      return ctx.panel('the-booth', {
        notice: picked.length ? `Booths saved: ${picked.map((name) => `**${name}**`).join(', ')}.` : 'No booths picked. Pick at least 2.',
      });
    }

    if (action === 'loot') {
      const picked = pickNames();
      await saveTheBooth(ctx.guildId, { lootKits: picked });
      return ctx.panel('the-booth', {
        notice: picked.length ? `Loot saved: ${picked.map((name) => `**${name}**`).join(', ')}.` : 'No loot kits picked.',
      });
    }

    if (action === 'role') {
      const roleId = String(ctx.values?.[0] ?? '').trim() || null;
      await saveTheBooth(ctx.guildId, { roleId });
      return ctx.panel('the-booth', { notice: roleId ? `Only <@&${roleId}> may play.` : 'Everyone may play.' });
    }

    if (action === 'roleclear') {
      await saveTheBooth(ctx.guildId, { roleId: null });
      return ctx.panel('the-booth', { notice: 'Role cleared. Everyone may play.' });
    }

    if (action === 'channelpick') return ctx.panel('the-booth', { channel: 1 });

    if (action === 'channel') {
      const channelId = String(ctx.values?.[0] ?? '').trim() || null;
      await saveTheBooth(ctx.guildId, { channelId });
      return ctx.panel('the-booth', { notice: channelId ? `Results go to <#${channelId}>.` : 'Results channel cleared.' });
    }

    if (action === 'rules') {
      const config = await readTheBooth(ctx.guildId);
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('the-booth', 'rules'),
            title: 'The Booth · rules',
            fields: [
              {
                id: 'minplayers',
                label: 'Players online needed to start (1-100)',
                value: String(config.minPlayers),
                required: true,
                maxLength: 3,
              },
              {
                id: 'fee',
                label: 'Discord coins to enter (0 = free)',
                value: String(config.fee),
                required: true,
                maxLength: 9,
              },
              {
                id: 'killchance',
                label: 'Kill chance (0-100)',
                value: String(config.killChance),
                required: true,
                maxLength: 3,
              },
              {
                id: 'schedule',
                label: 'Start every N minutes (0 = manual only)',
                value: String(config.scheduleMinutes),
                required: true,
                maxLength: 5,
              },
              {
                id: 'round',
                label: 'Round length in minutes (1-240)',
                value: String(config.roundMinutes),
                required: true,
                maxLength: 3,
              },
            ],
          }),
        );
      }

      const minPlayers = parseIntStrict(ctx.option('minplayers') ?? '2', { min: 1, max: 100, label: 'players online' });
      const fee = parseIntStrict(ctx.option('fee') ?? '0', { min: 0, max: 1_000_000, label: 'entry fee' });
      const killChance = parseIntStrict(ctx.option('killchance') ?? '50', { min: 0, max: 100, label: 'kill chance' });
      const scheduleMinutes = parseIntStrict(ctx.option('schedule') ?? '0', { min: 0, max: 10_080, label: 'schedule' });
      const roundMinutes = parseIntStrict(ctx.option('round') ?? '10', { min: 1, max: 240, label: 'round length' });
      await saveTheBooth(ctx.guildId, { minPlayers, fee, killChance, scheduleMinutes, roundMinutes });
      return ctx.panel('the-booth', {
        notice: [
          `Players online: **${minPlayers}**.`,
          fee ? `Entry fee **${fee} coins**.` : 'Entry is free.',
          `Kill chance **${killChance}%**.`,
          scheduleMinutes ? `Starts every **${scheduleMinutes} min**.` : 'Manual start only.',
          `Round lasts **${roundMinutes} min**.`,
        ].join(' '),
      });
    }

    if (action === 'console') {
      const config = await readTheBooth(ctx.guildId);
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('the-booth', 'console'),
            title: 'The Booth · console',
            fields: [
              {
                id: 'kill',
                label: 'Kill command ({player} = gamertag)',
                value: config.killCommand,
                required: true,
                maxLength: 200,
                style: TextInputStyle.Paragraph,
              },
              {
                id: 'loot',
                label: 'Loot cleanup command (blank = off)',
                value: config.lootCommand,
                required: false,
                maxLength: 200,
                style: TextInputStyle.Paragraph,
              },
            ],
          }),
        );
      }
      const killCommand = String(ctx.option('kill') ?? '').trim().slice(0, 200);
      if (!killCommand.includes('{player}')) throw new ValidationError('The kill command must include {player}.');
      const lootCommand = String(ctx.option('loot') ?? '').trim().slice(0, 200);
      await saveTheBooth(ctx.guildId, { killCommand, lootCommand });
      return ctx.panel('the-booth', { notice: 'Console commands saved.' });
    }

    if (action === 'start') {
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      const round = await startTheBoothRound({ guildId: ctx.guildId, connection });
      return ctx.panel('the-booth', {
        notice: `Round started: **${round.config.booths.length}** booths, **${round.config.roundMinutes} min**.`,
      });
    }

    if (action === 'stop') {
      const round = endTheBoothRound(ctx.guildId);
      if (!round) return ctx.panel('the-booth', { notice: 'No round was running.' });
      const kills = round.outcomes.filter((entry) => entry.action === 'killed').length;
      const kits = round.outcomes.filter((entry) => entry.action === 'kit').length;
      return ctx.panel('the-booth', {
        notice: `Round stopped: **${round.outcomes.length}** roll(s), ${kits} kit(s), ${kills} kill(s).`,
      });
    }

    return ctx.panel('the-booth');
  },
};
