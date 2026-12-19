import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { formatNumber, truncate } from '../utils/format.js';
import {
  journeyLeaderboard,
  listJourneySeasons,
  resolveJourneySeason,
} from '../services/journey-service.js';

/** /seasonleaderboard: rankings from verified seasonal accomplishments only. */
export default {
  id: 'seasonleaderboard',
  async render({ ctx, params = {} }) {
    const seasons = listJourneySeasons(ctx.guildId).filter((season) => season.status !== 'draft');
    const chosen = params.season ? seasons.find((season) => season.id === params.season) : null;
    const fallback = resolveJourneySeason(ctx.guildId, null);
    const season = chosen ?? fallback;
    if (!season) {
      return {
        embeds: [
          buildEmbed({
            title: '🏆 Astro Journey · Season Leaderboard',
            color: COLORS.brand,
            description: params.notice ?? 'No season leaderboard exists yet. A season must be published first.',
            footer: 'AstroBot · Astro Journey leaderboard',
          }),
        ],
        components: [navRow({ refreshArgs: ['seasonleaderboard'], showClose: true })],
      };
    }
    const board = journeyLeaderboard(ctx.guildId, { seasonId: season.id, limit: 25 });
    const lines = board.entries.length
      ? board.entries
          .map(
            (entry) =>
              `**#${entry.rank}** · <@${entry.userId}> · Level **${entry.level}** · **${formatNumber(entry.points)}** points · **${formatNumber(entry.completedMissions)}** mission(s)`,
          )
          .join('\n')
      : 'No verified season progress yet. Complete a verified mission to enter the board.';

    const embed = buildEmbed({
      title: `🏆 Season Leaderboard · ${season.name}`,
      color: COLORS.gold,
      description:
        params.notice ??
        `Season **${season.seasonNumber}** rankings from verified journey points only. Coins, XP and manual edits do not change this board.`,
      fields: [
        {
          name: 'Season status',
          value: `**${season.status}** · Ends <t:${Math.floor(season.endAt / 1000)}:R> · Total players **${board.entries.length}**`,
          inline: false,
        },
        { name: 'Rankings', value: truncate(lines, 1024), inline: false },
      ],
      footer: 'AstroBot · Astro Journey leaderboard',
    });

    const components = [
      row(
        button({ id: customId('journey', 'open', 'passport'), label: 'Event Passport', emoji: icon('passport') }),
        button({ id: customId('journey', 'open', 'journey'), label: 'Journey', emoji: icon('star') }),
        button({ id: customId('journey', 'open', 'season'), label: 'Season', emoji: icon('events') }),
      ),
    ];
    if (seasons.length > 1) {
      components.push(
        row(
          stringSelect({
            id: customId('journey', 'boardseason'),
            placeholder: 'Choose a season leaderboard',
            options: seasons.slice(0, 25).map((entry) => ({
              label: `Season ${entry.seasonNumber} · ${entry.name}`.slice(0, 100),
              value: entry.id,
              description: `${entry.status} · ends ${new Date(entry.endAt).toISOString().slice(0, 10)}`,
              default: entry.id === season.id,
            })),
          }),
        ),
      );
    }
    components.push(navRow({ refreshArgs: ['seasonleaderboard'], showClose: true }));
    return { embeds: [embed], components };
  },
};
