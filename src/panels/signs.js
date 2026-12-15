import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect } from '../ui/components.js';
import { listEntitySigns, renderSignPreview } from '../services/entity-signs.js';
import { listSigns as listNeonSigns } from '../services/zones/neon-signs.js';
import { truncate } from '../utils/format.js';

function parseSelected(value) {
  const raw = String(value ?? '');
  if (raw.startsWith('entity-')) return { kind: 'entity', name: raw.slice(7) };
  if (raw.startsWith('neon-')) return { kind: 'neon', name: raw.slice(5) };
  const index = raw.indexOf(':');
  if (index < 0) return null;
  const kind = raw.slice(0, index);
  if (kind !== 'entity' && kind !== 'neon') return null;
  return { kind, name: raw.slice(index + 1) };
}

function entityPreview(row) {
  try {
    const preview = renderSignPreview({ text: row.text, spacing: row.spacing });
    return `\`\`\`\n${preview.grid}\n\`\`\`\n${preview.dots} dots · ${preview.spacing} m apart · about ${Math.round(preview.columns * preview.spacing)} × ${Math.round(preview.rows * preview.spacing)} m`;
  } catch {
    return null;
  }
}

/** Signs staff panel: saved entity and neon signs by name, with no id entry. */
export default {
  id: 'signs',
  async render({ ctx, params = {} }) {
    const settings = getGuildSettings(ctx.guildId);
    const allowPlayers = Boolean(settings.entitySigns?.allowPlayers);
    const [entityRows, neonRows] = await Promise.all([
      listEntitySigns({ guildId: ctx.guildId }),
      listNeonSigns({ guildId: ctx.guildId }),
    ]);
    const entries = [
      ...entityRows.map((row) => ({
        kind: 'entity',
        row,
        token: `entity:${row.name}`,
        dashToken: `entity-${row.name}`,
        description: `entity "${row.text}" · ${row.ids?.length ?? 0} dots`,
      })),
      ...neonRows.map((row) => ({
        kind: 'neon',
        row,
        token: `neon:${row.name}`,
        dashToken: `neon-${row.name}`,
        description: `neon "${row.text}${row.text2 ? ` / ${row.text2}` : ''}" · ${row.zoneNames?.length ?? 0} zones`,
      })),
    ].sort((left, right) => left.row.name.localeCompare(right.row.name));

    const chosen = parseSelected(params.selected);
    const selected =
      entries.find((entry) => entry.token === params.selected || entry.dashToken === params.selected || (chosen && entry.kind === chosen.kind && entry.row.name.toLowerCase() === chosen.name.toLowerCase())) ??
      entries[0] ??
      null;

    const selectedToken = selected ? selected.dashToken : 'none';
    const selectedDash = selected ? selected.dashToken : '';
    const confirming = Boolean(selected && params.confirm && params.confirm === params.selected && params.confirm === selectedDash);

    const detail = selected
      ? selected.kind === 'entity'
        ? [
            `**${selected.row.name}** · entity sign · "${selected.row.text}"`,
            `${selected.row.ids?.length ?? 0} dots · ${selected.row.spacing} m apart · position (${Math.round(selected.row.x)}, ${Math.round(selected.row.y)}, ${Math.round(selected.row.z)})`,
            `${selected.row.protect ? `Protected by Box zone \`${selected.row.protect.name}\`` : 'No Box zone'} · ${selected.row.ownerDiscordId ? `owner <@${selected.row.ownerDiscordId}>` : 'staff sign'}`,
            entityPreview(selected.row),
          ]
            .filter(Boolean)
            .join('\n')
        : [
            `**${selected.row.name}** · neon sign · "${selected.row.text}${selected.row.text2 ? ` / ${selected.row.text2}` : ''}"`,
            `${selected.row.zoneNames?.length ?? 0} dot zones · colours ${(selected.row.colors ?? []).join(' ') || 'none'}`,
            `Position (${Math.round(selected.row.anchor?.x ?? 0)}, ${Math.round(selected.row.anchor?.y ?? 0)}, ${Math.round(selected.row.anchor?.z ?? 0)}) · ${selected.row.ownerDiscordId ? `owner <@${selected.row.ownerDiscordId}>` : 'staff sign'}`,
          ].join('\n')
      : null;

    const embed = buildEmbed({
      title: selected ? `Signs · ${truncate(selected.row.name, 80)}` : 'Signs',
      color: COLORS.brand,
      description: truncate(
        [
          params.notice ?? null,
          `Saved signs: ${entries.length} (${entityRows.length} entity, ${neonRows.length} neon). Player signs are ${allowPlayers ? 'on' : 'off'}.`,
          detail,
          entries.length === 0 ? 'No saved signs yet. Press **New entity sign** or **New neon sign** to build one where you stand.' : null,
          confirming ? `Press **Confirm remove** to remove **${selected.row.name}** and its dots from the world.` : null,
        ]
          .filter(Boolean)
          .join('\n'),
        3900,
      ),
      footer: 'AstroBot · signs · /sign panel:true',
    });

    const controls = [];
    if (entries.length > 0) {
      controls.push(
        row(
          stringSelect({
            id: customId('signs', 'select'),
            placeholder: 'Select a saved sign by name',
            options: entries.slice(0, 25).map((entry) => ({
              label: truncate(entry.row.name, 100),
              value: entry.token,
              description: truncate(entry.description, 100),
              default: entry.token === selected?.token,
            })),
          }),
        ),
      );
    }

    const actionButtons = [
      button({ id: customId('signs', 'new-entity'), label: 'New entity sign', style: ButtonStyle.Success }),
      button({ id: customId('signs', 'new-neon'), label: 'New neon sign', style: ButtonStyle.Primary }),
      button({ id: customId('signs', 'rebuild', selectedToken), label: 'Rebuild', disabled: !selected }),
      button({
        id: customId('signs', confirming ? 'remove-confirm' : 'remove', selectedToken),
        label: confirming ? 'Confirm remove' : 'Remove',
        style: ButtonStyle.Danger,
        disabled: !selected,
      }),
    ];
    if (confirming) {
      actionButtons.push(button({ id: customId('signs', 'cancel', selectedToken), label: 'Cancel' }));
    }
    controls.push(row(...actionButtons));

    controls.push(
      navRow({
        backPanel: 'staff-hub',
        refreshArgs: ['signs'],
        extra: [
          button({
            id: customId('signs', 'toggle-players', selectedToken),
            label: `Player signs: ${allowPlayers ? 'on' : 'off'}`,
            style: allowPlayers ? ButtonStyle.Success : ButtonStyle.Secondary,
          }),
        ],
      }),
    );

    return { embeds: [embed], components: controls };
  },
};
