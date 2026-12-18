import { ValidationError } from '../core/errors.js';
import { hasAccess, hasOwnerAdminAccess } from '../core/permissions.js';
import { HUB_MOD_DESTINATIONS } from '../config/panel-hub.js';
import { canViewAnalytics } from '../services/analytics-access.js';
import { isAdminScopeOwner } from '../services/admin-scope.js';

const STAFF_TIER_PANELS = new Set([...HUB_MOD_DESTINATIONS.map((entry) => entry.id), 'staff-hub']);

/**
 * Entry point for the staff master panel's buttons.
 *
 * The buttons only carry a panel id and the click is gated on the admin grant,
 * so a posted staff card never exposes an admin tool to a player.
 */
export const STAFF_PANELS = new Set([
  'templates',
  'shop-admin',
  'config',
  'node-spawners',
  'mod',
  'staff',
  'staff-hub',
  'license',
  'game-setup',
  'analytics',
  'automations',
  'streak-admin',
  'login-streak',
  'market-admin',
  'onboarding',
  'welcome-card',
  'polls',
  'reaction-roles',
  'announcements',
  'qrbroadcast',
  'zonehud',
  'signs',
  'admin-hub',
  'owner-hub',
  'admin-scope',
  'feature-switches',
  'astro-hub',
  'server',
  'setup-wizard',
  'events',
  'shop-manage',
  'vip-store-admin',
  'kit-panel',
  'leaderboard-prizes',
  'wipe',
  'status',
]);

export default {
  id: 'openpanel-admin',
  access: 'player',
  async execute(ctx) {
    const panelId = String(ctx.args?.[0] ?? '').trim();
    // Analytics has its own rule: an owner or a configured Co-Owner role may
    // open it without the wider admin grant.
    if (panelId === 'analytics') {
      if (!canViewAnalytics(ctx)) throw new ValidationError('That panel is for the server owner and co-owners only.');
    } else if (panelId === 'admin-scope') {
      if (!(await isAdminScopeOwner(ctx))) throw new ValidationError('Admin Scope is for the Server Owner only.');
    } else if (panelId === 'kit-panel' || panelId === 'owner-hub') {
      if (!hasOwnerAdminAccess(ctx)) throw new ValidationError('That panel is for the server owner and admins only.');
    } else if (STAFF_TIER_PANELS.has(panelId)) {
      if (!hasAccess(ctx.grants, 'staff')) throw new ValidationError('That panel is for staff only.');
    } else if (!hasAccess(ctx.grants, 'admin')) {
      throw new ValidationError('That panel is for staff only.');
    }
    if (!STAFF_PANELS.has(panelId)) throw new ValidationError('That panel is not available from this button.');
    return ctx.panel(panelId);
  },
};
