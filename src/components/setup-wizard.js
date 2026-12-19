import { getGuildSettings, saveGuildSettings } from '../db/repositories/guilds.js';
import { FEATURE_LABELS, WIZARD_TOTAL, roleTier, stepForFeature } from '../config/wizard-steps.js';
import { ensureBotInviter } from '../services/guild-owner.js';
import { ValidationError } from '../core/errors.js';

const CHANNEL_KEYS = new Set(['killfeed', 'modLog', 'joins']);
const stepOf = (value) => Math.min(WIZARD_TOTAL, Math.max(1, Math.trunc(Number(value)) || 1));

/** Setup wizard: save one step, then show the next screen. */
export default {
  id: 'setupwiz',
  access: 'admin',
  async execute(ctx) {
    const [action, arg] = ctx.args;
    const settings = getGuildSettings(ctx.guildId);
    const back = (step, extra = {}) => ctx.panel('setup-wizard', { step, ...extra });
    // A rank can feed a second settings list (Support feeds ticket support).
    const saveTier = (tier, next) => {
      const patch = { [tier.group]: { ...settings[tier.group], [tier.path]: next } };
      if (tier.mirror) patch[tier.mirror.group] = { ...settings[tier.mirror.group], [tier.mirror.path]: next };
      saveGuildSettings(ctx.guildId, patch, { actorId: ctx.userId });
    };

    if (action === 'step' || action === 'next') {
      const step = stepOf(arg);
      // Read the audit log once, when the staff step opens, to name the
      // member who added the bot.
      if (step === 3) await ensureBotInviter(ctx);
      return back(step);
    }

    if (action === 'channel') {
      if (!CHANNEL_KEYS.has(arg)) throw new ValidationError('Unknown channel step.');
      const channelId = String(ctx.values?.[0] ?? '').trim() || null;
      saveGuildSettings(
        ctx.guildId,
        { channels: { ...settings.channels, [arg]: channelId } },
        { actorId: ctx.userId },
      );
      return back(2);
    }

    if (action === 'tier') {
      const tier = roleTier(String(ctx.values?.[0] ?? ''));
      if (!tier) throw new ValidationError('Unknown staff rank.');
      return back(3, { tier: tier.key });
    }

    if (action === 'role' || action === 'roleclear' || action === 'roleremove') {
      const tier = roleTier(arg);
      if (!tier) throw new ValidationError('Unknown staff rank.');
      const group = settings[tier.group] ?? {};
      const current = group[tier.path] ?? [];

      if (action === 'roleclear') {
        saveTier(tier, []);
        return back(3, { tier: tier.key });
      }

      if (action === 'roleremove') {
        const roleId = String(ctx.values?.[0] ?? '').trim();
        if (!roleId) throw new ValidationError('Pick a role to remove.');
        saveTier(tier, current.filter((id) => id !== roleId));
        return back(3, { tier: tier.key });
      }

      const roleId = String(ctx.values?.[0] ?? '').trim();
      if (!roleId) throw new ValidationError('Pick a role.');
      // A pick adds one role; Clear removes the list. A pick never drops a role.
      saveTier(tier, current.includes(roleId) ? current : [...current, roleId]);
      return back(3, { tier: tier.key });
    }

    if (action === 'feature') {
      if (!FEATURE_LABELS[arg]) throw new ValidationError('Unknown function step.');
      const group = settings[arg] ?? {};
      saveGuildSettings(
        ctx.guildId,
        { [arg]: { ...group, enabled: group.enabled === false } },
        { actorId: ctx.userId },
      );
      return back(stepForFeature(arg));
    }

    return back(1);
  },
};
