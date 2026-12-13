import { ButtonStyle, ChannelType, PermissionFlagsBits } from 'discord.js';
import { closeTicket, setTicketChannel } from '../db/repositories/tickets.js';
import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import { button, customId, row } from '../ui/components.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { truncate } from '../utils/format.js';
import { supportPayload } from '../panels/support.js';
import { SUPPORT, SUPPORT_PERMISSIONS, permissionList } from '../config/support.js';
import { normalizeStructureName } from './template-builder.js';

/** Names and markers used by the AstroBot ticket layout, from the shared rules. */
export const TICKET_LAYOUT = Object.freeze({
  supportCategory: SUPPORT.category,
  openCategory: SUPPORT.openCategory,
  closedCategory: SUPPORT.closedCategory,
  playerChannel: SUPPORT.playerChannel,
  botOwnerChannel: SUPPORT.botOwnerChannel,
  staffRole: SUPPORT.staffRole,
  botOwnerRole: SUPPORT.botOwnerRole,
  panelMarker: SUPPORT.panelMarker,
});

const STAFF_ALLOW = permissionList(SUPPORT_PERMISSIONS.ticketStaff);
const BOT_ALLOW = permissionList(SUPPORT_PERMISSIONS.bot);
const READ_ALLOW = permissionList(SUPPORT_PERMISSIONS.read);
const BLOCK_POSTS = permissionList(SUPPORT_PERMISSIONS.blockPosts);
const HIDDEN = permissionList(SUPPORT_PERMISSIONS.hide);

/**
 * Finds a channel by name, then by Discord's own name form. The live support
 * category may still carry an old emoji name such as `🎫・Support`, and the new
 * template name is plain `Support`; both
 * normalise to `support`, so setup repairs the existing category instead of
 * creating a second one.
 */
function findChannel(guild, name, type) {
  const exact = guild.channels.cache.find((channel) => channel.name === name && channel.type === type);
  if (exact) return exact;
  const key = normalizeStructureName(name);
  if (!key) return null;
  return (
    guild.channels.cache.find(
      (channel) => channel.type === type && normalizeStructureName(channel.name) === key,
    ) ?? null
  );
}

async function ensureRole(guild, name, { color, permissions = [] }) {
  const cached = guild.roles.cache.find((role) => role.name === name);
  if (cached) return { role: cached, created: false };

  const fetched = await guild.roles.fetch().catch(() => null);
  const existing = fetched?.find?.((role) => role.name === name);
  if (existing) return { role: existing, created: false };

  const role = await guild.roles.create({
    name,
    colors: { primaryColor: color },
    permissions,
    mentionable: true,
    reason: 'AstroBot support ticket setup',
  });
  return { role, created: true };
}

async function ensureCategory(guild, name, overwrites) {
  const existing = findChannel(guild, name, ChannelType.GuildCategory);
  if (existing) {
    await existing.permissionOverwrites.set(overwrites).catch(() => null);
    return { channel: existing, created: false };
  }
  const channel = await guild.channels.create({
    name,
    type: ChannelType.GuildCategory,
    permissionOverwrites: overwrites,
    reason: 'AstroBot support ticket setup',
  });
  return { channel, created: true };
}

async function ensureTextChannel(guild, name, overwrites, parentId = null) {
  const existing = findChannel(guild, name, ChannelType.GuildText);
  if (existing) {
    await existing.permissionOverwrites.set(overwrites).catch(() => null);
    if (parentId && existing.parentId !== parentId) {
      await existing.setParent(parentId, { lockPermissions: false }).catch(() => null);
    }
    return { channel: existing, created: false };
  }
  const channel = await guild.channels.create({
    name,
    type: ChannelType.GuildText,
    permissionOverwrites: overwrites,
    ...(parentId ? { parent: parentId } : {}),
    topic: 'AstroBot support tickets. Use the panel to open a private ticket.',
    reason: 'AstroBot support ticket setup',
  });
  return { channel, created: true };
}

/**
 * A support card is identified by its privacy footer or by its ticket buttons.
 * The footer check survives a redesigned title; the button check survives a
 * footer edit. Both keep a re-run from posting a second card.
 */
export function isSupportPanelMessage(message) {
  if (!message) return false;
  const footer = String(message.embeds?.[0]?.footer?.text ?? '');
  if (footer.includes(TICKET_LAYOUT.panelMarker)) return true;

  const rows = message.components ?? [];
  for (const componentRow of rows) {
    for (const component of componentRow?.components ?? []) {
      const id = String(component?.customId ?? component?.data?.custom_id ?? '');
      if (id.startsWith('ticket:')) return true;
    }
  }
  return false;
}

async function ensurePanel(channel, payload) {
  const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
  if (!recent) return 'unknown';
  const botId = channel.client?.user?.id ?? null;
  const existing = recent.find?.(
    (message) => (!botId || message.author?.id === botId) && isSupportPanelMessage(message),
  );
  if (existing) {
    await existing.edit({ ...payload, allowedMentions: { parse: [] } });
    return 'updated';
  }
  await channel.send({ ...payload, allowedMentions: { parse: [] } });
  return 'posted';
}

function baseOverwrites(guild, { everyoneAllow = [], everyoneDeny = [], allowRoleIds = [], allowChannel } = {}) {
  const overwrites = [];
  const everyone = guild.roles.everyone.id;
  if (everyoneAllow.length || everyoneDeny.length) {
    overwrites.push({
      id: everyone,
      ...(everyoneAllow.length ? { allow: everyoneAllow } : {}),
      ...(everyoneDeny.length ? { deny: everyoneDeny } : {}),
    });
  }
  for (const roleId of allowRoleIds.filter(Boolean)) {
    overwrites.push({ id: roleId, allow: STAFF_ALLOW });
  }
  if (allowChannel && guild.members.me) {
    overwrites.push({ id: guild.members.me.id, allow: allowChannel });
  }
  return overwrites;
}

/**
 * Gives the server owner and the setup user the Bot Owner role. The bot itself
 * is never given the human role. Safe to run again.
 */
export async function assignBotOwnerRoles(guild, role, { actorId = null } = {}) {
  let ownerAssigned = false;
  let ownerHasRole = false;
  let actorAssigned = false;
  let actorHasRole = false;
  const selfId = guild.members.me?.id ?? guild.client?.user?.id ?? null;
  const ownerIds = new Set([guild.ownerId, actorId].filter((id) => id && id !== selfId));

  for (const ownerId of ownerIds) {
    const ownerMember = await guild.members.fetch(ownerId).catch(() => null);
    if (!ownerMember) continue;
    let hasRole = ownerMember.roles.cache.has(role.id);
    if (!hasRole) {
      const added = await ownerMember.roles
        .add(role.id, 'AstroBot support setup: bot owner')
        .then(() => {
          hasRole = true;
          return true;
        })
        .catch(() => false);
      if (added && ownerId === guild.ownerId) ownerAssigned = true;
      if (added && ownerId === actorId) actorAssigned = true;
    }
    if (ownerId === guild.ownerId) ownerHasRole = hasRole;
    if (ownerId === actorId) actorHasRole = hasRole;
  }

  return { ownerAssigned, ownerHasRole, actorAssigned, actorHasRole };
}

/**
 * Creates or repairs the AstroBot ticket layout: roles, categories, the public
 * player channel, the private bot-owner channel and both panels. Safe to run
 * again; existing items are reused and the panel is edited instead of stacked.
 */
export async function ensureSupportStructure(guild, { actorId = null } = {}) {
  if (!guild) throw new Error('Support setup needs a server.');

  const botOwnerRole = await ensureRole(guild, TICKET_LAYOUT.botOwnerRole, { color: 0xf1c40f });
  const staffRole = await ensureRole(guild, TICKET_LAYOUT.staffRole, {
    color: 0x3498db,
    permissions: STAFF_ALLOW,
  });

  const assignments = await assignBotOwnerRoles(guild, botOwnerRole.role, { actorId });

  const ticketOnly = [staffRole.role.id];
  const open = await ensureCategory(
    guild,
    TICKET_LAYOUT.openCategory,
    baseOverwrites(guild, {
      everyoneDeny: HIDDEN,
      allowRoleIds: ticketOnly,
      allowChannel: BOT_ALLOW,
    }),
  );
  // The closed archive is private to bot owners and admins. Staff do not see
  // it. Admins pass every channel check through the Administrator permission.
  const closed = await ensureCategory(
    guild,
    TICKET_LAYOUT.closedCategory,
    baseOverwrites(guild, {
      everyoneDeny: HIDDEN,
      allowRoleIds: [botOwnerRole.role.id],
      allowChannel: BOT_ALLOW,
    }),
  );
  const support = await ensureCategory(
    guild,
    TICKET_LAYOUT.supportCategory,
    baseOverwrites(guild, {
      everyoneAllow: READ_ALLOW,
      everyoneDeny: BLOCK_POSTS,
      allowRoleIds: [staffRole.role.id, botOwnerRole.role.id],
      allowChannel: BOT_ALLOW,
    }),
  );

  const botOwnerChannel = await ensureTextChannel(
    guild,
    TICKET_LAYOUT.botOwnerChannel,
    baseOverwrites(guild, {
      everyoneDeny: HIDDEN,
      allowRoleIds: [botOwnerRole.role.id],
      allowChannel: BOT_ALLOW,
    }),
    support.channel.id,
  );
  const playerChannel = await ensureTextChannel(
    guild,
    TICKET_LAYOUT.playerChannel,
    baseOverwrites(guild, {
      everyoneAllow: READ_ALLOW,
      everyoneDeny: BLOCK_POSTS,
      allowRoleIds: [staffRole.role.id],
      allowChannel: BOT_ALLOW,
    }),
    support.channel.id,
  );

  const panels = {
    botOwner: await ensurePanel(botOwnerChannel.channel, supportPayload({ audience: 'owner' })),
    player: await ensurePanel(playerChannel.channel, supportPayload({ audience: 'player' })),
  };

  const settings = getGuildSettings(guild.id);
  const supportRoleIds = [...new Set([...(settings.tickets?.supportRoleIds ?? []), staffRole.role.id])];
  patchGuildSetting(
    guild.id,
    'tickets',
    {
      ...(settings.tickets ?? {}),
      supportCategoryId: support.channel.id,
      openCategoryId: open.channel.id,
      closedCategoryId: closed.channel.id,
      playerChannelId: playerChannel.channel.id,
      botOwnerChannelId: botOwnerChannel.channel.id,
      staffRoleId: staffRole.role.id,
      botOwnerRoleId: botOwnerRole.role.id,
      supportRoleIds,
    },
    { actorId },
  );
  patchGuildSetting(guild.id, 'channels.tickets', playerChannel.channel.id, { actorId });

  return {
    roles: {
      botOwner: botOwnerRole,
      staff: staffRole,
      ...assignments,
    },
    categories: { support, open, closed },
    channels: { botOwner: botOwnerChannel, player: playerChannel },
    panels,
  };
}

function ticketOverwrites(guild, ownerId, settings) {
  const staffRoleId = settings.tickets?.staffRoleId ?? settings.tickets?.supportRoleIds?.[0] ?? null;
  const overwrites = [
    {
      id: guild.roles.everyone.id,
      deny: HIDDEN,
    },
    {
      id: ownerId,
      allow: permissionList(SUPPORT_PERMISSIONS.ticketOwner),
    },
  ];
  for (const roleId of [staffRoleId, ...(settings.tickets?.supportRoleIds ?? [])].filter(Boolean)) {
    if (!overwrites.some((entry) => entry.id === roleId)) {
      overwrites.push({ id: roleId, allow: [...STAFF_ALLOW, PermissionFlagsBits.ManageMessages] });
    }
  }
  if (guild.members.me) overwrites.push({ id: guild.members.me.id, allow: BOT_ALLOW });
  return overwrites;
}

function ticketPayload({ ticket, meta, answers }) {
  return {
    embeds: [
      buildEmbed({
        title: `${meta.emoji} ${meta.title} · ${ticket.subject}`,
        color: COLORS.brand,
        description: truncate(answers.details, 4000),
        fields: [
          { name: 'Opened by', value: `<@${ticket.owner_id}>`, inline: true },
          { name: 'Category', value: meta.label, inline: true },
          { name: 'Server name / ID', value: truncate(answers.server, 1024), inline: false },
          { name: 'Gamertag', value: truncate(answers.gamertag, 1024), inline: false },
        ],
        footer: ticket.id,
      }),
    ],
    components: [
      row(button({ id: customId('ticket', 'close', ticket.id), label: 'Close ticket', emoji: '🔒', style: ButtonStyle.Danger })),
    ],
  };
}

/**
 * Opens a private ticket channel. New tickets are always normal text
 * channels, never threads. A guild without an open category gets a channel in
 * its support category, a legacy parent category, or at the top level.
 */
export async function openTicketChannel({ guild, member, ticket, meta, answers, settings }) {
  const staffRoleId = settings.tickets?.staffRoleId ?? settings.tickets?.supportRoleIds?.[0] ?? null;
  const openCategoryId = settings.tickets?.openCategoryId ?? settings.tickets?.supportCategoryId ?? null;
  const legacyParentId = settings.channels?.tickets ?? settings.tickets?.categoryId ?? null;
  let parentId = openCategoryId;

  if (!parentId && legacyParentId) {
    const legacyParent = await guild.channels.fetch(legacyParentId).catch(() => null);
    parentId =
      legacyParent?.type === ChannelType.GuildCategory
        ? legacyParent.id
        : legacyParent?.parentId ?? null;
  }

  const payload = ticketPayload({ ticket, meta, answers });
  const mention = staffRoleId ? `<@&${staffRoleId}>` : '';
  const message = {
    ...(mention ? { content: mention } : {}),
    ...payload,
    allowedMentions: { roles: staffRoleId ? [staffRoleId] : [] },
  };
  const name = `${meta.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${member.user.username}`
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .slice(0, 90);

  const channel = await guild.channels.create({
    name: name || `ticket-${ticket.id.slice(-6)}`,
    type: ChannelType.GuildText,
    ...(parentId ? { parent: parentId } : {}),
    topic: `AstroBot ticket ${ticket.id} · ${meta.label}`,
    permissionOverwrites: ticketOverwrites(guild, ticket.owner_id, settings),
    reason: `AstroBot ticket ${ticket.id}`,
  });
  setTicketChannel(ticket.id, channel.id);
  await channel.send(message);
  return channel;
}

/** Moves a ticket to the closed category and locks the creator's replies. */
export async function archiveTicketChannel({ guild, channel, ticket, closedBy, settings }) {
  if (!channel) throw new Error('That ticket channel is gone.');

  if (channel.type === ChannelType.PrivateThread || channel.type === ChannelType.PublicThread) {
    // Old tickets were threads. Lock and archive both thread kinds; a public
    // thread cannot take setParent/permissionOverwrites, which used to fail
    // silently and leave it open.
    await channel.setLocked(true).catch(() => null);
    await channel.setArchived(true).catch(() => null);
  } else {
    const closedCategoryId = settings.tickets?.closedCategoryId ?? null;
    if (closedCategoryId) {
      await channel.setParent(closedCategoryId, { lockPermissions: false }).catch(() => null);
    }
    if (!channel.name.startsWith('closed-')) {
      await channel.setName(`closed-${channel.name}`.slice(0, 100)).catch(() => null);
    }
    // A closed ticket is an archive. Drop the creator and staff overwrites so
    // only bot owners and admins can open it again.
    const botOwnerRoleId = settings.tickets?.botOwnerRoleId ?? null;
    const closedOverwrites = [
      { id: guild.roles.everyone.id, deny: HIDDEN },
      ...(botOwnerRoleId ? [{ id: botOwnerRoleId, allow: STAFF_ALLOW }] : []),
      ...(guild.members.me ? [{ id: guild.members.me.id, allow: BOT_ALLOW }] : []),
    ];
    await channel.permissionOverwrites.set(closedOverwrites).catch(() => null);
  }

  closeTicket(ticket.id, { closedBy });
  await channel
    .send({
      embeds: [
        buildEmbed({
          title: '🛑 Ticket closed',
          description: `Closed by <@${closedBy}>. ${SUPPORT.closedNotice}`,
          color: COLORS.info,
          footer: ticket.id,
        }),
      ],
    })
    .catch(() => null);
  return channel;
}
