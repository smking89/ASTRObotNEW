import { TextInputStyle } from 'discord.js';
import { CONFIG_SECTIONS, sectionById } from '../config/settings-schema.js';
import { QUICK_SECTIONS } from '../panels/set.js';
import { patchGuildSetting } from '../db/repositories/guilds.js';
import { getPath } from '../utils/object.js';
import { parseIntStrict } from '../utils/parse.js';
import { resolveColor } from '../config/colour-words.js';
import { ValidationError } from '../core/errors.js';
import { modal, customId } from '../ui/components.js';
import { formatSettingValue } from '../ui/settings-view.js';
import { economyScopeKey, migrateLocalBalances } from '../services/economy-service.js';
import { formatNumber } from '../utils/format.js';
import { isStatsChannel } from '../services/stats-channels.js';
import { assertMintedSettingAllowed } from '../services/currency-policy-service.js';

function resolveSection(panelId, sectionId) {
  if (panelId === 'set') return QUICK_SECTIONS[sectionId] ? { id: sectionId, ...QUICK_SECTIONS[sectionId] } : null;
  const section = sectionById(sectionId);
  return section ? { id: sectionId, ...section } : null;
}

async function refresh(ctx, panelId, sectionId, notice = null) {
  return ctx.panel(panelId, { section: sectionId, notice });
}

export default {
  id: 'cfg',
  access: 'restricted',
  async execute(ctx) {
    const [action, panelId = 'config', sectionId, pathArg] = ctx.args;

    if (action === 'section') {
      const chosen = String(ctx.values?.[0] ?? sectionId ?? '').trim();
      return ctx.panel(panelId === 'set' ? 'set' : 'config', { section: chosen || undefined });
    }

    if (action === 'page') {
      const page = parseIntStrict(sectionId ?? 1, { min: 1, max: 999, label: 'page' });
      return ctx.panel(panelId === 'set' ? 'set' : 'config', { page });
    }

    if (action === 'quick-config') return ctx.panel('quick-config');

    if (action === 'vehicles') return ctx.panel('vehicle-settings', { vehicleId: pathArg ?? null });

    const section = resolveSection(panelId, sectionId);
    if (!section) throw new ValidationError('That settings section no longer exists.');

    if (action === 'cancel') {
      return refresh(ctx, panelId, sectionId);
    }

    const pathValue = pathArg ?? ctx.values?.[0];
    const field = section.fields.find((entry) => entry.path === pathValue);
    if (!field) throw new ValidationError('Unknown setting.');

    if (action === 'field') {
      const current = getPath(ctx.guildConfig, field.path);

      // Channel settings get a native picker instead of a free-text modal, so
      // staff choose from the server's real channels and categories.
      if (field.type === 'channel') {
        return ctx.panel(panelId === 'set' ? 'set' : 'config', { section: sectionId, channelField: field.path });
      }

      if (field.type === 'select') {
        return ctx.panel(panelId === 'set' ? 'set' : 'config', { section: sectionId, choiceField: field.path });
      }

      // Role settings get a native Discord role picker instead of a text modal.
      if (field.type === 'role') {
        return ctx.panel(panelId === 'set' ? 'set' : 'config', { section: sectionId, roleField: field.path });
      }

      if (field.type === 'boolean') {
        assertMintedSettingAllowed({ ctx, path: field.path, current, next: !current });
        const { settings } = patchGuildSetting(ctx.guildId, field.path, !current, { actorId: ctx.userId });
        ctx.guildConfig = settings;
        return refresh(ctx, panelId, sectionId, `${field.label} is now ${!current ? 'enabled' : 'disabled'}.`);
      }

      const isLong = field.type === 'json' || field.type === 'text';
      const value = Array.isArray(current) ? current.join(',') : current ?? '';

      return ctx.modal(
        modal({
          id: customId('cfg', 'save', panelId, sectionId, field.path),
          title: `Edit ${field.label}`,
          fields: [
            {
              id: 'value',
              label: field.label,
              style: isLong ? TextInputStyle.Paragraph : TextInputStyle.Short,
              value: typeof value === 'object' ? JSON.stringify(value) : String(value ?? ''),
              placeholder:
                field.type === 'channel'
                  ? 'Channel mention, e.g. #general'
                  : field.type === 'role'
                    ? 'Role names or @mentions, comma separated'
                    : field.type === 'json'
                      ? 'Valid JSON'
                      : field.help ?? 'New value',
              required: field.type !== 'text',
              maxLength: isLong ? 4000 : 100,
            },
          ],
        }),
      );
    }

    if (action === 'choicesave') {
      const selected = String(ctx.values?.[0] ?? '');
      if (!(field.options ?? []).some((option) => option.value === selected)) {
        throw new ValidationError('Choose a value from the dropdown.');
      }
      assertMintedSettingAllowed({ ctx, path: field.path, current: getPath(ctx.guildConfig, field.path), next: selected });
      const { settings } = patchGuildSetting(ctx.guildId, field.path, selected, { actorId: ctx.userId });
      ctx.guildConfig = settings;
      if (field.path === 'economy.scope') migrateLocalBalances(ctx.guildId, economyScopeKey(ctx.guildId, settings));
      return refresh(ctx, panelId, sectionId, `${field.label} saved.`);
    }

    if (action === 'channelsave') {
      const id = String(ctx.values?.[0] ?? '');
      if (!/^\d{17,20}$/.test(id)) throw new ValidationError('Pick a channel from the dropdown.');

      const channel = await ctx.guild.channels.fetch(id).catch(() => null);
      if (!channel) throw new ValidationError('That channel no longer exists.');
      if (isStatsChannel(channel)) {
        throw new ValidationError('Player count and queue channels are view only. Pick a different channel.');
      }

      const { settings } = patchGuildSetting(ctx.guildId, field.path, id, { actorId: ctx.userId });
      ctx.guildConfig = settings;
      return refresh(ctx, panelId, sectionId, `${field.label} set to <#${id}>.`);
    }

    if (action === 'rolesave') {
      const ids = [...new Set((ctx.values ?? []).map(String))].filter((id) => /^\d{17,20}$/.test(id));
      if (ids.length === 0) throw new ValidationError('Pick at least one role from the dropdown.');
      if (!field.multiple && ids.length !== 1) throw new ValidationError('Pick one role from the dropdown.');
      const value = field.multiple ? ids : ids[0];
      assertMintedSettingAllowed({ ctx, path: field.path, current: getPath(ctx.guildConfig, field.path), next: value });
      const { settings } = patchGuildSetting(ctx.guildId, field.path, value, { actorId: ctx.userId });
      ctx.guildConfig = settings;
      const names = ids.map((id) => `<@&${id}>`).join(', ');
      return refresh(ctx, panelId, sectionId, `${field.label} set to ${names}.`);
    }

    if (action === 'roleclear') {
      const value = field.multiple ? [] : null;
      assertMintedSettingAllowed({ ctx, path: field.path, current: getPath(ctx.guildConfig, field.path), next: value });
      const { settings } = patchGuildSetting(ctx.guildId, field.path, value, { actorId: ctx.userId });
      ctx.guildConfig = settings;
      return refresh(ctx, panelId, sectionId, `${field.label} cleared.`);
    }

    if (action === 'save') {
      const raw = ctx.option('value') ?? '';
      const value = coerce(field, raw, ctx);
      assertMintedSettingAllowed({ ctx, path: field.path, current: getPath(ctx.guildConfig, field.path), next: value });
      const { settings } = patchGuildSetting(ctx.guildId, field.path, value, { actorId: ctx.userId });
      ctx.guildConfig = settings;

      return refresh(ctx, panelId, sectionId, `${field.label} saved: ${formatSettingValue(value, field)}`);
    }

    return null;
  },
};

function resolveChannel(ctx, raw) {
  const input = String(raw ?? '').trim();
  const cleaned = input.replace(/[<#>]/g, '');
  const channel =
    ctx.guild?.channels?.cache?.get?.(cleaned) ??
    ctx.guild?.channels?.cache?.find?.((entry) => String(entry.name ?? '').toLowerCase() === input.replace(/^#/, '').toLowerCase());
  return channel?.id ?? null;
}

function resolveRole(ctx, raw) {
  const input = String(raw ?? '').trim().replace(/^@/, '');
  const cleaned = input.replace(/[<@&>]/g, '');
  const role =
    ctx.guild?.roles?.cache?.get?.(cleaned) ??
    ctx.guild?.roles?.cache?.find?.((entry) => String(entry.name ?? '').toLowerCase() === input.toLowerCase());
  return role?.id ?? null;
}

function coerce(field, raw, ctx = null) {
  const value = String(raw ?? '').trim();

  switch (field.type) {
    case 'number': {
      const parsed = parseIntStrict(value, { min: field.min ?? 0, max: field.max ?? Number.MAX_SAFE_INTEGER, label: field.label });
      return parsed;
    }
    case 'boolean':
      return ['true', '1', 'yes', 'on', 'enabled'].includes(value.toLowerCase());
    case 'channel': {
      const id = resolveChannel(ctx, value);
      if (!id) throw new ValidationError('Pick a channel with #mention or its exact name.');
      const channel = ctx?.guild?.channels?.cache?.get?.(id);
      if (isStatsChannel(channel)) {
        throw new ValidationError('Player count and queue channels are view only. Pick a different channel.');
      }
      return id;
    }
    case 'role': {
      const entries = value
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
      const ids = entries.map((entry) => resolveRole(ctx, entry)).filter(Boolean);
      if (ids.length !== entries.length) {
        throw new ValidationError('I cannot find one of those roles. Use role names or @mentions, comma separated.');
      }
      if (field.multiple) return ids;
      if (ids.length !== 1) throw new ValidationError('Pick one role with @mention or its name.');
      return ids[0];
    }
    case 'color':
      return resolveColor(value).hex;
    case 'json':
      try {
        return JSON.parse(value);
      } catch {
        throw new ValidationError('That value is not valid JSON.');
      }
    case 'text':
      return value.slice(0, 4000);
    default:
      return value;
  }
}

export { formatNumber };
