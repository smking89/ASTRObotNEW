import { getGuildSettings } from '../db/repositories/guilds.js';
import { createLogger } from '../core/logger.js';
import { truncate } from '../utils/format.js';
import {
  peekPendingKitUpload,
  saveKitBrandingAsset,
  takePendingKitUpload,
} from '../services/kit-builder-service.js';

const log = createLogger('events:frank');
const IMAGE_TYPES = /^image\/(png|jpe?g|webp)$/i;

/** Saves an image dropped in chat after the Kit Builder asks for one. */
async function handleKitBrandingUpload(message) {
  const pending = peekPendingKitUpload(message.guildId, message.author.id);
  if (!pending) return false;
  const allowed = pending === 'watermark' ? /^image\/(png|webp)$/i : IMAGE_TYPES;
  const attachment = [...(message.attachments?.values?.() ?? [])].find((entry) =>
    allowed.test(String(entry.contentType ?? '')),
  );
  if (!attachment) return false;
  takePendingKitUpload(message.guildId, message.author.id);
  const maxBytes = pending === 'watermark' ? 2 * 1024 * 1024 : 5 * 1024 * 1024;
  try {
    if (Number(attachment.size) > maxBytes) {
      throw new Error(`${pending === 'watermark' ? 'Watermark' : 'Background'} must be ${maxBytes / (1024 * 1024)} MB or smaller.`);
    }
    const buffer = Buffer.from(await attachment.fetch());
    await saveKitBrandingAsset({ guildId: message.guildId, kind: pending, buffer });
    await message
      .reply({
        content: `${pending === 'watermark' ? 'Watermark' : 'Background'} saved as this server’s kit default. Open **Kit Builder** and press **Refresh** to see it.`,
        allowedMentions: { repliedUser: false, parse: [] },
      })
      .catch(() => null);
  } catch (error) {
    log.warn(`Kit branding upload failed in ${message.guildId}: ${error.message}`);
    await message
      .reply({
        content: `Could not save the kit ${pending}: ${error.message}`,
        allowedMentions: { repliedUser: false, parse: [] },
      })
      .catch(() => null);
  }
  return true;
}

/** One answer per channel per 15s so Frank cannot spam. */
const channelCooldowns = new Map();

/**
 * Frank: keyword-triggered FAQ agent for regular Discord channels.
 * Requires the MessageContent privileged intent.
 */
export async function onMessageCreate(client, message) {
  if (!message.inGuild() || message.author.bot || message.system) return;
  if (await handleKitBrandingUpload(message)) return;
  if (message.content.length < 3) return;

  const settings = getGuildSettings(message.guildId);
  if (!settings.frank.enabled) return;

  const answers = settings.frank.answers ?? [];
  if (answers.length === 0) return;

  const configuredChannels = settings.frank.channelIds ?? [];
  if (configuredChannels.length > 0 && !configuredChannels.includes(message.channelId)) return;

  const content = message.content.toLowerCase();
  const match = answers.find((entry) =>
    (entry.keywords ?? []).some((keyword) => content.includes(String(keyword).toLowerCase())),
  );
  if (!match?.response) return;

  const last = channelCooldowns.get(message.channelId) ?? 0;
  if (Date.now() - last < 15_000) return;

  channelCooldowns.set(message.channelId, Date.now());

  try {
    await message.reply({
      content: truncate(match.response, 1900),
      allowedMentions: { repliedUser: false, parse: [] },
    });
  } catch (error) {
    log.debug(`Frank reply failed: ${error.message}`);
  }
}
