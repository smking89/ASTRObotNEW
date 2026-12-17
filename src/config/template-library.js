import { PermissionFlagsBits } from 'discord.js';
import { STAFF_PERMISSIONS, withCoreRoles } from './role-catalog.js';

/**
 * Official AstroBot template library (Version 1.3).
 *
 * Collection 1 — Server Owner templates, optimised for Rust Console Edition.
 * Collection 2 — Creator templates for streamers, creators and brands.
 *
 * Every layout is lean: one Information category, one Community category, one
 * private Staff category and one Support category. Panels live in the control
 * panel channel, so there are no channels for shop, kits, events, LFG, teams,
 * rewards or other panel-only features.
 *
 * Payloads use the same shape as captured templates, so they apply through the
 * additive engine: matching roles/channels are reused, nothing is deleted.
 * No template grants Discord's Administrator permission.
 */

const bits = (...names) => names.reduce((acc, name) => acc | PermissionFlagsBits[name], 0n).toString();

const OWNER = STAFF_PERMISSIONS.owner;
const CO_OWNER = STAFF_PERMISSIONS.admin;
const ADMIN = STAFF_PERMISSIONS.admin;
const HEAD_MOD = bits('ManageMessages', 'KickMembers', 'BanMembers', 'ModerateMembers', 'ViewAuditLog', 'ManageThreads');
const MOD = STAFF_PERMISSIONS.moderator;
const TRIAL_MOD = bits('ManageMessages', 'ViewAuditLog');
const SUPPORT = bits('ManageMessages', 'ManageThreads', 'CreatePublicThreads', 'SendMessagesInThreads');
const MANAGER = bits('ManageChannels', 'ManageMessages', 'ViewAuditLog', 'ManageWebhooks');
const BOT = bits('ManageChannels', 'ManageRoles', 'ManageMessages', 'KickMembers', 'ModerateMembers', 'ViewAuditLog', 'ManageWebhooks');

const VIEW_TALK = bits('ViewChannel', 'SendMessages', 'ReadMessageHistory', 'AttachFiles', 'EmbedLinks', 'AddReactions');
const READ = bits('ViewChannel', 'ReadMessageHistory');

const role = (name, color, permissions = '0', extra = {}) => ({
  name,
  color,
  hoist: false,
  mentionable: false,
  permissions,
  ...extra,
});
const category = (name, overwrites = []) => ({ name, overwrites });
const text = (name, parentName, topic = undefined, overwrites = undefined) => ({
  name,
  type: 0,
  parentName,
  ...(topic ? { topic } : {}),
  ...(overwrites ? { overwrites } : {}),
});
const announcement = (name, parentName, topic = undefined) => ({ name, type: 5, parentName, ...(topic ? { topic } : {}) });

const mutedOverwrite = Object.freeze({
  type: 'role',
  name: 'Muted',
  allow: READ,
  deny: bits('SendMessages', 'AddReactions', 'Speak'),
});

/** Public channels: Muted can read but not post. */
const publicCategory = () => [mutedOverwrite];

/** Announcement-style categories: staff can post, players read only. */
const readOnlyCategory = (staff) => [
  { type: 'role', name: '@everyone', allow: READ, deny: bits('SendMessages', 'CreatePublicThreads', 'CreatePrivateThreads') },
  ...staff.map((name) => ({ type: 'role', name, allow: VIEW_TALK, deny: '0' })),
];

/** Player count and queue channels only change their name; nobody can post. */
const POST_DENY = bits('SendMessages', 'SendMessagesInThreads', 'CreatePublicThreads', 'CreatePrivateThreads', 'AddReactions', 'AttachFiles', 'EmbedLinks');
const viewOnlyChannelOverwrites = (staff = []) => [
  { type: 'role', name: '@everyone', allow: READ, deny: POST_DENY },
  ...staff.map((name) => ({ type: 'role', name, allow: READ, deny: POST_DENY })),
];

/** Hidden from players; every listed role can see and post. */
const privateOverwrites = (roles) => [
  { type: 'role', name: '@everyone', allow: '0', deny: bits('ViewChannel') },
  ...roles.map((name) => ({ type: 'role', name, allow: VIEW_TALK, deny: '0' })),
];

/**
 * Shared lean category set. addEssentials() fills the control-panel, staff-panel,
 * support and bot-updates channels, plus any missing roles.
 */
const leanCategories = (staff) => [
  category('information', readOnlyCategory(staff)),
  category('community', publicCategory()),
  category('staff', privateOverwrites(staff)),
  category('support'),
];

const leanChannels = (extras = []) => [
  text('welcome', 'information', 'Welcome to the server — start here.'),
  text('rules', 'information', 'Community rules. Read before posting.'),
  announcement('announcements', 'information', 'Server news, wipes and events.'),
  text('general-chat', 'community', 'General chat.'),
  ...extras,
];

const preset = ({ id, name, description, roles, categories, channels }) => ({
  id: `preset:${id}`,
  name,
  description,
  payload: { version: 1, capturedAt: null, guildName: null, roles: withCoreRoles(roles), categories, channels },
});

const STANDARD_STAFF = [
  'Owner',
  'Co-Owner',
  'Administrator',
  'Head Moderator',
  'Moderator',
  'Trial Moderator',
  'Support Team',
  'AstroBot',
];

const streamer = preset({
  id: 'gaming-streamer',
  name: 'Gaming Streamer',
  description: 'Lean streamer community: information, chat, staff panel and support. Stream, clip and supporter features open from the Player Panel.',
  roles: [
    role('Streamer Owner', 0xf1c40f, OWNER, { hoist: true, mentionable: true }),
    role('Manager', 0x3498db, MANAGER, { hoist: true }),
    role('Administrator', 0xe74c3c, ADMIN, { hoist: true }),
    role('Head Moderator', 0xe67e22, HEAD_MOD, { hoist: true }),
    role('Moderator', 0x2ecc71, MOD, { hoist: true }),
    role('Stream Team', 0x9b59b6, SUPPORT, { hoist: true }),
    role('Editor', 0x1abc9c, '0', { hoist: true }),
    role('VIP Supporter', 0xff69b4),
    role('Subscriber', 0x9146ff),
    role('Verified Member', 0x57f287),
    role('Community Member', 0x95a5a6),
    role('Muted', 0x4f545c),
    role('AstroBot', 0x5865f2, BOT),
  ],
  categories: leanCategories(['Streamer Owner', 'Manager', 'Administrator', 'Head Moderator', 'Moderator', 'Stream Team', 'Editor']),
  channels: leanChannels(),
});

const contentCreator = preset({
  id: 'content-creator',
  name: 'Gaming Content Creator',
  description: 'Lean creator community: information, chat, staff panel and support. Video, premiere and collaborator features open from the Player Panel.',
  roles: [
    role('Creator Owner', 0xf1c40f, OWNER, { hoist: true, mentionable: true }),
    role('Business Manager', 0x3498db, MANAGER, { hoist: true }),
    role('Administrator', 0xe74c3c, ADMIN, { hoist: true }),
    role('Head Moderator', 0xe67e22, HEAD_MOD, { hoist: true }),
    role('Moderator', 0x2ecc71, MOD, { hoist: true }),
    role('Video Producer', 0x9b59b6, SUPPORT, { hoist: true }),
    role('Editor', 0x1abc9c, '0', { hoist: true }),
    role('Collaborator', 0xe91e63),
    role('VIP Supporter', 0xff69b4),
    role('Subscriber', 0x9146ff),
    role('Verified Member', 0x57f287),
    role('Community Member', 0x95a5a6),
    role('Muted', 0x4f545c),
    role('AstroBot', 0x5865f2, BOT),
  ],
  categories: leanCategories(['Creator Owner', 'Business Manager', 'Administrator', 'Head Moderator', 'Moderator', 'Video Producer', 'Editor']),
  channels: leanChannels(),
});

const brandCommunity = preset({
  id: 'brand-community',
  name: 'Creator & Brand Community',
  description: 'Lean brand community: information, chat, staff panel and support. Content, creator and partnership features open from the Player Panel.',
  roles: [
    role('Brand Owner', 0xf1c40f, OWNER, { hoist: true, mentionable: true }),
    role('Executive Manager', 0xe67e22, MANAGER, { hoist: true }),
    role('Business Manager', 0x3498db, MANAGER, { hoist: true }),
    role('Administrator', 0xe74c3c, ADMIN, { hoist: true }),
    role('Community Manager', 0x1abc9c, MOD, { hoist: true }),
    role('Head Moderator', 0x9b59b6, HEAD_MOD, { hoist: true }),
    role('Moderator', 0x2ecc71, MOD, { hoist: true }),
    role('Partnership Manager', 0xe91e63, '0', { hoist: true }),
    role('Creator', 0xff69b4),
    role('Brand Partner', 0x34495e),
    role('VIP Member', 0xffd700),
    role('Verified Member', 0x57f287),
    role('Community Member', 0x95a5a6),
    role('Muted', 0x4f545c),
    role('AstroBot', 0x5865f2, BOT),
  ],
  categories: leanCategories([
    'Brand Owner',
    'Executive Manager',
    'Business Manager',
    'Administrator',
    'Community Manager',
    'Head Moderator',
    'Moderator',
    'Partnership Manager',
  ]),
  channels: leanChannels(),
});

const standard = preset({
  id: 'rust-standard',
  name: 'Rust Console — Standard Server',
  description: 'Lean layout for a single Rust Console server: information, live feeds, chat, staff panel and support.',
  roles: [
    role('Owner', 0xf1c40f, OWNER, { hoist: true, mentionable: true }),
    role('Co-Owner', 0xe67e22, CO_OWNER, { hoist: true }),
    role('Administrator', 0xe74c3c, ADMIN, { hoist: true }),
    role('Head Moderator', 0x9b59b6, HEAD_MOD, { hoist: true }),
    role('Moderator', 0x2ecc71, MOD, { hoist: true }),
    role('Trial Moderator', 0x1abc9c, TRIAL_MOD, { hoist: true }),
    role('Support Team', 0x3498db, SUPPORT, { hoist: true }),
    role('VIP', 0xff69b4),
    role('Donator', 0xffd700),
    role('Verified Player', 0x57f287),
    role('Member', 0x95a5a6),
    role('Muted', 0x4f545c),
    role('AstroBot', 0x5865f2, BOT),
  ],
  categories: leanCategories(STANDARD_STAFF),
  channels: leanChannels([
    text('players-queue', 'community', 'Live player population and queue tracking.', viewOnlyChannelOverwrites(STANDARD_STAFF)),
    text('raid-alerts', 'community', 'Structure damage alerts via RaidLink.'),
    text('leaderboard', 'community', 'Server-specific player rankings.'),
  ]),
});

const professional = preset({
  id: 'rust-professional',
  name: 'Rust Console — Professional Server',
  description: 'Lean layout for an established Rust Console community: information, live feeds, chat, staff panel and support.',
  roles: [
    role('Owner', 0xf1c40f, OWNER, { hoist: true, mentionable: true }),
    role('Co-Owner', 0xe67e22, CO_OWNER, { hoist: true }),
    role('Administrator', 0xe74c3c, ADMIN, { hoist: true }),
    role('Head Moderator', 0x9b59b6, HEAD_MOD, { hoist: true }),
    role('Senior Moderator', 0x8e44ad, MOD, { hoist: true }),
    role('Moderator', 0x2ecc71, MOD, { hoist: true }),
    role('Trial Moderator', 0x1abc9c, TRIAL_MOD, { hoist: true }),
    role('Support Team', 0x3498db, SUPPORT, { hoist: true }),
    role('Event Manager', 0xe91e63, '0', { hoist: true }),
    role('VIP', 0xff69b4),
    role('Donator', 0xffd700),
    role('Verified Player', 0x57f287),
    role('Member', 0x95a5a6),
    role('Muted', 0x4f545c),
    role('AstroBot', 0x5865f2, BOT),
  ],
  categories: leanCategories([...STANDARD_STAFF, 'Senior Moderator', 'Event Manager']),
  channels: leanChannels([
    text(
      'players-queue',
      'community',
      'Live player population and queue tracking.',
      viewOnlyChannelOverwrites([...STANDARD_STAFF, 'Senior Moderator', 'Event Manager']),
    ),
    text('raid-alerts', 'community', 'Structure damage alerts via RaidLink.'),
    text('leaderboard', 'community', 'Server-specific player rankings.'),
  ]),
});

const networkStaff = [
  'Network Owner',
  'Network Manager',
  'Administrator',
  'Head Moderator',
  'Moderator',
  'Server Manager',
  'Server Staff',
  'Support Team',
  'AstroBot',
];

const network = preset({
  id: 'rust-network',
  name: 'Rust Console — Network Server',
  description: 'Lean multi-server cluster hub: network information, global and local feeds, chat, staff panel and support.',
  roles: [
    role('Network Owner', 0xf1c40f, OWNER, { hoist: true, mentionable: true }),
    role('Network Manager', 0xe67e22, MANAGER, { hoist: true, mentionable: true }),
    role('Administrator', 0xe74c3c, ADMIN, { hoist: true }),
    role('Head Moderator', 0x9b59b6, HEAD_MOD, { hoist: true }),
    role('Moderator', 0x2ecc71, MOD, { hoist: true }),
    role('Server Manager', 0x3498db, MANAGER, { hoist: true }),
    role('Server Staff', 0x1abc9c, SUPPORT),
    role('Support Team', 0x57f287, SUPPORT),
    role('VIP', 0xff69b4),
    role('Donator', 0xffd700),
    role('Verified Player', 0x44b37f),
    role('Member', 0x95a5a6),
    role('Muted', 0x4f545c),
    role('AstroBot', 0x5865f2, BOT),
  ],
  categories: leanCategories(networkStaff),
  channels: leanChannels([
    text(
      'network-players-queue',
      'community',
      'Total population and queue across the whole cluster.',
      viewOnlyChannelOverwrites(networkStaff),
    ),
    text('global-killfeed', 'community', 'Combined killfeed from every connected server, updated every 5 seconds.'),
    text('players-queue', 'community', 'Server-specific connections and queue.', viewOnlyChannelOverwrites(networkStaff)),
    text('raid-alerts', 'community', 'Local structure damage warnings.'),
    text('leaderboard', 'community', 'Server-specific player standings.'),
  ]),
});

export const LIBRARY_PRESETS = Object.freeze([standard, professional, network, streamer, contentCreator, brandCommunity]);
