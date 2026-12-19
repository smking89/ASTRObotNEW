import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { formatNumber, truncate } from '../utils/format.js';
import {
  JOURNEY_CATEGORIES,
  JOURNEY_RARITIES,
  getJourneySeason,
  journeySummary,
  listJourneyCommunity,
  listJourneyMissions,
  listJourneyRewards,
  resolveJourneySeason,
} from '../services/journey-service.js';

function isAdmin(ctx) {
  return Boolean(ctx.grants?.has?.('admin') || ctx.grants?.has?.('restricted'));
}

/** /season: current season identity, remaining time and rewards. */
export default {
  id: 'season',
  async render({ ctx, params = {} }) {
    const season = resolveJourneySeason(ctx.guildId, params.season ?? null);
    const admin = isAdmin(ctx);
    if (!season) {
      return {
        embeds: [
          buildEmbed({
            title: '📅 Astro Journey · Season',
            color: COLORS.brand,
            description:
              params.notice ??
              'No Astro Journey season exists yet. An administrator can create and publish the first season.',
            fields: admin
              ? [{ name: 'Administrator', value: 'Press **Manage Season** to create a season, missions, milestones and community objectives.', inline: false }]
              : [],
            footer: 'AstroBot · Astro Journey season',
          }),
        ],
        components: [
          ...(admin
            ? [row(button({ id: customId('journey', 'admin', 'seasons'), label: 'Manage Season', emoji: icon('config'), style: ButtonStyle.Primary }))]
            : []),
          navRow({ refreshArgs: ['season'], showClose: true }),
        ],
      };
    }

    const missions = listJourneyMissions(ctx.guildId, { seasonId: season.id });
    const rewards = listJourneyRewards(ctx.guildId, season.id);
    const community = listJourneyCommunity(ctx.guildId, { seasonId: season.id, includeDisabled: false });
    const summary = journeySummary({ guildId: ctx.guildId, userId: ctx.userId, seasonId: season.id });
    const categoryCounts = JOURNEY_CATEGORIES.map((entry) => {
      const count = missions.filter((mission) => mission.category === entry.id && mission.enabled).length;
      return count > 0 ? `${entry.label}: **${count}**` : null;
    }).filter(Boolean);
    const rarityCounts = JOURNEY_RARITIES.map((rarity) => {
      const count = rewards.filter((reward) => reward.rewardType === rarity.id).length;
      return count > 0 ? `${rarity.label}: **${count}**` : null;
    }).filter(Boolean);

    const rewardLines = rewards.length
      ? rewards
          .slice(0, 15)
          .map((reward) => `**Level ${reward.level}** · ${reward.name} · ${reward.rewardType}${reward.rewardValue ? ` · \`${reward.rewardValue}\`` : ''}`)
          .join('\n')
      : 'No milestone rewards configured yet.';
    const communityLines = community.length
      ? community
          .slice(0, 8)
          .map((milestone) => `**${milestone.title}** · ${formatNumber(milestone.current)}/${formatNumber(milestone.target)} · reward: ${milestone.rewardName}`)
          .join('\n')
      : 'No community milestones active.';

    const fields = [
      {
        name: 'Season',
        value: `**Season ${season.seasonNumber} · ${season.name}**${season.theme ? ` · ${season.theme}` : ''}\n${season.description ?? 'Astro Journey season.'}`,
        inline: false,
      },
      {
        name: 'Status and dates',
        value: [
          `Status **${season.status}**${['ended', 'archived'].includes(season.status) ? ' · read-only archive' : ''}`,
          `Starts <t:${Math.floor(season.startAt / 1000)}:F> · Ends <t:${Math.floor(season.endAt / 1000)}:F> · <t:${Math.floor(season.endAt / 1000)}:R>`,
        ].join('\n'),
        inline: false,
      },
      {
        name: 'Progression',
        value: `**${season.totalLevels}** levels · **${season.pointsPerLevel}** journey points per level (configurable thresholds) · Level cap at **${formatNumber(Math.round((season.totalLevels - 1) * season.pointsPerLevel))}** points`,
        inline: false,
      },
      {
        name: `Missions (${missions.filter((mission) => mission.enabled).length} enabled)`,
        value: categoryCounts.length ? categoryCounts.join(' · ') : 'No missions yet.',
        inline: false,
      },
      { name: `Milestone rewards (${rewards.length})`, value: truncate(rewardLines, 1024), inline: false },
      { name: `Community milestones (${community.length})`, value: truncate(communityLines, 1024), inline: false },
    ];
    if (summary.passport) {
      fields.push({
        name: 'Your passport',
        value: `\`${summary.passport.passportNo}\` · Level **${summary.passport.level}** · **${formatNumber(summary.passport.points)}** points · **${summary.stamps.length}** stamp(s)`,
        inline: false,
      });
    }
    if (params.notice) fields.unshift({ name: 'Notice', value: String(params.notice).slice(0, 1024), inline: false });
    if (!admin) {
      fields.push({
        name: 'Season archive',
        value: summary.archive.length
          ? `**${summary.archive.length}** past season(s) are archived. Open Event Passport → archive menu to inspect them.`
          : 'Past seasons stay in the archive after they end.',
        inline: false,
      });
    }

    const embed = buildEmbed({
      title: '📅 Astro Journey · Season',
      color: ['archived', 'ended'].includes(season.status) ? COLORS.neutral : COLORS.brand,
      description:
        params.notice ??
        'Every season has its own identity, missions, stamps and archive. When a season ends, new progression stops and earned records stay.',
      fields,
      image: season.artworkUrl && /^https?:\/\//i.test(season.artworkUrl) ? season.artworkUrl : null,
      footer: 'AstroBot · Astro Journey season',
    });

    const components = [
      row(
        button({ id: customId('journey', 'open', 'passport'), label: 'Event Passport', emoji: icon('passport'), style: ButtonStyle.Primary }),
        button({ id: customId('journey', 'open', 'journey'), label: 'Journey', emoji: icon('star') }),
        button({ id: customId('journey', 'open', 'missions'), label: 'Missions', emoji: icon('challenges') }),
        button({ id: customId('journey', 'open', 'seasonleaderboard'), label: 'Leaderboard', emoji: icon('trophy') }),
      ),
    ];
    if (admin) {
      components.push(
        row(
          button({ id: customId('journey', 'admin', 'seasons', season.id), label: 'Manage Season', emoji: icon('config') }),
        ),
      );
    }
    components.push(navRow({ refreshArgs: ['season'], showClose: true }));
    return { embeds: [embed], components };
  },
};
