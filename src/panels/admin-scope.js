import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { runtime } from '../core/runtime.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, channelSelect, customId, row, stringSelect } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { truncate } from '../utils/format.js';
import {
  ADMIN_SCOPE_CLEANUP_LABELS,
  ADMIN_SCOPE_ITEM_CATEGORIES,
  ADMIN_SCOPE_PUNISHMENT_LABELS,
  ADMIN_SCOPE_TARGET_LABELS,
  adminScopeBanMessagePreview,
  adminScopeCategoryItems,
  adminScopeKitOptions,
  adminScopeSummary,
  assertAdminScopeOwner,
  formatTempbanDuration,
  getPanelAdminScopeConfig,
} from '../services/admin-scope.js';

function categoryIndex(category) {
  const index = ADMIN_SCOPE_ITEM_CATEGORIES.indexOf(category);
  return index >= 0 ? index : 0;
}

function toggleButton({ id, label, on, emojiOn = 'check', emojiOff = 'ban' }) {
  return button({
    id,
    label: `${label}: ${on ? 'ON' : 'OFF'}`,
    emoji: icon(on ? emojiOn : emojiOff),
    style: on ? ButtonStyle.Success : ButtonStyle.Secondary,
  });
}

export default {
  id: 'admin-scope',
  async render({ ctx, params = {} }) {
    await assertAdminScopeOwner(ctx);
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    const config = getPanelAdminScopeConfig(ctx.guildId, connection);
    const settings = getGuildSettings(ctx.guildId);
    const summary = adminScopeSummary(config);
    const view = params.view === 'enforcement' ? 'enforcement' : 'blacklist';
    const banPreview = view === 'enforcement' && params.preview === 'ban' ? adminScopeBanMessagePreview(config) : null;
    const itemCategory = ADMIN_SCOPE_ITEM_CATEGORIES.includes(params.itemCategory)
      ? params.itemCategory
      : 'Explosives';
    const categoryPosition = categoryIndex(itemCategory);

    const embed = buildEmbed({
      title: 'Admin Scope',
      color: config.enabled ? COLORS.success : COLORS.warning,
      description: truncate(
        [
          params.notice ?? null,
          'Owner-only anti-admin-abuse controls. Restricted items, kits and Smart Kit Guard block non-owner staff spawns and gifts through AstroBot and the in-game Admin Menu.',
          `Enforcement is **${summary.status}**. Use \`/admin-scope toggle\` for a quick on/off switch.`,
        ]
          .filter(Boolean)
          .join('\n'),
        3900,
      ),
      fields: [
        { name: 'Status', value: summary.status, inline: true },
        { name: 'Punishment', value: summary.punishment, inline: true },
        { name: 'Enforcement Target', value: summary.target, inline: true },
        { name: 'Restricted Items', value: truncate(summary.restrictedItems, 1024), inline: false },
        { name: 'Restricted Kits', value: truncate(summary.restrictedKits, 1024), inline: false },
        { name: 'Smart Kit Guard', value: summary.smartKitGuard, inline: true },
        { name: 'Inventory Cleanup', value: summary.cleanup, inline: true },
        { name: 'Corpse Cleanup', value: summary.corpseCleanup, inline: true },
        { name: 'Log Channel', value: summary.logChannel, inline: true },
        { name: 'Owner DM Alerts', value: summary.dmOwner, inline: true },
        { name: 'Strip Discord Staff Roles', value: summary.stripRoles, inline: true },
        { name: 'Revoke In-Game Staff Auth', value: summary.revokeAuth, inline: true },
        { name: 'Native Item Ban Sync', value: summary.nativeBanSync, inline: true },
        { name: 'Discord Ban Message', value: summary.discordBanMessage, inline: true },
        { name: 'In-Game Ban Message', value: summary.ingameBanMessage, inline: true },
        ...(banPreview
          ? [
              {
                name: 'Discord Ban Message Preview',
                value: truncate(`Preview only — no message was sent.\n${banPreview.discord}`, 1024),
                inline: false,
              },
              {
                name: 'In-Game Ban Message Preview',
                value: truncate(`Preview only — no message was sent.\n\`\`\`\n${banPreview.ingame}\n\`\`\``, 1024),
                inline: false,
              },
            ]
          : []),
      ],
      footer: 'AstroBot · Admin Scope · /admin-scope panel',
    });

    const controls = [];
    if (view === 'blacklist') {
      controls.push(
        row(
          stringSelect({
            id: customId('admin-scope', 'category'),
            placeholder: 'Filter restricted items by category',
            options: ADMIN_SCOPE_ITEM_CATEGORIES.map((category) => ({
              label: category,
              value: category,
              default: category === itemCategory,
            })),
          }),
        ),
      );

      const items = adminScopeCategoryItems(itemCategory, {
        selected: config.restricted_items,
        limit: 25,
      });
      const itemOptions = items.length
        ? items.map((item) => ({
            label: truncate(`${item.name} (${item.shortname})`, 100),
            value: item.shortname.slice(0, 100),
            description: truncate(item.category ?? itemCategory, 100),
            default: item.selected,
          }))
        : [{ label: 'No items in this category', value: '__none__' }];
      controls.push(
        row(
          stringSelect({
            id: customId('admin-scope', 'items', String(categoryPosition)),
            placeholder:
              items.length > 0
                ? `Restricted items · ${itemCategory} (multi-select)`
                : `No catalog items in ${itemCategory}`,
            options: itemOptions,
            min: 0,
            max: Math.min(25, itemOptions.length),
            disabled: items.length === 0,
          }),
        ),
      );

      const kits = adminScopeKitOptions({ settings, config });
      const kitOptions = kits.length
        ? kits.slice(0, 25).map((kit) => ({
            label: truncate(kit.name, 100),
            value: kit.value,
            description: !kit.configured ? 'Saved restricted kit (not in configured kits)' : kit.selected ? 'Restricted' : 'Configured kit',
            default: kit.selected,
          }))
        : [{ label: 'No configured kits found', value: '__none__' }];
      controls.push(
        row(
          stringSelect({
            id: customId('admin-scope', 'kits'),
            placeholder: kits.length > 0 ? 'Restricted kits (multi-select)' : 'No configured kits found',
            options: kitOptions,
            min: 0,
            max: Math.min(25, kitOptions.length),
            disabled: kits.length === 0,
          }),
        ),
      );

      controls.push(
        row(
          toggleButton({
            id: customId('admin-scope', 'toggle', 'smart'),
            label: 'Smart Kit Guard',
            on: config.smart_kit_guard,
          }),
          button({
            id: customId('admin-scope', 'additem'),
            label: 'Add shortname',
            emoji: icon('plus'),
          }),
          toggleButton({
            id: customId('admin-scope', 'toggle', 'corpse'),
            label: 'Corpse Cleanup',
            on: config.corpse_cleanup,
          }),
        ),
      );

      controls.push(
        row(
          button({
            id: customId('admin-scope', 'view', 'enforcement', String(categoryPosition)),
            label: 'Enforcement & Routing',
            emoji: icon('config'),
            style: ButtonStyle.Primary,
          }),
          toggleButton({
            id: customId('admin-scope', 'toggle', 'enabled'),
            label: 'Enforcement',
            on: config.enabled,
          }),
          button({
            id: customId('openpanel-admin', 'owner-hub'),
            label: 'Owner Panel',
            emoji: icon('crown'),
          }),
          button({ id: customId('nav', 'close'), label: 'Close', emoji: icon('close'), style: ButtonStyle.Danger }),
        ),
      );
    } else {
      controls.push(
        row(
          stringSelect({
            id: customId('admin-scope', 'punish'),
            placeholder: 'Punishment action',
            options: Object.entries(ADMIN_SCOPE_PUNISHMENT_LABELS).map(([value, label]) => ({
              label,
              value,
              description:
                value === 'tempban'
                  ? `Current duration: ${formatTempbanDuration(config.tempban_duration_seconds)}`
                  : undefined,
              default: value === config.punishment_type,
            })),
          }),
        ),
      );
      controls.push(
        row(
          stringSelect({
            id: customId('admin-scope', 'cleanup'),
            placeholder: 'Inventory cleanup mode',
            options: Object.entries(ADMIN_SCOPE_CLEANUP_LABELS).map(([value, label]) => ({
              label,
              value,
              description:
                value === 'item_only'
                  ? 'Removes the restricted item from every player, not only the recipient'
                  : value === 'full_wipe'
                    ? 'Clears the recipient inventory only'
                    : undefined,
              default: value === config.inventory_cleanup_mode,
            })),
          }),
        ),
      );
      controls.push(
        row(
          channelSelect({
            id: customId('admin-scope', 'channel'),
            placeholder: config.log_channel_id
              ? `Log channel: #${ctx.guild?.channels?.cache?.get?.(String(config.log_channel_id))?.name ?? config.log_channel_id}`
              : 'Choose Admin Scope log channel',
          }),
        ),
      );
      controls.push(
        row(
          button({
            id: customId('admin-scope', 'targettoggle'),
            label: config.target_scope === 'both' ? 'Target: Staff + Recipient' : 'Target: Staff Only',
            emoji: icon('team'),
            style: config.target_scope === 'both' ? ButtonStyle.Success : ButtonStyle.Secondary,
          }),
          toggleButton({
            id: customId('admin-scope', 'toggle', 'dm'),
            label: 'Owner DM Alerts',
            on: config.dm_owner,
          }),
          toggleButton({
            id: customId('admin-scope', 'toggle', 'roles'),
            label: 'Strip Staff Roles',
            on: config.strip_staff_roles,
          }),
          toggleButton({
            id: customId('admin-scope', 'toggle', 'auth'),
            label: 'Revoke Staff Auth',
            on: config.revoke_ingame_auth,
          }),
          button({
            id: customId('admin-scope', 'view', 'blacklist', String(categoryPosition)),
            label: 'Back',
            emoji: icon('back'),
          }),
        ),
      );
      controls.push(
        row(
          toggleButton({
            id: customId('admin-scope', 'toggle', 'native'),
            label: 'Native Ban Sync',
            on: config.native_item_ban,
          }),
          toggleButton({
            id: customId('admin-scope', 'toggle', 'discordban'),
            label: 'Discord Ban Message',
            on: config.discord_ban_message,
          }),
          toggleButton({
            id: customId('admin-scope', 'toggle', 'ingameban'),
            label: 'In-Game Ban Message',
            on: config.ingame_ban_message,
          }),
          button({
            id: customId('admin-scope', 'previewban'),
            label: 'Preview Messages',
            emoji: icon('preview'),
          }),
        ),
      );
    }

    return { embeds: [embed], components: controls };
  },
};
