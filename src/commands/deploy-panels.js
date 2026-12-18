import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import {
  PANEL_DEFINITIONS,
  findPanelChannel,
  inspectPanelMessage,
  panelPayload,
  planTemplatePanels,
  rememberPanel,
} from '../services/panel-deploy.js';

/** Configured fallbacks when a guild has no channel matching the name rule. */
const FALLBACKS = Object.freeze({ support: 'tickets', lfg: 'lfg' });

/** True when a healthy card can stay as it is. `refresh` rewrites every card. */
export function panelIsCurrent(state, refresh = false) {
  return Boolean(state.found && state.hasButtons && !state.stale && !refresh);
}

export default {
  data: new SlashCommandBuilder()
    .setName('deploy-panels')
    .setDescription('Check every panel and deploy any that are missing.')
    .setDMPermission(false)
    .addBooleanOption((option) =>
      option.setName('refresh').setDescription('Rewrite every existing card, for example after icons change.').setRequired(false),
    ),
  access: 'restricted',
  async execute(ctx) {
    // Reading every channel and posting cards can pass Discord's 3 second
    // window, so acknowledge first and edit the reply at the end.
    await ctx.defer({ ephemeral: true });
    const refresh = Boolean(ctx.option('refresh'));
    const guild = ctx.guild;
    const settings = getGuildSettings(ctx.guildId);
    const plan = planTemplatePanels({
      channels: [...guild.channels.cache.values()].map((channel) => ({ name: channel.name })),
    });

    const lines = [];
    let deployed = 0;
    let repaired = 0;
    let present = 0;
    let unreadable = 0;
    let noChannel = 0;

    for (const [type, definition] of Object.entries(PANEL_DEFINITIONS)) {
      const entry = plan.find((item) => item.type === type);
      const fallbackId =
        type === 'support'
          ? settings.tickets?.playerChannelId ?? settings.channels?.tickets
          : type === 'bot-owner-support'
            ? settings.tickets?.botOwnerChannelId
            : FALLBACKS[type]
              ? settings.channels?.[FALLBACKS[type]]
              : null;
      const channel =
        (entry?.channelName ? findPanelChannel(guild, entry.channelName) : null) ??
        (fallbackId ? guild.channels.cache.get(fallbackId) : null);

      if (!channel) {
        noChannel += 1;
        lines.push(`⚠️ **${type}** — no matching channel`);
        continue;
      }

      const state = await inspectPanelMessage(channel, definition);
      if (panelIsCurrent(state, refresh)) {
        present += 1;
        continue;
      }
      if (state.unknown) {
        unreadable += 1;
        lines.push(`❔ **${type}** — cannot read <#${channel.id}>`);
        continue;
      }

      try {
        if (state.found && state.message) {
          await state.message.edit({ ...(await panelPayload(definition, ctx.guildId)), allowedMentions: { parse: [] } });
          rememberPanel(ctx.guildId, channel, state.message, definition);
          repaired += 1;
          lines.push(`🔧 **${type}** — buttons restored in <#${channel.id}>`);
        } else {
          const message = await channel.send({ ...(await panelPayload(definition, ctx.guildId)), allowedMentions: { parse: [] } });
          rememberPanel(ctx.guildId, channel, message, definition);
          deployed += 1;
          lines.push(`✅ **${type}** — deployed in <#${channel.id}>`);
        }
      } catch (error) {
        lines.push(`❌ **${type}** — ${error.message}`);
      }
    }

    const summary = [
      `${deployed} deployed`,
      `${repaired} repaired`,
      refresh ? `${repaired} refreshed` : `${present} already present`,
      refresh ? `${present} skipped` : null,
      noChannel ? `${noChannel} channel(s) missing` : null,
      unreadable ? `${unreadable} unreadable` : null,
    ]
      .filter(Boolean)
      .join(' · ');

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: '📦 Panel deployment',
          description: `${summary}\n\n${lines.slice(0, 18).join('\n') || 'Every panel is already in place.'}`,
          color: noChannel || unreadable ? COLORS.warning : COLORS.success,
          footer: 'AstroBot · panel deployment',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
