import { MessageFlags } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { ValidationError } from '../core/errors.js';
import { getLinkByExternalId, upsertLink } from '../db/repositories/links.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { applyLinkRolesFromClient, ensurePlatformRoles } from '../services/platform-role-service.js';
import { clearSteamChallenge, fetchSteamProfile, getSteamChallenge } from '../services/steam-link-service.js';

/** Button on the /link Steam card: re-read the profile and finish the link. */
export default {
  id: 'link',
  access: 'player',
  async execute(ctx) {
    const [action, token] = ctx.args;
    if (action !== 'steamverify') throw new ValidationError('That link button is not valid.');

    const challenge = getSteamChallenge(token, { guildId: ctx.guildId, userId: ctx.userId });
    if (!challenge) {
      throw new ValidationError('This Steam check expired or belongs to another member. Run `/link` again.');
    }

    await ctx.defer({ ephemeral: true });
    const profile = await fetchSteamProfile(challenge.steamId);
    if (!profile.summary.includes(challenge.code)) {
      throw new ValidationError(
        `I did not find **${challenge.code}** in the Summary of that Steam profile. Save the code in your profile Summary, then press **Verify Steam** again.`,
      );
    }

    const owner = getLinkByExternalId(profile.steamId);
    if (owner && String(owner.user_id) !== String(ctx.userId)) {
      throw new ValidationError('That Steam account is already linked to another Discord account.');
    }

    try {
      upsertLink({
        guildId: ctx.guildId,
        userId: ctx.userId,
        platform: 'steam',
        gamertag: profile.persona,
        externalId: profile.steamId,
      });
    } catch (error) {
      throw new ValidationError(error.message);
    }

    clearSteamChallenge(token);

    // A server that never ran /link-roles has no Steam role yet. Create the set
    // now, but never fail the link because a role could not be made.
    let roleLine = 'The account is linked. Ask staff to run `/link-roles` to add the Steam role.';
    try {
      if (!getGuildSettings(ctx.guildId).links?.steamRoleId) {
        await ensurePlatformRoles({ guild: ctx.guild, actorId: ctx.userId });
      }
      await applyLinkRolesFromClient({
        client: ctx.client,
        guildId: ctx.guildId,
        userId: ctx.userId,
        platform: 'steam',
        linked: true,
      });
      if (getGuildSettings(ctx.guildId).links?.steamRoleId) {
        roleLine = 'The **Linked** and **Steam** roles are applied on this server.';
      }
    } catch {
      roleLine =
        'The account is linked. Staff can run `/link-roles` to fix the bot role permissions for the Steam role. Put the bot role above the Linked and Steam roles.';
    }

    return ctx.edit({
      embeds: [
        buildEmbed({
          title: 'Steam linked',
          color: COLORS.success,
          description: `**${profile.persona}** is now linked to your Discord account.\n${roleLine}`,
          fields: [
            { name: 'SteamID64', value: `\`${profile.steamId}\``, inline: true },
            { name: 'Profile', value: `[Open on Steam](${profile.url})`, inline: true },
          ],
          footer: 'Use /unlink to remove the account from every server',
        }),
      ],
      components: [],
      flags: MessageFlags.Ephemeral,
    });
  },
};
