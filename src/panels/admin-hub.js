import { HUB_ADMIN_DESTINATIONS } from '../config/panel-hub.js';
import { hubView } from '../ui/hub-view.js';
import { icon } from '../ui/icons.js';

/** Admin master hub: every administrator tool behind one menu. */
export default {
  id: 'admin-hub',
  async render({ params = {} }) {
    return hubView({
      id: 'admin-hub',
      title: '🛡️ Admin Panel',
      description:
        params.notice ??
        'Administrator tools: scheduled announcements, QR broadcasts, signs, polls, configuration, shop and server operations. Every destination re-checks your role before opening.',
      destinations: HUB_ADMIN_DESTINATIONS,
      highlights:
        'Announcements · QR broadcasts · signs · polls & analytics · config · shop · kits · templates · game setup · licenses · analytics · wipes · status',
      footer: 'AstroBot panel · admin',
      buttons: [
        { panel: 'setup-wizard', label: 'Setup wizard', emoji: icon('hub') },
        { panel: 'announcements', label: 'Announcements', emoji: '📣' },
        { panel: 'polls', label: 'Polls', emoji: '📊' },
        { panel: 'config', label: 'Config', emoji: '⚙️' },
      ],
    });
  },
};
