import { MessageFlags, TextInputStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, modal, row } from '../ui/components.js';
import { truncate } from '../utils/format.js';
import { zoneHudPreviewAttachment } from '../services/zone-hud-preview.js';
import {
  ZONE_HUD_COLOR_FIELDS,
  ZONE_HUD_MESSAGE_MAX,
  ZONE_HUD_NOTE_SIZE,
  applyZoneHudAssignment,
  createZoneHudTemplate,
  decodeZoneName,
  deleteZoneHudTemplate,
  duplicateZoneHudTemplate,
  formatSectionsText,
  getZoneHudTemplateById,
  removeZoneHudAssignment,
  resolveZoneHudServerId,
  updateZoneHudTemplate,
  zoneHudColorColumn,
  zoneHudConnectionFor,
  zoneHudMessageCheck,
  zoneHudServerIdFromToken,
  zoneHudServerToken,
} from '../services/zone-hud-service.js';

import { icon } from '../ui/icons.js';
const onOff = (value) => [
  { label: 'On', value: '1' },
  { label: 'Off', value: '0' },
].map((option) => ({ ...option, description: option.value === String(value ? '1' : '0') ? 'Current' : undefined }));

function onOffDefault(value) {
  return value ? '1' : '0';
}

function selectedTemplate(ctx, id, serverId = '') {
  if (!id || id === 'none') throw new ValidationError('Pick a HUD design first.');
  const template = getZoneHudTemplateById(ctx.guildId, id, serverId);
  if (!template) throw new ValidationError('That HUD design no longer exists. Open /zonehud to pick a saved design.');
  return template;
}

function serverIdFor(ctx, token) {
  if (token !== undefined && token !== null && token !== '') {
    const fromToken = zoneHudServerIdFromToken(ctx.guildId, token);
    if (fromToken) return fromToken;
    throw new ValidationError('That Rust server is no longer available. Open /zonehud and pick the server again.');
  }
  return resolveZoneHudServerId({ guildId: ctx.guildId, manager: runtime.rconManager });
}

function scopeFor(ctx, token) {
  const serverId = serverIdFor(ctx, token);
  return {
    serverId,
    connection: zoneHudConnectionFor({ guildId: ctx.guildId, serverId, manager: runtime.rconManager }),
  };
}

function idsFor(ctx, serverId) {
  const token = zoneHudServerToken(ctx.guildId, serverId);
  return (...args) => (token ? customId('zonehud', ...args, token) : customId('zonehud', ...args));
}

function zoneFromArg(ctx) {
  const encoded = ctx.args[2] ?? ctx.args[1];
  const zoneName = decodeZoneName(encoded);
  if (!zoneName) throw new ValidationError('Pick a Custom Zone first.');
  return { zoneName, encoded };
}

/** Buttons, select menus and modals for the Custom Zone HUDs panel. */
export default {
  id: 'zonehud',
  access: 'restricted',
  async execute(ctx) {
    const [action, arg1, arg2, arg3, arg4] = ctx.args;

    if (action === 'open') {
      const scope = scopeFor(ctx, arg2);
      const params = { serverId: scope.serverId };
      if (arg1 && arg1 !== 'none') params.templateId = arg1;
      return ctx.panel('zonehud', params);
    }

    if (action === 'noop') {
      // Disabled placeholder buttons keep unique ids; never resolve their label as a token.
      const token = arg1 === 'assign' || arg1 === 'remove' ? arg2 : arg1;
      const fromToken = token ? zoneHudServerIdFromToken(ctx.guildId, token) : null;
      return ctx.panel('zonehud', {
        serverId: fromToken ?? resolveZoneHudServerId({ guildId: ctx.guildId, manager: runtime.rconManager }),
      });
    }

    if (action === 'adminhub') {
      return ctx.panel('admin-hub');
    }

    if (action === 'server') {
      return ctx.panel('zonehud', {
        serverId: ctx.values?.[0],
        view: ['editor', 'assign', 'colors'].includes(arg1) ? arg1 : 'editor',
      });
    }

    if (action === 'select') {
      return ctx.panel('zonehud', {
        serverId: scopeFor(ctx, arg1).serverId,
        templateId: ctx.values?.[0],
      });
    }

    if (action === 'refresh') {
      const { serverId } = scopeFor(ctx, arg2);
      return ctx.panel('zonehud', {
        serverId,
        ...(arg1 && arg1 !== 'none' ? { templateId: arg1 } : {}),
      });
    }

    if (action === 'back') {
      return ctx.panel('zonehud', { serverId: scopeFor(ctx, arg2).serverId, templateId: arg1 });
    }

    if (action === 'assignview') {
      return ctx.panel('zonehud', {
        view: 'assign',
        serverId: scopeFor(ctx, arg2).serverId,
        templateId: arg1,
        zonePage: 1,
      });
    }

    if (action === 'assignselect') {
      return ctx.panel('zonehud', {
        view: 'assign',
        serverId: scopeFor(ctx, arg1).serverId,
        templateId: ctx.values?.[0],
        zonePage: 1,
      });
    }

    if (action === 'zone') {
      return ctx.panel('zonehud', {
        view: 'assign',
        serverId: scopeFor(ctx, arg3).serverId,
        templateId: arg1,
        zonePage: Math.max(1, Number(arg2) || 1),
        selectedZone: ctx.values?.[0],
      });
    }

    if (action === 'zonepage') {
      return ctx.panel('zonehud', {
        view: 'assign',
        serverId: scopeFor(ctx, arg4).serverId,
        templateId: arg1,
        zonePage: Math.max(1, Number(arg2) || 1),
        selectedZone: arg3 && arg3 !== 'none' ? arg3 : undefined,
      });
    }

    if (action === 'refreshassign') {
      return ctx.panel('zonehud', {
        view: 'assign',
        serverId: scopeFor(ctx, arg4).serverId,
        templateId: arg1,
        zonePage: Math.max(1, Number(arg2) || 1),
        selectedZone: arg3 && arg3 !== 'none' ? arg3 : undefined,
      });
    }

    if (action === 'colours') {
      return ctx.panel('zonehud', {
        view: 'colors',
        serverId: scopeFor(ctx, arg2).serverId,
        templateId: arg1,
        colorField: 'header_text',
      });
    }

    if (action === 'colorfield') {
      return ctx.panel('zonehud', {
        view: 'colors',
        serverId: scopeFor(ctx, arg2).serverId,
        templateId: arg1,
        colorField: ctx.values?.[0] ?? 'header_text',
      });
    }

    if (action === 'colorpick') {
      const { serverId } = scopeFor(ctx, arg3);
      const template = selectedTemplate(ctx, arg1, serverId);
      const field = String(arg2 ?? '');
      const column = zoneHudColorColumn(field);
      if (!column) throw new ValidationError('That colour setting is not known.');
      const label = ZONE_HUD_COLOR_FIELDS[field].label;
      const updated = updateZoneHudTemplate({
        guildId: ctx.guildId,
        serverId,
        id: template.id,
        patch: { [column]: ctx.values?.[0] },
        actorId: ctx.userId,
      });
      return ctx.panel('zonehud', {
        view: 'colors',
        serverId,
        templateId: updated.id,
        colorField: field,
        notice: `**${label}** colour set to ${updated[column]}.`,
      });
    }

    if (action === 'accent') {
      const { serverId } = scopeFor(ctx, arg2);
      const template = selectedTemplate(ctx, arg1, serverId);
      const updated = updateZoneHudTemplate({
        guildId: ctx.guildId,
        serverId,
        id: template.id,
        patch: { accent_enabled: !template.accent_enabled },
        actorId: ctx.userId,
      });
      return ctx.panel('zonehud', {
        view: 'colors',
        serverId,
        templateId: updated.id,
        colorField: 'accent',
        notice: `Accent separators are now **${updated.accent_enabled ? 'on' : 'off'}**.`,
      });
    }

    if (action === 'customhex') {
      const { serverId } = scopeFor(ctx, arg3);
      const template = selectedTemplate(ctx, arg1, serverId);
      const field = String(arg2 ?? '');
      const column = zoneHudColorColumn(field);
      if (!column) throw new ValidationError('That colour setting is not known.');
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: idsFor(ctx, serverId)('customhex', template.id, field),
            title: `Custom HEX · ${ZONE_HUD_COLOR_FIELDS[field].label}`,
            fields: [
              {
                id: 'hex',
                label: 'HEX colour (#RRGGBB)',
                value: template[column],
                required: true,
                maxLength: 7,
                placeholder: '#22c55e',
              },
            ],
          }),
        );
      }
      const updated = updateZoneHudTemplate({
        guildId: ctx.guildId,
        serverId,
        id: template.id,
        patch: { [column]: ctx.option('hex') },
        actorId: ctx.userId,
      });
      return ctx.panel('zonehud', {
        view: 'colors',
        serverId,
        templateId: updated.id,
        colorField: field,
        notice: `**${ZONE_HUD_COLOR_FIELDS[field].label}** colour set to ${updated[column]}.`,
      });
    }

    if (action === 'new') {
      const { serverId } = scopeFor(ctx, arg1);
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: idsFor(ctx, serverId)('new'),
            title: 'New Custom Zone HUD',
            fields: [
              {
                id: 'name',
                label: 'HUD design name',
                required: true,
                maxLength: 60,
                placeholder: 'Targets HUD',
              },
            ],
          }),
        );
      }
      const template = createZoneHudTemplate({
        guildId: ctx.guildId,
        serverId,
        name: ctx.option('name'),
        actorId: ctx.userId,
      });
      return ctx.panel('zonehud', {
        serverId,
        templateId: template.id,
        notice: `Created **${template.name}**. Edit the header, badge, body or colours.`,
      });
    }

    if (action === 'duplicate') {
      const { serverId } = scopeFor(ctx, arg2);
      const template = selectedTemplate(ctx, arg1, serverId);
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: idsFor(ctx, serverId)('duplicate', template.id),
            title: 'Duplicate Custom Zone HUD',
            fields: [
              {
                id: 'name',
                label: 'New HUD design name',
                value: `${template.name} copy`.slice(0, 60),
                required: true,
                maxLength: 60,
              },
            ],
          }),
        );
      }
      const copy = duplicateZoneHudTemplate({
        guildId: ctx.guildId,
        serverId,
        id: template.id,
        name: ctx.option('name'),
        actorId: ctx.userId,
      });
      return ctx.panel('zonehud', {
        serverId,
        templateId: copy.id,
        notice: `Duplicated **${template.name}** as **${copy.name}**.`,
      });
    }

    if (action === 'delete') {
      const { serverId } = scopeFor(ctx, arg2);
      const template = selectedTemplate(ctx, arg1, serverId);
      const zid = idsFor(ctx, serverId);
      return ctx.reply(
        {
          embeds: [
            buildEmbed({
              title: 'Delete HUD design?',
              description: `Delete **${template.name}**? This cannot be undone. A HUD assigned to a zone cannot be deleted until its assignments are removed.`,
              color: COLORS.warning,
              footer: 'AstroBot · Custom Zone HUDs',
            }),
          ],
          components: [
            row(
              button({
                id: zid('deleteconfirm', template.id),
                label: 'Confirm delete',
                emoji: icon('trash'),
                style: 4,
              }),
              button({
                id: zid('open', template.id),
                label: 'Cancel',
                emoji: icon('back'),
              }),
            ),
          ],
        },
        { ephemeral: true },
      );
    }

    if (action === 'deleteconfirm') {
      const { serverId } = scopeFor(ctx, arg2);
      const template = deleteZoneHudTemplate({ guildId: ctx.guildId, serverId, id: arg1, actorId: ctx.userId });
      return ctx.panel('zonehud', {
        serverId,
        notice: `Deleted HUD design **${template.name}**.`,
      });
    }

    if (action === 'edit-header') {
      const { serverId } = scopeFor(ctx, arg2);
      const template = selectedTemplate(ctx, arg1, serverId);
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: idsFor(ctx, serverId)('edit-header', template.id),
            title: 'Edit HUD header',
            fields: [
              {
                id: 'header_text',
                label: 'Header text',
                value: template.header_text,
                maxLength: 32,
              },
              {
                id: 'header_font_size',
                label: 'Header size % (preview only)',
                value: String(template.header_font_size),
                maxLength: 3,
              },
              {
                type: 'select',
                id: 'header_enabled',
                label: 'Header enabled',
                value: onOffDefault(template.header_enabled),
                options: onOff(template.header_enabled),
              },
              {
                type: 'select',
                id: 'header_bold',
                label: 'Header bold',
                value: onOffDefault(template.header_bold),
                options: onOff(template.header_bold),
              },
              {
                type: 'select',
                id: 'header_bg_enabled',
                label: 'Header background highlight',
                value: onOffDefault(template.header_bg_enabled),
                options: onOff(template.header_bg_enabled),
              },
            ],
          }),
        );
      }
      const updated = updateZoneHudTemplate({
        guildId: ctx.guildId,
        serverId,
        id: template.id,
        patch: {
          header_text: ctx.option('header_text') ?? '',
          header_font_size: ctx.option('header_font_size') ?? template.header_font_size,
          header_enabled: ctx.option('header_enabled') ?? template.header_enabled,
          header_bold: ctx.option('header_bold') ?? template.header_bold,
          header_bg_enabled: ctx.option('header_bg_enabled') ?? template.header_bg_enabled,
        },
        actorId: ctx.userId,
      });
      const check = zoneHudMessageCheck(updated);
      return ctx.panel('zonehud', {
        serverId,
        templateId: updated.id,
        notice: `Header saved for **${updated.name}**. Message is ${check.length}/${ZONE_HUD_MESSAGE_MAX} characters.${check.valid ? '' : ` ${check.error}`}`,
      });
    }

    if (action === 'edit-badge') {
      const { serverId } = scopeFor(ctx, arg2);
      const template = selectedTemplate(ctx, arg1, serverId);
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: idsFor(ctx, serverId)('edit-badge', template.id),
            title: 'Edit HUD badge',
            fields: [
              {
                id: 'badge_text',
                label: 'Badge text',
                value: template.badge_text,
                maxLength: 16,
              },
              {
                type: 'select',
                id: 'badge_enabled',
                label: 'Badge enabled',
                value: onOffDefault(template.badge_enabled),
                options: onOff(template.badge_enabled),
              },
              {
                type: 'select',
                id: 'badge_bold',
                label: 'Badge bold',
                value: onOffDefault(template.badge_bold),
                options: onOff(template.badge_bold),
              },
            ],
          }),
        );
      }
      const updated = updateZoneHudTemplate({
        guildId: ctx.guildId,
        serverId,
        id: template.id,
        patch: {
          badge_text: ctx.option('badge_text') ?? '',
          badge_enabled: ctx.option('badge_enabled') ?? template.badge_enabled,
          badge_bold: ctx.option('badge_bold') ?? template.badge_bold,
        },
        actorId: ctx.userId,
      });
      const check = zoneHudMessageCheck(updated);
      return ctx.panel('zonehud', {
        serverId,
        templateId: updated.id,
        notice: `Badge saved for **${updated.name}**. Message is ${check.length}/${ZONE_HUD_MESSAGE_MAX} characters.${check.valid ? '' : ` ${check.error}`}`,
      });
    }

    if (action === 'edit-body') {
      const { serverId } = scopeFor(ctx, arg2);
      const template = selectedTemplate(ctx, arg1, serverId);
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: idsFor(ctx, serverId)('edit-body', template.id),
            title: 'Edit HUD body',
            fields: [
              {
                id: 'description',
                label: 'Description text',
                value: template.description,
                required: false,
                maxLength: 80,
                style: TextInputStyle.Paragraph,
                placeholder: 'Dynamic targets, short and long-range shooting.',
              },
              {
                id: 'description_font_size',
                label: 'Body size % (preview only)',
                value: String(template.description_font_size),
                maxLength: 3,
              },
              {
                type: 'select',
                id: 'description_bold',
                label: 'Description bold',
                value: onOffDefault(template.description_bold),
                options: onOff(template.description_bold),
              },
              {
                id: 'sections',
                label: 'Sections (one per line: Label: text)',
                value: formatSectionsText(template.sections),
                required: false,
                maxLength: 400,
                style: TextInputStyle.Paragraph,
                placeholder: 'Overview: Dynamic targets.\nRewards: 5 coins per target.',
              },
              {
                type: 'select',
                id: 'show_chat_message',
                label: 'Show zone chat message on entry',
                value: onOffDefault(template.show_chat_message),
                options: onOff(template.show_chat_message),
              },
            ],
          }),
        );
      }
      const updated = updateZoneHudTemplate({
        guildId: ctx.guildId,
        serverId,
        id: template.id,
        patch: {
          description: ctx.option('description') ?? '',
          description_font_size: ctx.option('description_font_size') ?? template.description_font_size,
          description_bold: ctx.option('description_bold') ?? template.description_bold,
          sections: ctx.option('sections') ?? '',
          show_chat_message: ctx.option('show_chat_message') ?? template.show_chat_message,
        },
        actorId: ctx.userId,
      });
      const check = zoneHudMessageCheck(updated);
      return ctx.panel('zonehud', {
        serverId,
        templateId: updated.id,
        notice: `Body saved for **${updated.name}**. Message is ${check.length}/${ZONE_HUD_MESSAGE_MAX} characters.${check.valid ? '' : ` ${check.error}`}`,
      });
    }

    if (action === 'preview') {
      const { serverId } = scopeFor(ctx, arg2);
      const template = selectedTemplate(ctx, arg1, serverId);
      const check = zoneHudMessageCheck(template);
      const preview = zoneHudPreviewAttachment(template);
      return ctx.reply(
        {
          embeds: [
            buildEmbed({
              title: `HUD preview · ${truncate(template.name, 70)}`,
              color: COLORS.brand,
              description: truncate(
                [
                  `Native message (${check.length}/${ZONE_HUD_MESSAGE_MAX}):`,
                  check.message ? `\`\`\`\n${check.message.replaceAll('`', "'")}\n\`\`\`` : '(empty)',
                  check.valid ? 'Ready to apply.' : `**Cannot apply yet:** ${check.error}`,
                  ZONE_HUD_NOTE_SIZE,
                  'This image is a dashboard approximation. Check a real zone in game before you rely on the exact look.',
                ].join('\n'),
                4096,
              ),
              image: preview.url,
              footer: 'AstroBot · Custom Zone HUDs · preview only',
            }),
          ],
          components: [
            row(
              button({
                id: idsFor(ctx, serverId)('assignview', template.id),
                label: 'Choose zone & apply',
                emoji: icon('map'),
                style: 3,
              }),
            ),
          ],
          files: [preview.file],
        },
        { ephemeral: true },
      );
    }

    if (action === 'assign' || action === 'confirmapply') {
      const scope = scopeFor(ctx, arg3);
      const { serverId, connection } = scope;
      const template = selectedTemplate(ctx, arg1, serverId);
      const { zoneName, encoded } = zoneFromArg(ctx);
      const zid = idsFor(ctx, serverId);
      const result = await applyZoneHudAssignment({
        guildId: ctx.guildId,
        serverId,
        templateId: template.id,
        zoneName,
        connection,
        actorId: ctx.userId,
        confirmOverwrite: action === 'confirmapply',
      });
      if (result.needsConfirmation) {
        return ctx.reply(
          {
            embeds: [
              buildEmbed({
                title: 'Overwrite existing zone message?',
                description: truncate(
                  [
                    `Apply **${template.name}** to **${result.zoneName}**?`,
                    result.existing && Number(result.existing.template_id) !== Number(template.id)
                      ? `This zone already has the HUD **${result.existing.template_name ?? `#${result.existing.template_id}`}** assigned. Replacing it changes the assignment.`
                      : null,
                    result.currentMessage
                      ? `The zone currently has this enter message:\n\`\`\`\n${result.currentMessage.replaceAll('`', "'")}\n\`\`\``
                      : 'The zone currently has no enter message.',
                    `The new message is ${result.message.length}/${ZONE_HUD_MESSAGE_MAX} characters. The zone itself is not changed or deleted.`,
                  ]
                    .filter(Boolean)
                    .join('\n'),
                  4096,
                ),
                color: COLORS.warning,
                footer: 'AstroBot · Custom Zone HUDs · confirmation',
              }),
            ],
            components: [
              row(
                button({
                  id: zid('confirmapply', template.id, encoded),
                  label: 'Confirm overwrite',
                  emoji: icon('check'),
                  style: 4,
                }),
                button({
                  id: zid('assignview', template.id),
                  label: 'Cancel',
                  emoji: icon('back'),
                }),
              ),
            ],
          },
          { ephemeral: true },
        );
      }
      return ctx.panel('zonehud', {
        view: 'assign',
        serverId,
        templateId: template.id,
        selectedZone: encoded,
        notice: `Applied **${template.name}** to **${result.zoneName}**. The server confirmed the enter message and chat setting. Status: **Active**.`,
      });
    }

    if (action === 'remove') {
      const { serverId } = scopeFor(ctx, arg3);
      const template = selectedTemplate(ctx, arg1, serverId);
      const { zoneName, encoded } = zoneFromArg(ctx);
      const removed = removeZoneHudAssignment({ guildId: ctx.guildId, serverId, zoneName, actorId: ctx.userId });
      return ctx.panel('zonehud', {
        view: 'assign',
        serverId,
        templateId: template.id,
        selectedZone: encoded,
        notice: `Removed the HUD assignment for **${removed.zone_name}**. KOBA no longer manages that zone's HUD; the zone and its current message stay in game.`,
      });
    }

    throw new ValidationError('That Custom Zone HUD action is not known.');
  },
};
