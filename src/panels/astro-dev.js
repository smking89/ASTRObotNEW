import { HUB_DEV_DESTINATIONS } from '../config/panel-hub.js';
import { COLORS } from '../config/constants.js';
import { hubView } from '../ui/hub-view.js';
import { icon } from '../ui/icons.js';
import { buildEmbed } from '../ui/embeds.js';

/** Astro staff and developer panel for the official guild and dev guild. */
export function astroDevPayload(params = {}) {
  return hubView({
    id: 'astro-dev',
    title: '🛠️ Astro Staff & Dev Panel',
    description:
      params.notice ??
      'Astro staff and developer tools: licenses, fleet status, platform analytics, templates, announcements, marketplace, QR broadcasts, Zone HUDs, signs, wipes, polls and developer administration.',
    destinations: HUB_DEV_DESTINATIONS,
    highlights:
      'Developer tools · licenses · server fleet · templates · announcements · analytics · marketplace · status · wipes · polls · QR broadcasts · Zone HUDs · signs',
    footer: 'AstroBot panel · astro dev',
    color: COLORS.danger,
    buttonHandler: 'openpanel-astro',
    buttons: [
      { panel: 'dev', label: 'Developer', emoji: icon('dev') },
      { panel: 'license', label: 'Licenses', emoji: icon('license') },
      { panel: 'server', label: 'Servers', emoji: icon('server') },
      { panel: 'templates', label: 'Templates', emoji: icon('templates') },
      { panel: 'status', label: 'Status', emoji: icon('status') },
    ],
  });
}

export default {
  id: 'astro-dev',
  async render({ ctx, params = {} } = {}) {
    if (!ctx?.grants?.has?.('official') && !ctx?.grants?.has?.('developer')) {
      return {
        embeds: [
          buildEmbed({
            title: '🛠️ Astro Staff & Dev Panel',
            color: COLORS.warning,
            description: 'This panel is only available to Astro staff and developers.',
            footer: 'AstroBot panel · astro dev',
          }),
        ],
        components: [],
      };
    }
    return astroDevPayload(params);
  },
};
