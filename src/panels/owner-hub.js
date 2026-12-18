import { HUB_ADMIN_DESTINATIONS } from '../config/panel-hub.js';
import { COLORS } from '../config/constants.js';
import { hubView } from '../ui/hub-view.js';
import { customId, row, button } from '../ui/components.js';
import { icon } from '../ui/icons.js';

/** Owner panel: every server-owner and administrator tool behind one menu. */
export function ownerHubPayload(params = {}) {
  return hubView({
    id: 'owner-hub',
    title: '👑 Owner Panel',
    description:
      params.notice ??
      'Server owner tools: templates, setup, licenses, plans, analytics, backups, staff roles and every server setting. Admins can use it too; each destination re-checks your role.',
    destinations: HUB_ADMIN_DESTINATIONS,
    highlights:
      'Templates · setup wizard · config · features · licenses · analytics · backups · Admin Scope · staff panel · announcements · events · QR broadcasts · Zone HUDs · signs · shop · kits · VIP store · wipes · status',
    footer: 'AstroBot panel · owner',
    color: COLORS.gold,
    buttons: [
      { panel: 'templates', label: 'Templates', emoji: icon('templates') },
      { panel: 'setup-wizard', label: 'Setup wizard', emoji: icon('hub') },
      { panel: 'config', label: 'Config', emoji: icon('config') },
      { panel: 'license', label: 'Licenses', emoji: icon('license') },
      { panel: 'analytics', label: 'Analytics', emoji: icon('analytics') },
    ],
    extraRows: [
      row(
        button({ id: customId('openpanel-admin', 'admin-scope'), label: 'Admin Scope', emoji: icon('lock'), style: 1 }),
        button({ id: customId('ownertools', 'db-backup'), label: 'Backup database', emoji: icon('item'), style: 2 }),
      ),
    ],
  });
}

export default {
  id: 'owner-hub',
  async render({ params = {} } = {}) {
    return ownerHubPayload(params);
  },
};
