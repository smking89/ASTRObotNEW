import { AttachmentBuilder } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { progressBar, truncate } from '../utils/format.js';
import {
  JOURNEY_CATEGORIES,
  JOURNEY_MISSION_TYPES,
  JOURNEY_RARITIES,
  journeyMissionBoard,
} from '../services/journey-service.js';
import { renderMissionCard } from '../services/journey-render.js';

const CATEGORY_LABELS = Object.fromEntries(JOURNEY_CATEGORIES.map((entry) => [entry.id, entry.label]));
const RARITY_LABELS = Object.fromEntries(JOURNEY_RARITIES.map((entry) => [entry.id, entry.label]));
const STATUS_LABELS = Object.freeze({
  active: 'Active',
  completed: 'Completed',
  locked: 'Locked',
  expired: 'Expired',
});

/** /missions: mission board with collectible card preview and progress. */
export default {
  id: 'missions',
  async render({ ctx, params = {} }) {
    const board = journeyMissionBoard({ guildId: ctx.guildId, userId: ctx.userId });
    const season = board.season;
    if (!season) {
      return {
        embeds: [
          buildEmbed({
            title: '🎯 Astro Journey · Missions',
            color: COLORS.brand,
            description:
              params.notice ??
              'No Astro Journey season exists yet. An administrator can create and publish a season from `/season` → **Manage Season**.',
            footer: 'AstroBot · Astro Journey',
          }),
        ],
        components: [
          row(button({ id: customId('journey', 'open', 'season'), label: 'Season Info', emoji: icon('events') })),
          navRow({ refreshArgs: ['missions'], showClose: true }),
        ],
      };
    }

    const category = JOURNEY_CATEGORIES.some((entry) => entry.id === params.category) ? params.category : 'all';
    const filtered = category === 'all' ? board.missions : board.missions.filter((mission) => mission.category === category);
    const selected =
      filtered.find((mission) => mission.id === params.mission) ??
      filtered.find((mission) => mission.status === 'active') ??
      filtered.find((mission) => mission.status === 'completed') ??
      filtered[0] ??
      null;

    const fields = [
      {
        name: 'Season board',
        value: `**Season ${season.seasonNumber} · ${season.name}** · Active **${board.counts.active ?? 0}** · Completed **${board.counts.completed ?? 0}** · Locked **${board.counts.locked ?? 0}** · Expired **${board.counts.expired ?? 0}**`,
        inline: false,
      },
    ];
    const countsByCategory = JOURNEY_CATEGORIES.map((entry) => {
      const items = board.missions.filter((mission) => mission.category === entry.id);
      return items.length ? `${entry.label}: **${items.filter((mission) => mission.status === 'completed').length}/${items.length}**` : null;
    }).filter(Boolean);
    if (countsByCategory.length) {
      fields.push({ name: 'Card categories', value: countsByCategory.join(' · '), inline: false });
    }

    let files = [];
    let image = null;
    if (selected) {
      fields.push(
        {
          name: `${selected.title}`,
          value: truncate(
            `**Category:** ${CATEGORY_LABELS[selected.category] ?? selected.category} · **Rarity:** ${RARITY_LABELS[selected.rarity] ?? selected.rarity}\n**Status:** ${STATUS_LABELS[selected.status] ?? selected.status} · **Schedule:** ${selected.schedule}${selected.teamMode ? ' · Team mission' : ' · Individual mission'}\n${selected.description ?? 'Complete the verified objective to earn this stamp.'}`,
            1024,
          ),
          inline: false,
        },
        {
          name: 'Requirements and progress',
          value: [
            `**Type:** ${JOURNEY_MISSION_TYPES[selected.missionType]?.label ?? selected.missionType} · **Verified event:** ${selected.eventType ?? 'mission sequence'}`,
            `**Requirement:** ${selected.requirementText ?? `${selected.required} verified completion(s)`}`,
            `**Progress:** ${selected.progress}/${selected.required}`,
            progressBar(selected.progress, selected.required || 1),
          ].join('\n'),
          inline: false,
        },
        {
          name: 'Reward and validity',
          value: [
            `**Journey points:** ${selected.points} · **Verification:** ${selected.verificationStatus === 'verified' ? 'Verified event source' : selected.verificationStatus}`,
            selected.availableFrom ? `Starts <t:${Math.floor(selected.availableFrom / 1000)}:R>` : 'Available now',
            `Expires <t:${Math.floor(Number(selected.expiresAt ?? season.endAt) / 1000)}:R>`,
            selected.teamLabel ? `Team: **${selected.teamLabel}**` : null,
          ]
            .filter(Boolean)
            .join('\n'),
          inline: false,
        },
      );
      const png = renderMissionCard({
        mission: selected,
        progress: selected.progress,
        required: selected.required,
        status: selected.status,
        seasonName: `Season ${season.seasonNumber} · ${season.name}`,
        username: ctx.member?.displayName ?? ctx.user?.username ?? '',
      });
      files = [new AttachmentBuilder(png, { name: 'mission-card.png' })];
      image = 'attachment://mission-card.png';
    } else {
      fields.push({
        name: 'No missions here',
        value: 'No mission cards match this filter yet. An administrator can add missions from `/season` → **Manage Season** → **Missions**.',
        inline: false,
      });
    }

    const embed = buildEmbed({
      title: '🎯 Astro Journey · Mission Cards',
      color: COLORS.brand,
      description:
        params.notice ??
        'Collectible mission cards show what to do, what is verified, how far you are and the journey points you earn. Every card has its own category artwork.',
      fields,
      image,
      footer: 'AstroBot · Astro Journey missions',
    });

    const categoryOptions = [
      { label: 'All categories', value: 'all', description: 'Show every mission card', default: category === 'all' },
      ...JOURNEY_CATEGORIES.map((entry) => ({
        label: entry.label,
        value: entry.id,
        description: `Page ${entry.page} of the passport`,
        default: category === entry.id,
      })),
    ];
    const components = [
      row(
        stringSelect({
          id: customId('journey', 'missioncat'),
          placeholder: 'Filter by card category',
          options: categoryOptions,
        }),
      ),
    ];
    if (filtered.length > 0) {
      components.push(
        row(
          stringSelect({
            id: customId('journey', 'missionpick', category),
            placeholder: 'Choose a mission card',
            options: filtered.slice(0, 25).map((mission) => ({
              label: `${mission.title}`.slice(0, 100),
              value: mission.id,
              description: `${STATUS_LABELS[mission.status] ?? mission.status} · ${mission.progress}/${mission.required} · ${RARITY_LABELS[mission.rarity] ?? mission.rarity} · ${mission.points} pts`.slice(0, 100),
              default: selected?.id === mission.id,
            })),
          }),
        ),
      );
    }
    components.push(
      row(
        button({ id: customId('journey', 'open', 'passport'), label: 'Event Passport', emoji: icon('passport') }),
        button({ id: customId('journey', 'open', 'journey'), label: 'Journey', emoji: icon('star') }),
        button({ id: customId('journey', 'open', 'season'), label: 'Season', emoji: icon('events') }),
      ),
      navRow({ refreshArgs: ['missions'], showClose: true }),
    );
    return { embeds: [embed], files, components };
  },
};
