import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, row, stringSelect } from '../ui/components.js';
import { runtime } from '../core/runtime.js';
import { truncate } from '../utils/format.js';
import { zoneHudPreviewAttachment } from '../services/zone-hud-preview.js';
import {
  ZONE_HUD_COLOR_FIELDS,
  ZONE_HUD_MESSAGE_MAX,
  ZONE_HUD_NOTE_ALIGN,
  ZONE_HUD_NOTE_SIZE,
  ZONE_HUD_PALETTE,
  decodeZoneName,
  encodeZoneName,
  getZoneHudTemplateById,
  listZoneHudAssignments,
  listZoneHudTemplates,
  syncZoneHudAssignments,
  zoneHudMessageCheck,
} from '../services/zone-hud-service.js';

const ZONE_PAGE_SIZE = 25;

function statusLabel(assignment) {
  if (!assignment) return 'Not assigned';
  if (assignment.status === 'active') return 'Active';
  if (assignment.status === 'invalid') return 'Invalid (zone missing)';
  if (assignment.status === 'stale') return 'Needs reapply';
  if (assignment.status === 'error') return 'Error';
  return 'Pending';
}

function tableText(assignments) {
  if (assignments.length === 0) return 'No HUD assignments yet. Open **Zones & Assign** to pick a real Custom Zone.';
  const header = 'Zone | Assigned HUD | Status | Actions';
  const rows = assignments.map(
    (entry) => `${entry.zone_name} | ${entry.template_name ?? `#${entry.template_id}`} | ${statusLabel(entry)} | Edit / Remove`,
  );
  return truncate([header, ...rows].join('\n'), 1020);
}

function templateSummary(template) {
  if (!template) return 'No HUD design selected.';
  return [
    `**Header:** ${template.header_enabled ? template.header_text || '(empty)' : 'Off'} · ${template.header_text_color}${template.header_bg_enabled ? ` · highlight ${template.header_bg_color}` : ''} · ${template.header_bold ? 'bold' : 'normal'} · size ${template.header_font_size}%`,
    `**Badge:** ${template.badge_enabled ? template.badge_text || '(empty)' : 'Off'} · ${template.badge_text_color} on ${template.badge_bg_color} · ${template.badge_bold ? 'bold' : 'normal'}`,
    `**Description:** ${template.description || '(none)'} · ${template.description_text_color} · ${template.description_bold ? 'bold' : 'normal'} · size ${template.description_font_size}%`,
    `**Sections:** ${template.sections.length} · **Label colour:** ${template.label_color} · **Accent:** ${template.accent_enabled ? `On ${template.accent_color}` : 'Off'} · **Zone chat:** ${template.show_chat_message ? 'On' : 'Off'}`,
  ].join('\n');
}

function colourSummary(template, field) {
  return Object.entries(ZONE_HUD_COLOR_FIELDS)
    .map(([key, info]) => `${key === field ? '> ' : ''}**${info.label}:** ${template[info.column]}`)
    .join('\n');
}

/** Custom Zone HUDs: designs, color editor, live preview and zone assignments. */
export default {
  id: 'zonehud',
  async render({ ctx, params = {} }) {
    const templates = listZoneHudTemplates(ctx.guildId);
    const selected = templates.find((entry) => String(entry.id) === String(params.templateId)) ?? templates[0] ?? null;
    const requestedView = String(params.view ?? 'editor');
    const view = ['editor', 'assign', 'colors'].includes(requestedView) ? requestedView : 'editor';
    const notice = params.notice ? String(params.notice) : null;
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;

    let live = null;
    if (connection?.connected) {
      try {
        live = await syncZoneHudAssignments({ guildId: ctx.guildId, connection });
      } catch (error) {
        live = {
          synced: false,
          assignments: listZoneHudAssignments(ctx.guildId),
          zones: null,
          note: `Could not check live zones: ${error.message}`,
        };
      }
    } else {
      live = {
        synced: false,
        assignments: listZoneHudAssignments(ctx.guildId),
        zones: null,
        note: 'Rust server is not connected. Showing saved assignments and the last saved status.',
      };
    }
    const assignments = live.assignments ?? listZoneHudAssignments(ctx.guildId);
    const zones = Array.isArray(live.zones) ? live.zones : [];
    const check = selected ? zoneHudMessageCheck(selected) : null;
    const preview = selected ? zoneHudPreviewAttachment(selected) : null;

    if (view === 'assign' && selected) {
      const pages = Math.max(1, Math.ceil(zones.length / ZONE_PAGE_SIZE));
      const page = Math.min(pages, Math.max(1, Number(params.zonePage) || 1));
      const pageZones = zones.slice((page - 1) * ZONE_PAGE_SIZE, page * ZONE_PAGE_SIZE);
      const selectedZone = decodeZoneName(params.selectedZone ?? '');
      const zoneAssignment = selectedZone
        ? assignments.find((entry) => entry.zone_name.toLowerCase() === selectedZone.toLowerCase()) ?? null
        : null;
      const sameHud = Boolean(zoneAssignment && Number(zoneAssignment.template_id) === Number(selected.id));
      const pageInfo = zones.length > ZONE_PAGE_SIZE ? `\nPage ${page}/${pages} shows all live zones from the server.` : '';

      const fields = [
        {
          name: `Selected HUD: ${truncate(selected.name, 80)}`,
          value: truncate(`${templateSummary(selected)}\nNative message: ${check.length}/${ZONE_HUD_MESSAGE_MAX} characters${check.valid ? '' : ` · **Too long or invalid:** ${check.error}`}`, 1024),
        },
        {
          name: `Live Custom Zones (${zones.length})`,
          value: truncate(
            zones.length > 0
              ? `${selectedZone ? `**Selected zone:** ${selectedZone}\n` : 'Pick a zone from the dropdown. Real names come from `zones.listcustomzones`.\n'}${(live.zones ?? []).slice(0, 12).join(', ')}${zones.length > 12 ? ' …' : ''}${pageInfo}`
              : 'No Custom Zones found on the server. Create one in game first, then refresh. The HUD builder never creates or deletes zones.',
            1024,
          ),
        },
        {
          name: `Zone assignments (${assignments.length})`,
          value: tableText(assignments),
        },
      ];
      if (selectedZone) {
        fields.push({
          name: `Selected zone: ${truncate(selectedZone, 60)}`,
          value: zoneAssignment
            ? truncate(
                `**HUD:** ${zoneAssignment.template_name ?? `#${zoneAssignment.template_id}`}\n**Status:** ${statusLabel(zoneAssignment)}\n**Last applied:** ${zoneAssignment.last_applied_at ? `<t:${Math.floor(Number(zoneAssignment.last_applied_at) / 1000)}:R>` : 'never'}\n**Last synced:** ${zoneAssignment.last_synced_at ? `<t:${Math.floor(Number(zoneAssignment.last_synced_at) / 1000)}:R>` : 'never'}${zoneAssignment.last_error ? `\n**Message:** ${zoneAssignment.last_error}` : ''}`,
                1024,
              )
            : 'No HUD assigned to this zone yet. Press **Assign HUD** to save and apply it.',
        });
      }

      const embed = buildEmbed({
        title: '🎨 Custom Zone HUDs · Assign',
        color: COLORS.brand,
        description: truncate(
          [
            notice,
            live.note,
            'Pick a HUD design and a real Custom Zone from the live server. Applying edits only `showchatmessage` and `entermessage` on the existing zone. It never creates or deletes a zone.',
            `Dashboard preview is an approximation. ${ZONE_HUD_NOTE_SIZE} ${ZONE_HUD_NOTE_ALIGN}`,
          ]
            .filter(Boolean)
            .join('\n'),
          4096,
        ),
        fields,
        image: preview?.url ?? null,
        footer: 'AstroBot · Custom Zone HUDs · live zone list',
      });

      const controls = [];
      controls.push(
        row(
          stringSelect({
            id: customId('zonehud', 'assignselect'),
            placeholder: 'Select HUD design to assign',
            options: templates.slice(0, 25).map((entry) => ({
              label: entry.name,
              value: String(entry.id),
              description: `${zoneHudMessageCheck(entry).length}/${ZONE_HUD_MESSAGE_MAX} chars · ${entry.badge_enabled ? 'badge on' : 'no badge'}`,
              default: entry.id === selected.id,
            })),
          }),
        ),
      );
      if (pageZones.length > 0) {
        controls.push(
          row(
            stringSelect({
              id: customId('zonehud', 'zone', selected.id, page),
              placeholder: 'Select an existing Custom Zone from the server',
              options: pageZones.map((zoneName) => {
                const encoded = encodeZoneName(zoneName);
                const assigned = assignments.find((entry) => entry.zone_name.toLowerCase() === zoneName.toLowerCase());
                return {
                  label: zoneName,
                  value: encoded,
                  description: assigned ? `${assigned.template_name ?? 'HUD'} · ${statusLabel(assigned)}` : 'No HUD assigned',
                  default: selectedZone.toLowerCase() === zoneName.toLowerCase(),
                };
              }),
            }),
          ),
          row(
            button({
              id: customId('zonehud', 'zonepage', selected.id, page - 1, params.selectedZone ?? 'none'),
              label: 'Previous zones',
              emoji: '◀️',
              disabled: page <= 1,
            }),
            button({
              id: customId('nav', 'page', 'zonehud'),
              label: `Page ${page}/${pages}`,
              disabled: true,
            }),
            button({
              id: customId('zonehud', 'zonepage', selected.id, page + 1, params.selectedZone ?? 'none'),
              label: 'Next zones',
              emoji: '▶️',
              disabled: page >= pages,
            }),
          ),
        );
      }
      const assignLabel = !selectedZone
        ? 'Pick a zone first'
        : zoneAssignment
          ? sameHud
            ? 'Reapply HUD'
            : 'Replace HUD'
          : 'Assign HUD';
      controls.push(
        row(
          button({
            id: selectedZone
              ? customId('zonehud', 'assign', selected.id, params.selectedZone)
              : customId('zonehud', 'noop'),
            label: assignLabel,
            emoji: '✅',
            style: ButtonStyle.Success,
            disabled: !selectedZone || !check?.valid,
          }),
          button({
            id: selectedZone
              ? customId('zonehud', 'remove', selected.id, params.selectedZone)
              : customId('zonehud', 'noop'),
            label: 'Remove assignment',
            emoji: '🗑️',
            style: ButtonStyle.Danger,
            disabled: !selectedZone || !zoneAssignment,
          }),
          button({
            id: customId('zonehud', 'refreshassign', selected.id, page, params.selectedZone ?? 'none'),
            label: 'Refresh',
            emoji: '🔄',
          }),
          button({
            id: customId('zonehud', 'back', selected.id),
            label: 'Back to editor',
            emoji: '↩️',
          }),
          button({ id: customId('nav', 'close'), label: 'Close', emoji: '✖️', style: ButtonStyle.Danger }),
        ),
      );

      return {
        embeds: [embed],
        components: controls,
        files: preview ? [preview.file] : [],
      };
    }

    if (view === 'colors' && selected) {
      const field = Object.hasOwn(ZONE_HUD_COLOR_FIELDS, String(params.colorField ?? ''))
        ? String(params.colorField)
        : 'header_text';
      const fieldInfo = ZONE_HUD_COLOR_FIELDS[field];
      const currentColor = selected[fieldInfo.column];
      const embed = buildEmbed({
        title: `🎨 Custom Zone HUDs · Colours · ${truncate(selected.name, 60)}`,
        color: COLORS.brand,
        description: truncate(
          [
            notice,
            `Pick an element, then use the visual color picker or **Custom HEX**. Current target: **${fieldInfo.label}** (${currentColor}).`,
            ZONE_HUD_NOTE_SIZE,
          ]
            .filter(Boolean)
            .join('\n'),
          4096,
        ),
        fields: [
          { name: 'Colour settings', value: colourSummary(selected, field), inline: false },
          {
            name: `Native message (${check.length}/${ZONE_HUD_MESSAGE_MAX})`,
            value: truncate(check.message ? `\`\`\`\n${check.message.replaceAll('`', "'")}\n\`\`\`` : '(empty)', 1024),
          },
        ],
        image: preview?.url ?? null,
        footer: 'AstroBot · Custom Zone HUDs · colours',
      });

      const controls = [
        row(
          stringSelect({
            id: customId('zonehud', 'colorfield', selected.id),
            placeholder: 'Choose the HUD element to colour',
            options: Object.entries(ZONE_HUD_COLOR_FIELDS).map(([key, info]) => ({
              label: info.label,
              value: key,
              description: selected[info.column],
              default: key === field,
            })),
          }),
        ),
        row(
          stringSelect({
            id: customId('zonehud', 'colorpick', selected.id, field),
            placeholder: `Pick a colour for ${fieldInfo.label}`,
            options: ZONE_HUD_PALETTE.map((entry) => ({
              label: entry.name,
              value: entry.hex,
              description: entry.hex,
              emoji: entry.emoji,
              default: entry.hex === currentColor,
            })),
          }),
        ),
        row(
          button({
            id: customId('zonehud', 'customhex', selected.id, field),
            label: 'Custom HEX',
            emoji: '🎨',
            style: ButtonStyle.Primary,
          }),
          button({
            id: customId('zonehud', 'accent', selected.id),
            label: `Accent separators: ${selected.accent_enabled ? 'On' : 'Off'}`,
            emoji: selected.accent_enabled ? '✅' : '⬜',
          }),
          button({
            id: customId('zonehud', 'back', selected.id),
            label: 'Back to editor',
            emoji: '↩️',
          }),
          button({ id: customId('nav', 'close'), label: 'Close', emoji: '✖️', style: ButtonStyle.Danger }),
        ),
      ];
      return { embeds: [embed], components: controls, files: preview ? [preview.file] : [] };
    }

    // Default editor view.
    const fields = [];
    fields.push({
      name: `HUD designs (${templates.length})`,
      value: truncate(
        templates.length > 0
          ? templates
              .map((entry) => {
                const entryCheck = zoneHudMessageCheck(entry);
                const marker = entry.id === selected?.id ? '> ' : '';
                return `${marker}**${entry.name}** · ${entryCheck.valid ? `ready ${entryCheck.length}/${ZONE_HUD_MESSAGE_MAX}` : `over limit ${entryCheck.length}/${ZONE_HUD_MESSAGE_MAX}`}`;
              })
              .join('\n')
          : 'No HUD designs yet. Press **New** to create one.',
        1024,
      ),
    });
    if (selected) {
      fields.push({ name: `Selected HUD: ${truncate(selected.name, 80)}`, value: truncate(templateSummary(selected), 1024) });
      fields.push({
        name: `Native message (${check.length}/${ZONE_HUD_MESSAGE_MAX})`,
        value: truncate(
          [
            check.message ? `\`\`\`\n${check.message.replaceAll('`', "'")}\n\`\`\`` : '(empty)',
            check.valid ? 'Ready to apply.' : `**Cannot apply yet:** ${check.error}`,
          ].join('\n'),
          1024,
        ),
      });
    }
    fields.push({ name: `Zone assignments (${assignments.length})`, value: tableText(assignments) });

    const embed = buildEmbed({
      title: selected ? `🎨 Custom Zone HUDs · ${truncate(selected.name, 70)}` : '🎨 Custom Zone HUDs',
      color: COLORS.brand,
      description: truncate(
        [
          notice,
          live.note,
          'Create, edit, duplicate, preview, assign and remove native Custom Zone HUD messages. Pick a real zone from the live server in **Zones & Assign**.',
          'The image is a dashboard approximation, not an exact capture of the in-game notification.',
          `${ZONE_HUD_NOTE_SIZE} ${ZONE_HUD_NOTE_ALIGN}`,
        ]
          .filter(Boolean)
          .join('\n'),
        4096,
      ),
      fields,
      image: preview?.url ?? null,
      footer: 'AstroBot · Custom Zone HUDs · /zonehud',
    });

    const controls = [];
    if (templates.length > 0 && selected) {
      controls.push(
        row(
          stringSelect({
            id: customId('zonehud', 'select'),
            placeholder: 'Select a HUD design to edit',
            options: templates.slice(0, 25).map((entry) => ({
              label: entry.name,
              value: String(entry.id),
              description: `${zoneHudMessageCheck(entry).length}/${ZONE_HUD_MESSAGE_MAX} chars · ${entry.sections.length} section(s)`,
              default: entry.id === selected.id,
            })),
          }),
        ),
        row(
          button({ id: customId('zonehud', 'edit-header', selected.id), label: 'Header', emoji: '📝' }),
          button({ id: customId('zonehud', 'edit-badge', selected.id), label: 'Badge', emoji: '🏷️' }),
          button({ id: customId('zonehud', 'edit-body', selected.id), label: 'Body', emoji: '📝' }),
          button({
            id: customId('zonehud', 'colours', selected.id),
            label: 'Colours',
            emoji: '🎨',
            style: ButtonStyle.Primary,
          }),
        ),
        row(
          button({ id: customId('zonehud', 'new'), label: 'New', emoji: '➕', style: ButtonStyle.Success }),
          button({ id: customId('zonehud', 'duplicate', selected.id), label: 'Duplicate', emoji: '📋' }),
          button({ id: customId('zonehud', 'preview', selected.id), label: 'Preview', emoji: '👁️' }),
          button({
            id: customId('zonehud', 'delete', selected.id),
            label: 'Delete',
            emoji: '🗑️',
            style: ButtonStyle.Danger,
            disabled: assignments.some((entry) => Number(entry.template_id) === Number(selected.id)),
          }),
        ),
        row(
          button({
            id: customId('zonehud', 'assignview', selected.id),
            label: 'Zones & Assign',
            emoji: '🗺️',
            style: ButtonStyle.Primary,
          }),
          button({ id: customId('zonehud', 'refresh', selected.id), label: 'Refresh', emoji: '🔄' }),
          button({ id: customId('zonehud', 'adminhub'), label: 'Admin Panel', emoji: '🛡️' }),
          button({ id: customId('nav', 'close'), label: 'Close', emoji: '✖️', style: ButtonStyle.Danger }),
        ),
      );
    } else {
      controls.push(
        row(button({ id: customId('zonehud', 'new'), label: 'New HUD design', emoji: '➕', style: ButtonStyle.Success })),
        row(
          button({ id: customId('zonehud', 'refresh'), label: 'Refresh', emoji: '🔄' }),
          button({ id: customId('zonehud', 'adminhub'), label: 'Admin Panel', emoji: '🛡️' }),
          button({ id: customId('nav', 'close'), label: 'Close', emoji: '✖️', style: ButtonStyle.Danger }),
        ),
      );
    }

    return { embeds: [embed], components: controls, files: preview ? [preview.file] : [] };
  },
};
