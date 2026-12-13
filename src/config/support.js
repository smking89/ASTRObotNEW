import { PermissionFlagsBits } from 'discord.js';

/**
 * Support rules: one source for names, permission bits and privacy text.
 *
 * The ticket setup (`src/services/ticket-service.js`) and the templates
 * (`src/config/server-templates.js`) both build support channels. Before this
 * module each file carried its own copy of the names and bit sets, so a change
 * to one place could silently disagree with the other.
 */

const bits = (...names) => names.reduce((acc, name) => acc | PermissionFlagsBits[name], 0n);

export const SUPPORT = Object.freeze({
  staffRole: 'Staff',
  botOwnerRole: 'Bot Owner',
  playerChannel: 'player-support',
  botOwnerChannel: 'bot-owner-support',
  category: 'Support',
  // Old layouts used two ticket categories. Setup moves their channels to
  // Support and deletes the empty category, so the names stay for cleanup only.
  legacyOpenCategory: '𝙊𝙋𝙀𝙉 𝙏𝙄𝘾𝙆𝙀𝙏',
  legacyClosedCategory: '𝘾𝙡𝙤𝙨𝙚𝙙 𝙏𝙞𝙘𝙠𝙚𝙩𝙨',
  /** Footer that marks a posted support card and states who can see a ticket. */
  panelMarker: 'can see your ticket.',
  privacyFooter: 'Only you and staff can see your ticket.',
  closedNotice: 'Only bot owners and admins can see this ticket now.',
  closedReply: 'Ticket closed. It stays under Support as a private channel. Only bot owners and admins can see it now.',
});

/**
 * Permission sets used by support channels.
 *
 * `talk` is the template grant for staff roles (they may also attach files and
 * embed links). `ticketStaff` is the tighter grant on one live ticket channel.
 */
export const SUPPORT_PERMISSIONS = Object.freeze({
  read: bits('ViewChannel', 'ReadMessageHistory'),
  talk: bits('ViewChannel', 'SendMessages', 'ReadMessageHistory', 'AttachFiles', 'EmbedLinks', 'AddReactions'),
  ticketStaff: bits('ViewChannel', 'SendMessages', 'ReadMessageHistory'),
  /** The ticket creator may also attach files and post links. */
  ticketOwner: bits('ViewChannel', 'SendMessages', 'ReadMessageHistory', 'AttachFiles', 'EmbedLinks'),
  bot: bits(
    'ViewChannel',
    'SendMessages',
    'ReadMessageHistory',
    'AttachFiles',
    'EmbedLinks',
    'ManageMessages',
  ),
  blockPosts: bits('SendMessages', 'CreatePublicThreads', 'CreatePrivateThreads', 'SendMessagesInThreads'),
  hide: bits('ViewChannel'),
});

/** Splits a permission bit set into the single-bit values discord.js takes. */
export function permissionList(bitset) {
  return Object.values(PermissionFlagsBits)
    .filter((bit) => typeof bit === 'bigint' && (bitset & bit) === bit)
    .filter((bit, index, all) => all.indexOf(bit) === index);
}

/* ── Template payload overwrites ─────────────────────────────────────────── */

const roleOverwrite = (name, allow, deny = 0n) => ({ type: 'role', name, allow: allow.toString(), deny: deny.toString() });

/** The public support category: players read, staff and bot owners answer. */
export function supportCategoryOverwrites({
  staff = [SUPPORT.staffRole],
  owners = [SUPPORT.botOwnerRole],
} = {}) {
  return [
    roleOverwrite('@everyone', SUPPORT_PERMISSIONS.read, SUPPORT_PERMISSIONS.blockPosts),
    ...staff.map((name) => roleOverwrite(name, SUPPORT_PERMISSIONS.talk)),
    ...owners.map((name) => roleOverwrite(name, SUPPORT_PERMISSIONS.talk)),
  ];
}

/** The player panel channel: read-only for players, staff answer tickets. */
export function playerSupportOverwrites(staff = [SUPPORT.staffRole]) {
  return [
    roleOverwrite('@everyone', SUPPORT_PERMISSIONS.read, SUPPORT_PERMISSIONS.blockPosts),
    ...staff.map((name) => roleOverwrite(name, SUPPORT_PERMISSIONS.talk)),
  ];
}

/** The bot-owner channel: hidden from players and staff. */
export function botOwnerSupportOverwrites(owners = [SUPPORT.botOwnerRole]) {
  return [
    roleOverwrite('@everyone', 0n, SUPPORT_PERMISSIONS.hide),
    ...owners.map((name) => roleOverwrite(name, SUPPORT_PERMISSIONS.talk)),
  ];
}
