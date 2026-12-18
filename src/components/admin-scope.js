import { TextInputStyle } from 'discord.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { customId, modal } from '../ui/components.js';
import {
  ADMIN_SCOPE_ITEM_CATEGORIES,
  adminScopeCategoryItems,
  adminScopeKitOptions,
  assertAdminScopeOwner,
  formatTempbanDuration,
  getPanelAdminScopeConfig,
  normalizeAdminScopeItems,
  parseTempbanDuration,
  resolveItemShortname,
  updateAdminScopeSettings,
} from '../services/admin-scope.js';

function categoryFromArg(arg) {
  const index = Number(arg);
  return Number.isInteger(index) && ADMIN_SCOPE_ITEM_CATEGORIES[index]
    ? ADMIN_SCOPE_ITEM_CATEGORIES[index]
    : 'Explosives';
}

function categoryArg(category) {
  const index = ADMIN_SCOPE_ITEM_CATEGORIES.indexOf(category);
  return String(index >= 0 ? index : 0);
}

function noticeForSync(result, notice) {
  const sync = result.nativeSync;
  if (!sync || sync.commands.length === 0) return notice;
  const failed = (sync.results ?? []).filter((entry) => !entry.ok);
  if (failed.length > 0) {
    return `${notice}\nNative item ban sync failed: ${failed.map((entry) => entry.error ?? entry.command).join('; ')}`;
  }
  return `${notice}\nNative item ban sync sent ${sync.commands.length} RCON command(s).`;
}

async function save(ctx, patch, notice, params = {}) {
  const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
  const result = await updateAdminScopeSettings(ctx.guildId, patch, {
    connection,
    client: ctx.client ?? null,
  });
  return ctx.panel('admin-scope', {
    ...params,
    notice: noticeForSync(result, notice),
  });
}

export default {
  id: 'admin-scope',
  access: 'restricted',
  async execute(ctx) {
    await assertAdminScopeOwner(ctx);
    const action = String(ctx.args?.[0] ?? '').trim();
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    const config = getPanelAdminScopeConfig(ctx.guildId, connection);

    if (action === 'view') {
      const target = String(ctx.args?.[1] ?? 'blacklist') === 'enforcement' ? 'enforcement' : 'blacklist';
      const category = categoryFromArg(ctx.args?.[2]);
      return ctx.panel('admin-scope', { view: target, itemCategory: category });
    }

    if (action === 'category') {
      const category = String(ctx.values?.[0] ?? '').trim();
      if (!ADMIN_SCOPE_ITEM_CATEGORIES.includes(category)) {
        throw new ValidationError('Pick an item category.');
      }
      return ctx.panel('admin-scope', { view: 'blacklist', itemCategory: category });
    }

    if (action === 'items') {
      const category = categoryFromArg(ctx.args?.[1]);
      const visible = adminScopeCategoryItems(category, {
        selected: config.restricted_items,
        limit: 25,
      });
      const visibleSet = new Set(visible.map((item) => item.shortname.toLowerCase()));
      const kept = config.restricted_items.filter((item) => !visibleSet.has(item.toLowerCase()));
      const selected = (ctx.values ?? [])
        .map((value) => String(value).trim().toLowerCase())
        .filter((value) => value && value !== '__none__');
      const next = normalizeAdminScopeItems([...kept, ...selected]);
      return save(
        ctx,
        { restricted_items: next },
        `Restricted items updated (${next.length} total).`,
        { view: 'blacklist', itemCategory: category },
      );
    }

    if (action === 'kits') {
      const settings = getGuildSettings(ctx.guildId);
      const options = adminScopeKitOptions({ settings, config }).slice(0, 25);
      const visibleSet = new Set(options.map((kit) => kit.name.toLowerCase()));
      const kept = config.restricted_kits.filter((name) => !visibleSet.has(String(name).toLowerCase()));
      const selected = (ctx.values ?? [])
        .map((value) => String(value).trim())
        .filter((value) => value && value !== '__none__');
      const seen = new Set();
      const next = [...kept, ...selected].filter((name) => {
        const key = name.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      return save(
        ctx,
        { restricted_kits: next },
        `Restricted kits updated (${next.length} total).`,
        { view: 'blacklist' },
      );
    }

    if (action === 'previewban') {
      return ctx.panel('admin-scope', { view: 'enforcement', preview: 'ban' });
    }

    if (action === 'targettoggle') {
      const next = config.target_scope === 'both' ? 'staff_only' : 'both';
      return save(
        ctx,
        { target_scope: next },
        `Enforcement target set to ${next === 'both' ? 'Both (Staff Violator + Recipient)' : 'Staff Violator Only'}.`,
        { view: 'enforcement' },
      );
    }

    if (action === 'toggle') {
      const token = String(ctx.args?.[1] ?? '');
      const toggleFields = {
        enabled: ['enabled', 'blacklist'],
        smart: ['smart_kit_guard', 'blacklist'],
        corpse: ['corpse_cleanup', 'blacklist'],
        dm: ['dm_owner', 'enforcement'],
        roles: ['strip_staff_roles', 'enforcement'],
        auth: ['revoke_ingame_auth', 'enforcement'],
        native: ['native_item_ban', 'enforcement'],
        discordban: ['discord_ban_message', 'enforcement'],
        ingameban: ['ingame_ban_message', 'enforcement'],
      };
      const entry = toggleFields[token];
      if (!entry) throw new ValidationError('That Admin Scope switch is not available.');
      const [field, view] = entry;
      const next = !config[field];
      return save(
        ctx,
        { [field]: next },
        `${field.replaceAll('_', ' ')} is now ${next ? 'ON' : 'OFF'}.`,
        { view },
      );
    }

    if (action === 'punish') {
      const value = String(ctx.values?.[0] ?? '').trim();
      if (!Object.prototype.hasOwnProperty.call({
        block: true,
        kick: true,
        tempban: true,
        permban: true,
      }, value)) {
        throw new ValidationError('Pick a punishment action.');
      }
      if (value === 'tempban') {
        return ctx.modal(
          modal({
            id: customId('admin-scope', 'tempban-modal'),
            title: 'Temp-ban duration',
            fields: [
              {
                id: 'duration',
                label: 'Duration (for example 1h, 12h, 24h, 7d, 30d)',
                required: true,
                maxLength: 12,
                value: formatTempbanDuration(config.tempban_duration_seconds),
                placeholder: '24h',
                style: TextInputStyle.Short,
              },
            ],
          }),
        );
      }
      return save(
        ctx,
        { punishment_type: value },
        `Punishment set to ${value === 'block' ? 'Log & Block Only' : value === 'kick' ? 'Kick' : 'Permanent Ban'}.`,
        { view: 'enforcement' },
      );
    }

    if (action === 'tempban-modal') {
      if (!ctx.isModal) return ctx.panel('admin-scope', { view: 'enforcement' });
      const seconds = parseTempbanDuration(ctx.option('duration'));
      return save(
        ctx,
        { punishment_type: 'tempban', tempban_duration_seconds: seconds },
        `Punishment set to Temp-Ban (${formatTempbanDuration(seconds)}).`,
        { view: 'enforcement' },
      );
    }

    if (action === 'target') {
      const value = String(ctx.values?.[0] ?? '').trim();
      if (!['staff_only', 'both'].includes(value)) throw new ValidationError('Pick an enforcement target.');
      return save(
        ctx,
        { target_scope: value },
        `Enforcement target set to ${value === 'both' ? 'Both (Staff Violator + Recipient)' : 'Staff Violator Only'}.`,
        { view: 'enforcement' },
      );
    }

    if (action === 'cleanup') {
      const value = String(ctx.values?.[0] ?? '').trim();
      if (!['off', 'item_only', 'full_wipe'].includes(value)) {
        throw new ValidationError('Pick an inventory cleanup mode.');
      }
      const label = value === 'off' ? 'Off' : value === 'item_only' ? 'Strip Banned Item Only' : 'Full Recipient Inventory Wipe';
      return save(ctx, { inventory_cleanup_mode: value }, `Inventory cleanup set to ${label}.`, {
        view: 'enforcement',
      });
    }

    if (action === 'channel') {
      const channelId = String(ctx.values?.[0] ?? '').trim();
      if (!channelId) throw new ValidationError('Pick a log channel.');
      return save(ctx, { log_channel_id: channelId }, `Admin Scope log channel set to <#${channelId}>.`, {
        view: 'enforcement',
      });
    }

    if (action === 'additem') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('admin-scope', 'additem'),
            title: 'Add restricted item shortnames',
            fields: [
              {
                id: 'shortnames',
                label: 'Exact Rust item shortnames (comma separated)',
                required: true,
                maxLength: 500,
                placeholder: 'rocket.launcher, c4, lmg.m249',
                style: TextInputStyle.Paragraph,
              },
            ],
          }),
        );
      }
      const raw = String(ctx.option('shortnames') ?? '').trim();
      const parts = raw.split(/[\s,]+/).map((part) => part.trim()).filter(Boolean);
      if (parts.length === 0) throw new ValidationError('Type at least one item shortname.');
      const resolved = parts.map((part) => resolveItemShortname(part));
      const next = normalizeAdminScopeItems([...config.restricted_items, ...resolved]);
      return save(
        ctx,
        { restricted_items: next },
        `Added ${resolved.join(', ')}. Restricted items: ${next.length}.`,
        { view: 'blacklist' },
      );
    }

    if (action === 'refresh') {
      return ctx.panel('admin-scope', ctx.panelParams ?? {});
    }

    return ctx.panel('admin-scope');
  },
};
