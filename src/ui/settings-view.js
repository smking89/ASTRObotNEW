import { ButtonStyle, ChannelType } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { getPath } from '../utils/object.js';
import { truncate, formatNumber } from '../utils/format.js';
import { buildEmbed } from './embeds.js';
import { button, channelSelect, customId, navRow, roleSelect, row, stringSelect } from './components.js';
import { icon } from './icons.js';
/** Renders a settings section and its editable field picker. */

export function formatSettingValue(value, field = null) {
  if (value === null || value === undefined || value === '') return '`not set`';
  if (typeof value === 'boolean') return value ? '✅ Enabled' : '❌ Disabled';
  if (typeof value === 'number') return `\`${formatNumber(value)}\``;
  if (Array.isArray(value)) {
    if (value.length === 0) return '`none`';
    if (value.every((entry) => typeof entry === 'string' && /^\d{17,20}$/.test(entry))) {
      const prefix = field?.type === 'role' ? '@&' : '#';
      return value.map((id) => `<${prefix}${id}>`).join(', ');
    }
    return truncate(value.map((entry) => (typeof entry === 'object' ? JSON.stringify(entry) : String(entry))).join(', '), 200);
  }
  if (typeof value === 'object') return `\`${truncate(JSON.stringify(value), 200)}\``;
  return `\`${truncate(String(value), 200)}\``;
}

/** Names from the cached guild, so a picker never shows a raw id. */
function cachedName(ctx, kind, id) {
  if (!/^\d{17,20}$/.test(String(id ?? ''))) return null;
  const cache = kind === 'role' ? ctx.guild?.roles?.cache : ctx.guild?.channels?.cache;
  const item = cache?.get(String(id));
  if (!item?.name) return null;
  return kind === 'role' ? `@${item.name}` : `#${item.name}`;
}

/**
 * One line under a setting name. It shows the real channel or role name and
 * the value only: no `channel`, `number` or `json` type word, and no raw id.
 */
export function settingOptionDescription({ ctx, field, value }) {
  if (value === null || value === undefined || value === '') return 'not set';
  if (typeof value === 'boolean') return value ? 'On · click to switch' : 'Off · click to switch';

  const ids = Array.isArray(value) ? value : [value];
  const allIds = ids.length > 0 && ids.every((id) => /^\d{17,20}$/.test(String(id)));
  if (allIds) {
    for (const kind of [field.type === 'role' ? 'role' : field.type === 'channel' ? 'channel' : null, 'channel', 'role'].filter(Boolean)) {
      const names = ids.map((id) => cachedName(ctx, kind, id));
      if (names.every(Boolean)) return truncate(names.join(', '), 100);
    }
  }

  if (allIds && (field.type === 'channel' || field.type === 'role')) return 'not in this server';

  if (Array.isArray(value)) {
    if (value.length === 0) return 'none';
    return truncate(value.map((entry) => (typeof entry === 'object' ? JSON.stringify(entry) : String(entry))).join(', '), 100) || 'none';
  }
  if (typeof value === 'number') return truncate(formatNumber(value), 100);
  if (typeof value === 'object') return truncate(JSON.stringify(value), 100);
  return truncate(String(value), 100);
}

export function settingsPanelPayload({ ctx, panelId, section, backPanel = null, intro = null, channelField = null, choiceField = null, roleField = null }) {
  const settings = ctx.guildConfig;
  const fields = section.fields.map((field) => ({
    name: field.label,
    value: formatSettingValue(getPath(settings, field.path), field),
    inline: true,
  }));

  const activeField = channelField ? section.fields.find((field) => field.path === channelField) ?? null : null;
  const choice = choiceField ? section.fields.find((field) => field.path === choiceField) ?? null : null;
  const activeRole = roleField ? section.fields.find((field) => field.path === roleField) ?? null : null;
  const wantsCategory = activeField ? /category/i.test(activeField.path) : false;

  const embed = buildEmbed({
    title: `${section.emoji ?? '⚙️'} ${section.label}`,
    description:
      intro ??
      (activeField
        ? `Choose a ${wantsCategory ? 'category' : 'channel or category'} for **${activeField.label}** from the dropdown.`
        : choice
          ? `Choose a value for **${choice.label}** from the dropdown.`
          : activeRole
            ? `Pick ${activeRole.multiple ? 'the roles' : 'a role'} for **${activeRole.label}** from the role menu. Pick again to replace the list, or press Clear.`
            : section.description ?? 'Select a setting to edit it.'),
    color: COLORS.brand,
    fields,
    footer: activeField
      ? 'The dropdown lists live server channels'
      : activeRole
        ? 'The menu lists live server roles'
        : `${section.fields.length} setting(s) · changes are saved immediately`,
  });

  const controls = [];

  if (activeRole) {
    controls.push(
      row(
        roleSelect({
          id: customId('cfg', 'rolesave', panelId, section.id, activeRole.path),
          placeholder: `Choose ${activeRole.label}`,
          min: 1,
          max: activeRole.multiple ? 25 : 1,
        }),
      ),
      row(
        button({ id: customId('cfg', 'roleclear', panelId, section.id, activeRole.path), label: 'Clear', emoji: icon('refresh') }),
        button({ id: customId('cfg', 'cancel', panelId, section.id), label: 'Cancel', emoji: icon('back') }),
        button({ id: customId('nav', 'close'), label: 'Close', style: ButtonStyle.Danger }),
      ),
    );
    return { embeds: [embed], components: controls };
  }

  if (choice) {
    controls.push(
      row(
        stringSelect({
          id: customId('cfg', 'choicesave', panelId, section.id, choice.path),
          placeholder: `Choose ${choice.label}`,
          options: (choice.options ?? []).map((option) => ({
            label: option.label,
            value: option.value,
            description: option.description,
          })),
        }),
      ),
      row(
        button({ id: customId('cfg', 'cancel', panelId, section.id), label: 'Cancel', emoji: icon('back') }),
        button({ id: customId('nav', 'close'), label: 'Close', style: ButtonStyle.Danger }),
      ),
    );
    return { embeds: [embed], components: controls };
  }

  if (activeField) {
    controls.push(
      row(
        channelSelect({
          id: customId('cfg', 'channelsave', panelId, section.id, activeField.path),
          placeholder: `Pick a ${wantsCategory ? 'category' : 'channel or category'}`,
          channelTypes: wantsCategory
            ? [ChannelType.GuildCategory]
            : [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildCategory],
        }),
      ),
      row(
        button({ id: customId('cfg', 'cancel', panelId, section.id), label: 'Cancel', emoji: icon('back') }),
        button({ id: customId('nav', 'close'), label: 'Close', style: ButtonStyle.Danger }),
      ),
    );
    return { embeds: [embed], components: controls };
  }

  controls.push(
    row(
      stringSelect({
        id: customId('cfg', 'field', panelId, section.id),
        placeholder: 'Choose a setting to edit',
        options: section.fields.map((field) => ({
          label: field.label,
          value: field.path,
          description: settingOptionDescription({ ctx, field, value: getPath(settings, field.path) }),
        })),
      }),
    ),
  );

  if (panelId === 'set') {
    controls.push(
      row(
        button({ id: customId('cfg', 'section', 'set'), label: 'All quick settings', emoji: icon('config') }),
        button({ id: customId('nav', 'close'), label: 'Close', style: ButtonStyle.Danger }),
      ),
    );
  } else {
    const extra =
      panelId === 'config' && section.id === 'dial-a-ride'
        ? [
            button({
              id: customId('cfg', 'vehicles', 'config', section.id),
              label: 'Vehicle Settings Panel',
              emoji: icon('vehicle'),
              style: ButtonStyle.Primary,
            }),
          ]
        : [];
    controls.push(navRow({ backPanel: backPanel ?? panelId, extra }));
  }

  return { embeds: [embed], components: controls };
}

/** Root panel listing every section. */
export function sectionListPayload({ sections, panelId, title, description, footer, extraRows = [], page = 1, pages = 1 }) {
  const embed = buildEmbed({
    title,
    description,
    color: COLORS.brand,
    fields: sections.map((section) => ({
      name: `${section.emoji ?? '•'} ${section.label}`,
      value: truncate(section.description ?? `Open ${section.label}`, 200),
      inline: true,
    })),
    footer,
  });

  const controls = [
    row(
      stringSelect({
        id: customId('cfg', 'section', panelId),
        placeholder: 'Open a settings category',
        options: sections.map((section) => ({
          label: section.label,
          value: section.id,
          description: truncate(section.description ?? '', 100),
          emoji: section.emoji,
        })),
      }),
    ),
    ...extraRows,
    navRow({
      backPanel: panelId === 'config' ? null : panelId,
      showRefresh: false,
      extra:
        pages > 1
          ? [
              button({
                id: customId('cfg', 'page', panelId, String(Math.max(1, page - 1))),
                label: 'Previous',
                emoji: icon('prev'),
                disabled: page <= 1,
              }),
              button({
                id: customId('cfg', 'page', panelId, String(Math.min(pages, page + 1))),
                label: 'Next',
                emoji: icon('next'),
                disabled: page >= pages,
              }),
            ]
          : [],
    }),
  ];

  return { embeds: [embed], components: controls };
}
