import { ButtonStyle } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row } from '../ui/components.js';
import { GAME_PRESETS, SERVER_PRESETS, presetPreview, quickConfigSummary } from '../services/quick-config-service.js';
import { truncate } from '../utils/format.js';

import { icon } from '../ui/icons.js';
/** One screen for the presets a new owner needs first. */
export default {
  id: 'quick-config',
  async render({ ctx, params }) {
    const settings = getGuildSettings(ctx.guildId);
    const summary = quickConfigSummary(settings);

    // Confirmation screen: show every value that will change before writing.
    if (params.preview) {
      const preview = presetPreview({ settings, preset: params.preview });
      const rows = preview.changed.slice(0, 20).map((entry) => `${entry.path}: ${entry.from ?? '—'} → ${entry.to}`);
      const embed = buildEmbed({
        title: `⚡ Apply ${preview.label}?`,
        color: COLORS.warning,
        description: preview.description,
        fields: [
          { name: 'Changes', value: `${preview.changed.length} of ${preview.total} settings` },
          { name: 'Values', value: truncate(rows.join('\n') || 'Nothing would change.', 1024) },
          { name: 'Not touched', value: 'Feature switches (casino, shop, streak, bounties, LFG) keep their current state.' },
        ],
        footer: 'Press Apply to write these settings',
      });

      return {
        embeds: [embed],
        components: [
          row(
            button({
              id: customId('quickset', 'apply', params.preview, params.kind ?? 'server'),
              label: 'Apply',
              emoji: icon('check'),
              style: ButtonStyle.Success,
            }),
            button({ id: customId('quickset', 'cancel'), label: 'Cancel', emoji: icon('close'), style: ButtonStyle.Secondary }),
          ),
          navRow({ backPanel: 'config', refreshArgs: ['quick-config'] }),
        ],
      };
    }

    const embed = buildEmbed({
      title: '⚡ Quick configure',
      color: COLORS.brand,
      description:
        params.notice ??
        'Pick a preset, check the values, then press Apply. Presets change numbers only: game odds and feature switches keep their state. Fine-tune anything in `/config`, `/game-setup` or `/shop-panel`.',
      fields: [
        { name: 'Wager range', value: summary.wagers, inline: true },
        { name: 'Jackpot', value: summary.jackpot, inline: true },
        { name: 'Death penalty', value: summary.deathPenalty, inline: true },
        { name: 'Transfer fee', value: summary.transferFee, inline: true },
        {
          name: 'Features',
          value: summary.flags.map(([label, on]) => `${on ? '🟢' : '🔴'} ${label}`).join(' · '),
        },
        {
          name: 'Server presets',
          value: Object.values(SERVER_PRESETS)
            .map((entry) => `**${entry.label}** — ${entry.description}`)
            .join('\n'),
        },
        {
          name: 'Game presets',
          value: Object.values(GAME_PRESETS)
            .map((entry) => `**${entry.label}** — ${entry.description}`)
            .join('\n'),
        },
      ],
      footer: 'Presets never change game odds · every change is audited',
    });

    const controls = [
      row(
        ...Object.entries(SERVER_PRESETS).map(([key, entry]) =>
          button({
            id: customId('quickset', 'server', key),
            label: entry.label,
            emoji: icon('hub'),
            style: key === 'balanced' ? ButtonStyle.Primary : ButtonStyle.Secondary,
          }),
        ),
      ),
      row(
        ...Object.entries(GAME_PRESETS).map(([key, entry]) =>
          button({
            id: customId('quickset', 'games', key),
            label: `Games: ${entry.label}`,
            emoji: icon('games'),
            style: ButtonStyle.Secondary,
          }),
        ),
      ),
      navRow({ backPanel: 'config', refreshArgs: ['quick-config'] }),
    ];

    return { embeds: [embed], components: controls };
  },
};
