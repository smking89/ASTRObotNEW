import { MessageFlags } from 'discord.js';
import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import { ValidationError } from '../core/errors.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { WELCOME_PRESETS, removeWelcomeAsset } from '../services/welcome-card-service.js';

/** Welcome card panel buttons. Uploads stay on the /welcome-card command. */
export default {
  id: 'welcome-card',
  access: 'restricted',
  async execute(ctx) {
    const [action] = ctx.args;
    const card = getGuildSettings(ctx.guildId)?.onboarding?.welcome?.card ?? {};

    if (action === 'preset') {
      const preset = String(ctx.values?.[0] ?? '');
      if (!WELCOME_PRESETS.some((entry) => entry.id === preset)) {
        throw new ValidationError('That preset is not available.');
      }
      patchGuildSetting(ctx.guildId, 'onboarding.welcome.card.preset', preset, { actorId: ctx.userId });
      return ctx.panel('welcome-card', { notice: `Background preset set to **${preset}**.` });
    }

    if (action === 'toggle') {
      const next = card.enabled !== true;
      patchGuildSetting(ctx.guildId, 'onboarding.welcome.card.enabled', next, { actorId: ctx.userId });
      return ctx.panel('welcome-card', {
        notice: next
          ? 'The welcome card is on. New members get the PNG with the next join.'
          : 'The welcome card is off. The welcome embed uses the normal image again.',
      });
    }

    if (action === 'removebg' || action === 'removelogo') {
      const kind = action === 'removebg' ? 'background' : 'logo';
      const removed = removeWelcomeAsset(ctx.guildId, kind);
      return ctx.panel('welcome-card', {
        notice: removed
          ? `The custom ${kind} was removed.`
          : `There is no custom ${kind} to remove.`,
      });
    }

    if (action === 'help') {
      return ctx.reply({
        embeds: [
          buildEmbed({
            title: '🖼️ Upload welcome images',
            color: COLORS.brand,
            description: [
              '`/welcome-card background:<image>` sets the landscape background.',
              '`/welcome-card logo:<image>` fills the top-right logo slot.',
              'PNG, JPEG or WebP up to 8 MB.',
            ].join('\n'),
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    return ctx.panel('welcome-card');
  },
};
