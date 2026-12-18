import { AttachmentBuilder, ButtonStyle } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { truncate } from '../utils/format.js';
import { assertOwnerAdmin } from '../core/permissions.js';
import {
  CONTAINER_CAPS,
  CONTAINER_ICONS,
  CONTAINER_LABELS,
  KIT_BUILDER_CATEGORIES,
  KIT_CARD_THEME_PRESETS,
  KIT_FRAME_COLORS,
  KIT_SLOT_COLORS,
  WATERMARK_POSITIONS,
  WONKINESS_OPTIONS,
  categoryKitItems,
  containerCounts,
  defaultStackForItem,
  getKitCatalog,
  kitBrandingFile,
  loadKitDraft,
  renderDraftCard,
  searchKitCatalog,
} from '../services/kit-builder-service.js';

const ic = (key) => icon(key);

function itemLines(state, container) {
  const items = state.items.filter((item) => item.container === container);
  if (items.length === 0) return 'Empty — pick an item from Row 2.';
  return truncate(
    items
      .map(
        (item) =>
          `${ic(CONTAINER_ICONS[container])} **${item.name}** \`x${item.amount}\`${
            Number(item.skin) > 0 ? ` · skin \`${item.skin}\`` : ''
          }`,
      )
      .join('\n'),
    1024,
  );
}

function styleSummary(theme) {
  const wonk = WONKINESS_OPTIONS.find((entry) => entry.degrees === theme.wonkiness);
  const watermark = WATERMARK_POSITIONS.find((entry) => entry.id === theme.watermarkPosition);
  const preset = KIT_CARD_THEME_PRESETS.find((entry) => entry.id === theme.preset);
  return [
    `Theme **${preset?.label ?? 'Custom'}** · Wonkiness **${wonk ? wonk.label.replace('Wonkiness: ', '') : 'Off (0°)'}**`,
    `Frame \`${theme.frameColor}\` · Slot \`${theme.slotColor}\` · Text \`${theme.textColor}\``,
    `Watermark **${watermark?.label.replace('Watermark: ', '') ?? 'Bottom-Right'}**`,
  ].join('\n');
}

/** Visual Kit Builder and Card Studio inside one ephemeral 5-row message. */
export default {
  id: 'kit-builder',
  ephemeral: true,
  async render({ ctx, params = {} }) {
    assertOwnerAdmin(ctx, 'Only the server owner and admins can use Kit Card Studio.');
    const draft = loadKitDraft(ctx.guildId, ctx.userId);
    const { state, ui, theme } = draft;
    const counts = containerCounts(state.items);
    const total = state.items.length;
    const lastItem = state.items[total - 1] ?? null;
    const view = ui.view === 'studio' ? 'studio' : 'loadout';
    const studio = view === 'studio';
    const settings = getGuildSettings(ctx.guildId);

    const card = await renderDraftCard({
      guildId: ctx.guildId,
      state,
      theme,
      serverName: ctx.guild?.name ?? 'Rust Server',
      invite: ctx.guild?.vanityURLCode ? `discord.gg/${ctx.guild.vanityURLCode}` : null,
    });
    const files = [new AttachmentBuilder(card, { name: 'kit-card.png' })];

    const gearLines = itemLines(state, 'wear');
    const beltLines = itemLines(state, 'belt');
    const mainLines = itemLines(state, 'main');
    const fields = [
      {
        name: `${ic('team')} Gear (Wear) — ${counts.wear}/${CONTAINER_CAPS.wear} slots`,
        value: gearLines,
      },
      {
        name: `${ic('card')} Belt (Hotbar) — ${counts.belt}/${CONTAINER_CAPS.belt} slots`,
        value: beltLines,
      },
      {
        name: `${ic('kit')} Inventory (Main) — ${counts.main}/${CONTAINER_CAPS.main} slots`,
        value: mainLines,
      },
    ];

    const registered = (settings.misc.kits ?? []).find(
      (kit) => String(kit.name).toLowerCase() === state.kitName.toLowerCase(),
    );
    if (registered?.emoteBind) {
      const bind = registered.emoteBind;
      const access = bind.access === 'role' && bind.roleId
        ? `Role <@&${bind.roleId}>`
        : bind.access === 'role_or_vip'
          ? `Role <@&${bind.roleId}> or VIP`
          : bind.access === 'vip'
            ? 'VIP only'
            : 'Everyone';
      fields.push({
        name: `${ic('lfg')} Emote bind`,
        value: `**${bind.emoteLabel}** · cooldown **${bind.cooldownMinutes ? `${bind.cooldownMinutes} min` : 'none'}** · **${access}**`,
      });
    }

    if (studio) {
      fields.push({
        name: `${ic('star')} Card style`,
        value: styleSummary(theme),
      });
      fields.push({
        name: `${ic('item')} Branding`,
        value: [
          `Watermark: ${kitBrandingFile(ctx.guildId, 'watermark') ? 'uploaded' : 'not uploaded'}`,
          `Background: ${kitBrandingFile(ctx.guildId, 'background') ? 'uploaded' : 'default theme'}`,
          'Use `/kit-branding watermark:<image> background:<image>` or the Row 3 upload buttons.',
        ].join('\n'),
      });
    }

    const target = `${ic(CONTAINER_ICONS[state.activeContainer])} **${CONTAINER_LABELS[state.activeContainer]}**`;
    const description = [
      `**${total} item${total === 1 ? '' : 's'}** · Target container: ${target}`,
      studio
        ? '**Card Studio** — style changes render on the live 1200×675 PNG immediately. Save as Guild Default to brand every future kit.'
        : 'Pick a target container or Shop category in Row 1, then choose an item in Row 2. Your draft saves automatically.',
      params.notice ? `\n${params.notice}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const embed = buildEmbed({
      title: studio ? `${ic('star')} Card Studio · ${state.kitName}` : `${ic('kit')} ${state.kitName}`,
      color: params.tone === 'warning' ? COLORS.warning : COLORS.gold,
      description,
      thumbnail: lastItem?.iconUrl ?? null,
      image: 'attachment://kit-card.png',
      fields,
      footer: 'Live kit card · draft auto-saved',
    });

    if (studio) {
      return {
        embeds: [embed],
        components: buildStudioRows({ state, theme }),
        files,
      };
    }

    const catalog = getKitCatalog(ctx.guildId);
    const categoryCounts = new Map();
    for (const item of catalog) {
      categoryCounts.set(item.category, (categoryCounts.get(item.category) ?? 0) + 1);
    }

    const row1 = row(
      stringSelect({
        id: customId('kbuilder', 'target'),
        placeholder: `Target: ${CONTAINER_LABELS[state.activeContainer]} · Pick a container or category`,
        options: [
          {
            label: 'Target: Gear (Wear)',
            value: 'container:wear',
            description: `${counts.wear}/${CONTAINER_CAPS.wear} slots`,
            emoji: ic('team'),
          },
          {
            label: 'Target: Belt (Hotbar)',
            value: 'container:belt',
            description: `${counts.belt}/${CONTAINER_CAPS.belt} slots`,
            emoji: ic('card'),
          },
          {
            label: 'Target: Inventory (Main)',
            value: 'container:main',
            description: `${counts.main}/${CONTAINER_CAPS.main} slots`,
            emoji: ic('kit'),
          },
          ...KIT_BUILDER_CATEGORIES.map((category) => ({
            label: category,
            value: `category:${category}`,
            description: `${categoryCounts.get(category) ?? 0} item${(categoryCounts.get(category) ?? 0) === 1 ? '' : 's'}${
              ui.category === category && !ui.query ? ' · browsing' : ''
            }`,
          })),
        ],
      }),
    );

    const entries = ui.query ? searchKitCatalog(ctx.guildId, ui.query, { limit: 1000 }) : categoryKitItems(ctx.guildId, ui.category);
    const totalEntries = entries.length;
    const pageSize = totalEntries > 23 ? 23 : 25;
    const pages = Math.max(1, Math.ceil(totalEntries / pageSize));
    const page = Math.max(0, Math.min(Number(ui.page) || 0, pages - 1));
    const slice = entries.slice(page * pageSize, (page + 1) * pageSize);
    const pickerOptions = [];
    if (totalEntries > 23 && page > 0) {
      pickerOptions.push({
        label: 'Prev Page',
        emoji: icon('prev'),
        value: `page:${page - 1}`,
        description: `Page ${page} of ${pages}`,
      });
    }
    if (slice.length === 0) {
      pickerOptions.push({
        label: 'No items found',
        value: 'noop',
        description: 'Try another category or search the catalog',
      });
    } else {
      for (const item of slice) {
        pickerOptions.push({
          label: truncate(item.name, 100),
          value: `item:${item.shortname}`.slice(0, 100),
          description: truncate(`${item.category} · default x${defaultStackForItem(item)}`, 100),
        });
      }
    }
    if (totalEntries > 23 && page < pages - 1) {
      pickerOptions.push({
        label: 'Next Page',
        emoji: icon('next'),
        value: `page:${page + 1}`,
        description: `Page ${page + 2} of ${pages}`,
      });
    }

    const pickerSource = ui.query ? `Search results • ${ui.query}` : ui.category;
    const row2 = row(
      stringSelect({
        id: customId('kbuilder', 'pick'),
        placeholder: truncate(`Choose a product from ${pickerSource}`, 150),
        options: pickerOptions.slice(0, 25),
      }),
    );

    const row3 = row(
      button({ id: customId('kbuilder', 'search'), label: 'Search catalog', emoji: ic('search'), style: ButtonStyle.Secondary }),
      button({
        id: customId('kbuilder', 'item'),
        label: 'Amount / Skin / Name',
        emoji: ic('config'),
        style: ButtonStyle.Secondary,
      }),
      button({
        id: customId('kbuilder', 'undo'),
        label: 'Undo',
        emoji: ic('back'),
        style: ButtonStyle.Secondary,
        disabled: total === 0,
      }),
      button({ id: customId('kbuilder', 'studio'), label: 'Card Studio', emoji: ic('star'), style: ButtonStyle.Secondary }),
    );

    const row4 = row(
      button({
        id: customId('kbuilder', 'deploy'),
        label: 'Add to Server',
        emoji: ic('server'),
        style: ButtonStyle.Success,
      }),
      button({
        id: customId('kbuilder', 'bind'),
        label: 'Create Bind',
        emoji: ic('lfg'),
        style: ButtonStyle.Primary,
      }),
      button({
        id: customId('kbuilder', 'publish'),
        label: 'Publish to Marketplace',
        emoji: ic('market'),
        style: ButtonStyle.Secondary,
      }),
      button({
        id: customId('kbuilder', 'save-image'),
        label: 'Save Image',
        emoji: ic('item'),
        style: ButtonStyle.Secondary,
      }),
    );

    const row5 = navRow({ backPanel: 'kit-panel', refreshArgs: ['kit-builder'] });
    return { embeds: [embed], components: [row1, row2, row3, row4, row5], files };
  },
};

function buildStudioRows({ state, theme }) {
  const row1 = row(
    stringSelect({
      id: customId('kbuilder', 'style'),
      placeholder: 'Style preset & quick colors',
      options: [
        ...KIT_CARD_THEME_PRESETS.map((preset) => ({
          label: preset.label,
          value: `theme:${preset.id}`,
          description: 'One-click card theme preset',
          emoji: icon('star'),
        })),
        ...KIT_FRAME_COLORS.map((entry) => ({
          label: entry.label,
          value: `frame:${entry.color}`,
          description: 'Quick frame border color',
        })),
        ...KIT_SLOT_COLORS.map((entry) => ({
          label: entry.label,
          value: `slot:${entry.color}`,
          description: 'Quick slot fill color (alpha included)',
        })),
      ],
    }),
  );

  const row2 = row(
    stringSelect({
      id: customId('kbuilder', 'style2'),
      placeholder: 'Wonkiness & watermark position',
      options: [
        ...WONKINESS_OPTIONS.map((entry) => ({
          label: entry.label,
          value: `wonk:${entry.id}`,
          description: `Rotate item icons up to ±${entry.degrees}°`,
        })),
        ...WATERMARK_POSITIONS.map((entry) => ({
          label: entry.label,
          value: `wm:${entry.id}`,
          description: 'Server watermark placement',
        })),
      ],
    }),
  );

  const row3 = row(
    button({
      id: customId('kbuilder', 'upload-watermark'),
      label: 'Upload Watermark',
      emoji: icon('item'),
      style: ButtonStyle.Secondary,
    }),
    button({
      id: customId('kbuilder', 'upload-background'),
      label: 'Upload Background',
      emoji: icon('item'),
      style: ButtonStyle.Secondary,
    }),
    button({
      id: customId('kbuilder', 'hex'),
      label: 'Custom Hex Colors',
      emoji: icon('config'),
      style: ButtonStyle.Secondary,
    }),
  );

  const row4 = row(
    button({
      id: customId('kbuilder', 'save-default'),
      label: 'Save as Guild Default',
      emoji: icon('check'),
      style: ButtonStyle.Success,
    }),
    button({
      id: customId('kbuilder', 'loadout'),
      label: 'Back to Loadout',
      emoji: icon('wrench'),
      style: ButtonStyle.Primary,
    }),
    button({
      id: customId('kbuilder', 'console'),
      label: 'Console Commands',
      emoji: icon('rcon'),
      style: ButtonStyle.Secondary,
    }),
    button({
      id: customId('kbuilder', 'clear'),
      label: 'Clear',
      emoji: icon('close'),
      style: ButtonStyle.Secondary,
      disabled: state.items.length === 0,
    }),
  );

  const row5 = navRow({ backPanel: 'kit-panel', refreshArgs: ['kit-builder'] });
  return [row1, row2, row3, row4, row5];
}
