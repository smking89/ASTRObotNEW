import { SlashCommandBuilder } from 'discord.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { getBranding, saveBranding } from '../db/repositories/branding.js';
import { createDatabaseBackup } from '../services/database-backup-service.js';
import { ValidationError } from '../core/errors.js';
import { colourHex, colourLabel, colourWordLine } from '../config/colour-words.js';

function brandFields(branding) {
  return [
    { name: 'Brand name', value: branding.name, inline: true },
    { name: 'Brand colour', value: colourLabel(branding.colors.brand), inline: true },
    { name: 'Accent colour', value: colourLabel(branding.colors.accent), inline: true },
    {
      name: 'Favicon',
      value: branding.faviconUrl ? `\`${branding.faviconUrl}\`` : 'not set',
      inline: false,
    },
    {
      name: 'Wordmark',
      value: branding.wordmarkUrl ? `\`${branding.wordmarkUrl}\`` : 'not set',
      inline: false,
    },
  ];
}

export default {
  data: new SlashCommandBuilder()
    .setName('white-label')
    .setDescription('Back up the database and rebrand AstroBot (superadmin only).')
    .setDMPermission(false)
    .addStringOption((option) =>
      option.setName('brand-name').setDescription('Display name shown across the bot.').setMaxLength(40),
    )
    .addStringOption((option) =>
      option.setName('favicon-url').setDescription('Public https URL for the brand favicon.').setMaxLength(500),
    )
    .addStringOption((option) =>
      option.setName('wordmark-url').setDescription('Public https URL for the logo/wordmark.').setMaxLength(500),
    )
    .addStringOption((option) =>
      option.setName('brand-color').setDescription('Primary colour by name (red orange, blurple…) or hex.').setMaxLength(40),
    )
    .addStringOption((option) =>
      option.setName('accent-color').setDescription('Accent colour by name (sky blue, neon pink…) or hex.').setMaxLength(40),
    )
    .addStringOption((option) =>
      option.setName('background-color').setDescription('Background colour by name (off white, black…) or hex.').setMaxLength(40),
    )
    .addStringOption((option) =>
      option.setName('text-color').setDescription('Text colour by name (gold, light gray…) or hex.').setMaxLength(40),
    )
    .addBooleanOption((option) => option.setName('reset').setDescription('Reset global branding to the AstroBot defaults.')),
  access: 'developer',
  defer: 'ephemeral',
  async execute(ctx) {
    const current = getBranding();
    const reset = Boolean(ctx.option('reset'));
    const optionValues = {
      brandName: ctx.option('brand-name'),
      faviconUrl: ctx.option('favicon-url'),
      wordmarkUrl: ctx.option('wordmark-url'),
      brandColor: ctx.option('brand-color'),
      accentColor: ctx.option('accent-color'),
      backgroundColor: ctx.option('background-color'),
      textColor: ctx.option('text-color'),
    };
    const supplied = Object.values(optionValues).some((value) => value != null && String(value).trim() !== '');
    if (!reset && !supplied) {
      await ctx.edit({
        embeds: [
          buildEmbed({
            title: '🎨 White-label branding',
            description:
              'Set any of the options below to update the brand. Colours accept a name (red orange, blurple, sky blue…) or a hex code like #e62127. Run /colors for all names. A database backup is created before the first change.',
            fields: brandFields(current),
            footer: 'Superadmin · white-label',
            color: COLORS.brand,
          }),
        ],
      });
      return;
    }

    const patch = {};
    if (optionValues.brandName != null && String(optionValues.brandName).trim()) {
      const name = String(optionValues.brandName).trim();
      if (name.length < 2) throw new ValidationError('Brand name must be at least two characters.');
      patch.name = name;
    }
    for (const [key, value] of [
      ['faviconUrl', optionValues.faviconUrl],
      ['wordmarkUrl', optionValues.wordmarkUrl],
    ]) {
      if (value == null || !String(value).trim()) continue;
      const text = String(value).trim();
      // Discord footer icons need a full URL. A /path never showed up, which
      // looked like white-label had not worked.
      if (!/^https:\/\//i.test(text)) {
        throw new ValidationError(`${key === 'faviconUrl' ? 'Favicon' : 'Wordmark'} must be a full https:// link.`);
      }
      patch[key] = text;
    }
    const colors = {};
    for (const [key, value] of [
      ['brand', optionValues.brandColor],
      ['accent', optionValues.accentColor],
      ['background', optionValues.backgroundColor],
      ['text', optionValues.textColor],
    ]) {
      if (value == null || !String(value).trim()) continue;
      const color = colourHex(value);
      if (!color) {
        throw new ValidationError(
          `"${String(value).trim()}" is not a colour. Use a word such as ${colourWordLine({ limit: 6 })}, or a code such as #e62127.`,
        );
      }
      colors[key] = color;
    }
    if (Object.keys(colors).length) patch.colors = colors;
    if (reset) {
      patch.name = 'AstroBot';
      patch.faviconUrl = '';
      patch.wordmarkUrl = '';
      patch.colors = {
        brand: '#e62127',
        accent: '#ff4d4d',
        background: '#07070d',
        text: '#eef0f8',
      };
    }

    // The backup is a safety net, not a gate. A busy database can refuse the
    // VACUUM, and a brand change must still save when that happens.
    let backup = null;
    let backupError = null;
    try {
      backup = createDatabaseBackup('white-label');
    } catch (error) {
      backupError = error.message;
    }

    const next = saveBranding(patch, ctx.userId);
    const saved = getBranding();
    const verified = saved.name === next.name && saved.colors.brand === next.colors.brand;

    await ctx.edit({
      embeds: [
        buildEmbed({
          title: verified ? '🎨 Branding updated' : '⚠️ Branding did not save',
          description:
            (backup
              ? `Backup created: \`${backup.name}\` (${Math.max(1, Math.round(backup.bytes / 1024))} KiB).`
              : `Backup skipped: ${backupError ?? 'unknown error'}. The brand change is saved.`) +
            '\nThe brand name, colour and footer logo now apply to new embeds. The bot **username and avatar** are set in the Discord Developer Portal and do not change per server.',
          fields: brandFields(saved),
          footer: 'Superadmin · white-label',
          color: verified ? COLORS.success : COLORS.warning,
        }),
      ],
    });
  },
};
