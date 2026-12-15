import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, row, stringSelect } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { listNodeZones } from '../services/node-spawner-service.js';
import { nodeTypeSelect } from '../components/nodezone.js';
import { truncate } from '../utils/format.js';

const nextSize = (size) => (size === 'SMALL' ? 'MEDIUM' : size === 'MEDIUM' ? 'LARGE' : 'SMALL');

/** Staff panel: manage node spawner zones inside /config. */
export default {
  id: 'node-spawners',
  async render({ ctx, params = {} }) {
    const zones = listNodeZones(ctx.guildId);
    const selected = zones.find((zone) => zone.id === String(params.zoneId ?? '')) ?? zones[0] ?? null;
    const fields = [
      {
        name: `Node zones (${zones.length})`,
        value: truncate(
          zones.length > 0
            ? zones
                .map(
                  (zone) =>
                    `${zone.id === selected?.id ? '> ' : ''}**${zone.name}** · ${zone.shape} / ${zone.size} · ${zone.enabled ? 'On' : 'Off'} · every ${zone.intervalMinutes} min · ${zone.allowedNodeTypes.join(', ') || 'types not set'}`,
                )
                .join('\n')
            : 'No node spawner zones yet. Create one with `/zone add`.',
          1024,
        ),
      },
    ];

    if (selected) {
      const nextAt = Math.floor(Number(selected.next_spawn_at ?? 0) / 1000);
      fields.push({
        name: `Selected: ${selected.name}`,
        value: `Shape: **${selected.shape}** · Size: **${selected.size}** · Status: **${selected.enabled ? 'On' : 'Off'}**\nInterval: **${selected.intervalMinutes} min** · Node types: **${selected.allowedNodeTypes.join(', ') || 'not set'}**\nAnchor: (${Math.round(selected.anchor.x)}, ${Math.round(selected.anchor.y)}, ${Math.round(selected.anchor.z)}) · Next spawn: ${nextAt > 0 ? `<t:${nextAt}:R>` : 'not scheduled'}`,
      });
    }

    const embed = buildEmbed({
      title: `${icon('item')} Node Spawners`,
      description:
        params.notice ??
        'Create zones with `/zone add`, test them with `/spawn`, and manage them here. Changes save at once. The scheduler runs every 60 seconds through the 200ms RCON queue.',
      color: COLORS.brand,
      fields,
      footer: 'Node Spawners · stone-ore, metal-ore and sulfur-ore only',
    });

    const controls = [];
    if (selected) {
      controls.push(
        row(
          stringSelect({
            id: customId('nodezones', 'select-zone'),
            placeholder: 'Choose a node zone to manage',
            options: zones.slice(0, 25).map((zone) => ({
              label: zone.name,
              value: zone.id,
              description: `${zone.shape} / ${zone.size} · ${zone.enabled ? 'On' : 'Off'} · every ${zone.intervalMinutes} min`,
              emoji: icon('item'),
              default: zone.id === selected.id,
            })),
          }),
        ),
        row(nodeTypeSelect(customId('nodezones', 'types', selected.id), selected.allowedNodeTypes, 'Change allowed node types (1 to 3)')),
        row(
          button({
            id: customId('nodezones', 'toggle', selected.id),
            label: selected.enabled ? 'Turn Zone Off' : 'Turn Zone On',
            emoji: selected.enabled ? icon('close') : icon('check'),
            style: selected.enabled ? ButtonStyle.Danger : ButtonStyle.Success,
          }),
          button({
            id: customId('nodezones', 'cyclesize', selected.id),
            label: `Size: ${selected.size} to ${nextSize(selected.size)}`,
            emoji: icon('templates'),
          }),
          button({
            id: customId('nodezones', 'interval', selected.id),
            label: `Interval: ${selected.intervalMinutes} min`,
            emoji: icon('clock'),
          }),
        ),
      );
    }

    controls.push(
      row(
        button({ id: customId('nav', 'back', 'config'), label: 'Back', emoji: icon('back') }),
        button({
          id: selected ? customId('nodezones', 'refresh', selected.id) : customId('nav', 'refresh', 'config', 'node-spawners'),
          label: 'Refresh',
          emoji: icon('refresh'),
        }),
        button({ id: customId('nav', 'close'), label: 'Close', emoji: icon('close'), style: ButtonStyle.Danger }),
      ),
    );

    return { embeds: [embed], components: controls };
  },
};
