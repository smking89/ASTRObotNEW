import { SlashCommandBuilder } from 'discord.js';
import { patchGuildSetting } from '../db/repositories/guilds.js';
import { ValidationError } from '../core/errors.js';
import { WELCOME_PRESETS, removeWelcomeAsset, saveWelcomeAsset } from '../services/welcome-card-service.js';

const BACKGROUND_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const LOGO_TYPES = new Set(['image/png', 'image/webp']);

function assertImage(attachment, label, { types, maxBytes }) {
  if (!attachment) return;
  if (!types.has(String(attachment.contentType ?? '').toLowerCase())) {
    throw new ValidationError(`${label} must be ${types === LOGO_TYPES ? 'a PNG or WebP' : 'a PNG, JPEG or WebP'} image.`);
  }
  if (Number(attachment.size) > maxBytes) {
    throw new ValidationError(`${label} must be ${Math.round(maxBytes / (1024 * 1024))} MB or smaller.`);
  }
}

/** /welcome-card — owner uploads background and logo, picks a preset. */
export default {
  data: new SlashCommandBuilder()
    .setName('welcome-card')
    .setDescription('Set the welcome card background, logo, preset and greeting.')
    .setDMPermission(false)
    .addAttachmentOption((option) =>
      option.setName('background').setDescription('Background (PNG, JPEG or WebP, up to 5 MB). The bot crops it to 1100×500.'),
    )
    .addAttachmentOption((option) =>
      option.setName('logo').setDescription('Transparent logo for the top-right slot (PNG or WebP, up to 2 MB).'),
    )
    .addStringOption((option) =>
      option
        .setName('preset')
        .setDescription('Built-in background')
        .addChoices(...WELCOME_PRESETS.map((preset) => ({ name: preset.label, value: preset.id })))
    )
    .addStringOption((option) =>
      option.setName('greeting').setDescription('Top line on the card. Tokens: {server}, {username}').setMaxLength(120),
    )
    .addBooleanOption((option) => option.setName('enabled').setDescription('Turn the welcome card on or off'))
    .addBooleanOption((option) => option.setName('remove-background').setDescription('Delete the uploaded background'))
    .addBooleanOption((option) => option.setName('remove-logo').setDescription('Delete the uploaded logo')),
  access: 'admin',
  async execute(ctx) {
    const background = ctx.option('background');
    const logo = ctx.option('logo');
    const preset = String(ctx.option('preset') ?? '').trim();
    const greeting = ctx.option('greeting');
    const enabled = ctx.option('enabled');
    const removeBackground = Boolean(ctx.option('remove-background'));
    const removeLogo = Boolean(ctx.option('remove-logo'));
    const uploads = Boolean(background || logo);
    const changes = uploads || preset || greeting != null || enabled != null || removeBackground || removeLogo;

    if (!changes) {
      await ctx.defer({ ephemeral: true });
      return ctx.panel('welcome-card');
    }

    // Every change ends on the preview panel, which draws a card. Defer first.
    await ctx.defer({ ephemeral: true });
    let notice = [];

    if (removeBackground) {
      notice.push(removeWelcomeAsset(ctx.guildId, 'background') ? 'Background removed.' : 'No background to remove.');
    }
    if (removeLogo) {
      notice.push(removeWelcomeAsset(ctx.guildId, 'logo') ? 'Logo removed.' : 'No logo to remove.');
    }
    if (background) {
      assertImage(background, 'Background', { types: BACKGROUND_TYPES, maxBytes: 5 * 1024 * 1024 });
      const buffer = Buffer.from(await background.fetch());
      await saveWelcomeAsset({ guildId: ctx.guildId, kind: 'background', buffer });
      notice.push('Background saved.');
    }
    if (logo) {
      assertImage(logo, 'Logo', { types: LOGO_TYPES, maxBytes: 2 * 1024 * 1024 });
      const buffer = Buffer.from(await logo.fetch());
      await saveWelcomeAsset({ guildId: ctx.guildId, kind: 'logo', buffer });
      notice.push('Logo saved.');
    }
    if (preset) {
      if (!WELCOME_PRESETS.some((entry) => entry.id === preset)) throw new ValidationError('Choose a valid preset.');
      patchGuildSetting(ctx.guildId, 'onboarding.welcome.card.preset', preset, { actorId: ctx.userId });
      notice.push(`Preset set to **${preset}**.`);
    }
    if (greeting != null && String(greeting).trim()) {
      patchGuildSetting(ctx.guildId, 'onboarding.welcome.card.greeting', String(greeting).trim(), {
        actorId: ctx.userId,
      });
      notice.push('Greeting saved.');
    }
    if (enabled != null) {
      patchGuildSetting(ctx.guildId, 'onboarding.welcome.card.enabled', Boolean(enabled), {
        actorId: ctx.userId,
      });
      notice.push(enabled ? 'Welcome card on.' : 'Welcome card off.');
    }
    if (uploads || preset || enabled === true) {
      patchGuildSetting(ctx.guildId, 'onboarding.welcome.card.enabled', true, { actorId: ctx.userId });
    }

    return ctx.panel('welcome-card', { notice: notice.join(' ') });
  },
};
