import { HUB_ADMIN_DESTINATIONS } from '../config/panel-hub.js';
import { COLORS } from '../config/constants.js';
import { hubView } from '../ui/hub-view.js';
import { button, customId, row } from '../ui/components.js';
import { icon } from '../ui/icons.js';

/** Admin master hub: every administrator and server-owner tool behind one menu. */
export default {
  id: 'admin-hub',
  async render({ params = {} }) {
    return hubView({
      id: 'admin-hub',
      title: '🛡️ Admin Panel',
      description:
        params.notice ??
        'Administrator tools: announcements, QR broadcasts, signs, polls, configuration, features, VIP store, shop and server operations. Every destination re-checks your role before opening.',
      destinations: HUB_ADMIN_DESTINATIONS,
      highlights:
        'Announcements · QR broadcasts · signs · polls & analytics · config · features · VIP store · shop · kits · templates · game setup · licenses · analytics · wipes · status',
      footer: 'AstroBot panel · admin',
      color: COLORS.gold,
      buttons: [
        { panel: 'setup-wizard', label: 'Setup wizard', emoji: icon('hub') },
        { panel: 'announcements', label: 'Announcements', emoji: icon('announcements') },
        { panel: 'config', label: 'Config', emoji: icon('config') },
        { panel: 'feature-switches', label: 'Features', emoji: icon('switches') },
        { panel: 'vip-store-admin', label: 'VIP store', emoji: icon('vip') },
      ],
      extraRows: [
        row(
          button({ id: customId('ownertools', 'db-backup'), label: 'Backup database', emoji: icon('item'), style: 2 }),
        ),
      ],
    });
  },
};
