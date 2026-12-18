import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect } from '../ui/components.js';
import { listQrBroadcasts, qrBroadcastLayout, qrBroadcastSummary } from '../services/qr-broadcast-service.js';
import { truncate } from '../utils/format.js';

import { icon } from '../ui/icons.js';
function previewBlock(layout) {
  const lines = (layout?.compactPreview ?? layout?.lines ?? []).join('\n').replaceAll('`', "'");
  return `\`\`\`\n${truncate(lines, 1200)}\n\`\`\``;
}

function presetLine(row) {
  const mode = row.hud_mode === 'zone' ? 'Zone Banner' : 'Top-Right QR';
  const state = row.enabled ? 'active' : 'paused';
  return `**${row.name}** · ${mode} · ${state} · every ${row.interval_minutes} min`;
}

/** QR Broadcast panel: create, test, pause and delete presets by name. */
export default {
  id: 'qrbroadcast',
  async render({ ctx, params = {} }) {
    const rows = listQrBroadcasts(ctx.guildId);
    const selected = rows.find((entry) => String(entry.id) === String(params.selected)) ?? rows[0] ?? null;
    const layout = selected ? qrBroadcastLayout(selected) : null;
    const nextLine = selected
      ? selected.enabled && selected.next_run_at
        ? `Next send: <t:${Math.floor(Number(selected.next_run_at) / 1000)}:R>`
        : selected.enabled
          ? 'Next send: not scheduled yet'
          : 'Paused. The timer will not send it.'
      : null;

    const embed = buildEmbed({
      title: selected ? `QR Broadcast · ${truncate(selected.name, 80)}` : 'QR Broadcasts',
      color: selected?.enabled ? COLORS.success : COLORS.brand,
      description: truncate(
        [
          params.notice ?? null,
          rows.length === 0
            ? 'No presets yet. Press **New preset** to add one.'
            : 'Pick a preset by name below. The timer sends each enabled preset in game.',
          selected ? `${qrBroadcastSummary(selected)}\n${nextLine}` : null,
          layout ? previewBlock(layout) : null,
        ]
          .filter(Boolean)
          .join('\n'),
        3900,
      ),
      fields: rows.length > 0 ? [{ name: `Saved presets (${rows.length})`, value: truncate(rows.slice(0, 10).map(presetLine).join('\n'), 1024) }] : [],
      footer: 'AstroBot · QR broadcasts · /qrbroadcast panel',
    });

    const controls = [];
    if (rows.length > 0) {
      controls.push(
        row(
          stringSelect({
            id: customId('qrbroadcast', 'select'),
            placeholder: 'Select a preset by name',
            options: rows.slice(0, 25).map((entry) => ({
              label: truncate(entry.name, 100),
              value: String(entry.id),
              description: `${entry.hud_mode === 'zone' ? 'Zone Banner' : 'Top-Right QR'} · ${entry.enabled ? 'active' : 'paused'} · every ${entry.interval_minutes} min`,
              default: entry.id === selected?.id,
            })),
          }),
        ),
      );
    }

    const targetId = selected ? String(selected.id) : 'none';
    controls.push(
      row(
        button({
          id: customId('qrbroadcast', 'new'),
          label: 'New preset',
          emoji: icon('plus'),
          style: ButtonStyle.Success,
        }),
        button({
          id: customId('qrbroadcast', 'preview', targetId),
          label: 'Preview',
          emoji: icon('preview'),
          disabled: !selected,
        }),
        button({
          id: customId('qrbroadcast', 'test', targetId),
          label: 'Test now',
          emoji: icon('mail'),
          disabled: !selected,
        }),
        button({
          id: customId('qrbroadcast', 'toggle', targetId),
          label: selected?.enabled ? 'Pause' : 'Resume',
          emoji: selected?.enabled ? null : icon('play'),
          disabled: !selected,
        }),
        button({
          id: customId('qrbroadcast', 'remove', targetId),
          label: 'Delete',
          emoji: icon('trash'),
          style: ButtonStyle.Danger,
          disabled: !selected,
        }),
      ),
    );
    controls.push(navRow({ backPanel: 'admin-hub', refreshArgs: ['qrbroadcast'] }));

    return { embeds: [embed], components: controls };
  },
};
