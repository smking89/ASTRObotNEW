import { PermissionFlagsBits } from 'discord.js';
import { LIBRARY_PRESETS } from './template-library.js';
import { STAFF_PERMISSIONS, withCoreRoles } from './role-catalog.js';
import {
  SUPPORT,
  SUPPORT_PERMISSIONS,
  botOwnerSupportOverwrites,
  playerSupportOverwrites,
} from './support.js';

/**
 * Predefined server layouts.
 *
 * These ship with the bot so an owner can build a complete Rust community
 * structure without hand-making every role and channel. They use the same
 * payload shape as captured templates, so applyGuildTemplate() treats them
 * exactly like a saved snapshot: additive, matched by name, never destructive.
 */

const bits = (...names) => names.reduce((acc, name) => acc | PermissionFlagsBits[name], 0n).toString();

const CHANNEL_TYPE = Object.freeze({ text: 0, voice: 2, announcement: 5, forum: 15 });

const ADMIN_PERMS = bits('Administrator');
const MOD_PERMS = STAFF_PERMISSIONS.moderator;
const STAFF_PERMS = bits('ManageMessages', 'ModerateMembers');

const OWNER_PERMS = STAFF_PERMISSIONS.owner;
const NETWORK_ADMIN_PERMS = bits(
  'ManageGuild',
  'ManageRoles',
  'ManageChannels',
  'ManageMessages',
  'KickMembers',
  'BanMembers',
  'ModerateMembers',
  'ViewAuditLog',
  'ManageWebhooks',
);
const NETWORK_MOD_PERMS = STAFF_PERMISSIONS.moderator;
const SUPPORT_PERMS = bits(
  'ManageMessages',
  'ModerateMembers',
  'ManageThreads',
  'CreatePublicThreads',
  'CreatePrivateThreads',
  'SendMessagesInThreads',
);

// These four roles belong to the official AstroBot guild only. They are
// deliberately excluded from templates applied anywhere else.
export const OFFICIAL_STAFF_ROLES = Object.freeze([
  'AstroBot Owner',
  'AstroBot Administrator',
  'AstroBot Moderator',
  'Support Team',
]);

// Channels that only belong in the official AstroBot guild: the invite card,
// bot update notes and panel previews. A customer layout never gets them.
export const OFFICIAL_ONLY_CHANNELS = Object.freeze([
  'add-astrobot',
  'bot-updates',
  'bot-previews',
  'bot-proxies',
]);

// Branded names in the official layouts. A customer server gets the neutral
// name, so its layout looks like that server and not like AstroBot.
export const CUSTOMER_CHANNEL_NAMES = Object.freeze({
  'astrobot-panel': 'control-panel',
  'astrobot-staff': 'staff-panel',
  'astro-staff': 'staff-panel',
  'astro-features': 'features',
  'astro-wiki': 'wiki',
  'astro-rules': 'rules',
});

export const CUSTOMER_CATEGORY_NAMES = Object.freeze({
  'astrobot operations': 'Server Operations',
  'astro-staff': 'Staff',
});

// Plan and membership roles ship with every layout, including customer
// servers. Only the AstroBot staff roles above stay in the developer guild.
export const OFFICIAL_PLAN_ROLES = Object.freeze([
  'ASTRO PRO',
  'VIP',
  'Donator',
  'Business',
  'Creator',
]);

// Assigned server staff roles are normal template roles and may be created in
// any community server alongside the premium, kit and community roles.
const STAFF_ROLES = Object.freeze([
  ...OFFICIAL_STAFF_ROLES,
  'Server Owner',
  'Server Admin',
  'Server Moderator',
]);

// Template permissions come from the shared support rules.
const VIEW_AND_TALK = SUPPORT_PERMISSIONS.talk.toString();
const READ_ONLY = SUPPORT_PERMISSIONS.read.toString();

/** @everyone cannot see the staff category. */
const STAFF_CATEGORY_OVERWRITES = Object.freeze([
  Object.freeze({ type: 'role', name: '@everyone', allow: '0', deny: bits('ViewChannel') }),
]);

/** Live players-queue channels: view only for players and staff. */
const READ_ONLY_CHANNEL_OVERWRITES = Object.freeze([
  Object.freeze({
    type: 'role',
    name: '@everyone',
    allow: READ_ONLY,
    deny: bits(
      'SendMessages',
      'SendMessagesInThreads',
      'CreatePublicThreads',
      'CreatePrivateThreads',
      'AddReactions',
      'AttachFiles',
      'EmbedLinks',
    ),
  }),
  ...STAFF_ROLES.map((name) =>
    Object.freeze({
      type: 'role',
      name,
      allow: READ_ONLY,
      deny: bits(
        'SendMessages',
        'SendMessagesInThreads',
        'CreatePublicThreads',
        'CreatePrivateThreads',
        'AddReactions',
        'AttachFiles',
        'EmbedLinks',
      ),
    }),
  ),
]);

const PLAYER_SUPPORT_OVERWRITES = Object.freeze(playerSupportOverwrites());

/** The bot-owner panel is hidden from players and staff. */
const BOT_OWNER_SUPPORT_OVERWRITES = Object.freeze(botOwnerSupportOverwrites());

const role = (name, color, permissions = '0', extra = {}) => ({
  name,
  color: typeof color === 'string' ? Number.parseInt(color.replace('#', ''), 16) : color,
  hoist: false,
  mentionable: false,
  permissions,
  ...extra,
});

const text = (name, parentName, topic = undefined) => ({
  name,
  type: CHANNEL_TYPE.text,
  parentName,
  ...(topic ? { topic } : {}),
});

const category = (name, overwrites = []) => ({ name, overwrites });

/**
 * Every built-in layout must be usable on its own.
 *
 * The essentials layer fills in the core structure a community needs — not
 * just decorative extras — and reuses an existing equivalent by name pattern
 * so a template with `server-rules` does not also get a second `rules`
 * channel. It is applied to the hand-written presets and the library presets.
 */
const ESSENTIAL_ROLE_SPECS = Object.freeze([
  {
    key: 'admin',
    match: /\b(admin|administrator)s?\b/i,
    fallback: () => role('Admin', 0xe74c3c, NETWORK_ADMIN_PERMS, { hoist: true, mentionable: true }),
  },
  {
    key: 'moderator',
    match: /\b(moderator|mod)s?\b/i,
    fallback: () => role('Moderator', 0xe67e22, MOD_PERMS, { hoist: true }),
  },
  {
    key: 'staff',
    match: /\b(staff|support team|support|manager|producer)\b/i,
    fallback: () => role('Staff', 0x3498db, STAFF_PERMS, { hoist: true }),
  },
  // Dial-A-Ride roles, matching the rider / pilot / driver split used by the
  // vehicle categories and Quick Chat. Every layout gets them so vehicle role
  // gates work out of the box.
  {
    key: 'rider',
    match: /\brider(s)?\b/i,
    fallback: () => role('Rider', 0x16a085),
  },
  {
    key: 'pilot',
    match: /\bpilot(s)?\b/i,
    fallback: () => role('Pilot', 0x2980b9),
  },
  {
    key: 'driver',
    match: /\bdriver(s)?\b/i,
    fallback: () => role('Driver', 0x27ae60),
  },
  { key: 'member', match: /\bmember\b/i, fallback: () => role('Member', 0x95a5a6) },
]);

const ESSENTIAL_STAFF_MATCH = /\b(owner|admin|administrator|moderator|mod|staff|support|manager|producer|stream team)\b/i;

/**
 * Every built-in layout ships four categories:
 * - Server: this server's public channels and local feeds
 * - Global: the network-wide player count/queue and killfeed
 * - Support: ticket panels and ticket channels
 * - Staff: private owner, admin and moderator command panels
 */
const ESSENTIAL_CATEGORY_SPECS = Object.freeze([
  {
    key: 'server',
    match: /^server$|^community$|^info|^start|^official$/i,
    fallback: () => category('Server'),
  },
  {
    key: 'global',
    match: /\b(global|network)\b/i,
    fallback: () => category('Global'),
  },
  {
    key: 'support',
    match: /\b(support|tickets?)\b/i,
    fallback: () => category('Support'),
  },
  {
    key: 'staff',
    match: /staff|moderation|management|team|operations/i,
    fallback: () => category('Staff', STAFF_CATEGORY_OVERWRITES),
  },
]);

const ESSENTIAL_CHANNEL_SPECS = Object.freeze([
  {
    key: 'welcome',
    parent: 'server',
    types: [CHANNEL_TYPE.text],
    match: /welcome|start.here|introductions?/i,
    build: (parent) => text('welcome', parent, 'Welcome to the server — read the rules, pick roles and open the Player Panel.'),
  },
  {
    key: 'bot-updates',
    parent: 'server',
    types: [CHANNEL_TYPE.text],
    match: /bot.?updates?|changelog|release.?notes/i,
    build: (parent) => ({
      ...text('bot-updates', parent, 'Hotfixes and updates for AstroBot.'),
      overwrites: [
        {
          type: 'role',
          name: '@everyone',
          allow: READ_ONLY,
          deny: bits('SendMessages', 'CreatePublicThreads', 'SendMessagesInThreads'),
        },
      ],
    }),
  },
  {
    key: 'general',
    parent: 'server',
    types: [CHANNEL_TYPE.text],
    match: /\b(general|talk)\b|general.chat|main.chat|community.chat/i,
    build: (parent) => text('general-chat', parent, 'General chat.'),
  },
  {
    key: 'players-queue',
    parent: 'server',
    types: [CHANNEL_TYPE.text],
    match: /^(?!.*global).*players?[- .]?queue/i,
    build: (parent) => ({
      ...text('players-queue', parent, 'Live player count and queue for this server from serverinfo. Read only; the name updates automatically.'),
      overwrites: READ_ONLY_CHANNEL_OVERWRITES,
    }),
  },
  {
    key: 'global-queue',
    parent: 'global',
    types: [CHANNEL_TYPE.text],
    match: /global.*players?[- .]?queue/i,
    build: (parent) => ({
      ...text('global-players-queue', parent, 'Combined live player count and queue across all connected servers. Read only; the name updates automatically.'),
      overwrites: READ_ONLY_CHANNEL_OVERWRITES,
    }),
  },
  {
    key: 'support',
    parent: 'support',
    types: [CHANNEL_TYPE.text],
    match: /^(?!.*bot.owner).*\b(support|tickets?)\b/i,
    build: (parent) => ({
      ...text(SUPPORT.playerChannel, parent, 'Open a private support ticket with the buttons below.'),
      overwrites: PLAYER_SUPPORT_OVERWRITES,
    }),
  },
  {
    key: 'killfeed',
    configKey: 'killfeed',
    parent: 'server',
    types: [CHANNEL_TYPE.text],
    match: /^(?!.*global).*killfeed/i,
    build: (parent) => ({
      ...text('killfeed', parent, 'Local PvP killfeed for this server.'),
      configKey: 'killfeed',
    }),
  },
  {
    key: 'global-killfeed',
    configKey: 'global-killfeed',
    parent: 'global',
    types: [CHANNEL_TYPE.text],
    match: /global.*killfeed/i,
    build: (parent) => ({
      ...text('killfeed', parent, 'Global killfeed from every connected AstroBot server.'),
      configKey: 'global-killfeed',
    }),
  },
  {
    key: 'staff-panel',
    parent: 'staff',
    types: [CHANNEL_TYPE.text],
    match: /astrobot.staff|staff.panel|admin.panel/i,
    build: (parent) => text('astrobot-staff', parent, 'Staff control panel — Owner, Admin and Staff panels. Astro staff and developers use the Astro Staff & Dev Panel.'),
  },
  {
    key: 'panel',
    parent: 'server',
    types: [CHANNEL_TYPE.text],
    match: /astrobot.panel|control.panel|bot.panel/i,
    build: (parent) => ({
      ...text('astrobot-panel', parent, 'AstroBot Player Panel — teleports, raids, rewards, kits, games, profile, history and support.'),
      // Read-only for players; AstroBot posts with its own permissions.
      overwrites: [{ type: 'role', name: '@everyone', allow: READ_ONLY, deny: bits('SendMessages') }],
    }),
  },
]);

/** Staff tiers every layout ships with, so staff channels always resolve. */
const ESSENTIAL_STAFF_ROLE_NAMES = Object.freeze(['Server Owner', 'Server Admin', 'Server Moderator']);

const staffRoleFallback = (name) => {
  // Fallback staff roles use deeper shades, so they never share a colour with
  // a template's own Owner, Admin or Moderator role.
  if (name === 'Server Owner') return role('Server Owner', 0xc27c0e, OWNER_PERMS, { hoist: true, mentionable: true });
  if (name === 'Server Admin') return role('Server Admin', 0x992d22, NETWORK_ADMIN_PERMS, { hoist: true });
  return role('Server Moderator', 0xa84300, MOD_PERMS, { hoist: true });
};

const EMOJI_SEPARATOR = '・';

const CATEGORY_EMOJI = Object.freeze({
  info: '📢',
  information: '📢',
  'network-information': '📢',
  official: '📢',
  'start-here': '🚀',
  community: '💬',
  'network-community': '💬',
  supporters: '💎',
  'global-status': '🌐',
  'network-status': '🌐',
  global: '🌐',
  'server-status': '📊',
  'server-activity': '📈',
  'rust-server': '🎮',
  server: '🎮',
  'server-01': '🎮',
  'astrobot-operations': '🤖',
  staff: '🛠️',
  'astro-staff': '🛠️',
  'staff-operations': '🛠️',
  'network-staff': '🛠️',
  'stream-team': '🎥',
  'production-team': '🎬',
  management: '📋',
  support: '🎫',
  clans: '🤝',
  'creator-network': '🤝',
  partnerships: '🤝',
  'live-streams': '🔴',
  'latest-content': '🎬',
  content: '🎬',
});

const CHANNEL_EMOJI = Object.freeze({
  welcome: '👋',
  rules: '📜',
  'community-rules': '📜',
  'server-rules': '📜',
  'network-rules': '📜',
  announcements: '📢',
  'server-announcements': '📢',
  'network-announcements': '📢',
  'official-announcements': '📢',
  'staff-announcements': '📢',
  'team-announcements': '📢',
  'management-announcements': '📢',
  'partnership-announcements': '📢',
  'bot-updates': '🤖',
  'bot-previews': '📸',
  'player-profiles': '👤',
  'add-astrobot': '➕',
  'server-info': '📄',
  'server-information': '📄',
  'network-information': '📄',
  'wipe-schedule': '🗓️',
  'wipe-information': '🗓️',
  'global-players-queue': '👥',
  'players-queue': '👥',
  'network-players-queue': '👥',
  killfeed: '💀',
  'global-killfeed': '💀',
  'pve-feed': '🐺',
  'raid-alerts': '🚨',
  leaderboard: '🏆',
  leaderboards: '🏆',
  'link-account': '🔗',
  shop: '🛒',
  store: '🛒',
  general: '💬',
  talk: '💬',
  'general-chat': '💬',
  'server-chat': '💬',
  clips: '🎬',
  'stream-clips': '🎬',
  'stream-highlights': '⭐',
  'screenshots-and-clips': '📸',
  'clips-and-screenshots': '📸',
  'community-media': '📸',
  'base-showcase': '🏠',
  suggestions: '💡',
  'content-suggestions': '💡',
  'clan-recruitment': '🤝',
  'team-logs': '📜',
  rewards: '🎁',
  events: '🎉',
  'network-events': '🎉',
  'player-support': '🎟️',
  'bot-owner-support': '👑',
  'vip-chat': '💎',
  'vip-store': '🛍️',
  'player-feed': '📊',
  'staff-commands': '⚙️',
  'admin-commands': '🛠️',
  'moderation-commands': '🛠️',
  'staff-chat': '🔒',
  'team-chat': '🔒',
  'management-chat': '🔒',
  'network-staff-chat': '🔒',
  'supporter-chat': '💬',
  'staff-logs': '📋',
  'moderation-logs': '📋',
  'network-logs': '📋',
  applications: '📝',
  'astro-features': '✨',
  'astro-wiki': '📚',
  'astrobot-panel': '🖥️',
  'astrobot-staff': '🛡️',
  'looking-for-group': '🔎',
  partners: '🤝',
  'social-links': '🔗',
  'stream-schedule': '📅',
  'content-schedule': '📅',
  'live-now': '🔴',
  introductions: '👋',
  memes: '😂',
  'supporter-news': '📰',
  'exclusive-rewards': '🎁',
  'stream-planning': '🗂️',
  'content-planning': '🗂️',
  'campaign-planning': '🗂️',
  'new-uploads': '📤',
  'youtube-videos': '▶️',
  'video-premieres': '🍿',
  'collaboration-requests': '🤝',
  'creator-network': '🌐',
  'looking-for-creators': '🔍',
  'content-ideas': '💡',
  'important-updates': '📌',
  'latest-content': '🎬',
  'video-releases': '🎥',
  'community-submissions': '📥',
  'brand-collaborations': '🤝',
  'business-enquiries': '💼',
  'server-status': '🟢',
  'server-statistics': '📊',
  'network-statistics': '📊',
  'general-vc': '🔊',
  'general-voice': '🔊',
  'raid-vc': '🎙️',
  'staff-vc': '🔐',
  'teams-vc': '🔉',
  afk: '💤',
});

function templateKey(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
}

function hasLeadingEmoji(value) {
  return /^[^\p{L}\p{N}]/u.test(String(value ?? ''));
}

function emojiForCategory(name) {
  const key = templateKey(name);
  if (CATEGORY_EMOJI[key]) return CATEGORY_EMOJI[key];
  if (/operations|astrobot/.test(key)) return '🤖';
  if (/support|ticket/.test(key)) return '🎫';
  if (/staff|team|management|production/.test(key)) return '🛠️';
  if (/global|network-status/.test(key)) return '🌐';
  if (/status/.test(key)) return '📊';
  if (/activity/.test(key)) return '📈';
  if (/stream|content|latest/.test(key)) return '🎬';
  if (/community|chat|supporters/.test(key)) return '💬';
  if (/rust|server/.test(key)) return '🎮';
  if (/creator|partner|clan/.test(key)) return '🤝';
  if (/info|official|start/.test(key)) return '📢';
  return '📁';
}

function emojiForChannel(name, type) {
  const key = templateKey(name);
  if (CHANNEL_EMOJI[key]) return CHANNEL_EMOJI[key];
  if (type === CHANNEL_TYPE.voice) return '🔊';
  if (/killfeed/.test(key)) return '💀';
  if (/support|ticket/.test(key)) return '🎟️';
  if (/queue|player/.test(key)) return '👥';
  if (/log/.test(key)) return '📋';
  if (/staff|admin|moderation/.test(key)) return '🛠️';
  if (/announce/.test(key)) return '📢';
  if (/rule/.test(key)) return '📜';
  if (/clip|screenshot|media|video/.test(key)) return '🎬';
  if (/leaderboard/.test(key)) return '🏆';
  if (/shop|store/.test(key)) return '🛒';
  if (/suggest|idea/.test(key)) return '💡';
  if (/partner/.test(key)) return '🤝';
  return '✨';
}

function decorateCategoryName(name) {
  const raw = String(name ?? '').trim();
  if (!raw || hasLeadingEmoji(raw)) return raw;
  return `${emojiForCategory(raw)}${EMOJI_SEPARATOR}${raw}`;
}

function decorateChannelName(name, type) {
  const raw = String(name ?? '').trim();
  if (!raw || hasLeadingEmoji(raw)) return raw;
  return `${emojiForChannel(raw, type)}${EMOJI_SEPARATOR}${raw}`;
}

function addEssentials(template) {
  const payload = template?.payload ?? {};
  let roles = [...(payload.roles ?? [])];
  for (const spec of ESSENTIAL_ROLE_SPECS) {
    if (!roles.some((entry) => spec.match.test(String(entry.name ?? '')))) roles.push(spec.fallback());
  }

  // Staff tiers and kit access roles belong to every layout: staff channels
  // grant them access and the shop hands kits out through them.
  const exactNames = new Set(roles.map((entry) => String(entry.name ?? '').toLowerCase()));
  for (const name of ESSENTIAL_STAFF_ROLE_NAMES) {
    if (exactNames.has(name.toLowerCase())) continue;
    roles.push(staffRoleFallback(name));
    exactNames.add(name.toLowerCase());
  }
  for (const kitRole of KIT_ROLES) {
    if (exactNames.has(kitRole.name.toLowerCase())) continue;
    roles.push({ ...kitRole });
    exactNames.add(kitRole.name.toLowerCase());
  }

  // One shared core list for both template families: every layout carries the
  // same staff, plan, verified and bot role names.
  roles = withCoreRoles(roles);

  const lower = (value) => String(value ?? '').trim().toLowerCase();
  const staffRoleNames = roles
    .map((entry) => String(entry.name ?? ''))
    .filter((name) => ESSENTIAL_STAFF_MATCH.test(name));
  const ownerRoleNames = roles
    .map((entry) => String(entry.name ?? ''))
    .filter((name) => /\bowner\b/i.test(name));
  const mergeRoleOverwrites = (overwrites, roleNames, everyone) => {
    const next = [...(overwrites ?? [])];
    const covered = new Set(next.map((entry) => lower(entry.name)));
    const everyoneIndex = next.findIndex((entry) => lower(entry.name) === '@everyone');
    if (everyoneIndex >= 0) next[everyoneIndex] = everyone;
    else next.unshift(everyone);
    covered.add('@everyone');
    for (const name of roleNames) {
      if (!name || covered.has(lower(name))) continue;
      next.push({ type: 'role', name, allow: VIEW_AND_TALK, deny: '0' });
      covered.add(lower(name));
    }
    return next;
  };
  const mergeSupportOverwrites = (overwrites, roleNames) =>
    mergeRoleOverwrites(overwrites, roleNames, {
      type: 'role',
      name: '@everyone',
      allow: SUPPORT_PERMISSIONS.read.toString(),
      deny: SUPPORT_PERMISSIONS.blockPosts.toString(),
    });
  const mergeOwnerOverwrites = (overwrites, roleNames) =>
    mergeRoleOverwrites(overwrites, roleNames, {
      type: 'role',
      name: '@everyone',
      allow: '0',
      deny: SUPPORT_PERMISSIONS.hide.toString(),
    });

  const categories = [...(payload.categories ?? [])];
  const categoryNames = new Map();
  const categoryByKey = new Map();
  for (const spec of ESSENTIAL_CATEGORY_SPECS) {
    let match = categories.find((entry) => spec.match.test(templateKey(entry.name)));
    if (!match) {
      match = spec.fallback();
      categories.push(match);
    }
    if (spec.key === 'staff') {
      // Staff channels must be visible to the roles this template creates.
      const overwrites = [...(match.overwrites ?? [])];
      const covered = new Set(overwrites.map((entry) => lower(entry.name)));
      for (const name of staffRoleNames) {
        if (!name || covered.has(lower(name))) continue;
        overwrites.push({ type: 'role', name, allow: VIEW_AND_TALK, deny: '0' });
        covered.add(lower(name));
      }
      const index = categories.indexOf(match);
      match = { ...match, overwrites };
      if (index >= 0) categories[index] = match;
    }
    if (spec.key === 'support') {
      // The Support category is public and read-only; ticket channels stay private.
      const index = categories.indexOf(match);
      match = { ...match, overwrites: mergeSupportOverwrites(match.overwrites, staffRoleNames) };
      if (index >= 0) categories[index] = match;
    }
    categoryNames.set(spec.key, match.name);
    categoryByKey.set(spec.key, match);
  }
  // Keep the four essential folders in a stable order; extra folders stay last.
  const essentialCategoryNames = new Set([...categoryByKey.values()].map((entry) => entry.name));
  const orderedCategories = ESSENTIAL_CATEGORY_SPECS.map((spec) => categoryByKey.get(spec.key)).filter(Boolean);
  for (const entry of categories) if (!essentialCategoryNames.has(entry.name)) orderedCategories.push(entry);
  categories.length = 0;
  categories.push(...orderedCategories);

  const channels = [...(payload.channels ?? [])];
  const channelNames = new Map();
  for (const spec of ESSENTIAL_CHANNEL_SPECS) {
    const existing = channels.find((entry) => {
      if (!spec.types.includes(entry.type)) return false;
      if (spec.configKey) return entry.configKey === spec.configKey;
      return spec.match.test(String(entry.name ?? ''));
    });
    if (existing) {
      channelNames.set(spec.key, existing.name);
      const index = channels.indexOf(existing);
      if (index < 0) continue;
      let next = existing;
      if (spec.key === 'players-queue' || spec.key === 'global-queue') {
        next = { ...next, overwrites: READ_ONLY_CHANNEL_OVERWRITES };
      }
      // Both killfeed boards use the same display name. Keep their roles apart
      // with configKey, not words in the channel name.
      if (spec.configKey) {
        next = { ...next, name: 'killfeed', configKey: spec.configKey };
      }
      const parentName = categoryNames.get(spec.parent);
      if (parentName && next.parentName !== parentName) {
        next = { ...next, parentName };
      }
      if (next !== existing) channels[index] = next;
      continue;
    }
    const channel = spec.build(categoryNames.get(spec.parent));
    channels.push(channel);
    channelNames.set(spec.key, channel.name);
  }

  // Support channels must grant the template's real staff and owner roles.
  // The plain "Staff" and "Bot Owner" names do not exist in every layout, so
  // merge the roles the template actually creates.
  const supportChannelName = channelNames.get('support');
  const supportChannelIndex = channels.findIndex(
    (entry) =>
      supportChannelName &&
      entry.type === CHANNEL_TYPE.text &&
      lower(entry.name) === lower(supportChannelName),
  );
  if (supportChannelIndex >= 0) {
    channels[supportChannelIndex] = {
      ...channels[supportChannelIndex],
      overwrites: mergeSupportOverwrites(channels[supportChannelIndex].overwrites, staffRoleNames),
    };
  }
  const botOwnerIndex = channels.findIndex((entry) => /bot.owner.support/i.test(String(entry.name ?? '')));
  if (botOwnerIndex >= 0) {
    channels[botOwnerIndex] = {
      ...channels[botOwnerIndex],
      parentName: categoryNames.get('support') ?? channels[botOwnerIndex].parentName,
      overwrites: mergeOwnerOverwrites(channels[botOwnerIndex].overwrites, ownerRoleNames),
    };
    // Put the public player ticket panel first, then the private bot-owner panel.
    if (botOwnerIndex < supportChannelIndex) {
      const [ownerEntry] = channels.splice(botOwnerIndex, 1);
      channels.splice(supportChannelIndex, 0, ownerEntry);
    }
  }

  const panels = [...(payload.panels ?? [])];
  const panelTypes = new Set(
    panels.map((entry) => (String(entry?.type ?? '').toLowerCase() === 'tickets' ? 'support' : String(entry?.type ?? '').toLowerCase())),
  );
  for (const type of ['support', 'hub', 'staff-hub', 'admin-hub', 'owner-hub']) {
    if (panelTypes.has(type)) continue;
    // One Player Panel card lives in the control-panel channel. Staff Panel,
    // Admin Panel and Owner Panel cards share the private staff panel channel.
    const channelName =
      type === 'hub'
        ? channelNames.get('panel') ?? channelNames.get('general')
        : type === 'staff-hub' || type === 'admin-hub' || type === 'owner-hub'
          ? channelNames.get('staff-panel') ?? channelNames.get('staff-chat')
          : channelNames.get(type);
    if (!channelName) continue;
    panels.push({ type, channelName });
    panelTypes.add(type);
  }

  const staffRoles = new Set(payload.staffRoles ?? []);
  for (const entry of roles) {
    if (ESSENTIAL_STAFF_MATCH.test(String(entry.name ?? ''))) staffRoles.add(entry.name);
  }

  const categoryNamesByKey = new Map();
  const decoratedCategories = categories.map((entry) => {
    const original = String(entry.name ?? '');
    const next = decorateCategoryName(original);
    const key = templateKey(original);
    if (key && !categoryNamesByKey.has(key)) categoryNamesByKey.set(key, next);
    return next === entry.name ? entry : { ...entry, name: next };
  });

  const channelNamesByKey = new Map();
  const decoratedChannels = channels.map((entry) => {
    const original = String(entry.name ?? '');
    const next = decorateChannelName(original, entry.type);
    const key = templateKey(original);
    if (key && !channelNamesByKey.has(key)) channelNamesByKey.set(key, next);
    const parentKey = entry.parentName ? templateKey(entry.parentName) : '';
    const parentName = parentKey ? categoryNamesByKey.get(parentKey) : null;
    if (parentName && parentName !== entry.parentName) return { ...entry, name: next, parentName };
    return next === entry.name ? entry : { ...entry, name: next };
  });

  const decoratedPanels = panels.map((entry) => {
    if (!entry?.channelName) return entry;
    const mapped = channelNamesByKey.get(templateKey(entry.channelName));
    return mapped && mapped !== entry.channelName ? { ...entry, channelName: mapped } : entry;
  });

  const featureRoleKeys = [
    'shop', 'market', 'play', 'lfg', 'claim', 'battlePass', 'team', 'bounty',
    'challenges', 'referrals', 'leaderboards', 'events', 'support',
    'moderation', 'freeroles', 'dialARide',
  ];
  const defaultFeatureRoles = Object.fromEntries(featureRoleKeys.map((key) => [key, []]));

  return {
    ...template,
    payload: {
      ...payload,
      roles,
      categories: decoratedCategories,
      channels: decoratedChannels,
      panels: decoratedPanels,
      staffRoles: [...staffRoles],
      // Role gates the template ships with. The applier maps names to real role
      // ids and merges them, so existing owner customisations are kept.
      dialARideRoles: {
        ridersList: ['Rider'],
        pilotsList: ['Pilot'],
        driversList: ['Driver'],
        ...(payload.dialARideRoles ?? {}),
      },
      featureRoles: {
        ...defaultFeatureRoles,
        ...(payload.featureRoles ?? {}),
      },
      teleportRoles: {
        tpHomeRoleIds: [],
        teamTpRoleIds: [],
        teamSummonRoleIds: [],
        ...(payload.teleportRoles ?? {}),
      },
    },
  };
}

function preset({ id, name, description, roles, categories, channels, kits = [], staffRoles = [], panels = [] }) {
  return {
    id: `preset:${id}`,
    name,
    description,
    payload: { version: 1, capturedAt: null, guildName: null, roles, categories, channels, kits, staffRoles, panels },
  };
}

/** Kit access roles; names and hex values are the server's canonical set. */
const KIT_ROLE_COLORS = Object.freeze({
  FreeKit: '#2ECC71',
  FreeKit2: '#27AE60',
  EliteKit1: '#B22222',
  EliteKit2: '#228B22',
  EliteKit3: '#4169E1',
  EliteKit4: '#FF00FF',
  EliteKit5: '#00FF7F',
  EliteKit6: '#FFA500',
  EliteKit7: '#8B0000',
  EliteKit8: '#00FF00',
  EliteKit9: '#0000FF',
  EliteKit10: '#FF69B4',
  EliteKit11: '#A52A2A',
  EliteKit12: '#00FFFF',
  EliteKit13: '#FF4500',
  EliteKit14: '#6A5ACD',
  EliteKit15: '#FFFF00',
  EliteKit16: '#2E8B57',
  EliteKit17: '#8B008B',
  EliteKit18: '#20B2AA',
  EliteKit19: '#D2691E',
  EliteKit20: '#F08080',
  EliteKit21: '#4682B4',
  EliteKit22: '#EE82EE',
  EliteKit23: '#DC143C',
  EliteKit24: '#008080',
  EliteKit25: '#DA70D6',
  EliteKit26: '#7FFF00',
  EliteKit27: '#FF8C00',
  EliteKit28: '#9932CC',
  EliteKit29: '#3CB371',
  EliteKit30: '#6495ED',
  EliteKit31: '#FF1493',
  EliteKit32: '#CD5C5C',
  EliteKit33: '#40E0D0',
  EliteKit34: '#BA55D3',
  EliteKit35: '#ADFF2F',
  EliteKit36: '#1E90FF',
  EliteKit37: '#FF6347',
  EliteKit38: '#8A2BE2',
  EliteKit39: '#7CFC00',
  EliteKit40: '#00CED1',
  EliteKit41: '#FF7F50',
  EliteKit42: '#9370DB',
  EliteKit43: '#32CD32',
  EliteKit44: '#00BFFF',
});

const KIT_ROLES = Object.freeze(
  Object.entries(KIT_ROLE_COLORS).map(([name, color]) => role(name, color)),
);

export const KIT_ROLE_NAMES = Object.freeze(Object.keys(KIT_ROLE_COLORS));
export const STAFF_ROLE_NAMES = STAFF_ROLES;

const BASE_PRESETS = Object.freeze([
  preset({
    id: 'rust-community',
    name: 'Rust Console Community',
    description: 'Panel-first community layout: Server, Global, Support and Staff categories with the Player, Staff, Admin and Owner panels.',
    roles: [
      role('Admin', 0xe74c3c, ADMIN_PERMS, { hoist: true, mentionable: true }),
      role('Moderator', 0xe67e22, MOD_PERMS, { hoist: true }),
      role('Staff', 0x3498db, STAFF_PERMS, { hoist: true }),
      role('Rust Player', 0x2ecc71),
      role('Clan Leader', 0x9b59b6),
      role('Member', 0x95a5a6),
    ],
    staffRoles: ['Admin', 'Moderator', 'Staff'],
    categories: [category('Server'), category('Staff', STAFF_CATEGORY_OVERWRITES)],
    channels: [
      text('welcome', 'Server', 'Welcome to the server — read the rules, pick roles and open the Player Panel.'),
      text('general-chat', 'Server', 'General chat.'),
    ],
  }),
  preset({
    id: 'wipe-server',
    name: 'Rust Wipe Server',
    description: 'Panel-first wipe-server layout: Server, Global, Support and Staff categories with the Player, Staff, Admin and Owner panels.',
    roles: [
      role('Admin', 0xe74c3c, ADMIN_PERMS, { hoist: true, mentionable: true }),
      role('Moderator', 0xe67e22, MOD_PERMS, { hoist: true }),
      role('Rust Player', 0x2ecc71),
    ],
    staffRoles: ['Admin', 'Moderator'],
    categories: [category('Server'), category('Staff', STAFF_CATEGORY_OVERWRITES)],
    channels: [
      text('welcome', 'Server', 'Welcome to the server — read the rules, pick roles and open the Player Panel.'),
      text('general-chat', 'Server', 'General chat.'),
    ],
  }),
  preset({
    id: 'minimal',
    name: 'Minimal Starter',
    description: 'Small panel-first layout: Server, Global, Support and Staff categories with welcome, general chat, support, Player Panel and the private Staff panel channel.',
    roles: [role('Staff', 0x3498db, STAFF_PERMS, { hoist: true }), role('Member', 0x95a5a6)],
    staffRoles: ['Staff'],
    categories: [category('Server'), category('Staff', STAFF_CATEGORY_OVERWRITES)],
    channels: [
      text('welcome', 'Server', 'Say hello — read the rules, pick roles and open the Player Panel.'),
      text('general-chat', 'Server', 'General chat.'),
    ],
  }),
  preset({
    id: 'rust-server-lean',
    name: 'Rust Server Lean',
    description: 'Small panel-first Rust layout: Server, Global, Support and Staff categories with welcome, general chat, support, Player Panel and Staff panel. No extra feed channels.',
    roles: [
      role('Admin', 0xe74c3c, ADMIN_PERMS, { hoist: true, mentionable: true }),
      role('Moderator', 0xe67e22, MOD_PERMS, { hoist: true }),
      role('Rust Player', 0x2ecc71),
    ],
    staffRoles: ['Admin', 'Moderator'],
    categories: [category('Server'), category('Staff', STAFF_CATEGORY_OVERWRITES)],
    channels: [
      text('welcome', 'Server', 'Welcome to the server — start here.'),
      text('general-chat', 'Server', 'General chat.'),
    ],
  }),
  preset({
    id: 'community-hub',
    name: 'Community Hub',
    description: 'Panel-first community layout: Server, Global, Support and Staff categories with the Player, Staff, Admin and Owner panels.',
    roles: [
      role('Admin', 0xe74c3c, ADMIN_PERMS, { hoist: true, mentionable: true }),
      role('Moderator', 0xe67e22, MOD_PERMS, { hoist: true }),
      role('Clan Leader', 0x9b59b6),
      role('Player', 0x2ecc71),
    ],
    staffRoles: ['Admin', 'Moderator'],
    categories: [category('Server'), category('Staff', STAFF_CATEGORY_OVERWRITES)],
    channels: [
      text('welcome', 'Server', 'Welcome to the server — start here.'),
      text('general-chat', 'Server', 'General chat.'),
    ],
  }),
  preset({
    id: 'astrobot-network',
    name: 'Network Lite',
    description:
      'Lean AstroBot network: official leadership (created only in the official guild), server staff, premium tiers, partner areas and kit roles. Only channels the bot writes to are kept.',
    roles: [
      role('AstroBot Owner', '#B300FF', OWNER_PERMS, { hoist: true, mentionable: true }),
      role('AstroBot Administrator', '#00CC66', NETWORK_ADMIN_PERMS, { hoist: true, mentionable: true }),
      role('AstroBot Moderator', '#0099FF', NETWORK_MOD_PERMS, { hoist: true }),
      role('Support Team', '#FF1493', SUPPORT_PERMS, { hoist: true }),
      role('Server Owner', '#FF4500', bits('ManageChannels', 'ManageRoles', 'ManageMessages', 'ViewAuditLog', 'ManageWebhooks'), { hoist: true, mentionable: true }),
      role('Server Admin', '#2ECC71', bits('ManageChannels', 'ManageMessages', 'KickMembers', 'ViewAuditLog', 'ManageWebhooks'), { hoist: true }),
      role('Server Moderator', '#9B59B6', bits('KickMembers', 'ModerateMembers', 'ManageMessages', 'ViewAuditLog')),
      role('ASTRO PRO', '#1E90FF', '0', { hoist: true }),
      role('VIP', '#00FFFF'),
      role('Donator', '#00FF7F'),
      role('Business', '#FF7A00'),
      role('Creator', '#FF69B4'),
      role('Verified Player', '#FFFFFF'),
      role('Member', '#A52A2A'),
      role('Muted', '#2C3E50'),
      role('AstroBot', '#4682B4'),
      ...KIT_ROLES,
    ],
    staffRoles: [...STAFF_ROLES],
    panels: [
      { type: 'support', channelName: SUPPORT.playerChannel },
      { type: 'bot-owner-support', channelName: SUPPORT.botOwnerChannel },
    ],
    categories: [category('Server'), category('Staff', STAFF_CATEGORY_OVERWRITES)],
    channels: [
      text('welcome', 'Server', 'Welcome to the server — start here.'),
      text('general-chat', 'Server', 'General chat.'),
      {
        ...text('global-players-queue', 'Server', 'Combined live player count and queue across all connected servers. Read only; the name updates automatically.'),
        overwrites: READ_ONLY_CHANNEL_OVERWRITES,
      },
      {
        ...text(SUPPORT.botOwnerChannel, 'Staff', 'Private support for verified bot owners.'),
        overwrites: BOT_OWNER_SUPPORT_OVERWRITES,
      },
    ],
  }),
  ...LIBRARY_PRESETS,
].map(addEssentials));

/**
 * The official AstroBot layout.
 *
 * It is the network structure plus the leadership roles that only exist in the
 * official guild. Applying it anywhere else skips those four roles, exactly as
 * every other layout does.
 */
const networkPreset = BASE_PRESETS.find((entry) => entry.id === 'preset:astrobot-network');
const networkRoles = networkPreset?.payload.roles ?? [];

// The official guild uses the same four-category panel-first layout as every
// customer server. The only difference is the Astro Staff & Dev Panel card.
const officialChannels = [...(networkPreset?.payload.channels ?? [])];
// The official guild keeps its previews board; customer layouts never get it.
if (!officialChannels.some((entry) => templateKey(entry.name) === 'bot-previews')) {
  const after = officialChannels.findIndex((entry) => templateKey(entry.name) === 'bot-updates');
  officialChannels.splice(after >= 0 ? after + 1 : officialChannels.length, 0, {
    ...text('bot-previews', 'Server', 'Screenshots of every AstroBot panel. Staff add them with /preview.'),
    overwrites: [{ type: 'role', name: '@everyone', allow: READ_ONLY, deny: bits('SendMessages') }],
  });
}
const officialPanels = [...(networkPreset?.payload.panels ?? [])];
if (!officialPanels.some((entry) => entry.type === 'astro-dev')) {
  officialPanels.push({ type: 'astro-dev', channelName: 'astrobot-staff' });
}

const OFFICIAL_PRESET = addEssentials({
  id: 'preset:astro-official',
  name: 'AstroBot Official',
  description: 'The official AstroBot guild: leadership roles, the lean network structure and every panel.',
  payload: {
    version: 1,
    capturedAt: null,
    guildName: 'AstroBot Official',
    roles: [
      ...networkRoles,
      ...[
        role('AstroBot Owner', 0xf1c40f, OWNER_PERMS, { hoist: true, mentionable: true }),
        role('AstroBot Administrator', 0xe74c3c, NETWORK_ADMIN_PERMS, { hoist: true }),
        role('AstroBot Moderator', 0xe67e22, NETWORK_MOD_PERMS, { hoist: true }),
        role('Support Team', 0x3498db, SUPPORT_PERMS, { hoist: true }),
      ].filter((entry) => !networkRoles.some((existing) => existing.name === entry.name)),
    ],
    categories: networkPreset?.payload.categories ?? [],
    channels: officialChannels,
    kits: networkPreset?.payload.kits ?? [],
    panels: officialPanels,
    staffRoles: [...new Set([...(networkPreset?.payload.staffRoles ?? []), ...OFFICIAL_STAFF_ROLES])],
  },
});

export const TEMPLATE_PRESETS = Object.freeze([OFFICIAL_PRESET, ...BASE_PRESETS]);

/**
 * Resolves a preset by its id, with or without the `preset:` prefix.
 *
 * Discord custom ids cannot contain `:`, so buttons built from `preset:name`
 * arrive back as `preset-name`. Accept both forms.
 */
export function getPresetTemplate(id) {
  const key = String(id ?? '').trim();
  const bare = key.replace(/^preset[:\-]/i, '');
  return TEMPLATE_PRESETS.find((entry) => entry.id === key || entry.id === `preset:${bare}`) ?? null;
}


export function presetSummary(template) {
  const payload = template.payload ?? {};
  return `${payload.roles?.length ?? 0} roles · ${payload.categories?.length ?? 0} categories · ${payload.channels?.length ?? 0} channels`;
}
