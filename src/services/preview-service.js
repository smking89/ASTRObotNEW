import { AttachmentBuilder } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { footerStarts } from '../ui/embed-markers.js';
import { button, customId, row } from '../ui/components.js';
import { normalizeStructureName } from './template-builder.js';
import { ValidationError } from '../core/errors.js';

import { icon } from '../ui/icons.js';
/**
 * Bot previews: one staff-managed post per player panel, plus a pinned index.
 * Posts are found by their footer marker, so no database table is needed.
 */

export const PREVIEW_PANELS = Object.freeze([
  { type: 'hub', label: 'Player Panel', description: 'The Player Panel home menu with every player tool.', panel: 'hub' },
  { type: 'player-panel', label: 'Player Panel (/player-panel)', description: 'The short Player Panel menu opened by `/player-panel` for teleports, kits, rewards and raids. This is not the full `/commands` list.', panel: 'player-panel' },
  { type: 'player-profile', label: 'Player profile', panel: 'player-profile' },
  { type: 'support', label: 'Support tickets', panel: 'support' },
  { type: 'shop', label: 'Shop and kits', panel: 'shop' },
  { type: 'leaderboards', label: 'Leaderboards', panel: 'leaderboards' },
  { type: 'game-setup', label: 'Game Setup', description: 'Casino game toggles, wager limits and jackpot controls.', panel: 'game-setup', handler: 'openpanel-admin' },
  { type: 'staff-hub', label: 'Staff Panel', description: 'Moderation, staff tools, wipes and live server status.', panel: 'staff-hub', handler: 'openpanel-admin' },
  { type: 'admin-hub', label: 'Admin Panel', description: 'Server administration tools and settings.', panel: 'admin-hub', handler: 'openpanel-admin' },
  { type: 'owner-hub', label: 'Owner Panel', description: 'Owner tools: templates, setup wizard, licenses, analytics and backups.', panel: 'owner-hub', handler: 'openpanel-admin' },
  { type: 'admin-scope', label: 'Admin Scope', description: 'Owner-only anti-admin-abuse controls, punishments and public ban messages.', panel: 'admin-scope', handler: 'openpanel-admin' },
  { type: 'zonehud', label: 'Custom Zone HUDs', description: 'Custom Zone HUD editor and live zone assignment.', panel: 'zonehud', handler: 'openpanel-admin' },
]);

const marker = (type) => `AstroBot preview · ${type}`;
export const INDEX_MARKER = 'AstroBot previews · index';
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

const IMAGE_EXTENSIONS = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
});

/** One format check for validation and file naming. Returns png/jpg/webp/gif or null. */
export function previewImageExtension(attachment) {
  if (!attachment || Number(attachment.size ?? 0) > MAX_IMAGE_BYTES) return null;
  const type = String(attachment.contentType ?? '').toLowerCase();
  if (IMAGE_EXTENSIONS[type]) return IMAGE_EXTENSIONS[type];
  // Mobile uploads sometimes omit the type or send octet-stream; the file
  // extension still identifies a common screenshot format.
  if (type && type !== 'application/octet-stream') return null;
  const name = String(attachment.name ?? attachment.url ?? '').split('?')[0];
  const match = /\.(png|jpe?g|webp|gif)$/i.exec(name);
  if (!match) return null;
  const extension = match[1].toLowerCase();
  return extension === 'jpeg' ? 'jpg' : extension;
}

export function isPreviewImage(attachment) {
  return Boolean(previewImageExtension(attachment));
}

async function imageFile(attachment, name) {
  const response = await fetch(attachment.url);
  if (!response.ok) throw new ValidationError(`Could not download the image (${response.status}).`);
  const buffer = Buffer.from(await response.arrayBuffer());
  // The reported size can lie or a redirect can be larger, so cap the real
  // bytes after download as well.
  if (buffer.length > MAX_IMAGE_BYTES) throw new ValidationError('The image is larger than 8 MB.');
  return new AttachmentBuilder(buffer, { name });
}

function findChannel(guild) {
  return [...guild.channels.cache.values()].find((channel) =>
    /bot.?previews/i.test(normalizeStructureName(channel.name)),
  );
}

async function recentMessages(channel) {
  if (!channel?.messages?.fetch) return [];
  const collected = await channel.messages.fetch({ limit: 50 }).catch(() => null);
  return collected ? [...collected.values()] : [];
}

/** Posts or updates one preview card. Returns the message and whether it is new. */
export async function upsertPreview({ guild, type, image, caption = null, channel = null, actorId = null }) {
  const entry = PREVIEW_PANELS.find((item) => item.type === type);
  if (!entry) throw new ValidationError('That panel has no preview entry.');
  const extension = previewImageExtension(image);
  if (!extension) throw new ValidationError('Attach a PNG, JPEG, WebP or GIF image under 8 MB.');

  channel = channel ?? findChannel(guild);
  if (!channel) throw new ValidationError('There is no #bot-previews channel yet. Run /deploy-panels first.');

  const messages = await recentMessages(channel);
  const existing = messages.find((message) => footerStarts(message.embeds?.[0]?.footer?.text, marker(type)));
  const fileName = `preview.${extension}`;
  const files = [await imageFile(image, fileName)];
  const embed = buildEmbed({
    title: entry.label,
    color: COLORS.brand,
    description: String(caption ?? entry.description ?? 'Press **Open live** to try this panel.').slice(0, 2000),
    image: `attachment://${fileName}`,
    // No actor id in the footer: customer-facing embeds show names, not Discord ids.
    footer: marker(type),
  });
  const components = [
    row(button({ id: customId(entry.handler ?? 'openpanel', entry.panel), label: 'Open live', emoji: icon('play') })),
  ];

  if (existing) {
    await existing.edit({ embeds: [embed], components, files });
    return { message: existing, created: false };
  }

  const message = await channel.send({ embeds: [embed], components, files, allowedMentions: { parse: [] } });
  await rebuildPreviewIndex(channel, guild.id);
  return { message, created: true };
}

/** Rewrites the pinned index with a link to every preview post. */
export async function rebuildPreviewIndex(channel, guildId) {
  const messages = await recentMessages(channel);
  const links = [];
  for (const entry of PREVIEW_PANELS) {
    const post = messages.find((message) => footerStarts(message.embeds?.[0]?.footer?.text, marker(entry.type)));
    if (post) {
      links.push(`• [${entry.label}](https://discord.com/channels/${guildId}/${channel.id}/${post.id})`);
    }
  }

  const embed = buildEmbed({
    title: 'AstroBot previews',
    color: COLORS.brand,
    description: [
      'See each panel before you turn it on. Every preview opens for you only.',
      '',
      links.join('\n') || 'No previews uploaded yet. Staff can add one with `/preview`.',
    ].join('\n'),
    footer: INDEX_MARKER,
  });

  const index = messages.find((message) => footerStarts(message.embeds?.[0]?.footer?.text, INDEX_MARKER));
  if (index) {
    await index.edit({ embeds: [embed] });
    return index;
  }

  const message = await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
  if (typeof message.pin === 'function') await message.pin().catch(() => null);
  return message;
}

/** Creates or updates only the index card; no panel posts. */
export async function ensurePreviewIndex(guild) {
  const channel = findChannel(guild);
  if (!channel) return null;
  return rebuildPreviewIndex(channel, guild.id);
}
