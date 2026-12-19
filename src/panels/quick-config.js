import { ButtonStyle } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect } from '../ui/components.js';
import {
  GAME_PRESETS,
  SERVER_PRESETS,
  WAGER_PRESETS,
  fullQuickSetupPreview,
  presetPreview,
  quickConfigSummary,
  quickSetupDraft,
} from '../services/quick-config-service.js';
import { QUICK_TIERS } from '../services/shop-quick-setup.js';
import { truncate } from '../utils/format.js';
import { icon } from '../ui/icons.js';

/** One screen for the shop, games, coins and presets a new owner needs first. */
export default {
  id: 'quick-config',
  async render({ ctx, params = {} }) {
    const settings = getGuildSettings(ctx.guildId);
    const summary = quickConfigSummary(settings);
    const draft = quickSetupDraft(ctx.guildId, ctx.userId);
    const full = fullQuickSetupPreview({ settings, state: draft });

    // Old number presets: show every value that will change before writing.
    if (params.preview) {
      const preview = presetPreview({ settings, preset: params.preview });
      const rows = preview.changed.slice(0, 20).map((entry) => `${entry.path}: ${entry.from ?? '—'} → ${entry.to}`);
      const embed = buildEmbed({
        title: `⚡ Apply ${preview.label}?`,
        color: COLORS.warning,
        description: preview.description,
        fields: [
          { name: 'Changes', value: `${preview.changed.length} of ${preview.total} settings` },
          { name: 'Values', value: truncate(rows.join('\n') || 'Nothing would change.', 1024) },
          { name: 'Not touched', value: 'Feature switches (casino, shop, streak, bounties, LFG) keep their current state.' },
        ],
        footer: 'Press Apply to write these settings',
      });

      return {
        embeds: [embed],
        components: [
          row(
            button({
              id: customId('quickset', 'apply', params.preview, params.kind ?? 'server'),
              label: 'Apply',
              emoji: icon('check'),
              style: ButtonStyle.Success,
            }),
            button({ id: customId('quickset', 'cancel'), label: 'Cancel', emoji: icon('close'), style: ButtonStyle.Secondary }),
          ),
          navRow({ backPanel: 'config', refreshArgs: ['quick-config'] }),
        ],
      };
    }

    // Full setup: show all shop, game, coin and loot-table changes first.
    if (params.fullPreview) {
      const embed = buildEmbed({
        title: '⚡ Apply full quick setup?',
        color: COLORS.warning,
        description:
          'This sets up the shop, opens every game, sets the bet limits, coins and bonus prizes, and adds kits when you chose to include them. It lists standard catalog items and leaves Tier 3 and explosives out; use the shop quick setup for those.',
        fields: [
          {
            name: 'Shop',
            value: `+${full.productsToAdd} products${full.kitAdded ? ` (${full.kitAdded} kit${full.kitAdded === 1 ? '' : 's'})` : ''}${full.shopUpdated ? ` · ${full.shopUpdated} repriced` : ''} · ${full.tierLabel} prices · ${full.totalShop} total · ${settings.shop?.auctionMode ? 'Auction' : 'Buy now'}`,
          },
          { name: 'Games', value: `Open · solo and 1v1 · ${full.gamesCount} games enabled`, inline: true },
          { name: 'Bet limits', value: `${full.wagerLabel} · ${full.minWager}–${full.maxWager} ${full.currency}`, inline: true },
          { name: 'Coins', value: full.coinLine },
          {
            name: 'Loot tables',
            value: `Bonus prizes on every game win: ${full.prizes.join(' / ')} ${full.currency} · ${full.lootGamesCount} games`,
          },
          {
            name: 'Kits',
            value: full.includeKits
              ? `${full.kitAdded} kit(s) added to the shop${full.kitAdded ? `: ${truncate(full.newKits.map((product) => product.name).join(', '), 300)}` : ''}${full.registeredKits === 0 ? ' (no game kits registered yet)' : ''}`
              : `Not included (${full.registeredKits} registered kit(s) skipped)`,
          },
          { name: 'Plan note', value: 'Plan game limits still apply. Basic includes the core game set.' },
        ],
        footer: 'Press Apply to write these settings',
      });

      return {
        embeds: [embed],
        components: [
          row(
            button({ id: customId('quickset', 'apply-full'), label: 'Apply', emoji: icon('check'), style: ButtonStyle.Success }),
            button({ id: customId('quickset', 'cancel'), label: 'Cancel', emoji: icon('close'), style: ButtonStyle.Secondary }),
          ),
          navRow({ backPanel: 'config', refreshArgs: ['quick-config'] }),
        ],
      };
    }

    const embed = buildEmbed({
      title: '⚡ Quick Setup',
      color: COLORS.brand,
      description:
        params.notice ??
        'Set up your shop, every game, coins, bet limits, prices, loot tables and kits in one place. Pick the options, check the preview, then press Apply. You can fine-tune anything later in /config, /game-setup or /shop-panel.',
      fields: [
        { name: 'Coins', value: full.coinLine },
        { name: 'Bet limits', value: `${full.wagerLabel} · ${full.minWager}–${full.maxWager} ${full.currency}`, inline: true },
        { name: 'Jackpot', value: summary.jackpot, inline: true },
        {
          name: 'Shop',
          value: `${full.tierLabel} prices · +${full.productsToAdd} products · ${full.totalShop} total`,
          inline: true,
        },
        {
          name: 'Kits',
          value: full.includeKits ? `Included · ${full.registeredKits} registered` : `Not included · ${full.registeredKits} registered`,
          inline: true,
        },
        {
          name: 'Loot tables',
          value: `Bonus prizes ${full.prizes.join(' / ')} ${full.currency} · ${full.gamesCount} games`,
        },
        { name: 'Features', value: summary.flags.map(([label, on]) => `${on ? '🟢' : '🔴'} ${label}`).join(' · ') },
        {
          name: 'Number presets',
          value:
            `**Server:** ${Object.values(SERVER_PRESETS).map((entry) => entry.label).join(', ')}\n` +
            `**Games:** ${Object.values(GAME_PRESETS).map((entry) => entry.label).join(', ')}`,
        },
      ],
      footer: 'All values are saved to the settings audit trail',
    });

    const presetOptions = [
      ...Object.entries(SERVER_PRESETS).map(([key, entry]) => ({
        label: `Server · ${entry.label}`,
        value: `server:${key}`,
        description: entry.description,
      })),
      ...Object.entries(GAME_PRESETS).map(([key, entry]) => ({
        label: `Games · ${entry.label}`,
        value: `games:${key}`,
        description: entry.description,
      })),
    ];

    const controls = [
      row(
        stringSelect({
          id: customId('quickset', 'tier'),
          placeholder: 'Shop price tier',
          options: Object.entries(QUICK_TIERS).map(([value, entry]) => ({
            label: entry.label,
            value,
            description: entry.description,
            default: value === draft.tier,
          })),
        }),
      ),
      row(
        stringSelect({
          id: customId('quickset', 'wager'),
          placeholder: 'Bet limits preset',
          options: Object.entries(WAGER_PRESETS).map(([value, entry]) => ({
            label: entry.label,
            value,
            description: `${entry.minWager}–${entry.maxWager} bets · ${entry.description}`.slice(0, 100),
            default: value === draft.wagerPreset,
          })),
        }),
      ),
      row(
        button({
          id: customId('quickset', 'kits'),
          label: draft.includeKits ? 'Kits: on' : 'Kits: off',
          emoji: icon('kit'),
          style: draft.includeKits ? ButtonStyle.Success : ButtonStyle.Secondary,
        }),
        button({
          id: customId('quickset', 'full-preview'),
          label: 'Preview',
          emoji: icon('config'),
          style: ButtonStyle.Primary,
        }),
      ),
      row(
        stringSelect({
          id: customId('quickset', 'preset'),
          placeholder: 'Number presets (optional)',
          options: presetOptions.slice(0, 25),
        }),
      ),
      navRow({ backPanel: 'config', refreshArgs: ['quick-config'] }),
    ];

    return { embeds: [embed], components: controls };
  },
};
