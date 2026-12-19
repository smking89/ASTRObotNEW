import { GAME_PRESETS, SERVER_PRESETS, WAGER_PRESETS, applyFullQuickSetup, applyGamePreset, applyPreset, quickSetupDraft, updateQuickSetupDraft } from '../services/quick-config-service.js';
import { QUICK_TIERS } from '../services/shop-quick-setup.js';
import { ValidationError } from '../core/errors.js';

/** Quick setup buttons, selects and full setup apply. */
export default {
  id: 'quickset',
  access: 'restricted',
  async execute(ctx) {
    const [action, preset] = ctx.args;

    if (action === 'tier') {
      const tier = String(ctx.values?.[0] ?? '');
      if (!(tier in QUICK_TIERS)) throw new ValidationError('Pick Cheap, Mid or Expensive.');
      updateQuickSetupDraft(ctx.guildId, ctx.userId, { tier });
      return ctx.panel('quick-config');
    }

    if (action === 'wager') {
      const wagerPreset = String(ctx.values?.[0] ?? '');
      if (!(wagerPreset in WAGER_PRESETS)) throw new ValidationError('Pick Casual, Standard or High roller.');
      updateQuickSetupDraft(ctx.guildId, ctx.userId, { wagerPreset });
      return ctx.panel('quick-config');
    }

    if (action === 'kits') {
      const draft = quickSetupDraft(ctx.guildId, ctx.userId);
      updateQuickSetupDraft(ctx.guildId, ctx.userId, { includeKits: !draft.includeKits });
      return ctx.panel('quick-config');
    }

    if (action === 'full-preview') {
      return ctx.panel('quick-config', { fullPreview: true });
    }

    if (action === 'apply-full') {
      const draft = quickSetupDraft(ctx.guildId, ctx.userId);
      const result = applyFullQuickSetup({ guildId: ctx.guildId, state: draft, actorId: ctx.userId });
      ctx.guildConfig = result.settings;
      return ctx.panel('quick-config', {
        notice:
          `Quick setup complete: added **${result.shopAdded}** shop items` +
          `${result.kitAdded ? ` and **${result.kitAdded}** kit products` : ''}` +
          `${result.shopUpdated ? `, updated **${result.shopUpdated}** prices` : ''} at **${result.tierLabel}** prices, ` +
          `opened all games with **${result.minWager}–${result.maxWager}** ${result.currency} bets, ` +
          `and set loot-table bonus prizes to **${result.prizes.join(' / ')}** ${result.currency}.`,
      });
    }

    if (action === 'preset') {
      const [kind, key] = String(ctx.values?.[0] ?? '').split(':');
      const known = kind === 'server' ? SERVER_PRESETS[key] : kind === 'games' ? GAME_PRESETS[key] : null;
      if (!known) throw new ValidationError('Unknown preset.');
      return ctx.panel('quick-config', { preview: key, kind });
    }

    if (action === 'server' || action === 'games') {
      const known = action === 'server' ? SERVER_PRESETS[preset] : GAME_PRESETS[preset];
      if (!known) throw new Error('Unknown preset.');
      // Preview first: one press writes a dozen settings.
      return ctx.panel('quick-config', { preview: preset, kind: action });
    }

    if (action === 'apply') {
      const kind = ctx.args[2] === 'games' ? 'games' : 'server';
      const result = kind === 'games'
        ? applyGamePreset({ guildId: ctx.guildId, preset, actorId: ctx.userId })
        : applyPreset({ guildId: ctx.guildId, preset, actorId: ctx.userId });
      return ctx.panel('quick-config', {
        notice: `Applied **${result.label}** ${kind === 'games' ? 'game' : 'server'} preset: ${result.written} settings written.`,
      });
    }

    if (action === 'cancel') {
      return ctx.panel('quick-config');
    }

    return ctx.panel('quick-config');
  },
};
