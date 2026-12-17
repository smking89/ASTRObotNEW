import { AttachmentBuilder, MessageFlags, TextInputStyle } from 'discord.js';
import { modal, customId } from '../ui/components.js';
import { parseIntStrict } from '../utils/parse.js';
import { formatCoins, truncate } from '../utils/format.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { icon } from '../ui/icons.js';
import { ValidationError } from '../core/errors.js';
import { assertOwnerAdmin } from '../core/permissions.js';
import { runtime } from '../core/runtime.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { EMOTE_BIND_ACCESS, KIT_EMOTES, kitEmoteLabel } from '../services/kit-service.js';
import {
  CONTAINER_CAPS,
  KIT_BUILDER_CATEGORIES,
  WATERMARK_POSITIONS,
  WONKINESS_OPTIONS,
  appendKitItem,
  buildKitConsoleCommands,
  clearKitItems,
  deployKitToServer,
  findKitCatalogItem,
  loadKitDraft,
  normalizeHexColor,
  publishBuiltKit,
  renderDraftCard,
  resolveGuildRole,
  saveGuildKitTheme,
  saveKitDraftPayload,
  saveKitEmoteBind,
  setPendingKitUpload,
  themeFromPreset,
  undoLastKitItem,
} from '../services/kit-builder-service.js';

const ic = (key) => icon(key);

/** Visual Kit Builder buttons, select menus and modals. */
export default {
  id: 'kbuilder',
  access: 'admin',
  async execute(ctx) {
    assertOwnerAdmin(ctx, 'Only the server owner and admins can use Kit Card Studio.');
    const [action] = ctx.args;
    const draft = loadKitDraft(ctx.guildId, ctx.userId);
    const state = draft.state;
    // The card render is slow, so acknowledge button/select/modal interactions
    // before rendering. Modal-open actions return earlier and must not defer.
    const renderPanel = async (params = {}) => {
      if (ctx.isComponent || ctx.isModal) await ctx.deferUpdate().catch(() => null);
      return ctx.panel('kit-builder', params);
    };
    const saved = async (params = {}) => {
      saveKitDraftPayload(ctx.guildId, ctx.userId, draft);
      return renderPanel(params);
    };

    if (action === 'open') {
      return renderPanel();
    }

    if (action === 'target') {
      const value = String(ctx.values?.[0] ?? '');
      if (value.startsWith('container:')) {
        const container = value.slice('container:'.length);
        if (!(container in CONTAINER_CAPS)) throw new ValidationError('Choose Gear, Belt or Inventory.');
        draft.state.activeContainer = container;
        return saved();
      }
      if (value.startsWith('category:')) {
        const category = value.slice('category:'.length);
        if (!KIT_BUILDER_CATEGORIES.includes(category)) throw new ValidationError('That Shop category is not available.');
        draft.ui.category = category;
        draft.ui.query = '';
        draft.ui.page = 0;
        return saved();
      }
      throw new ValidationError('Choose a target container or a Shop category.');
    }

    if (action === 'pick') {
      const value = String(ctx.values?.[0] ?? '');
      if (value === 'noop') return renderPanel();
      if (value.startsWith('page:')) {
        draft.ui.page = parseIntStrict(value.slice('page:'.length), { min: 0, max: 1000, label: 'page' });
        return saved();
      }
      if (!value.startsWith('item:')) throw new ValidationError('Pick an item from the list.');
      const item = findKitCatalogItem(ctx.guildId, value.slice('item:'.length));
      if (!item) throw new ValidationError('That item is no longer in the catalog. Pick another item.');
      const result = appendKitItem(draft, item);
      if (result.full) {
        saveKitDraftPayload(ctx.guildId, ctx.userId, draft);
        return renderPanel({ notice: result.message, tone: 'warning' });
      }
      return saved();
    }

    if (action === 'search') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('kbuilder', 'search'),
            title: 'Search the shop catalog',
            fields: [
              {
                id: 'query',
                label: 'Item name or category',
                placeholder: 'assault rifle, ak, explosives…',
                required: true,
                maxLength: 100,
              },
            ],
          }),
        );
      }
      const query = String(ctx.option('query') ?? '').trim();
      if (query.length < 2) throw new ValidationError('Type at least two characters to search the catalog.');
      draft.ui.query = query;
      draft.ui.page = 0;
      draft.ui.view = 'loadout';
      saveKitDraftPayload(ctx.guildId, ctx.userId, draft);
      return renderPanel({
        notice: `Search results ranked for **${truncate(query, 80)}**. Pick an item from Row 2.`,
      });
    }

    if (action === 'item') {
      if (!ctx.isModal) {
        const last = state.items[state.items.length - 1] ?? null;
        return ctx.modal(
          modal({
            id: customId('kbuilder', 'item'),
            title: 'Kit name, amount & skin',
            fields: [
              {
                id: 'kitname',
                label: 'Kit Name',
                value: state.kitName,
                placeholder: 'Starter',
                required: true,
                maxLength: 40,
              },
              {
                id: 'amount',
                label: 'Last item quantity',
                value: last ? String(last.amount) : '',
                placeholder: 'e.g. 128',
                required: false,
                maxLength: 7,
              },
              {
                id: 'skin',
                label: 'Skin ID (0 = none)',
                value: last ? String(Number(last.skin) || 0) : '',
                placeholder: '0',
                required: false,
                maxLength: 15,
              },
            ],
          }),
        );
      }
      const kitName = String(ctx.option('kitname') ?? '')
        .replaceAll('"', '')
        .replaceAll(/\s+/g, ' ')
        .trim()
        .slice(0, 40);
      if (!kitName) throw new ValidationError('Type a kit name.');
      if (kitName.length < 2) throw new ValidationError('A kit name needs at least 2 characters.');

      const amountRaw = String(ctx.option('amount') ?? '').trim();
      const skinRaw = String(ctx.option('skin') ?? '').trim();
      const last = state.items[state.items.length - 1] ?? null;
      if ((amountRaw || skinRaw) && !last) {
        throw new ValidationError('Add an item before editing its quantity or skin.');
      }
      draft.state.kitName = kitName;
      if (last) {
        if (amountRaw !== '') {
          last.amount = parseIntStrict(amountRaw, { min: 1, max: 1_000_000, label: 'quantity' });
        }
        if (skinRaw !== '') {
          last.skin = parseIntStrict(skinRaw, { min: 0, max: 9_999_999_999_999, label: 'skin ID' });
        }
      }
      saveKitDraftPayload(ctx.guildId, ctx.userId, draft);
      return renderPanel({
        notice: last ? `Saved **${kitName}** and the last item's amount/skin.` : `Saved kit name **${kitName}**.`,
      });
    }

    if (action === 'undo') {
      if (state.items.length === 0) throw new ValidationError('There are no items to undo.');
      const removed = undoLastKitItem(draft);
      saveKitDraftPayload(ctx.guildId, ctx.userId, draft);
      return renderPanel({
        notice: removed ? `Removed **${removed.name}** from the kit.` : 'Nothing to remove.',
      });
    }

    if (action === 'clear') {
      const count = clearKitItems(draft);
      saveKitDraftPayload(ctx.guildId, ctx.userId, draft);
      return renderPanel({
        notice: count > 0 ? `Cleared **${count}** item${count === 1 ? '' : 's'} from the kit.` : 'The kit is already empty.',
      });
    }

    if (action === 'studio') {
      draft.ui.view = 'studio';
      return saved();
    }

    if (action === 'loadout') {
      draft.ui.view = 'loadout';
      return saved();
    }

    if (action === 'style') {
      const value = String(ctx.values?.[0] ?? '');
      if (value.startsWith('theme:')) {
        draft.theme = themeFromPreset(value.slice('theme:'.length), {
          wonkiness: draft.theme.wonkiness,
          watermarkPosition: draft.theme.watermarkPosition,
        });
      } else if (value.startsWith('frame:')) {
        draft.theme.frameColor = normalizeHexColor(value.slice('frame:'.length));
        draft.theme.preset = 'custom';
      } else if (value.startsWith('slot:')) {
        draft.theme.slotColor = normalizeHexColor(value.slice('slot:'.length));
        draft.theme.preset = 'custom';
      } else {
        throw new ValidationError('Pick a theme or a quick color.');
      }
      return saved();
    }

    if (action === 'style2') {
      const value = String(ctx.values?.[0] ?? '');
      if (value.startsWith('wonk:')) {
        const id = value.slice('wonk:'.length);
        const option = WONKINESS_OPTIONS.find((entry) => entry.id === id);
        if (!option) throw new ValidationError('Pick a valid wonkiness level.');
        draft.theme.wonkiness = option.degrees;
      } else if (value.startsWith('wm:')) {
        const id = value.slice('wm:'.length);
        if (!WATERMARK_POSITIONS.some((entry) => entry.id === id)) {
          throw new ValidationError('Pick a valid watermark position.');
        }
        draft.theme.watermarkPosition = id;
      } else {
        throw new ValidationError('Pick a wonkiness level or watermark position.');
      }
      return saved();
    }

    if (action === 'hex') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('kbuilder', 'hex'),
            title: 'Custom hex colors',
            fields: [
              {
                id: 'frame',
                label: 'Frame Hex (#RRGGBB or #RRGGBBAA)',
                value: draft.theme.frameColor,
                required: true,
                maxLength: 9,
              },
              {
                id: 'slot',
                label: 'Slot Fill Hex (alpha allowed)',
                value: draft.theme.slotColor,
                required: true,
                maxLength: 9,
              },
              {
                id: 'text',
                label: 'Text / Accent Hex',
                value: draft.theme.textColor,
                required: true,
                maxLength: 9,
              },
            ],
          }),
        );
      }
      const parse = (value, label) => {
        try {
          return normalizeHexColor(value);
        } catch (error) {
          throw new ValidationError(`${label}: ${error.message}`);
        }
      };
      draft.theme.frameColor = parse(ctx.option('frame'), 'Frame Hex');
      draft.theme.slotColor = parse(ctx.option('slot'), 'Slot Fill Hex');
      draft.theme.textColor = parse(ctx.option('text'), 'Text / Accent Hex');
      draft.theme.preset = 'custom';
      saveKitDraftPayload(ctx.guildId, ctx.userId, draft);
      return renderPanel({ notice: 'Custom hex colors saved. The live card updated.' });
    }

    if (action === 'upload-watermark' || action === 'upload-background') {
      const kind = action === 'upload-watermark' ? 'watermark' : 'background';
      setPendingKitUpload(ctx.guildId, ctx.userId, kind);
      const embed =
        kind === 'watermark'
          ? buildEmbed({
              title: `${ic('item')} Upload watermark`,
              color: COLORS.brand,
              description: [
                'Drop a **PNG or WebP** image in this channel within 5 minutes (up to 2 MB), or run `/kit-branding watermark:<image>`.',
                'AstroBot downloads it, locks the aspect ratio, auto-resizes it to fit **220×80 px** and saves it as this server’s default watermark.',
              ].join('\n'),
            })
          : buildEmbed({
              title: `${ic('item')} Upload background`,
              color: COLORS.brand,
              description: [
                'Drop a **PNG, JPEG or WebP** image in this channel within 5 minutes (up to 5 MB), or run `/kit-branding background:<image>`.',
                'AstroBot downloads it, scales/crops it to **1200×675** and saves it as this server’s default background.',
              ].join('\n'),
            });
      return ctx.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    }

    if (action === 'save-default') {
      saveGuildKitTheme(ctx.guildId, draft.theme, ctx.userId);
      saveKitDraftPayload(ctx.guildId, ctx.userId, draft);
      return renderPanel({
        notice:
          'Saved as the guild default. Every future kit on this server starts with this frame, slot fill, text color, wonkiness and watermark position, plus the uploaded background and watermark.',
      });
    }

    if (action === 'console') {
      saveKitDraftPayload(ctx.guildId, ctx.userId, draft);
      if (state.items.length === 0) {
        return ctx.reply({
          content: 'Add at least one item first, then press **Console Commands** again.',
          flags: MessageFlags.Ephemeral,
        });
      }
      const commands = buildKitConsoleCommands(state).join('\n').replaceAll('```', '`‌``');
      const embed = buildEmbed({
        title: `${ic('rcon')} Console Commands`,
        color: COLORS.brand,
        description: [
          'Copy these raw Rust Console Kit Manager commands into your RCON console:',
          `\`\`\`\n${truncate(commands, 3500)}\n\`\`\``,
          'The first line removes an older kit with the same name, then one `kit add` line adds each item to Main, Belt or Wear.',
        ].join('\n'),
      });
      return ctx.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    }

    if (action === 'deploy') {
      saveKitDraftPayload(ctx.guildId, ctx.userId, draft);
      if (state.items.length === 0) {
        throw new ValidationError('Add at least one item before saving this kit to the server.');
      }
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      if (!connection || connection.connected === false) {
        throw new ValidationError('The Rust server is not connected right now. Reconnect it, then press **Add to Server** again.');
      }
      await ctx.deferUpdate();
      try {
        const result = await deployKitToServer({
          guildId: ctx.guildId,
          state,
          theme: draft.theme,
          actorId: ctx.userId,
          connection,
          serverLabel: ctx.guild?.name ?? null,
        });
        const serverLabel = result.kit.deployedServer || connection.label || 'the Rust server';
        return renderPanel({
          notice: `Deployed **${state.kitName}** to **${serverLabel}** with ${result.commands.length - 1} item command${
            result.commands.length - 1 === 1 ? '' : 's'
          }. ${
            result.confirmed
              ? 'The server confirmed the kit in `kit list`.'
              : 'Commands were sent; `kit list` did not confirm the name yet.'
          }`,
        });
      } catch (error) {
        return renderPanel({
          notice: error.message || 'The server did not accept the kit.',
          tone: 'warning',
        });
      }
    }

    if (action === 'bind') {
      const settings = getGuildSettings(ctx.guildId);
      const existing = (settings.misc.kits ?? []).find(
        (kit) => String(kit.name).toLowerCase() === state.kitName.toLowerCase(),
      );
      const existingBind = existing?.emoteBind ?? null;
      if (!ctx.isModal) {
        const existingRoleName =
          existingBind?.roleId && ctx.guild?.roles?.cache?.get
            ? ctx.guild.roles.cache.get(String(existingBind.roleId))?.name ?? ''
            : '';
        return ctx.modal(
          modal({
            id: customId('kbuilder', 'bind'),
            title: 'Create emote bind',
            fields: [
              {
                type: 'select',
                id: 'emote',
                label: 'Emote trigger',
                value: existingBind?.emote ?? KIT_EMOTES[0].id,
                options: KIT_EMOTES.map((emote) => ({
                  label: emote.label,
                  value: emote.id,
                  description: `Bind this kit to the ${emote.label} emote`,
                })),
              },
              {
                id: 'cooldown',
                label: 'Cooldown minutes (0 = none)',
                value: String(Number(existingBind?.cooldownMinutes) || 0),
                placeholder: '15',
                required: false,
                maxLength: 5,
              },
              {
                type: 'select',
                id: 'access',
                label: 'Who can use this bind',
                value: existingBind?.access ?? 'everyone',
                options: EMOTE_BIND_ACCESS.map((entry) => ({
                  label: entry.label,
                  value: entry.id,
                  description: entry.description,
                })),
              },
              {
                id: 'combo',
                label: 'Combo Quick Chat (optional)',
                value: existingBind?.combo ?? '',
                placeholder: "I'm out of ammo",
                required: false,
                maxLength: 80,
              },
              {
                id: 'role',
                label: 'Role name (only for role access)',
                value: existingRoleName,
                placeholder: 'Exact Discord role name',
                required: false,
                maxLength: 100,
              },
            ],
          }),
        );
      }
      if (state.items.length === 0) {
        throw new ValidationError('Add at least one item before creating a bind.');
      }
      const emoteId = String(ctx.option('emote') ?? '');
      if (!KIT_EMOTES.some((emote) => emote.id === emoteId)) {
        throw new ValidationError('Choose Wave, Point, Thumbs Up or Clap.');
      }
      const cooldownRaw = String(ctx.option('cooldown') ?? '').trim() || '0';
      const cooldownMinutes = parseIntStrict(cooldownRaw, { min: 0, max: 10_080, label: 'cooldown' });
      const access = String(ctx.option('access') ?? 'everyone');
      if (!EMOTE_BIND_ACCESS.some((entry) => entry.id === access)) {
        throw new ValidationError('Choose a valid permission for this bind.');
      }
      const roleInput = String(ctx.option('role') ?? '').trim();
      let role = null;
      if (access === 'role' || access === 'role_or_vip') {
        if (!roleInput) {
          throw new ValidationError('Type the exact role name, or choose Everyone or VIP only.');
        }
        role = await resolveGuildRole(ctx.guild, roleInput, existingBind?.roleId ?? null);
        if (!role) {
          throw new ValidationError(`No role named **${truncate(roleInput, 80)}**. Use the exact role name from Server Settings → Roles.`);
        }
      }
      saveKitDraftPayload(ctx.guildId, ctx.userId, draft);
      const combo = String(ctx.option('combo') ?? '').trim().slice(0, 80);
      saveKitEmoteBind({
        guildId: ctx.guildId,
        state,
        theme: draft.theme,
        actorId: ctx.userId,
        bind: { emote: emoteId, combo, cooldownMinutes, access, roleId: role?.id ?? null },
      });
      const accessLabel =
        access === 'role' || access === 'role_or_vip'
          ? `${EMOTE_BIND_ACCESS.find((entry) => entry.id === access).label}${role ? ` (<@&${role.id}>)` : ''}`
          : EMOTE_BIND_ACCESS.find((entry) => entry.id === access).label;
      return renderPanel({
        notice: `Bind saved: **${kitEmoteLabel(emoteId)}** emote · cooldown **${
          cooldownMinutes > 0 ? `${cooldownMinutes} min` : 'none'
        }** · **${accessLabel}**.`,
      });
    }

    if (action === 'publish') {
      const settings = getGuildSettings(ctx.guildId);
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('kbuilder', 'publish'),
            title: 'Publish kit to Marketplace',
            fields: [
              {
                id: 'price',
                label: 'Coin price',
                placeholder: '1000',
                required: true,
                maxLength: 12,
              },
              {
                id: 'description',
                label: 'Listing description',
                placeholder: 'What buyers get with this kit',
                required: false,
                maxLength: 200,
                style: TextInputStyle.Paragraph,
              },
              {
                id: 'stock',
                label: 'Stock (1-999, blank = 1)',
                value: '1',
                required: false,
                maxLength: 3,
              },
              {
                id: 'lock',
                label: 'Delivery lock minutes (blank = default)',
                value: String(Number(settings.marketplace?.lockMinutes) || 0),
                required: false,
                maxLength: 5,
              },
            ],
          }),
        );
      }
      saveKitDraftPayload(ctx.guildId, ctx.userId, draft);
      if (state.items.length === 0) {
        throw new ValidationError('Add at least one item before publishing to the Marketplace.');
      }
      const price = parseIntStrict(ctx.option('price'), { min: 1, max: 1_000_000_000, label: 'coin price' });
      const description = String(ctx.option('description') ?? '').trim().slice(0, 200);
      const stockRaw = String(ctx.option('stock') ?? '').trim();
      const stock = stockRaw ? parseIntStrict(stockRaw, { min: 1, max: 999, label: 'stock' }) : 1;
      const lockRaw = String(ctx.option('lock') ?? '').trim();
      const deliveryLockMinutes = lockRaw ? parseIntStrict(lockRaw, { min: 0, max: 10_080, label: 'delivery lock' }) : null;
      const result = publishBuiltKit({
        guildId: ctx.guildId,
        sellerId: ctx.userId,
        state,
        theme: draft.theme,
        price,
        description,
        stock,
        deliveryLockMinutes,
        actorId: ctx.userId,
      });
      const lockMinutes =
        deliveryLockMinutes === null ? Math.max(0, Number(settings.marketplace?.lockMinutes) || 0) : deliveryLockMinutes;
      return renderPanel({
        notice: [
          `${result.updated ? 'Updated' : 'Published'} **${state.kitName}** as a Marketplace Kit Asset for ${formatCoins(
            price,
            result.currency,
          )} · stock **${stock}** · delivery lock **${lockMinutes} min**.`,
          'The exact branded kit card PNG is attached as the listing preview.',
          result.closed ? 'The marketplace is currently closed, so the listing is saved and will show when it opens.' : '',
        ]
          .filter(Boolean)
          .join(' '),
      });
    }

    if (action === 'save-image') {
      saveKitDraftPayload(ctx.guildId, ctx.userId, draft);
      await ctx.defer({ ephemeral: true });
      const card = await renderDraftCard({
        guildId: ctx.guildId,
        state,
        theme: draft.theme,
        serverName: ctx.guild?.name ?? 'Rust Server',
        invite: ctx.guild?.vanityURLCode ? `discord.gg/${ctx.guild.vanityURLCode}` : null,
      });
      return ctx.reply(
        {
          content: `**${state.kitName}** kit card PNG`,
          files: [new AttachmentBuilder(card, { name: 'kit-card.png' })],
        },
        { ephemeral: true },
      );
    }

    return renderPanel();
  },
};
