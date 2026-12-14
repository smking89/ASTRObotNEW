import { MessageFlags } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, modal, row } from '../ui/components.js';
import { formatCoins, formatDuration } from '../utils/format.js';
import { hasAccess } from '../core/permissions.js';
import { ValidationError } from '../core/errors.js';
import { findProfileByGamertag, liveServerStats, nextWipe, playerProfile, staffProfile } from '../services/player-profile-service.js';
import { carryLinkToGuild, getGlobalLink, getLink, getLinkByGamertag } from '../db/repositories/links.js';
import { beginLinkChallenge, CHALLENGE_TTL_MS } from '../services/link-challenge-service.js';

const unlinked = 'No linked account. Run `/link`.';

function stamp(ms) {
  return ms ? `<t:${Math.floor(ms / 1000)}:R>` : 'Never seen';
}

function playtime(seconds) {
  return seconds >= 60 ? formatDuration(seconds * 1000) : 'Under a minute';
}

export function profileEmbed(profile, { guild = null, staff = false, extraFields = [] } = {}) {
  const fields = [
    { name: 'Gamertag', value: profile.linked ? `**${profile.gamertag}** · ${profile.platform ?? 'unknown'}` : unlinked, inline: true },
    { name: 'Server', value: guild?.name ?? 'This server', inline: true },
    { name: 'Level', value: `${profile.level} (${profile.xp} XP)${profile.prestige ? ` · Prestige ${profile.prestige}` : ''}`, inline: true },
    { name: 'Playtime', value: `This week: ${playtime(profile.playtimeWeekSeconds)}\nTotal: ${playtime(profile.playtimeTotalSeconds)}`, inline: true },
    { name: 'Coins', value: `${formatCoins(profile.wallet)} in wallet\n${formatCoins(profile.bank)} in bank`, inline: true },
    { name: 'Inventory', value: `${profile.inventory} item${profile.inventory === 1 ? '' : 's'} saved`, inline: true },
    { name: 'Last seen', value: stamp(profile.lastSeen), inline: true },
  ];

  if (profile.activity) {
    const activity = profile.activity;
    const recent = activity.lastAt && activity.lastAt >= Date.now() - activity.windowMs;
    fields.push({
      name: 'Server activity (7 days)',
      value: [
        `${activity.kills} PvP kill${activity.kills === 1 ? '' : 's'} · ${activity.deaths} death${activity.deaths === 1 ? '' : 's'}`,
        `${activity.joins} session${activity.joins === 1 ? '' : 's'} · ${recent ? `last event ${stamp(activity.lastAt)}` : 'no event this week'}`,
      ].join('\n'),
      inline: true,
    });
  }

  if (staff) {
    fields.push(
      { name: 'Moderation', value: `${profile.cases} case${profile.cases === 1 ? '' : 's'} · ${profile.activeCases} active`, inline: true },
      { name: 'Open tickets', value: String(profile.openTickets), inline: true },
      { name: 'Sessions', value: `${profile.sessions} total · last ${stamp(profile.lastSession)}`, inline: true },
    );
    if (profile.lastCase) {
      fields.push({
        name: 'Last case',
        value: `${profile.lastCase.action} · ${String(profile.lastCase.reason ?? 'no reason').slice(0, 200)}`,
        inline: false,
      });
    }
  }

  return buildEmbed({
    title: `${staff ? 'Staff view' : 'Your profile'}: ${profile.gamertag ?? 'unlinked'}`,
    color: COLORS.brand,
    description: profile.linked ? null : unlinked,
    fields: [...fields, ...extraFields],
    footer: staff ? 'Staff only · do not share' : 'Only you can see this reply',
  });
}

export default {
  id: 'pprofile',
  access: 'player',
  async execute(ctx) {
    const [action] = ctx.args;

    if (action === 'mine') {
      const profile = playerProfile(ctx.guildId, ctx.userId);
      return ctx.reply({ embeds: [profileEmbed(profile, { guild: ctx.guild })], flags: MessageFlags.Ephemeral });
    }

    if (action === 'link') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('pprofile', 'link'),
            title: 'Link your console account',
            fields: [
              {
                id: 'platform',
                label: 'Platform: xbox or playstation (Steam: use /link)',
                required: true,
                maxLength: 12,
              },
              {
                id: 'gamertag',
                label: 'Your exact in-game name',
                required: true,
                maxLength: 32,
              },
            ],
          }),
        );
      }

      const platform = String(ctx.option('platform') ?? '').trim().toLowerCase().replace(/^psn$/, 'playstation');
      const gamertag = String(ctx.option('gamertag') ?? '').trim();
      if (!['xbox', 'playstation'].includes(platform)) throw new ValidationError('Platform must be xbox or playstation.');
      if (!/^[\w .\-[\]]{2,32}$/.test(gamertag)) throw new ValidationError('That gamertag contains unsupported characters.');

      const current = getLink(ctx.guildId, ctx.userId);
      if (current && String(current.gamertag).toLowerCase() === gamertag.toLowerCase()) {
        const global = getGlobalLink(ctx.userId);
        if (global && String(global.guild_id) !== String(ctx.guildId)) {
          carryLinkToGuild({ guildId: ctx.guildId, userId: ctx.userId });
          return ctx.reply({
            embeds: [
              buildEmbed({
                title: 'Account carried over',
                color: COLORS.success,
                description: `**${current.gamertag}** now works on this server. No second check is needed.`,
              }),
            ],
            flags: MessageFlags.Ephemeral,
          });
        }
        throw new ValidationError(`You are already linked to **${current.gamertag}**.`);
      }

      const owner = getLinkByGamertag(ctx.guildId, gamertag);
      if (owner && String(owner.user_id) !== String(ctx.userId)) {
        throw new ValidationError('That gamertag is already linked to another Discord account.');
      }

      const { phrase } = beginLinkChallenge({
        guildId: ctx.guildId,
        userId: ctx.userId,
        platform,
        gamertag,
        interaction: ctx.interaction,
      });
      const minutes = Math.round(CHALLENGE_TTL_MS / 60_000);
      const embed = buildEmbed({
        title: 'One quick chat to finish',
        color: COLORS.info,
        description: [
          `Join the server as **${gamertag}** and send this quick chat:`,
          `# ${phrase}`,
          'The link saves by itself when the bot sees the phrase.',
        ].join('\n'),
        fields: [
          { name: 'Platform', value: platform, inline: true },
          { name: 'Expires', value: `in ${minutes} minutes`, inline: true },
          { name: 'Wrong name?', value: 'Press **Link account** again.', inline: true },
        ],
        footer: 'Only the gamertag that sends the phrase is linked',
      });
      return ctx.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    }

    if (action === 'stats') {
      const live = liveServerStats(ctx.guildId);
      const wipe = nextWipe(ctx.guildId);
      const servers = live.length
        ? live
            .slice(0, 10)
            .map((row) => `${row.players}/${row.max_players ?? '?'} players · ${row.queue} in queue`)
            .join('\n')
        : 'No live server data yet.';
      const embed = buildEmbed({
        title: 'Server stats',
        color: COLORS.brand,
        fields: [
          { name: 'Live servers', value: servers },
          { name: 'Next wipe', value: wipe ? `<t:${Math.floor(wipe.at / 1000)}:R>` : 'No wipe planned' },
        ],
        footer: 'Only you can see this reply',
      });
      return ctx.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    }

    if (action === 'lookup') {
      if (!hasAccess(ctx.grants, 'staff')) throw new ValidationError('This lookup is for staff only.');

      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('pprofile', 'lookup'),
            title: 'Find a player profile',
            fields: [{ id: 'gamertag', label: 'Gamertag', required: true, maxLength: 64 }],
          }),
        );
      }

      const gamertag = String(ctx.option('gamertag') ?? '').trim();
      const profile = findProfileByGamertag(ctx.guildId, gamertag);
      if (!profile) {
        return ctx.reply({
          embeds: [buildEmbed({ title: 'No player found', description: `No linked account for **${gamertag}**.`, color: COLORS.warning })],
          flags: MessageFlags.Ephemeral,
        });
      }

      const embed = profileEmbed(profile, {
        guild: ctx.guild,
        staff: true,
        extraFields: [{ name: 'Discord', value: `<@${profile.userId}>` }],
      });
      return ctx.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    }

    return ctx.reply({
      embeds: [buildEmbed({ title: 'Player profile', description: 'Use the buttons on the profile card.', color: COLORS.brand })],
      flags: MessageFlags.Ephemeral,
    });
  },
};
