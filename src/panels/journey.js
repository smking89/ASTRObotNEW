import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { formatNumber, progressBar, truncate } from '../utils/format.js';
import {
  JOURNEY_RARITIES,
  deliverJourneyRewards,
  journeySummary,
} from '../services/journey-service.js';

const RARITY_LABELS = Object.fromEntries(JOURNEY_RARITIES.map((entry) => [entry.id, entry.label]));

/** /journey: season progression, milestones, community objectives and stuck rewards. */
export default {
  id: 'journey',
  async render({ ctx, params = {} }) {
    let delivered = null;
    try {
      delivered = await deliverJourneyRewards({ guildId: ctx.guildId, userId: ctx.userId, client: ctx.client, now: Date.now() });
    } catch {
      delivered = null;
    }
    const summary = journeySummary({ guildId: ctx.guildId, userId: ctx.userId });
    const season = summary.season;
    if (!season) {
      return {
        embeds: [
          buildEmbed({
            title: '⭐ Astro Journey',
            color: COLORS.brand,
            description:
              params.notice ??
              'No Astro Journey season is open yet. An administrator can create and publish a season from `/season` → **Manage Season**.',
            footer: 'AstroBot · Astro Journey',
          }),
        ],
        components: [
          row(button({ id: customId('journey', 'open', 'season'), label: 'Season Info', emoji: icon('events') })),
          navRow({ refreshArgs: ['journey'], showClose: true }),
        ],
      };
    }

    const level = summary.level ?? { level: 1, totalLevels: season.totalLevels, intoLevel: 0, needed: 1 };
    const failed = summary.claims.filter((claim) => claim.status === 'failed');
    const pending = summary.claims.filter((claim) => claim.status === 'pending');
    const rarityCounts = JOURNEY_RARITIES.map((rarity) => {
      const count = summary.stamps.filter((stamp) => stamp.rarity === rarity.id).length;
      return count > 0 ? `${rarity.label}: **${count}**` : null;
    }).filter(Boolean);

    const rewardLines = summary.rewards.length
      ? summary.rewards
          .slice(0, 15)
          .map((reward) => {
            const status = reward.claim
              ? reward.claim.status === 'delivered'
                ? 'delivered'
                : reward.claim.status === 'failed'
                  ? `failed: ${reward.claim.lastError ?? 'retry needed'}`
                  : 'pending delivery'
              : reward.unlocked
                ? 'ready'
                : 'locked';
            const mark = status === 'delivered' ? '✅' : status === 'locked' ? '🔒' : status === 'failed' ? '⚠️' : '🎁';
            return `${mark} **Level ${reward.level}** · ${reward.name} · ${reward.rewardType} · ${status}`;
          })
          .join('\n')
      : 'No milestone rewards are configured for this season yet.';

    const communityLines = summary.community.length
      ? summary.community
          .slice(0, 6)
          .map(
            (milestone) =>
              `**${milestone.title}** · ${formatNumber(milestone.current)}/${formatNumber(milestone.target)} · ${milestone.percent}%${milestone.reached ? ' · reached' : ''}${milestone.contributed ? ' · you contributed' : ''} · reward: ${milestone.rewardName}`,
          )
          .join('\n')
      : 'No community milestones are active this season.';

    const owned = summary.claims.filter((claim) => claim.status === 'delivered');
    const fields = [
      {
        name: 'Progress',
        value: [
          `**Level ${level.level} / ${level.totalLevels}** · **${formatNumber(summary.points)}** journey points`,
          progressBar(level.intoLevel, level.needed || 1),
          level.needed > 0 ? `${formatNumber(level.intoLevel)} / ${formatNumber(level.needed)} points to the next level` : 'Maximum season level reached.',
        ].join('\n'),
        inline: false,
      },
      {
        name: 'Season',
        value: `**Season ${season.seasonNumber} · ${season.name}** · status **${season.status}** · ends <t:${Math.floor(season.endAt / 1000)}:R>`,
        inline: false,
      },
      {
        name: 'Passport record',
        value: `Passport \`${summary.passport?.passportNo ?? 'NOT ISSUED'}\` · Completed missions **${formatNumber(summary.completions)}** · Stamps **${formatNumber(summary.stamps.length)}**${rarityCounts.length ? ` (${rarityCounts.join(' · ')})` : ''}`,
        inline: false,
      },
      {
        name: 'Mission streaks',
        value: `Daily: **${summary.streak?.daily?.current ?? 0}** (best ${summary.streak?.daily?.best ?? 0}) · Weekly: **${summary.streak?.weekly?.current ?? 0}** (best ${summary.streak?.weekly?.best ?? 0})`,
        inline: false,
      },
      { name: 'Milestone rewards', value: truncate(rewardLines, 1024), inline: false },
      { name: 'Community milestones', value: truncate(communityLines, 1024), inline: false },
    ];
    if (owned.length) {
      fields.push({
        name: `Owned rewards (${owned.length})`,
        value: truncate(owned.slice(0, 15).map((claim) => `**${claim.rewardName ?? claim.rewardKey}** · ${claim.rewardType}`).join('\n'), 1024),
        inline: false,
      });
    }
    const noticeParts = [];
    if (params.notice) noticeParts.push(params.notice);
    if (delivered?.delivered) noticeParts.push(`Delivered **${delivered.delivered}** reward(s).`);
    if (failed.length) noticeParts.push(`**${failed.length}** reward delivery failed and is kept for retry.`);
    if (pending.length) noticeParts.push(`**${pending.length}** reward(s) are waiting for delivery.`);

    const embed = buildEmbed({
      title: '⭐ Astro Journey · Season Progression',
      color: COLORS.brand,
      description:
        noticeParts.join(' ') ||
        'Journey points come only from verified missions. They are separate from coins and other server currency. Rewards are delivered once and retried if delivery fails.',
      fields,
      footer: 'AstroBot · Astro Journey',
    });

    const components = [
      row(
        button({ id: customId('journey', 'open', 'passport'), label: 'Event Passport', emoji: icon('passport'), style: ButtonStyle.Primary }),
        button({ id: customId('journey', 'open', 'missions'), label: 'Missions', emoji: icon('challenges') }),
        button({ id: customId('journey', 'open', 'season'), label: 'Season', emoji: icon('events') }),
        button({ id: customId('journey', 'open', 'seasonleaderboard'), label: 'Leaderboard', emoji: icon('trophy') }),
      ),
      row(
        button({
          id: customId('journey', 'retry'),
          label: 'Retry Reward Delivery',
          emoji: icon('refresh'),
          style: failed.length || pending.length ? ButtonStyle.Success : ButtonStyle.Secondary,
        }),
      ),
      navRow({ refreshArgs: ['journey'], showClose: true }),
    ];
    return { embeds: [embed], components };
  },
};
