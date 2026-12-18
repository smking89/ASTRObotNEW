import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, row, stringSelect } from '../ui/components.js';
import { truncate } from '../utils/format.js';
import {
  BUILDER_PRESETS,
  COLOR_PRESETS,
  CONNECTORS,
  CORE_PLACEHOLDERS,
  DISCORD_EMOJIS,
  ECONOMY_TOKENS,
  STAT_TOKENS,
  builderPreviewAttachment,
  compileBuilder,
  getBuilderDoc,
  loadBuilderCanvas,
  previewBuilder,
  renderBuilderPreviewImage,
} from '../services/template-builder-service.js';

import { icon } from '../ui/icons.js';
const EMOJI_LABELS = Object.freeze({
  '💀': 'Skull',
  '🔫': 'Gun',
  '🎯': 'Target',
  '🏆': 'Trophy',
  '🔥': 'Fire',
  '💰': 'Money',
  '📍': 'Pin',
});

function presetOptions(mode) {
  return (BUILDER_PRESETS[mode] ?? []).map((preset) => ({
    label: preset.label,
    value: `preset:${preset.id}`,
    description: truncate(preset.tokens.map((token) => token.text).join(' '), 100),
  }));
}

/** One ephemeral panel with five rows; every select resets to its placeholder. */
export default {
  id: 'builder',
  ephemeral: true,
  async render({ ctx, params }) {
    const doc = getBuilderDoc(ctx.guildId, ctx.userId);
    const state = doc.state;
    const mode = state.mode;
    const compiled = compileBuilder(state);
    const preview = previewBuilder(state);

    await loadBuilderCanvas();
    const imageBuffer = preview.text ? renderBuilderPreviewImage(preview, state) : null;
    const files = imageBuffer ? [builderPreviewAttachment(imageBuffer)] : [];

    const rawText = compiled || '(empty - add a token below)';
    const previewText = preview.display || preview.text || '(empty preview)';
    const fields = [
      {
        name: 'Raw Template Output',
        value: `\`\`\`\n${truncate(rawText.replaceAll('```', '``'), 920)}\n\`\`\``,
      },
      {
        name: 'Live Mock Preview',
        value: `\`\`\`\n${truncate(
          `${previewText}\n\nAstroKing [CLAN] killed Bob from 142m (AK-47)`,
          820,
        )}\n\`\`\``,
      },
      {
        name: 'Target',
        value: mode === 'in-game' ? 'In-Game (`global.say`)' : 'Discord killfeed',
        inline: true,
      },
      {
        name: 'Base Color',
        value: mode === 'in-game' ? state.baseColor : 'Not used in Discord mode',
        inline: true,
      },
      {
        name: 'Color Brush',
        value:
          mode === 'in-game'
            ? `Target: ${doc.brush === 'base' ? 'Message Text' : 'Last Token'}`
            : 'Hidden in Discord mode',
        inline: true,
      },
      {
        name: 'Tokens',
        value: `${state.tokens.length} token(s) · ${mode === 'in-game' ? 'color tags on' : 'emoji and markdown on'}`,
        inline: true,
      },
    ];

    const embed = buildEmbed({
      title: 'Killfeed Template Builder',
      color: COLORS.brand,
      description:
        params.notice ??
        (mode === 'in-game'
          ? 'In-Game mode strips Unicode emojis and compiles tokens to `<#HEX>` colour tags. Pick a color in Row 4, then add tokens from Rows 2 and 3.'
          : 'Discord mode allows Unicode emojis, custom server emojis and Markdown. Color tags are hidden; add emojis from Row 4.'),
      fields,
      image: imageBuffer ? 'attachment://builder-preview.png' : null,
    });

    const row1 = row(
      stringSelect({
        id: customId('builder', 'row1'),
        placeholder: 'Mode and starter presets',
        options: [
          {
            label: 'In-Game',
            value: 'mode:in-game',
            description: 'SERVER BROADCAST: colors, no Unicode emojis',
            emoji: icon('play'),
          },
          {
            label: 'Discord',
            value: 'mode:discord',
            description: 'Discord killfeed: emojis, markdown, no color tags',
            emoji: icon('support'),
          },
          ...presetOptions(mode),
        ],
      }),
    );

    const coreOptions = [
      ...CORE_PLACEHOLDERS.map((token) => ({
        label: token,
        value: token,
        description: 'Placeholder token',
      })),
      ...CONNECTORS.map((text) => ({
        label: text,
        value: text,
        description: 'Connector or separator',
      })),
    ];
    const row2 = row(
      stringSelect({
        id: customId('builder', 'row2'),
        placeholder: 'Add a placeholder or connector',
        options: coreOptions,
      }),
    );

    const row3 = row(
      stringSelect({
        id: customId('builder', 'row3'),
        placeholder: 'Add a stat, economy or legacy token',
        options: [
          ...STAT_TOKENS.map((token) => ({ label: token, value: token, description: 'Stat token' })),
          ...ECONOMY_TOKENS.map((token) => ({ label: token, value: token, description: 'Economy, rank or legacy token' })),
        ],
      }),
    );

    const row4 =
      mode === 'in-game'
        ? row(
            stringSelect({
              id: customId('builder', 'row4'),
              placeholder: `Color brush: ${doc.brush === 'base' ? 'message base color' : 'last added token'}`,
              options: COLOR_PRESETS.map((entry) => ({
                label: entry.label,
                value: entry.value,
                description: entry.description,
              })),
            }),
          )
        : row(
            stringSelect({
              id: customId('builder', 'row4'),
              placeholder: 'Add a Discord emoji',
              options: DISCORD_EMOJIS.map((emoji) => ({
                label: EMOJI_LABELS[emoji] ?? 'Emoji',
                value: emoji,
                description: 'Adds this emoji to the Discord template',
              })),
            }),
          );

    const row5 = row(
      button({
        id: customId('builder', 'undo'),
        label: 'Undo',
        emoji: icon('back'),
      }),
      button({
        id: customId('builder', 'brush'),
        label: doc.brush === 'base' ? 'Target: Message Text' : 'Target: Last Token',
        emoji: icon('palette'),
      }),
      button({
        id: customId('builder', 'newline'),
        label: 'New Line',
        emoji: icon('edit'),
      }),
      button({
        id: customId('builder', 'word'),
        label: 'Custom Word',
        emoji: icon('config'),
      }),
      button({
        id: customId('builder', 'save'),
        label: 'Save',
        emoji: icon('check'),
        style: ButtonStyle.Success,
      }),
    );

    return {
      embeds: [embed],
      components: [row1, row2, row3, row4, row5],
      files,
      ...(params.copied ? { content: `Copy full template:\n\`\`\`\n${params.copied}\n\`\`\`` } : {}),
    };
  },
};
