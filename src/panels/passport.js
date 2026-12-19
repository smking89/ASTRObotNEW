import { AttachmentBuilder, ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { formatNumber, progressBar, truncate } from '../utils/format.js';
import {
  JOURNEY_CATEGORIES,
  JOURNEY_PAGES,
  JOURNEY_RARITIES,
  deliverJourneyRewards,
  journeySummary,
} from '../services/journey-service.js';
import { renderPassportCard, renderStampPage } from '../services/journey-render.js';

const CATEGORY_LABELS = Object.fromEntries(JOURNEY_CATEGORIES.map((entry) => [entry.id, entry.label]));
const RARITY_LABELS = Object.fromEntries(JOURNEY_RARITIES.map((entry) => [entry.id, entry.label]));

function avatarUrlFor(ctx) {
  try {
    return ctx.user?.displayAvatarURL?.({ extension: 'png', size: 128 }) ?? null;
  } catch {
    return null;
  }
}

function stampLine(stamp) {
  const rarity = RARITY_LABELS[stamp.rarity] ?? stamp.rarity;
  const category = CATEGORY_LABELS[stamp.category] ?? stamp.category;
  const source = stamp.eventId ? ` · event \`${String(stamp.eventId).slice(-18)}\`` : '';
  return `**${stamp.name}** · ${rarity} · ${category} · <t:${Math.floor(stamp.awardedAt / 1000)}:R>${source}`;
}

/** /passport: multi-page Astro Journey Event Passport with historical archive. */
export default {
  id: 'passport',
  async render({ ctx, params = {} }) {
    try {
      await deliverJourneyRewards({ guildId: ctx.guildId, userId: ctx.userId, client: ctx.client, now: Date.now() });
    } catch {
      // Reward delivery is retried by the loop and the Journey panel.
    }
    const summary = journeySummary({ guildId: ctx.guildId, userId: ctx.userId, seasonId: params.season ?? null });
    const season = summary.season;
    if (!season) {
      return {
        embeds: [
          buildEmbed({
            title: '🎫 Astro Journey · Event Passport',
            color: COLORS.brand,
            description:
              params.notice ??
              'No Astro Journey season exists on this server yet. A server admin can create and publish a season from `/season` → **Manage Season**.',
            footer: 'AstroBot · Event Passport',
          }),
        ],
        components: [
          row(
            button({ id: customId('journey', 'open', 'season'), label: 'Season Info', emoji: icon('events') }),
            button({ id: customId('journey', 'open', 'missions'), label: 'Missions', emoji: icon('challenges') }),
          ),
          navRow({ refreshArgs: ['passport'], showClose: true }),
        ],
      };
    }

    const page = Math.min(7, Math.max(1, Math.trunc(Number(params.page)) || 1));
    const pageDef = JOURNEY_PAGES.find((entry) => entry.page === page) ?? JOURNEY_PAGES[0];
    const archived = ['ended', 'archived'].includes(season.status);
    const passport = summary.passport;
    const identity = summary.link;
    const fields = [];

    if (page === 1) {
      fields.push(
        {
          name: 'Season credential',
          value: truncate(
            `**Season ${season.seasonNumber} · ${season.name}**${season.theme ? ` · ${season.theme}` : ''}\n${season.description ?? 'Astro Journey season passport.'}`,
            1024,
          ),
          inline: false,
        },
        {
          name: 'Passport holder',
          value: [
            `**Discord:** <@${ctx.userId}>`,
            `**Linked identity:** ${identity?.gamertag ? `${String(identity.platform ?? '').toUpperCase()} · **${identity.gamertag}**` : 'Not linked'}`,
            `**Passport no.:** \`${passport?.passportNo ?? 'NOT ISSUED'}\``,
          ].join('\n'),
          inline: false,
        },
        {
          name: 'Season progression',
          value: [
            `**Level ${summary.level?.level ?? 1} / ${summary.level?.totalLevels ?? season.totalLevels}** · ${formatNumber(summary.points)} journey points`,
            progressBar(summary.level?.intoLevel ?? 0, summary.level?.needed || 1),
            `Completed missions: **${formatNumber(summary.completions)}** · Stamps: **${formatNumber(summary.stamps.length)}**`,
          ].join('\n'),
          inline: false,
        },
        {
          name: 'Season window',
          value: `Starts <t:${Math.floor(season.startAt / 1000)}:D> · Ends <t:${Math.floor(season.endAt / 1000)}:D> · Status **${season.status}**${archived ? ' · read-only archive' : ''}`,
          inline: false,
        },
      );
    } else {
      const stamps = summary.stamps.filter((stamp) => pageDef.categories.includes(stamp.category));
      const rarityCounts = JOURNEY_RARITIES.map((rarity) => {
        const count = stamps.filter((stamp) => stamp.rarity === rarity.id).length;
        return count > 0 ? `${rarity.label}: **${count}**` : null;
      }).filter(Boolean);
      const pageMissions = summary.missions.filter((mission) => pageDef.categories.includes(mission.category));
      const done = pageMissions.filter((mission) => mission.complete).length;
      fields.push({
        name: `Page ${page} · ${pageDef.label}`,
        value: pageMissions.length
          ? `Missions on this page: **${done}/${pageMissions.length}** completed · Stamps: **${stamps.length}**${rarityCounts.length ? ` (${rarityCounts.join(' · ')})` : ''}`
          : `No missions are published for ${pageDef.label.toLowerCase()} yet.`,
        inline: false,
      });
      fields.push({
        name: `Earned stamps (${stamps.length})`,
        value: stamps.length
          ? truncate(
              stamps.slice(0, 8).map(stampLine).join('\n') + (stamps.length > 8 ? `\n… +${stamps.length - 8} more stamp(s)` : ''),
              1024,
            )
          : 'No stamps on this page yet. Complete a verified mission to earn one automatically.',
        inline: false,
      });
      if (pageMissions.length) {
        fields.push({
          name: 'Page missions',
          value: truncate(
            pageMissions
              .slice(0, 8)
              .map((mission) => `**${mission.title}** · ${mission.status} · ${mission.progress}/${mission.required} · ${mission.points} pts`)
              .join('\n'),
            1024,
          ),
          inline: false,
        });
      }
    }

    let attachment = null;
    let fileName = null;
    if (page === 1) {
      const card = await renderPassportCard({
        season,
        passport: passport ?? { passportNo: 'NOT ISSUED', issuedAt: null, status: 'archived', level: 1 },
        user: {
          id: ctx.userId,
          username: ctx.user?.username ?? ctx.user?.tag,
          displayName: ctx.member?.displayName ?? ctx.user?.globalName ?? ctx.user?.username,
        },
        gamertag: identity?.gamertag ?? null,
        platform: identity?.platform ?? null,
        level: summary.level,
        completions: summary.completions,
        stamps: summary.stamps.length,
        avatarUrl: avatarUrlFor(ctx),
      });
      fileName = 'passport-card.png';
      attachment = new AttachmentBuilder(card, { name: fileName });
    } else {
      const stamps = summary.stamps.filter((stamp) => pageDef.categories.includes(stamp.category));
      const png = renderStampPage({
        title: `Page ${page} · ${pageDef.label}`,
        subtitle: `Season ${season.seasonNumber} · ${season.name}${archived ? ' · archived' : ''}`,
        stamps,
      });
      fileName = 'passport-stamps.png';
      attachment = new AttachmentBuilder(png, { name: fileName });
    }

    const embed = buildEmbed({
      title: `🎫 Event Passport · ${season.name}`,
      color: archived ? COLORS.neutral : COLORS.brand,
      description:
        params.notice ??
        (archived
          ? 'Archived season passport. Earned stamps, missions and rewards stay visible here permanently.'
          : 'Your personal Astro Journey record. Every stamp comes from a verified mission completion.'),
      fields,
      image: `attachment://${fileName}`,
      footer: `AstroBot · Event Passport · season ${season.seasonNumber} · page ${page}/7`,
    });

    const archive = summary.archive ?? [];
    const components = [
      row(
        stringSelect({
          id: customId('journey', 'passportpage'),
          placeholder: 'Jump to a passport page',
          options: JOURNEY_PAGES.map((entry) => ({
            label: `Page ${entry.page} · ${entry.label}`,
            value: String(entry.page),
            description: entry.page === 1 ? 'Season identity and player information' : `Stamps: ${entry.categories.join(', ')}`,
            default: entry.page === page,
          })),
        }),
      ),
    ];
    const archiveOptions = [];
    if (params.season) {
      archiveOptions.push({ label: 'Current season', value: 'current', description: 'Return to the current season passport' });
    }
    for (const entry of archive.slice(0, 24)) {
      archiveOptions.push({
        label: `Season ${entry.season.seasonNumber} · ${entry.season.name}`.slice(0, 100),
        value: entry.season.id,
        description: `${entry.season.status}${entry.passport ? ` · level ${entry.passport.level} · ${entry.stamps.length} stamp(s)` : ' · no passport'}`.slice(0, 100),
        default: entry.season.id === season.id,
      });
    }
    if (archiveOptions.length > 0) {
      components.push(
        row(
          stringSelect({
            id: customId('journey', 'archive'),
            placeholder: 'View a past season archive',
            options: archiveOptions.slice(0, 25),
          }),
        ),
      );
    }
    components.push(
      row(
        button({ id: customId('journey', 'page', String(Math.max(1, page - 1))), label: 'Previous', emoji: icon('prev'), disabled: page <= 1 }),
        button({ id: customId('journey', 'open', 'journey'), label: 'Journey', emoji: icon('star') }),
        button({ id: customId('journey', 'open', 'missions'), label: 'Missions', emoji: icon('challenges') }),
        button({ id: customId('journey', 'page', String(Math.min(7, page + 1))), label: 'Next', emoji: icon('next'), disabled: page >= 7 }),
      ),
      navRow({ refreshArgs: ['passport'], showClose: true }),
    );

    return { embeds: [embed], files: [attachment], components };
  },
};
