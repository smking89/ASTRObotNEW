import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { icon } from '../ui/icons.js';
import { button, customId, row } from '../ui/components.js';

/**
 * Public read-only card. Personal data is never posted here: every button
 * answers with a private reply.
 */
export default {
  id: 'player-profile',
  public: true,
  async render() {
    const embed = buildEmbed({
      title: `${icon('card')} Your player profile`,
      color: COLORS.brand,
      description: [
        'Press a button to see your own profile. Staff can look up any player.',
        '',
        'Profile replies are private. Only you can see them.',
      ].join('\n'),
      fields: [
        {
          name: 'What you get',
          value: 'Gamertag, server, playtime, level, coins, kits ready, last seen, kills and deaths.',
        },
        {
          name: 'Not linked yet?',
          value: 'Run `/link` with your Xbox or PlayStation gamertag.',
        },
      ],
      footer: 'Only you can see your profile replies',
    });

    return {
      embeds: [embed],
      components: [
        row(
          button({ id: customId('pprofile', 'mine'), label: 'My profile', emoji: icon('profile'), style: ButtonStyle.Primary }),
          button({ id: customId('pprofile', 'link'), label: 'Link account', emoji: icon('link') }),
          button({ id: customId('pprofile', 'stats'), label: 'Server stats', emoji: icon('stats') }),
        ),
      ],
    };
  },
};
