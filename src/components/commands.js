import { ValidationError } from '../core/errors.js';
import { resolveGrants } from '../core/permissions.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { getTeamForUser } from '../db/repositories/teams.js';
import { buildCommandsPayload, normalizeCommandCategory } from '../commands/commands.js';

/** Category dropdown for /commands. Re-renders the same ephemeral reply. */
export default {
  id: 'commands',
  access: 'player',
  async execute(ctx) {
    const targetId = String(ctx.args?.[1] ?? ctx.userId);
    const self = targetId === String(ctx.userId);

    if (!self && !ctx.grants?.has?.('staff')) {
      throw new ValidationError('Only staff can preview another member\'s commands.');
    }

    const member = self ? ctx.member : await ctx.guild.members.fetch(targetId).catch(() => null);
    if (!member) throw new ValidationError('That member is no longer in this server.');

    const guildConfig = ctx.guildConfig ?? getGuildSettings(ctx.guildId) ?? null;
    const inTeam = self ? Boolean(ctx.team) : Boolean(getTeamForUser(ctx.guildId, targetId));
    const grants = self && ctx.grants ? ctx.grants : resolveGrants({ member, guild: ctx.guild, guildConfig, inTeam });
    const category = normalizeCommandCategory(ctx.values?.[0] ?? ctx.args?.[2]);

    const payload = await buildCommandsPayload({
      guildId: ctx.guildId,
      targetId: member.id ?? targetId,
      member,
      grants,
      category,
      self,
    });

    return ctx.update(payload);
  },
};
