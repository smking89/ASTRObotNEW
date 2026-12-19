import { AttachmentBuilder, ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect, userSelect } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { formatNumber, truncate } from '../utils/format.js';
import {
  JOURNEY_CATEGORIES,
  JOURNEY_MISSION_TYPES,
  JOURNEY_RARITIES,
  JOURNEY_REWARD_TYPES,
  JOURNEY_UNSUPPORTED_FEATURES,
  getJourneyMission,
  getJourneySettings,
  journeyProviderStatus,
  journeySummary,
  listJourneyAudit,
  listJourneyCommunity,
  listJourneyMissions,
  listJourneyRewards,
  listJourneyRewardClaims,
  listJourneySeasons,
  listJourneyStamps,
  resolveJourneySeason,
  supportedJourneyEvents,
  supportedJourneyMissionTypes,
} from '../services/journey-service.js';
import { renderMissionCard } from '../services/journey-render.js';

const VIEWS = new Set(['seasons', 'missions', 'rewards', 'community', 'audit', 'corrections']);
const RARITY_LABELS = Object.fromEntries(JOURNEY_RARITIES.map((entry) => [entry.id, entry.label]));
const CATEGORY_LABELS = Object.fromEntries(JOURNEY_CATEGORIES.map((entry) => [entry.id, entry.label]));

function isAdmin(ctx) {
  return Boolean(ctx.grants?.has?.('admin') || ctx.grants?.has?.('restricted'));
}

function seasonLabel(season) {
  return `Season ${season.seasonNumber} · ${season.name}`;
}

/** Refresh button args for one Journey admin view. */
function refreshArgsFor(view, season, selected = null, user = null) {
  if (view === 'corrections') return ['journey-admin', 'corrections', selected ?? 'none', user ?? 'none'];
  if (['missions', 'rewards', 'community'].includes(view)) return ['journey-admin', view, season ?? 'none', selected ?? 'none'];
  return ['journey-admin', view, season ?? 'none'];
}

function seasonSelect(seasons, season) {
  if (!seasons.length) return null;
  return row(
    stringSelect({
      id: customId('journey', 'adminseason'),
      placeholder: 'Choose a season',
      options: seasons.slice(0, 25).map((entry) => ({
        label: seasonLabel(entry).slice(0, 100),
        value: entry.id,
        description: `${entry.status} · ${new Date(entry.startAt).toISOString().slice(0, 10)} → ${new Date(entry.endAt).toISOString().slice(0, 10)}`.slice(0, 100),
        default: entry.id === season?.id,
      })),
    }),
  );
}

function seasonViewFilters(seasons, season, view, extraArgs = []) {
  if (!seasons.length) return null;
  return row(
    stringSelect({
      id: customId('journey', 'adminseason', view, ...extraArgs),
      placeholder: 'Choose a season',
      options: seasons.slice(0, 25).map((entry) => ({
        label: seasonLabel(entry).slice(0, 100),
        value: entry.id,
        description: `${entry.status} · ${entry.totalLevels} levels`.slice(0, 100),
        default: entry.id === season?.id,
      })),
    }),
  );
}

/** Administrator management interface for Astro Journey seasons, missions, rewards and audit. */
export default {
  id: 'journey-admin',
  async render({ ctx, params = {} }) {
    if (!isAdmin(ctx)) {
      return {
        embeds: [
          buildEmbed({
            title: '🛠️ Astro Journey · Admin',
            color: COLORS.warning,
            description: 'Only administrators can manage Astro Journey seasons, missions and rewards.',
            footer: 'AstroBot · Astro Journey admin',
          }),
        ],
        components: [navRow({ backPanel: 'season', showClose: true })],
      };
    }

    const view = VIEWS.has(params.view) ? params.view : 'seasons';
    const seasons = listJourneySeasons(ctx.guildId);
    const selectedMission = params.mission ? getJourneyMission(ctx.guildId, params.mission) : null;
    const season =
      (params.season ? seasons.find((entry) => entry.id === params.season) : null) ??
      (selectedMission ? seasons.find((entry) => entry.id === selectedMission.seasonId) : null) ??
      resolveJourneySeason(ctx.guildId, null) ??
      seasons[0] ??
      null;
    const notice = params.notice ? [{ name: 'Notice', value: String(params.notice).slice(0, 1024), inline: false }] : [];
    const confirmDelete = params.confirmDelete ? String(params.confirmDelete) : null;
    const components = [];
    let files = [];
    let image = null;
    let embed;

    if (view === 'seasons') {
      const settings = getJourneySettings(ctx.guildId);
      const seasonLines = seasons.length
        ? seasons
            .slice(0, 12)
            .map(
              (entry) =>
                `**${seasonLabel(entry)}** · ${entry.status} · ${entry.totalLevels} levels · ${new Date(entry.startAt).toISOString().slice(0, 10)} → ${new Date(entry.endAt).toISOString().slice(0, 10)}`,
            )
            .join('\n')
        : 'No seasons yet. Press **New Season** to create one.';
      const supported = supportedJourneyEvents().map((entry) => entry.label);
      const unsupported = JOURNEY_UNSUPPORTED_FEATURES.map((entry) => `**${entry.label}**: ${entry.reason}`);
      const providers = journeyProviderStatus().map((entry) => `${entry.label}: ${entry.status}`);
      const fields = [
        ...notice,
        {
          name: season ? `Selected: ${seasonLabel(season)}` : 'Selected season',
          value: season
            ? `Status **${season.status}** · theme ${season.theme || '—'}\n${season.description ?? 'No description.'}\nStarts <t:${Math.floor(season.startAt / 1000)}:F> · Ends <t:${Math.floor(season.endAt / 1000)}:F>\nLevels **${season.totalLevels}** · **${season.pointsPerLevel}** points per level`
            : 'Create a season first.',
          inline: false,
        },
        { name: `Seasons (${seasons.length})`, value: truncate(seasonLines, 1024), inline: false },
        {
          name: 'Journey settings',
          value: `Enabled **${settings.enabled ? 'yes' : 'no'}** · daily reset minute **${settings.dailyResetMinute}** UTC · weekly reset day **${settings.weeklyResetDay}** (0=Sun) · UTC offset **${settings.utcOffsetMinutes}** min · reward retry **${settings.retryAttempts}** tries / **${settings.retryMinutes}** min`,
          inline: false,
        },
        { name: 'Verified event sources', value: truncate(supported.join(' · '), 1024), inline: false },
        { name: 'Providers', value: truncate(providers.join(' · '), 1024), inline: false },
        {
          name: 'Not supported yet (marked honestly)',
          value: truncate(unsupported.join('\n'), 1024),
          inline: false,
        },
      ];
      embed = buildEmbed({
        title: '🛠️ Astro Journey · Season Management',
        color: COLORS.brand,
        description:
          'Create seasons, missions, milestone rewards, community milestones and audited progress corrections. Publish a season to open player progression.',
        fields,
        footer: 'AstroBot · Astro Journey admin',
      });

      const select = seasonViewFilters(seasons, season, 'seasons');
      if (select) components.push(select);
      components.push(
        row(
          button({ id: customId('journey', 'newseason'), label: 'New Season', emoji: icon('plus'), style: ButtonStyle.Primary }),
          button({ id: customId('journey', 'editseason', season?.id ?? 'none'), label: 'Edit Season', emoji: icon('edit'), disabled: !season || season.status === 'archived' }),
          button({ id: customId('journey', 'publishseason', season?.id ?? 'none'), label: 'Publish', emoji: icon('play'), style: ButtonStyle.Success, disabled: !season }),
          season?.status === 'paused'
            ? button({ id: customId('journey', 'resumeseason', season.id), label: 'Resume', emoji: icon('play'), style: ButtonStyle.Success })
            : button({ id: customId('journey', 'pauseseason', season?.id ?? 'none'), label: 'Pause', emoji: icon('pause'), disabled: season?.status !== 'active' }),
          button({ id: customId('journey', 'endseason', season?.id ?? 'none'), label: 'End Season', emoji: icon('stop'), style: ButtonStyle.Danger, disabled: !['active', 'paused', 'scheduled'].includes(season?.status) }),
        ),
        row(
          button({ id: customId('journey', 'archiveseason', season?.id ?? 'none'), label: 'Archive', emoji: icon('item'), disabled: season?.status !== 'ended' }),
          button({ id: customId('journey', 'admin', 'missions', season?.id ?? 'none'), label: 'Missions', emoji: icon('challenges') }),
          button({ id: customId('journey', 'admin', 'rewards', season?.id ?? 'none'), label: 'Milestones', emoji: icon('rewards') }),
          button({ id: customId('journey', 'admin', 'community', season?.id ?? 'none'), label: 'Community', emoji: icon('team') }),
          button({ id: customId('journey', 'admin', 'audit', season?.id ?? 'none'), label: 'Audit', emoji: icon('history') }),
        ),
        row(
          button({ id: customId('journey', 'admin', 'corrections', season?.id ?? 'none'), label: 'Correct Progress', emoji: icon('edit') }),
          button({ id: customId('journey', 'adminsettings'), label: 'Journey Settings', emoji: icon('config') }),
          button({ id: customId('journey', 'open', 'season'), label: 'Preview Season', emoji: icon('preview') }),
        ),
        navRow({
          refreshArgs: refreshArgsFor('seasons', season?.id),
          showClose: true,
          extra: [
            button({
              id: customId('journey', 'editseasondetails', season?.id ?? 'none'),
              label: 'Theme & Art',
              emoji: icon('edit'),
              disabled: !season || season.status === 'archived',
            }),
            button({
              id: customId('journey', 'togglesettings'),
              label: settings.enabled ? 'Disable Journey' : 'Enable Journey',
              emoji: icon('switches'),
            }),
          ],
        }),
      );
      if (components.length > 5) components.length = 5;
      return { embeds: [embed], components };
    }

    if (view === 'missions') {
      const missions = season ? listJourneyMissions(ctx.guildId, { seasonId: season.id }) : [];
      const selected = missions.find((entry) => entry.id === params.mission) ?? missions[0] ?? null;
      const confirmingDelete = Boolean(selected && confirmDelete === selected.id);
      const fields = [...notice];
      if (!season) {
        fields.push({ name: 'No season', value: 'Create a season before you add missions.', inline: false });
      } else {
        fields.push({
          name: `Missions (${missions.length})`,
          value: missions.length
            ? truncate(
                missions
                  .slice(0, 15)
                  .map((mission) => `**${mission.title}** · ${mission.category} · ${mission.missionType}/${mission.eventType ?? 'sequence'} · ${mission.target}x · ${mission.points} pts · ${mission.rarity} · ${mission.enabled ? 'on' : 'off'}`)
                  .join('\n'),
                1024,
              )
            : 'No missions yet. Press **New Mission**.',
          inline: false,
        });
        if (selected) {
          fields.push(
            {
              name: `Selected: ${selected.title}`,
              value: truncate(
                `**Category:** ${CATEGORY_LABELS[selected.category] ?? selected.category} · **Rarity:** ${RARITY_LABELS[selected.rarity] ?? selected.rarity}\n**Type:** ${JOURNEY_MISSION_TYPES[selected.missionType]?.label ?? selected.missionType} · **Event:** ${selected.eventType ?? 'sequence'}\n**Target:** ${selected.target} · **Points:** ${selected.points} · **Schedule:** ${selected.schedule} · **Mode:** ${selected.teamMode ? 'Team' : 'Individual'}\n${selected.description ?? 'No description.'}`,
                1024,
              ),
              inline: false,
            },
            {
              name: 'Rules',
              value: [
                `**Requirement:** ${selected.requirementText ?? `${selected.target} verified completion(s)`}`,
                `**Servers:** ${selected.serverScope.length ? selected.serverScope.join(', ') : 'All servers'}`,
                `**Available:** ${selected.availableFrom ? new Date(selected.availableFrom).toISOString() : 'now'} → ${selected.availableTo ? new Date(selected.availableTo).toISOString() : 'open'}`,
                `**Expires:** ${selected.expiresAt ? new Date(selected.expiresAt).toISOString() : 'season end'} · **Enabled:** ${selected.enabled ? 'yes' : 'no'} · **Catch-up:** ${selected.catchUp ? 'yes' : 'no'}`,
                selected.sequence.length ? `**Sequence:** ${selected.sequence.join(', ')}` : null,
              ]
                .filter(Boolean)
                .join('\n'),
              inline: false,
            },
          );
          if (confirmingDelete) {
            fields.push({
              name: 'Confirm delete',
              value: `Delete mission **${selected.title}**? This cannot be undone. A mission with progress, stamps or a sequence link cannot be deleted.`,
              inline: false,
            });
          }
          const png = renderMissionCard({
            mission: selected,
            progress: 0,
            required: selected.target,
            status: selected.enabled ? 'active' : 'locked',
            seasonName: seasonLabel(season),
            username: 'Preview',
          });
          files = [new AttachmentBuilder(png, { name: 'mission-card.png' })];
          image = 'attachment://mission-card.png';
        }
      }
      embed = buildEmbed({
        title: '🛠️ Astro Journey · Mission Builder',
        color: COLORS.brand,
        description:
          'Only mission types and event types with a working verification source are offered. Preview the card before publishing. Deleting is blocked once a mission has progress or stamps; disable it instead.',
        fields,
        image,
        footer: 'AstroBot · Astro Journey admin',
      });
      const select = seasonViewFilters(seasons, season, 'missions');
      if (select) components.push(select);
      if (season && missions.length) {
        components.push(
          row(
            stringSelect({
              id: customId('journey', 'adminmission', season.id),
              placeholder: 'Choose a mission',
              options: missions.slice(0, 25).map((mission) => ({
                label: mission.title.slice(0, 100),
                value: mission.id,
                description: `${mission.category} · ${mission.rarity} · ${mission.enabled ? 'enabled' : 'disabled'}`.slice(0, 100),
                default: selected?.id === mission.id,
              })),
            }),
          ),
        );
      }
      components.push(
        row(
          button({ id: customId('journey', 'newmission', season?.id ?? 'none'), label: 'New Mission', emoji: icon('plus'), style: ButtonStyle.Primary, disabled: !season }),
          button({ id: customId('journey', 'editmission', season?.id ?? 'none', selected?.id ?? 'none'), label: 'Edit', emoji: icon('edit'), disabled: !selected }),
          button({ id: customId('journey', 'duplicatemission', season?.id ?? 'none', selected?.id ?? 'none'), label: 'Duplicate', emoji: icon('copy'), disabled: !selected }),
          button({
            id: customId('journey', 'togglemission', season?.id ?? 'none', selected?.id ?? 'none'),
            label: selected?.enabled ? 'Disable' : 'Enable',
            emoji: icon('switches'),
            disabled: !selected,
          }),
          confirmingDelete
            ? button({ id: customId('journey', 'deletemissionconfirm', season?.id ?? 'none', selected.id), label: 'Confirm Delete', emoji: icon('trash'), style: ButtonStyle.Danger })
            : button({ id: customId('journey', 'deletemission', season?.id ?? 'none', selected?.id ?? 'none'), label: 'Delete', emoji: icon('trash'), style: ButtonStyle.Danger, disabled: !selected }),
        ),
      );
      components.push(
        row(
          selected?.missionType === 'mission_sequence'
            ? button({ id: customId('journey', 'editsequence', season?.id ?? 'none', selected?.id ?? 'none'), label: 'Sequence', emoji: icon('config'), disabled: !selected })
            : button({ id: customId('journey', 'missionsettings', season?.id ?? 'none', selected?.id ?? 'none'), label: 'Card & Type', emoji: icon('config'), disabled: !selected }),
          button({ id: customId('journey', 'newsequence', season?.id ?? 'none'), label: 'New Sequence', emoji: icon('plus'), disabled: !season }),
          button({ id: customId('journey', 'missionlimits', season?.id ?? 'none', selected?.id ?? 'none'), label: 'Dates & Servers', emoji: icon('clock'), disabled: !selected }),
          button({ id: customId('journey', 'admin', 'rewards', season?.id ?? 'none'), label: 'Milestones', emoji: icon('rewards') }),
          button({ id: customId('journey', 'admin', 'seasons', season?.id ?? 'none'), label: 'Back', emoji: icon('back') }),
        ),
      );
      components.push(
        navRow({
          refreshArgs: refreshArgsFor('missions', season?.id, selected?.id),
          showClose: true,
          extra: confirmingDelete
            ? [button({ id: customId('journey', 'canceldelete', 'missions', season?.id ?? 'none', selected.id), label: 'Cancel', emoji: icon('back') })]
            : [],
        }),
      );
      if (components.length > 5) components.length = 5;
      return { embeds: [embed], files, components };
    }

    if (view === 'rewards') {
      const rewards = season ? listJourneyRewards(ctx.guildId, season.id) : [];
      const selected = rewards.find((entry) => entry.id === params.reward) ?? rewards[0] ?? null;
      const confirmingDelete = Boolean(selected && confirmDelete === selected.id);
      const claims = season ? listJourneyRewardClaims(ctx.guildId, { seasonId: season.id, limit: 100 }) : [];
      const pending = claims.filter((claim) => claim.status === 'pending');
      const failed = claims.filter((claim) => claim.status === 'failed');
      const delivered = claims.filter((claim) => claim.status === 'delivered');
      const fields = [
        ...notice,
        {
          name: `Milestone rewards (${rewards.length})`,
          value: rewards.length
            ? truncate(
                rewards
                  .map((reward) => `**Level ${reward.level}** · ${reward.name} · ${reward.rewardType}${reward.rewardValue ? ` · ${reward.rewardValue}` : ''}`)
                  .join('\n'),
                1024,
              )
            : 'No milestone rewards yet. Press **Add Reward**.',
          inline: false,
        },
        {
          name: 'Reward delivery',
          value: `Delivered **${delivered.length}** · pending **${pending.length}** · failed **${failed.length}**. Failed claims stay on record and can be retried without redoing the mission.`,
          inline: false,
        },
      ];
      if (confirmingDelete) {
        fields.push({
          name: 'Confirm delete',
          value: `Delete reward **${selected.name}**? Pending and failed claims stay on record and can still deliver. Delivered claims stay in player passports.`,
          inline: false,
        });
      }
      const stuck = [...failed, ...pending].slice(0, 10);
      if (stuck.length) {
        fields.push({
          name: 'Waiting or failed claims',
          value: truncate(
            stuck
              .map((claim) => `<@${claim.userId}> · ${claim.rewardName ?? claim.rewardKey} · ${claim.status}${claim.lastError ? ` · ${claim.lastError}` : ''}`)
              .join('\n'),
            1024,
          ),
          inline: false,
        });
      }
      embed = buildEmbed({
        title: '🛠️ Astro Journey · Milestone Rewards',
        color: COLORS.brand,
        description:
          'Configure rewards by level. Cosmetic rewards are owned in the passport; role and badge rewards use AstroBot delivery. Failed delivery is kept for retry.',
        fields,
        footer: 'AstroBot · Astro Journey admin',
      });
      const select = seasonViewFilters(seasons, season, 'rewards');
      if (select) components.push(select);
      if (rewards.length) {
        components.push(
          row(
            stringSelect({
              id: customId('journey', 'adminreward', season.id),
              placeholder: 'Choose a reward',
              options: rewards.slice(0, 25).map((reward) => ({
                label: `Level ${reward.level} · ${reward.name}`.slice(0, 100),
                value: reward.id,
                description: `${reward.rewardType}${reward.rewardValue ? ` · ${reward.rewardValue}` : ''}`.slice(0, 100),
                default: selected?.id === reward.id,
              })),
            }),
          ),
        );
      }
      components.push(
        row(
          button({ id: customId('journey', 'newreward', season?.id ?? 'none'), label: 'Add Reward', emoji: icon('plus'), style: ButtonStyle.Primary, disabled: !season }),
          button({ id: customId('journey', 'editreward', season?.id ?? 'none', selected?.id ?? 'none'), label: 'Edit Reward', emoji: icon('edit'), disabled: !selected }),
          confirmingDelete
            ? button({ id: customId('journey', 'deleterewardconfirm', season?.id ?? 'none', selected.id), label: 'Confirm Delete', emoji: icon('trash'), style: ButtonStyle.Danger })
            : button({ id: customId('journey', 'deletereward', season?.id ?? 'none', selected?.id ?? 'none'), label: 'Delete Reward', emoji: icon('trash'), style: ButtonStyle.Danger, disabled: !selected }),
          button({ id: customId('journey', 'retryclaims'), label: 'Retry Rewards', emoji: icon('refresh'), style: ButtonStyle.Success }),
          button({ id: customId('journey', 'admin', 'seasons', season?.id ?? 'none'), label: 'Back', emoji: icon('back') }),
        ),
      );
      components.push(
        navRow({
          refreshArgs: refreshArgsFor('rewards', season?.id, selected?.id),
          showClose: true,
          extra: confirmingDelete
            ? [button({ id: customId('journey', 'canceldelete', 'rewards', season?.id ?? 'none', selected.id), label: 'Cancel', emoji: icon('back') })]
            : [],
        }),
      );
      if (components.length > 5) components.length = 5;
      return { embeds: [embed], components };
    }

    if (view === 'community') {
      const milestones = season ? listJourneyCommunity(ctx.guildId, { seasonId: season.id }) : [];
      const selected = milestones.find((entry) => entry.id === params.milestone) ?? milestones[0] ?? null;
      const confirmingDelete = Boolean(selected && confirmDelete === selected.id);
      const lines = milestones.length
        ? milestones
            .map(
              (milestone) =>
                `**${milestone.title}** · ${milestone.eventType} · ${formatNumber(milestone.current)}/${formatNumber(milestone.target)} · ${milestone.enabled ? 'on' : 'off'} · reward ${milestone.rewardName} (${milestone.rewardType})`,
            )
            .join('\n')
        : 'No community milestones yet. Press **New Community**.';
      const fields = [
        ...notice,
        { name: `Community milestones (${milestones.length})`, value: truncate(lines, 1024), inline: false },
      ];
      if (selected) {
        fields.push({
          name: `Selected: ${selected.title}`,
          value: [
            `**Objective:** ${selected.eventType} × ${selected.target} · **Progress:** ${formatNumber(selected.current)} (${selected.percent}%)`,
            `**Servers:** ${selected.serverScope.length ? selected.serverScope.join(', ') : 'All servers'} · **Window:** ${selected.availableFrom ? new Date(selected.availableFrom).toISOString() : 'now'} → ${selected.expiresAt ? new Date(selected.expiresAt).toISOString() : 'season end'}`,
            `**Eligibility:** players with at least one verified contributing event · **Reward:** ${selected.rewardName} (${selected.rewardType}${selected.rewardValue ? ` · ${selected.rewardValue}` : ''})`,
            selected.description ? `**Note:** ${selected.description}` : null,
          ]
            .filter(Boolean)
            .join('\n'),
          inline: false,
        });
      }
      if (confirmingDelete) {
        fields.push({
          name: 'Confirm delete',
          value: `Delete community milestone **${selected.title}**? This cannot be undone. A milestone with contributions cannot be deleted.`,
          inline: false,
        });
      }
      embed = buildEmbed({
        title: '🛠️ Astro Journey · Community Milestones',
        color: COLORS.brand,
        description:
          'Shared server objectives count distinct verified events. Duplicate event records cannot add twice. Only verified event types are offered; unverified objectives like hot-zone hold minutes are not.',
        fields,
        footer: 'AstroBot · Astro Journey admin',
      });
      const select = seasonViewFilters(seasons, season, 'community', params.milestone ?? '');
      if (select) components.push(select);
      if (milestones.length) {
        components.push(
          row(
            stringSelect({
              id: customId('journey', 'admincommunity', season.id),
              placeholder: 'Choose a community milestone',
              options: milestones.slice(0, 25).map((milestone) => ({
                label: milestone.title.slice(0, 100),
                value: milestone.id,
                description: `${milestone.eventType} · ${milestone.current}/${milestone.target} · ${milestone.enabled ? 'on' : 'off'}`.slice(0, 100),
                default: selected?.id === milestone.id,
              })),
            }),
          ),
        );
      }
      components.push(
        row(
          button({ id: customId('journey', 'newcommunity', season?.id ?? 'none'), label: 'New Community', emoji: icon('plus'), style: ButtonStyle.Primary, disabled: !season }),
          button({ id: customId('journey', 'editcommunity', season?.id ?? 'none', selected?.id ?? 'none'), label: 'Edit', emoji: icon('edit'), disabled: !selected }),
          button({ id: customId('journey', 'togglecommunity', season?.id ?? 'none', selected?.id ?? 'none'), label: selected?.enabled ? 'Disable' : 'Enable', emoji: icon('switches'), disabled: !selected }),
          confirmingDelete
            ? button({ id: customId('journey', 'deletecommunityconfirm', season?.id ?? 'none', selected.id), label: 'Confirm Delete', emoji: icon('trash'), style: ButtonStyle.Danger })
            : button({ id: customId('journey', 'deletecommunity', season?.id ?? 'none', selected?.id ?? 'none'), label: 'Delete', emoji: icon('trash'), style: ButtonStyle.Danger, disabled: !selected }),
          button({ id: customId('journey', 'admin', 'seasons', season?.id ?? 'none'), label: 'Back', emoji: icon('back') }),
        ),
      );
      components.push(
        navRow({
          refreshArgs: refreshArgsFor('community', season?.id, selected?.id),
          showClose: true,
          extra: [
            button({
              id: customId('journey', 'communitylimits', season?.id ?? 'none', selected?.id ?? 'none'),
              label: 'Limits & Dates',
              emoji: icon('clock'),
              disabled: !selected,
            }),
            ...(confirmingDelete
              ? [button({ id: customId('journey', 'canceldelete', 'community', season?.id ?? 'none', selected.id), label: 'Cancel', emoji: icon('back') })]
              : []),
          ],
        }),
      );
      if (components.length > 5) components.length = 5;
      return { embeds: [embed], components };
    }

    if (view === 'audit') {
      const entries = listJourneyAudit(ctx.guildId, { limit: 20 });
      const lines = entries.length
        ? entries
            .map((entry) => {
              const actor = entry.actorId ? `<@${entry.actorId}>` : 'system';
              const detail = [entry.reason ? `reason: ${entry.reason}` : '', entry.before ? `before: ${JSON.stringify(entry.before).slice(0, 80)}` : '', entry.after ? `after: ${JSON.stringify(entry.after).slice(0, 80)}` : '']
                .filter(Boolean)
                .join(' · ');
              return `<t:${Math.floor(entry.createdAt / 1000)}:R> · ${actor} · **${entry.action}** · ${entry.targetType ?? '—'} ${entry.targetId ? `\`${String(entry.targetId).slice(0, 24)}\`` : ''}${detail ? ` · ${detail}` : ''}`;
            })
            .join('\n')
        : 'No administrative actions recorded yet.';
      embed = buildEmbed({
        title: '🛠️ Astro Journey · Audit Log',
        color: COLORS.brand,
        description: truncate(lines, 3900),
        footer: 'AstroBot · Astro Journey audit',
      });
      components.push(
        row(button({ id: customId('journey', 'admin', 'seasons', season?.id ?? 'none'), label: 'Back to Seasons', emoji: icon('back') })),
        navRow({ refreshArgs: refreshArgsFor('audit', season?.id), showClose: true }),
      );
      return { embeds: [embed], components };
    }

    /* corrections */
    const missions = season
      ? listJourneyMissions(ctx.guildId, { seasonId: season.id }).filter((mission) => !mission.teamMode)
      : [];
    const selected = missions.find((entry) => entry.id === params.mission) ?? missions[0] ?? null;
    const targetUser = params.user ? String(params.user) : null;
    const fields = [
      ...notice,
      {
        name: 'Audited manual correction',
        value:
          'A manual correction records the administrator, reason, previous value, new value and time in the audit log. Use it only for a real missed or wrong record.',
        inline: false,
      },
      {
        name: 'Selected correction',
        value: season
          ? `**Season:** ${seasonLabel(season)}\n**Mission:** ${selected ? `${selected.title} (${selected.target}x, ${selected.points} pts)` : 'choose a mission'}\n**Player:** ${targetUser ? `<@${targetUser}>` : 'choose a player'}`
          : 'Create a season first.',
        inline: false,
      },
    ];
    embed = buildEmbed({
      title: '🛠️ Astro Journey · Progress Corrections',
      color: COLORS.warning,
      fields,
      footer: 'AstroBot · Astro Journey audit required',
    });
    if (season) components.push(seasonViewFilters(seasons, season, 'corrections', selected?.id ?? '', targetUser ?? ''));
    if (missions.length) {
      components.push(
        row(
          stringSelect({
            id: customId('journey', 'adminmissioncorr', season.id, targetUser ?? 'none'),
            placeholder: 'Choose a mission to correct',
            options: missions.slice(0, 25).map((mission) => ({
              label: mission.title.slice(0, 100),
              value: mission.id,
              description: `${mission.target}x · ${mission.points} pts · ${mission.schedule}`.slice(0, 100),
              default: selected?.id === mission.id,
            })),
          }),
        ),
      );
    }
    if (season && selected) {
      components.push(
        row(
          userSelect({
            id: customId('journey', 'correctuser', season.id, selected.id),
            placeholder: 'Choose the player to correct',
          }),
        ),
      );
    }
    components.push(
      row(
        button({
          id: customId('journey', 'correctmission', season?.id ?? 'none', selected?.id ?? 'none', targetUser ?? 'none'),
          label: 'Correct Progress',
          emoji: icon('edit'),
          style: ButtonStyle.Primary,
          disabled: !season || !selected || !targetUser,
        }),
        button({ id: customId('journey', 'admin', 'seasons', season?.id ?? 'none'), label: 'Back to Seasons', emoji: icon('back') }),
      ),
      navRow({ refreshArgs: refreshArgsFor('corrections', season?.id, selected?.id, targetUser), showClose: true }),
    );
    if (components.length > 5) components.length = 5;
    return { embeds: [embed], components };
  },
};
