import { SlashCommandBuilder } from 'discord.js';
import { ValidationError } from '../core/errors.js';
import { assertOwnerAdmin } from '../core/permissions.js';
import {
  kitBrandingFile,
  loadKitDraft,
  removeKitBrandingAsset,
  saveKitBrandingAsset,
  saveKitDraftPayload,
} from '../services/kit-builder-service.js';

const BACKGROUND_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const WATERMARK_TYPES = new Set(['image/png', 'image/webp']);

function assertImage(attachment, label, { types, maxBytes }) {
  if (!attachment) return;
  if (!types.has(String(attachment.contentType ?? '').toLowerCase())) {
    throw new ValidationError(
      `${label} must be ${types === WATERMARK_TYPES ? 'a PNG or WebP' : 'a PNG, JPEG or WebP'} image.`,
    );
  }
  if (Number(attachment.size) > maxBytes) {
    throw new ValidationError(`${label} must be ${Math.round(maxBytes / (1024 * 1024))} MB or smaller.`);
  }
}

/** /kit-branding — upload the guild's kit card watermark/background. */
export default {
  data: new SlashCommandBuilder()
    .setName('kit-branding')
    .setDescription('Upload the kit card watermark or background, or remove one.')
    .setDMPermission(false)
    .addAttachmentOption((option) =>
      option
        .setName('watermark')
        .setDescription('PNG or WebP logo up to 2 MB. Auto-resized inside 220×80 with aspect ratio locked.'),
    )
    .addAttachmentOption((option) =>
      option.setName('background').setDescription('PNG, JPEG or WebP up to 5 MB. Cropped/scaled to 1200×675.'),
    )
    .addStringOption((option) =>
      option
        .setName('remove')
        .setDescription('Remove an uploaded kit card image')
        .addChoices(
          { name: 'Watermark', value: 'watermark' },
          { name: 'Background', value: 'background' },
        ),
    ),
  access: 'admin',
  async execute(ctx) {
    assertOwnerAdmin(ctx, 'Only the server owner and admins can use Kit Card Studio.');
    const watermark = ctx.option('watermark');
    const background = ctx.option('background');
    const remove = String(ctx.option('remove') ?? '').trim();
    await ctx.defer({ ephemeral: true });
    const notice = [];

    if (remove === 'watermark' || remove === 'background') {
      notice.push(removeKitBrandingAsset(ctx.guildId, remove) ? `Removed the kit ${remove}.` : `No kit ${remove} was uploaded.`);
    }
    if (watermark) {
      assertImage(watermark, 'Watermark', { types: WATERMARK_TYPES, maxBytes: 2 * 1024 * 1024 });
      const buffer = Buffer.from(await watermark.fetch());
      await saveKitBrandingAsset({ guildId: ctx.guildId, kind: 'watermark', buffer });
      notice.push('Watermark saved and auto-resized to fit 220×80 px with its aspect ratio locked.');
    }
    if (background) {
      assertImage(background, 'Background', { types: BACKGROUND_TYPES, maxBytes: 5 * 1024 * 1024 });
      const buffer = Buffer.from(await background.fetch());
      await saveKitBrandingAsset({ guildId: ctx.guildId, kind: 'background', buffer });
      notice.push('Background saved and cropped/scaled to 1200×675.');
    }

    const draft = loadKitDraft(ctx.guildId, ctx.userId);
    draft.ui.view = 'studio';
    saveKitDraftPayload(ctx.guildId, ctx.userId, draft);
    return ctx.panel('kit-builder', {
      notice:
        notice.join(' ') ||
        `Kit card branding: watermark ${kitBrandingFile(ctx.guildId, 'watermark') ? 'uploaded' : 'not uploaded'} · background ${
          kitBrandingFile(ctx.guildId, 'background') ? 'uploaded' : 'default theme'
        }.`,
    });
  },
};
