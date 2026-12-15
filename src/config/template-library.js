import { PermissionFlagsBits } from 'discord.js';
import { STAFF_PERMISSIONS, withCoreRoles } from './role-catalog.js';

/**
 * Official AstroBot template library (Version 1.2).
 *
 * Collection 1 — Server Owner templates, optimised for Rust Console Edition.
 * Collection 2 — Creator templates for streamers, creators and brands.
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
const voice = (name, parentName) => ({ name, type: 2, parentName });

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
  description: 'Streamer community: live alerts, clips, chat, events, supporter lounge and a private stream team area.',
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
  categories: [
    category('start-here', readOnlyCategory(['Streamer Owner', 'Manager', 'Administrator', 'Head Moderator', 'Moderator', 'Stream Team'])),
    category('live-streams', publicCategory()),
    category('community', publicCategory()),
    category('supporters', privateOverwrites(['Streamer Owner', 'Manager', 'Administrator', 'Head Moderator', 'Moderator', 'VIP Supporter', 'Subscriber'])),
    category('stream-team', privateOverwrites(['Streamer Owner', 'Manager', 'Administrator', 'Head Moderator', 'Moderator', 'Stream Team', 'Editor'])),
  ],
  channels: [
    text('welcome', 'start-here', 'Welcome to the community — start here.'),
    text('add-astrobot', 'start-here', 'Invite AstroBot to another server.'),
    announcement('announcements', 'start-here', 'Server and stream announcements.'),
    text('community-rules', 'start-here', 'Community rules. Read before posting.'),
    text('social-links', 'start-here', 'Twitch, YouTube, Kick and social links.'),
    text('stream-schedule', 'start-here', 'Weekly stream schedule.'),
    text('live-now', 'live-streams', 'Automatic alert the moment the stream goes live.'),
    text('stream-clips', 'live-streams', 'Clips captured by the community.'),
    text('stream-highlights', 'live-streams', 'Best compiled highlights.'),
    text('general-chat', 'community', 'General chat.'),
    text('introductions', 'community', 'Introduce yourself.'),
    text('screenshots-and-clips', 'community', 'Share screenshots and clips.'),
    text('memes', 'community', 'Memes and off-topic fun.'),
    text('suggestions', 'community', 'Ideas for the stream and community.'),
    voice('General Voice', 'community'),
    voice('AFK', 'community'),
    text('supporter-news', 'supporters', 'News for supporters.'),
    text('supporter-chat', 'supporters', 'Supporter lounge.'),
    text('exclusive-rewards', 'supporters', 'Supporter-only rewards.'),
    text('team-announcements', 'stream-team', 'Internal team announcements.'),
    text('team-chat', 'stream-team', 'Private team discussion.'),
    text('stream-planning', 'stream-team', 'Stream planning and checklists.'),
  ],
});

const contentCreator = preset({
  id: 'content-creator',
  name: 'Gaming Content Creator',
  description: 'Video producer layout: upload feeds, premieres, community submissions, creator networking and a production team area.',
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
  categories: [
    category('information', readOnlyCategory(['Creator Owner', 'Business Manager', 'Administrator', 'Head Moderator', 'Moderator', 'Video Producer'])),
    category('latest-content', publicCategory()),
    category('community', publicCategory()),
    category('creator-network', publicCategory()),
    category('production-team', privateOverwrites(['Creator Owner', 'Business Manager', 'Administrator', 'Head Moderator', 'Moderator', 'Video Producer', 'Editor'])),
  ],
  channels: [
    text('welcome', 'information', 'Welcome to the channel community.'),
    text('add-astrobot', 'information', 'Invite AstroBot to another server.'),
    announcement('announcements', 'information'),
    text('community-rules', 'information'),
    text('social-links', 'information'),
    text('content-schedule', 'information', 'Upload schedule.'),
    text('new-uploads', 'latest-content', 'Automatic push channel for new content.'),
    text('youtube-videos', 'latest-content', 'YouTube uploads.'),
    text('video-premieres', 'latest-content', 'Premieres and countdown chat.'),
    text('general-chat', 'community'),
    text('clips-and-screenshots', 'community'),
    text('content-suggestions', 'community'),
    voice('General Voice', 'community'),
    voice('AFK', 'community'),
    text('collaboration-requests', 'creator-network'),
    text('creator-network', 'creator-network'),
    text('looking-for-creators', 'creator-network'),
    text('content-ideas', 'creator-network'),
    text('team-announcements', 'production-team'),
    text('team-chat', 'production-team'),
    text('content-planning', 'production-team'),
  ],
});

const brandCommunity = preset({
  id: 'brand-community',
  name: 'Creator & Brand Community',
  description: 'Brand and agency layout: official updates, content, creator networking, partnerships, exclusive members and management.',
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
  categories: [
    category('official', readOnlyCategory(['Brand Owner', 'Executive Manager', 'Business Manager', 'Administrator', 'Community Manager', 'Head Moderator', 'Moderator'])),
    category('community', publicCategory()),
    category('content', publicCategory()),
    category('partnerships', privateOverwrites(['Brand Owner', 'Executive Manager', 'Business Manager', 'Administrator', 'Community Manager', 'Partnership Manager', 'Brand Partner'])),
    category('management', privateOverwrites(['Brand Owner', 'Executive Manager', 'Business Manager', 'Administrator', 'Community Manager', 'Partnership Manager'])),
  ],
  channels: [
    text('welcome', 'official'),
    text('add-astrobot', 'official', 'Invite AstroBot to another server.'),
    announcement('official-announcements', 'official'),
    text('community-rules', 'official'),
    text('important-updates', 'official'),
    text('general-chat', 'community'),
    text('introductions', 'community'),
    text('community-media', 'community'),
    text('suggestions', 'community'),
    voice('General Voice', 'community'),
    voice('AFK', 'community'),
    text('latest-content', 'content'),
    text('video-releases', 'content'),
    text('community-submissions', 'content'),
    text('partnership-announcements', 'partnerships'),
    text('brand-collaborations', 'partnerships'),
    text('business-enquiries', 'partnerships'),
    text('management-announcements', 'management'),
    text('management-chat', 'management'),
    text('campaign-planning', 'management'),
  ],
});

const standard = preset({
  id: 'rust-standard',
  name: 'Rust Console — Standard Server',
  description: 'Clean community layout for a single Rust Console server: onboarding, status, activity feeds, VIP lounge, support and staff operations.',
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
  categories: [
    category('information', readOnlyCategory(STANDARD_STAFF)),
    category('server-status', readOnlyCategory(STANDARD_STAFF)),
    category('community', publicCategory()),
    category('server-activity', publicCategory()),
    category('staff-operations', privateOverwrites(STANDARD_STAFF)),
  ],
  channels: [
    text('welcome', 'information', 'Greeting logs and onboarding.'),
    text('add-astrobot', 'information', 'Invite AstroBot to another server.'),
    announcement('server-announcements', 'information', 'Server notices and patches.'),
    text('server-rules', 'information', 'Gameplay and community rules.'),
    text('server-information', 'information', 'Rates, map seeds and connect instructions.'),
    text('wipe-schedule', 'information', 'Map and blueprint reset schedule.'),
    text('link-account', 'information', 'Xbox/PSN gamertag verification.'),
    text('players-queue', 'server-status', 'Live player population and queue tracking.', viewOnlyChannelOverwrites(STANDARD_STAFF)),
    text('server-status', 'server-status', 'Real-time online/offline monitoring.'),
    text('general-chat', 'community', 'Main player chat.'),
    text('screenshots-and-clips', 'community', 'Media and gameplay clips.'),
    text('base-showcase', 'community', 'Base designs and compounds.'),
    voice('General Voice', 'community'),
    voice('AFK', 'community'),
    text('raid-alerts', 'server-activity', 'Structure damage alerts via RaidLink.'),
    text('leaderboards', 'server-activity', 'Server-specific metrics.'),
    text('staff-chat', 'staff-operations', 'Private staff discussion.'),
    text('moderation-logs', 'staff-operations', 'Kicks, bans and mutes audit.'),
    text('admin-commands', 'staff-operations', 'Administrative command entry.'),
  ],
});

const professional = preset({
  id: 'rust-professional',
  name: 'Rust Console — Professional Server',
  description: 'Established Rust Console community: deep telemetry, map and wipe information, polls, VIP recognition and separate admin/mod channels.',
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
  categories: [
    category('information', readOnlyCategory([...STANDARD_STAFF, 'Senior Moderator', 'Event Manager'])),
    category('server-status', readOnlyCategory([...STANDARD_STAFF, 'Senior Moderator', 'Event Manager'])),
    category('community', publicCategory()),
    category('server-activity', publicCategory()),
    category('staff-operations', privateOverwrites([...STANDARD_STAFF, 'Senior Moderator', 'Event Manager'])),
  ],
  channels: [
    text('welcome', 'information'),
    text('add-astrobot', 'information', 'Invite AstroBot to another server.'),
    announcement('announcements', 'information'),
    text('server-rules', 'information'),
    text('server-information', 'information'),
    text('wipe-information', 'information', 'Wipe schedule, safe hours and blueprints.'),
    text('link-account', 'information'),
    text('players-queue', 'server-status', undefined, viewOnlyChannelOverwrites([...STANDARD_STAFF, 'Senior Moderator', 'Event Manager'])),
    text('server-status', 'server-status'),
    text('server-statistics', 'server-status', 'Daily population analytics.'),
    text('general-chat', 'community'),
    text('clips-and-screenshots', 'community'),
    text('base-showcase', 'community'),
    text('suggestions', 'community'),
    voice('General Voice', 'community'),
    voice('AFK', 'community'),
    text('raid-alerts', 'server-activity'),
    text('leaderboards', 'server-activity'),
    text('events', 'server-activity'),
    text('staff-chat', 'staff-operations'),
    text('moderation-logs', 'staff-operations'),
    text('admin-commands', 'staff-operations'),
  ],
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
  description: 'Multi-server cluster hub: network status, an isolated map hub, global competition, support and network staff operations. Duplicate the SERVER 01 category for each additional map.',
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
  categories: [
    category('network-information', readOnlyCategory(networkStaff)),
    category('network-status', readOnlyCategory(networkStaff)),
    category('server-01', publicCategory()),
    category('network-community', publicCategory()),
    category('network-staff', privateOverwrites(networkStaff)),
  ],
  channels: [
    text('welcome', 'network-information'),
    text('add-astrobot', 'network-information', 'Invite AstroBot to another server.'),
    announcement('network-announcements', 'network-information'),
    text('network-rules', 'network-information'),
    text('network-information', 'network-information'),
    text('link-account', 'network-information'),
    text('network-players-queue', 'network-status', 'Total population across the whole cluster.', viewOnlyChannelOverwrites(networkStaff)),
    text('global-killfeed', 'network-status', 'Combined killfeed from every connected server, updated every 5 seconds.'),
    text('network-statistics', 'network-status', 'Global activity comparison.'),
    text('players-queue', 'server-01', 'Server-specific connections and queue.', viewOnlyChannelOverwrites(networkStaff)),
    text('raid-alerts', 'server-01', 'Local structure damage warnings.'),
    text('server-chat', 'server-01', 'Isolated local chat.'),
    text('leaderboard', 'server-01', 'Specific player standings.'),
    text('general-chat', 'network-community'),
    text('screenshots-and-clips', 'network-community'),
    text('base-showcase', 'network-community'),
    text('network-events', 'network-community'),
    voice('General Voice', 'network-community'),
    voice('AFK', 'network-community'),
    text('staff-announcements', 'network-staff'),
    text('network-staff-chat', 'network-staff'),
    text('network-logs', 'network-staff'),
    text('moderation-commands', 'network-staff'),
  ],
});

export const LIBRARY_PRESETS = Object.freeze([standard, professional, network, streamer, contentCreator, brandCommunity]);
