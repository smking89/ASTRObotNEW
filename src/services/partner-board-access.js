import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { env } from '../config/env.js';
import { normalizeStructureName } from './template-builder.js';

const OWNER_ROLE = 'Server Owners';
const CHANNEL_NAME = 'partners';

export async function devGuildFor(client) {
  const devGuildId = env.discord.devGuildId || env.discord.officialGuildId;
  if (!devGuildId) return null;
  return client.guilds.cache.get(devGuildId) ?? (await client.guilds.fetch(devGuildId).catch(() => null));
}

/** Finds or creates one role by name in a guild the bot can reach. */
export async function ensureRoleByName(client, guildId, name) {
  if (!name) return null;
  try {
    const guild = client.guilds.cache.get(String(guildId)) ?? (await client.guilds.fetch(String(guildId)));
    if (!guild) return null;
    let role = guild.roles.cache.find((entry) => entry.name === name);
    if (!role) {
      role = await guild.roles.create({ name, permissions: [], reason: 'Partner reward role' });
    }
    return role.id;
  } catch {
    return null;
  }
}

/** Grants the board role to a server owner so they can read the dev-guild board. */
export async function ensureOwnerAccess(client, userId) {
  try {
    const guild = await devGuildFor(client);
    if (!guild) return false;
    let role = guild.roles.cache.find((entry) => entry.name === OWNER_ROLE);
    if (!role) {
      role = await guild.roles.create({ name: OWNER_ROLE, permissions: [], reason: 'Server owners read the partner board' });
    }
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member) return false;
    if (!member.roles.cache.has(role.id)) {
      await member.roles.add(role, 'Server owner uses the partner board').catch(() => null);
    }
    // Direct user overwrite: an owner sees the board even before the role is
    // cached, and does not need any other permission in the dev server.
    const board = guild.channels.cache.find(
      (entry) => normalizeStructureName(entry.name) === CHANNEL_NAME && entry.type === ChannelType.GuildText,
    );
    await board?.permissionOverwrites
      ?.edit(userId, { ViewChannel: true, SendMessages: false, ReadMessageHistory: true })
      .catch(() => null);
    return true;
  } catch {
    return false;
  }
}

/** Finds (or creates) the owners-only partner channel in the dev server. */
export async function ensureBoardChannel(client, userId) {
  const guild = await devGuildFor(client);
  if (!guild) throw new Error('Set DISCORD_DEV_GUILD_ID so the partner board has a home.');

  let role = guild.roles.cache.find((entry) => entry.name === OWNER_ROLE);
  if (!role) {
    role = await guild.roles.create({ name: OWNER_ROLE, permissions: [], reason: 'Server owners read the partner board' });
  }

  const member = await guild.members.fetch(userId).catch(() => null);
  if (member && !member.roles.cache.has(role.id)) {
    await member.roles.add(role, 'Server owner posted on the partner board').catch(() => null);
  }

  let channel = guild.channels.cache.find(
    (entry) => normalizeStructureName(entry.name) === CHANNEL_NAME && entry.type === ChannelType.GuildText,
  );
  if (!channel) {
    channel = await guild.channels.create({
      name: CHANNEL_NAME,
      type: ChannelType.GuildText,
      topic: 'Server owners only: post and accept cross-server partnerships.',
      permissionOverwrites: [
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
        {
          id: role.id,
          allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
          deny: [PermissionFlagsBits.SendMessages],
        },
        {
          id: client.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.ReadMessageHistory,
          ],
        },
      ],
      reason: 'Partner board',
    });
  }

  // Apply the privacy rules every time, even when the channel already existed.
  await channel.permissionOverwrites?.edit(guild.roles.everyone.id, { ViewChannel: false }).catch(() => null);
  await channel.permissionOverwrites
    ?.edit(role.id, { ViewChannel: true, SendMessages: false, ReadMessageHistory: true })
    .catch(() => null);
  if (client.user?.id) {
    await channel.permissionOverwrites
      ?.edit(client.user.id, {
        ViewChannel: true,
        SendMessages: true,
        EmbedLinks: true,
        ReadMessageHistory: true,
      })
      .catch(() => null);
  }
  await channel.permissionOverwrites
    ?.edit(userId, { ViewChannel: true, SendMessages: false, ReadMessageHistory: true })
    .catch(() => null);
  return channel;
}
