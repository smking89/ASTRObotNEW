import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { activeTheBoothRound, readTheBooth, theBoothProblems, theBoothRoundText } from '../services/the-booth-service.js';
import { listBooths } from '../services/zones/box-booths.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, channelSelect, customId, roleSelect, row, stringSelect } from '../ui/components.js';

import { icon } from '../ui/icons.js';
const colourLabel = (value) => (value ? String(value) : 'default');

/** The Booth settings panel, opened from the Server Events panel. */
export default {
  id: 'the-booth',
  async render({ ctx, params = {} }) {
    const config = await readTheBooth(ctx.guildId);
    const booths = await listBooths({ guildId: ctx.guildId });
    const kits = getGuildSettings(ctx.guildId).misc.kits ?? [];
    const round = activeTheBoothRound(ctx.guildId);
    const problems = theBoothProblems(config);

    if (params.channel) {
      const embed = buildEmbed({
        title: '🎲 The Booth · results channel',
        color: COLORS.brand,
        description: 'Pick the channel for round starts, wins and deaths. Press **Back** to keep the old one.',
      });
      return {
        embeds: [embed],
        components: [
          row(
            channelSelect({
              id: customId('the-booth', 'channel'),
              placeholder: config.channelId ? 'Change the results channel' : 'Pick the results channel',
            }),
          ),
          row(button({ id: customId('the-booth', 'refresh'), label: 'Back', emoji: icon('back') })),
        ],
      };
    }

    const problemsText = problems.length ? `\n⚠️ ${problems.join(' ')}` : '';
    const embed = buildEmbed({
      title: '🎲 The Booth',
      color: config.enabled ? COLORS.brand : COLORS.neutral,
      description:
        (params.notice ? `${params.notice}\n\n` : '') +
        'Players step into a colour booth. Each player rolls once: a loot kit, or death. The roll is random every time.' +
        problemsText,
      fields: [
        {
          name: 'Status',
          value: config.enabled ? '**On**' : '**Off**',
          inline: true,
        },
        { name: 'Round', value: theBoothRoundText(round), inline: true },
        {
          name: `Booths (${config.booths.length})`,
          value:
            config.booths
              .map((name) => {
                const booth = booths.find((entry) => String(entry.name).toLowerCase() === name.toLowerCase());
                return `**${name}** · ${colourLabel(booth?.color)}`;
              })
              .join('\n') || 'None yet. Pick at least 2 booths below.',
        },
        {
          name: `Loot kits (${config.lootKits.length})`,
          value: config.lootKits.join(', ') || 'None yet. Pick kits below.',
        },
        {
          name: 'Rules',
          value: `Players online: **${config.minPlayers}** · Entry fee: **${config.fee ? `${config.fee} coins` : 'free'}** · Role: **${
            config.roleId ? `<@&${config.roleId}>` : 'everyone'
          }** · Kill chance: **${config.killChance}%**`,
        },
        {
          name: 'Schedule',
          value: config.scheduleMinutes
            ? `Every **${config.scheduleMinutes} min**, a **${config.roundMinutes} min** round.`
            : `Manual only. A round lasts **${config.roundMinutes} min**.`,
          inline: true,
        },
        {
          name: 'Results channel',
          value: config.channelId ? `<#${config.channelId}>` : 'Not set',
          inline: true,
        },
        {
          name: 'Console',
          value: `Kill: \`${config.killCommand}\`\nLoot cleanup: \`${config.lootCommand || 'off'}\``,
        },
      ],
      footer: 'Booth colours come from each booth panel',
    });

    const boothChoices = booths.slice(0, 25);
    const kitChoices = kits.slice(0, 25);
    const controls = [];
    if (boothChoices.length > 0) {
      controls.push(
        row(
          stringSelect({
            id: customId('the-booth', 'booths'),
            placeholder: 'Pick the colour booths (at least 2)',
            min: 0,
            max: Math.min(10, boothChoices.length),
            options: boothChoices.map((booth) => ({
              label: `${booth.name} · ${colourLabel(booth.color)}`.slice(0, 100),
              // The value carries its kind so the handler can tell booths from kits.
              value: `the-booth:booth:${booth.name}`.slice(0, 100),
              description: 'Step-in booth for The Booth',
              default: config.booths.some((name) => name.toLowerCase() === String(booth.name).toLowerCase()),
            })),
          }),
        ),
      );
    }
    if (kitChoices.length > 0) {
      controls.push(
        row(
          stringSelect({
            id: customId('the-booth', 'loot'),
            placeholder: 'Pick the loot kits',
            min: 0,
            max: Math.min(10, kitChoices.length),
            options: kitChoices.map((kit) => ({
              label: String(kit.name).slice(0, 100),
              value: `the-booth:kit:${String(kit.name)}`.slice(0, 100),
              description: 'Prize kit from the game',
              default: config.lootKits.some((name) => name.toLowerCase() === String(kit.name).toLowerCase()),
            })),
          }),
        ),
      );
    }

    controls.push(
      row(
        button({
          id: customId('the-booth', 'toggle'),
          label: config.enabled ? 'Turn off' : 'Turn on',
          emoji: icon(config.enabled ? 'pause' : 'play'),
          style: config.enabled ? ButtonStyle.Secondary : ButtonStyle.Success,
        }),
        button({ id: customId('the-booth', 'rules'), label: 'Rules', emoji: icon('gavel') }),
        round
          ? button({ id: customId('the-booth', 'stop'), label: 'Stop round', emoji: icon('stop'), style: ButtonStyle.Danger })
          : button({ id: customId('the-booth', 'start'), label: 'Start now', emoji: icon('game_dice'), style: ButtonStyle.Primary }),
        button({ id: customId('the-booth', 'channelpick'), label: 'Results channel', emoji: icon('announcements') }),
        button({ id: customId('the-booth', 'refresh'), label: 'Refresh', emoji: icon('refresh') }),
      ),
      row(
        roleSelect({
          id: customId('the-booth', 'role'),
          placeholder: config.roleId ? 'Change the role needed to play' : 'Optional: role needed to play',
        }),
      ),
      row(
        button({ id: customId('the-booth', 'console'), label: 'Console commands' }),
        button({
          id: customId('the-booth', 'roleclear'),
          label: 'Clear role',
          emoji: icon('close'),
          disabled: !config.roleId,
        }),
        button({ id: customId('events', 'refresh', 'booth'), label: 'Events panel', emoji: icon('events') }),
        button({ id: customId('nav', 'close'), label: 'Close', emoji: icon('close'), style: ButtonStyle.Danger }),
      ),
    );

    return { embeds: [embed], components: controls };
  },
};
