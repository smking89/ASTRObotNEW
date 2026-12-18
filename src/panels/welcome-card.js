import { AttachmentBuilder, ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect } from '../ui/components.js';
import {
  WELCOME_PRESETS,
  buildWelcomeCard,
  welcomeAssetFile,
  welcomeCardConfig,
} from '../services/welcome-card-service.js';

import { icon } from '../ui/icons.js';
/** Admin preview and controls for the welcome card. Uploads use /welcome-card. */
export default {
  id: 'welcome-card',
  async render({ ctx, params = {} }) {
    const config = welcomeCardConfig(ctx.guildId);
    const member = ctx.member ?? (await ctx.guild?.members?.fetch?.(ctx.userId).catch(() => null));
    const card = member
      ? await buildWelcomeCard({
          member,
          inviter: { inviterName: 'A friend' },
          inviteCount: 0,
          config,
        }).catch(() => null)
      : null;

    const embed = buildEmbed({
      title: '🖼️ Welcome card',
      color: COLORS.brand,
      description:
        params.notice ??
        'A 1100×500 PNG is drawn for each new member: avatar, name, member number, inviter, server logo and the AstroBot brand bar. It is sent as a raw attachment, so it fills the chat width. This preview uses your avatar and name.',
      fields: [
        { name: 'Card', value: config.enabled ? '✅ On' : '❌ Off', inline: true },
        { name: 'Preset', value: config.preset, inline: true },
        { name: 'Background', value: config.hasBackground ? '✅ Owner upload' : 'Preset', inline: true },
        { name: 'Logo slot', value: config.hasLogo ? '✅ Owner logo' : 'Hidden', inline: true },
        { name: 'Greeting', value: config.greeting, inline: false },
        {
          name: 'Upload your own files',
          value: [
            '`/welcome-card background:<image>` sets the background. The bot centre-crops it to 1100×500.',
            '`/welcome-card logo:<image>` fills the 120×120 slot in the top right.',
            'Background: PNG, JPEG or WebP up to 5 MB. Logo: transparent PNG or WebP up to 2 MB.',
          ].join('\n'),
          inline: false,
        },
        {
          name: 'Footer',
          value: 'Every card ends with **Powered by AstroBot** and **© AstroBot** in the bottom bar. This is fixed so the source is always visible.',
          inline: false,
        },
      ],
      image: card ? 'attachment://welcome.png' : null,
      footer: 'AstroBot panel · welcome card',
    });

    const components = [
      row(
        stringSelect({
          id: customId('welcome-card', 'preset'),
          placeholder: 'Choose a background preset',
          options: WELCOME_PRESETS.map((preset) => ({ label: preset.label, value: preset.id })),
        }),
      ),
      row(
        button({
          id: customId('welcome-card', 'toggle'),
          label: config.enabled ? 'Turn card off' : 'Turn card on',
          emoji: icon(config.enabled ? 'close' : 'check'),
          style: config.enabled ? ButtonStyle.Danger : ButtonStyle.Success,
        }),
        button({
          id: customId('welcome-card', 'removebg'),
          label: 'Remove background',
          emoji: icon('trash'),
          style: ButtonStyle.Secondary,
          disabled: !welcomeAssetFile(ctx.guildId, 'background'),
        }),
        button({
          id: customId('welcome-card', 'removelogo'),
          label: 'Remove logo',
          emoji: icon('trash'),
          style: ButtonStyle.Secondary,
          disabled: !welcomeAssetFile(ctx.guildId, 'logo'),
        }),
      ),
      navRow({ backPanel: 'onboarding', refreshArgs: ['welcome-card'] }),
    ];

    return {
      embeds: [embed],
      files: card ? [new AttachmentBuilder(card, { name: 'welcome.png' })] : [],
      components,
    };
  },
};
