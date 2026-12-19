import { MessageFlags } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { getVerification, markVerified, recordVerificationAttempt } from '../db/repositories/onboarding.js';
import { customId, modal } from '../ui/components.js';
import { ValidationError } from '../core/errors.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { iconText } from '../ui/icons.js';

/** Borderwall verification and reaction-role toggles. */
export default {
  id: 'onboarding',
  access: 'player',
  async execute(ctx) {
    const [action, id] = ctx.args;
    const settings = getGuildSettings(ctx.guildId);

    if (action === 'verify' || action === 'verifycode') {
      const settings = getGuildSettings(ctx.guildId);
      const verification = getVerification(id);
      if (!verification || verification.guild_id !== ctx.guildId || verification.user_id !== ctx.userId) {
        throw new ValidationError('That verification challenge is not yours.');
      }
      if (verification.verified_at) throw new ValidationError('This challenge was already completed.');
      if (Number(verification.expires_at) <= Date.now()) throw new ValidationError('This verification challenge expired. Ask staff for help.');

      if (verification.code) {
        if (!ctx.isModal) {
          return ctx.modal(
            modal({
              id: customId('onboarding', 'verifycode', verification.id),
              title: 'Borderwall challenge',
              fields: [{ id: 'code', label: 'Code from the image', required: true, maxLength: 8 }],
            }),
          );
        }
        const entered = String(ctx.option('code') ?? '').trim().toUpperCase();
        if (entered !== String(verification.code).toUpperCase()) {
          const updated = recordVerificationAttempt(verification.id);
          const triesLeft = Math.max(0, 3 - Number(updated.attempts));
          if (Number(updated.attempts) >= 3 && settings.onboarding?.borderwall?.kick) {
            const member = await ctx.guild.members.fetch(ctx.userId).catch(() => null);
            await member?.kick('Borderwall challenge failed').catch(() => null);
            throw new ValidationError('Too many wrong codes. You were removed from the server.');
          }
          throw new ValidationError(
            triesLeft > 0
              ? `Wrong code. **${triesLeft}** tr${triesLeft === 1 ? 'y' : 'ies'} left.`
              : 'Too many wrong codes. Ask staff for a new challenge.',
          );
        }
      }

      const roleId = Array.isArray(settings.onboarding?.borderwall?.verifiedRoleId)
        ? settings.onboarding.borderwall.verifiedRoleId[0]
        : settings.onboarding?.borderwall?.verifiedRoleId;
      if (!roleId) throw new ValidationError('No verified role is configured.');
      const member = await ctx.guild.members.fetch(ctx.userId).catch(() => null);
      if (!member) throw new ValidationError('Could not find your member record.');

      await member.roles.add(roleId, 'Borderwall verification completed').catch(() => {
        throw new ValidationError('The bot cannot give the verified role. Ask staff to check its role position.');
      });
      markVerified(verification.id);
      return ctx.reply({
        embeds: [buildEmbed({ title: '✅ Verified', description: 'You have unlocked the server. Welcome in!', color: COLORS.success })],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (action === 'platform') {
      const choice = String(id ?? '').toLowerCase();
      if (choice === 'skip') {
        return ctx.update({ content: 'No platform chosen. Use the platform post later if you want a role.', components: [] });
      }
      const names = { xbox: 'Xbox', playstation: 'PlayStation', steam: 'Steam' };
      if (!names[choice]) throw new ValidationError('That platform button is not valid.');

      const roleId = settings?.links?.[`${choice}RoleId`] ?? ctx.guildConfig?.links?.[`${choice}RoleId`];
      if (!roleId) throw new ValidationError('That platform role is not set up. Ask staff to run `/link-roles`.');

      const member = await ctx.guild.members.fetch(ctx.userId).catch(() => null);
      if (!member) throw new ValidationError('Could not find your member record.');
      await member.roles.add(roleId, 'Platform onboarding').catch(() => {
        throw new ValidationError('The bot cannot give that role. Ask staff to check its role position.');
      });
      return ctx.update({ content: `${iconText('check')} You are now **${names[choice]}**.`, components: [] });
    }

    if (action === 'roles') {
      const settings = getGuildSettings(ctx.guildId);
      const config = settings.onboarding?.reactionRoles;
      if (!config?.enabled) throw new ValidationError('Reaction roles are disabled.');
      const entries = Array.isArray(config.entries) ? config.entries : [];
      const allowed = new Map(entries.map((entry) => [String(entry.roleId), entry]));
      const member = await ctx.guild.members.fetch(ctx.userId).catch(() => null);
      if (!member) throw new ValidationError('Could not find your member record.');

      const requested = new Set((ctx.values ?? []).map(String));
      for (const roleId of requested) {
        if (!allowed.has(roleId)) throw new ValidationError('That role is not part of the role menu.');
      }
      const current = entries.map((entry) => String(entry.roleId)).filter((roleId) => member.roles.cache.has(roleId));
      const toAdd = [...requested].filter((roleId) => !current.includes(roleId));
      const toRemove = current.filter((roleId) => !requested.has(roleId));

      for (const roleId of toAdd) await member.roles.add(roleId, 'Reaction role menu');
      for (const roleId of toRemove) await member.roles.remove(roleId, 'Reaction role menu');
      return ctx.reply({
        embeds: [buildEmbed({ description: `Roles updated: **${requested.size}** selected.`, color: COLORS.success })],
        flags: MessageFlags.Ephemeral,
      });
    }

    return null;
  },
};
