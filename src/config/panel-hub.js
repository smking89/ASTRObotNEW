/**
 * Destinations for every control-panel hub.
 *
 * The hubs exist so players, moderators, admins, server owners, Astro staff and
 * superadmins never need to remember slash commands: every panel is reachable
 * from a menu, and the hub handler re-checks the tier before opening a panel.
 */

export const HUB_PLAYER_DESTINATIONS = Object.freeze([
  { id: 'player-profile', label: 'My profile', emoji: '👤', description: 'Your gamertag, playtime, level, coins, kills and deaths.' },
  { id: 'history', label: 'History', emoji: '📜', description: 'Your personal trophy case and account history.' },
  { id: 'timeline', label: 'Server timeline', emoji: '📅', description: 'The public server archive: wipes, events and milestones.' },
  { id: 'player-actions', label: 'Teleports & Raid', emoji: '📍', description: 'Gather POS, TP Home, team teleports, summons and raid alerts.' },
  { id: 'claim', label: 'Daily, Kits & Rides', emoji: '🎁', description: 'Daily rewards, kit claims, Dial-A-Ride and inventory.' },
  { id: 'shop', label: 'Shop', emoji: '🛒', description: 'Buy kits, items and coin packs.' },
  { id: 'market', label: 'Marketplace', emoji: '🏪', description: 'Trade items, kits and roles with players.' },
  { id: 'freeroles', label: 'Free roles', emoji: '🎭', description: 'Choose self-assignable roles.' },
  { id: 'events', label: 'Events', emoji: '🎪', description: 'Join custom events and The Booth.' },
  { id: 'play', label: 'Games', emoji: '🎮', description: 'Solo or 1v1 casino games.' },
  { id: 'jackpot', label: 'Jackpot', emoji: '🎰', description: 'Progressive jackpot and raffle tickets.' },
  { id: 'coins', label: 'Wallet', emoji: '💰', description: 'Balance, bank and transfers.' },
  { id: 'leaderboards', label: 'Leaderboards', emoji: '🏆', description: 'Top players by metric.' },
  { id: 'battle-pass', label: 'Battle pass', emoji: '🎖️', description: 'Tiers, progress and rewards.' },
  { id: 'progression', label: 'Challenges', emoji: '📈', description: 'Badges and milestones.' },
  { id: 'bounty', label: 'Bounties', emoji: '🎯', description: 'Place and claim bounties.' },
  { id: 'team', label: 'Teams', emoji: '🛡️', description: 'Create or join a clan.' },
  { id: 'lfg', label: 'Looking for group', emoji: '🤝', description: 'Find teammates for the next wipe.' },
  { id: 'referral', label: 'Referrals', emoji: '🎟️', description: 'Invite codes and rewards.' },
  { id: 'support', label: 'Support', emoji: '🎫', description: 'Open a private ticket.' },
]);

export const HUB_MOD_DESTINATIONS = Object.freeze([
  { id: 'mod', label: 'Moderation', emoji: '🔨', description: 'Cases, warnings, bans and appeals.' },
  { id: 'staff', label: 'Staff panel', emoji: '🛡️', description: 'Applications, reports and staff tools.' },
  { id: 'wipe', label: 'Wipes', emoji: '🧨', description: 'Wipe schedules and countdowns.' },
  { id: 'status', label: 'Server status', emoji: '📡', description: 'Live RCON fleet state and uptime.' },
]);

export const HUB_ADMIN_DESTINATIONS = Object.freeze([
  { id: 'server', label: 'Server management', emoji: '🗄️', description: 'Rust servers, status and wipes.' },
  { id: 'announcements', label: 'Announcements', emoji: '📣', description: 'Schedule Discord and in-game messages.' },
  { id: 'events', label: 'Server events', emoji: '🎪', description: 'Configure and start custom events and The Booth.' },
  { id: 'qrbroadcast', label: 'QR broadcasts', emoji: '📺', description: 'Create, test, pause and delete QR broadcast presets by name.' },
  { id: 'zonehud', label: 'Custom Zone HUDs', emoji: '🎨', description: 'Design native zone-entry HUD messages and assign them to existing zones.' },
  { id: 'signs', label: 'Signs', description: 'Build, rebuild and remove entity and neon signs by name.' },
  { id: 'staff', label: 'Staff panel', emoji: '🛡️', description: 'Applications, reports and staff tools.' },
  { id: 'mod', label: 'Moderation', emoji: '🔨', description: 'Cases, warnings and bans.' },
  { id: 'config', label: 'Configuration', emoji: '⚙️', description: 'Every guild setting.' },
  { id: 'feature-switches', label: 'Feature switches', emoji: '⚙️', description: 'Turn server features on or off.' },
  { id: 'shop-admin', label: 'Shop admin', emoji: '🛒', description: 'Currencies, categories and products.' },
  { id: 'shop-manage', label: 'Shop manager', emoji: '📦', description: 'Stock, pricing and product edits.' },
  { id: 'vip-store-admin', label: 'VIP store', emoji: '💎', description: 'Kit prices, images, contents and roles.' },
  { id: 'kit-panel', label: 'Kit management', emoji: '🎒', description: 'Register kits, set prices, roles, triggers and build cards.' },
  { id: 'templates', label: 'Templates', emoji: '🧱', description: 'Apply layouts and repair the server.' },
  { id: 'game-setup', label: 'Game setup', emoji: '🎮', description: 'Casino limits and toggles.' },
  { id: 'streak-admin', label: 'Daily rewards setup', emoji: '🎁', description: 'Build your own login streak, rewards and badge.' },
  { id: 'leaderboard-prizes', label: 'Leaderboard prizes', emoji: '🏆', description: 'Set 1st, 2nd and 3rd prizes for each board.' },
  { id: 'license', label: 'Licenses', emoji: '🔑', description: 'Server licenses and plans.' },
  { id: 'analytics', label: 'Analytics', emoji: '📊', description: 'Activity and economy metrics.' },
  { id: 'market-admin', label: 'Marketplace admin', emoji: '🏪', description: 'Fees, treasury and seller analytics.' },
  { id: 'onboarding', label: 'Onboarding', emoji: '👋', description: 'Welcome, verification and roles.' },
  { id: 'polls', label: 'Polls', emoji: '📊', description: 'Create polls and view voter analytics.' },
  { id: 'wipe', label: 'Wipes', emoji: '🧨', description: 'Wipe schedules and countdowns.' },
  { id: 'status', label: 'Server status', emoji: '📡', description: 'Live RCON fleet state and uptime.' },
]);



export const HUB_ASTRO_DESTINATIONS = Object.freeze([
  { id: 'license', label: 'Licenses', emoji: '🔑', description: 'Server licenses, plans and renewals.' },
  { id: 'analytics', label: 'Platform analytics', emoji: '📊', description: 'Activity and economy metrics.' },
  { id: 'status', label: 'Fleet status', emoji: '📡', description: 'Every connected RCON server.' },
  { id: 'market-admin', label: 'Marketplace admin', emoji: '🏪', description: 'Fees, treasury and seller analytics.' },
  { id: 'polls', label: 'Polls', emoji: '📊', description: 'Community polls and analytics.' },
  { id: 'announcements', label: 'Announcements', emoji: '📣', description: 'Platform-wide scheduled messages.' },
  { id: 'qrbroadcast', label: 'QR broadcasts', emoji: '📺', description: 'Create, test, pause and delete QR broadcast presets by name.' },
  { id: 'zonehud', label: 'Custom Zone HUDs', emoji: '🎨', description: 'Design native zone-entry HUD messages and assign them to existing zones.' },
  { id: 'signs', label: 'Signs', description: 'Build, rebuild and remove entity and neon signs by name.' },
  { id: 'templates', label: 'Templates', emoji: '🧱', description: 'Official layout templates.' },
]);

/**
 * Astro staff and developer panel: every platform and developer tool in one
 * menu. The openpanel-astro handler gates `dev` and `superadmin-hub` to the
 * developer allowlist and the rest to Astro staff or developers.
 */
export const HUB_DEV_DESTINATIONS = Object.freeze([
  { id: 'dev', label: 'Developer tools', emoji: '🛠️', description: 'Guild approval, licenses and memberships.' },
  { id: 'license', label: 'Licenses', emoji: '🔑', description: 'Every server license and plan.' },
  { id: 'server', label: 'Server management', emoji: '🗄️', description: 'RCON fleet and global servers.' },
  { id: 'config', label: 'Configuration', emoji: '⚙️', description: 'Every guild setting.' },
  { id: 'templates', label: 'Templates', emoji: '🧱', description: 'Official layouts and repair tools.' },
  { id: 'announcements', label: 'Announcements', emoji: '📣', description: 'Platform-wide scheduled messages.' },
  { id: 'analytics', label: 'Platform analytics', emoji: '📊', description: 'Activity and economy metrics.' },
  { id: 'market-admin', label: 'Marketplace admin', emoji: '🏪', description: 'Fees, treasury and seller analytics.' },
  { id: 'status', label: 'Fleet status', emoji: '📡', description: 'Every connected RCON server.' },
  { id: 'wipe', label: 'Wipes', emoji: '🧨', description: 'Wipe schedules and countdowns.' },
  { id: 'polls', label: 'Polls', emoji: '📊', description: 'Polls and voter analytics.' },
  { id: 'qrbroadcast', label: 'QR broadcasts', emoji: '📺', description: 'Repeating in-game QR broadcast presets.' },
  { id: 'zonehud', label: 'Custom Zone HUDs', emoji: '🎨', description: 'Design and assign native zone-entry HUD messages.' },
  { id: 'signs', label: 'Signs', description: 'Build, rebuild and remove entity and neon signs.' },
]);

export const HUB_SUPERADMIN_DESTINATIONS = Object.freeze([
  { id: 'dev', label: 'Developer tools', emoji: '🛠️', description: 'Guild approval, licenses and memberships.' },
  { id: 'license', label: 'Licenses', emoji: '🔑', description: 'Every server license and plan.' },
  { id: 'server', label: 'Server management', emoji: '🗄️', description: 'RCON fleet and global servers.' },
  { id: 'config', label: 'Configuration', emoji: '⚙️', description: 'Every guild setting.' },
  { id: 'templates', label: 'Templates', emoji: '🧱', description: 'Layouts and repair tools.' },
  { id: 'announcements', label: 'Announcements', emoji: '📣', description: 'Scheduled Discord and in-game messages.' },
  { id: 'analytics', label: 'Analytics', emoji: '📊', description: 'Platform activity and economy.' },
  { id: 'market-admin', label: 'Marketplace admin', emoji: '🏪', description: 'Fees, treasury and seller analytics.' },
  { id: 'status', label: 'Fleet status', emoji: '📡', description: 'Live server state and uptime.' },
  { id: 'wipe', label: 'Wipes', emoji: '🧨', description: 'Wipe schedules and countdowns.' },
  { id: 'polls', label: 'Polls', emoji: '📊', description: 'Polls and voter analytics.' },
]);

/**
 * Hub id → its destination menu and the tier that may use it. Gating per hub
 * matters because ids such as `polls`, `announcements` and `templates`
 * appear in several menus; a single merged map would give them the strictest
 * tier and lock admins out of their own hub.
 */
export const HUB_SETS = Object.freeze({
  hub: { tier: 'player', destinations: HUB_PLAYER_DESTINATIONS },
  'staff-hub': { tier: 'staff', destinations: HUB_MOD_DESTINATIONS },
  'admin-hub': { tier: 'admin', destinations: HUB_ADMIN_DESTINATIONS },
  'owner-hub': { tier: 'admin', destinations: HUB_ADMIN_DESTINATIONS },
  'astro-hub': { tier: 'official', destinations: HUB_ASTRO_DESTINATIONS },
  'astro-dev': { tier: 'official', destinations: HUB_DEV_DESTINATIONS },
  'superadmin-hub': { tier: 'developer', destinations: HUB_SUPERADMIN_DESTINATIONS },
});
