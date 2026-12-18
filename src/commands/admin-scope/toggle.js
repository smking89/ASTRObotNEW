import { MessageFlags } from 'discord.js';
import { COLORS } from '../../config/constants.js';
import { runtime } from '../../core/runtime.js';
import { buildEmbed } from '../../ui/embeds.js';
import {
  ADMIN_SCOPE_PUNISHMENT_LABELS,
  assertAdminScopeOwner,
  getPanelAdminScopeConfig,
  updateAdminScopeSettings,
} from '../../services/admin-scope.js';

/** /admin-scope toggle: enable or disable enforcement without clearing saved lists. */
export default {
  name: 'toggle',
  description: 'Enable or disable Admin Scope enforcement for this server.',
  async execute(ctx) {
    await assertAdminScopeOwner(ctx);
    await ctx.defer({ ephemeral: true });
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    const current = getPanelAdminScopeConfig(ctx.guildId, connection);
    const { config } = await updateAdminScopeSettings(
      ctx.guildId,
      { enabled: !current.enabled },
      { connection, client: ctx.client ?? null },
    );
    await ctx.reply({
      embeds: [
        buildEmbed({
          title: `Admin Scope ${config.enabled ? 'enabled' : 'disabled'}`,
          description: [
            config.enabled
              ? 'Admin Scope enforcement is ON. Saved restricted items, kits and settings are active.'
              : 'Admin Scope enforcement is OFF. Saved restricted items, kits and settings are kept for later.',
            `Punishment: **${ADMIN_SCOPE_PUNISHMENT_LABELS[config.punishment_type] ?? config.punishment_type}** · Restricted items: **${config.restricted_items.length}** · Restricted kits: **${config.restricted_kits.length}**`,
          ].join('\n'),
          color: config.enabled ? COLORS.success : COLORS.neutral,
          footer: 'AstroBot · Admin Scope',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
