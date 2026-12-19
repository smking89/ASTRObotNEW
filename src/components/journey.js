import { TextInputStyle } from 'discord.js';
import { ValidationError } from '../core/errors.js';
import { consume } from '../core/rate-limit.js';
import { customId, modal } from '../ui/components.js';
import {
  JOURNEY_CATEGORIES,
  JOURNEY_EVENT_TYPES,
  JOURNEY_MISSION_TYPES,
  JOURNEY_RARITIES,
  JOURNEY_REWARD_TYPES,
  addJourneyReward,
  adminAdjustMissionProgress,
  createJourneyCommunity,
  createJourneyMission,
  createJourneySeason,
  deleteJourneyCommunity,
  deleteJourneyMission,
  deleteJourneyReward,
  deliverJourneyRewards,
  duplicateJourneyMission,
  endJourneySeason,
  getJourneyCommunityMilestone,
  getJourneyMission,
  getJourneySeason,
  getJourneySettings,
  listJourneyMissions,
  listJourneyRewards,
  archiveJourneySeason,
  pauseJourneySeason,
  publishJourneySeason,
  resumeJourneySeason,
  saveJourneySettings,
  setJourneyMissionEnabled,
  supportedJourneyEvents,
  supportedJourneyMissionTypes,
  updateJourneyCommunity,
  updateJourneyMission,
  updateJourneyReward,
  updateJourneySeason,
} from '../services/journey-service.js';

const ADMIN_ACTIONS = new Set([
  'admin',
  'adminseason',
  'adminmission',
  'adminmissioncorr',
  'adminreward',
  'admincommunity',
  'newseason',
  'editseason',
  'editseasondetails',
  'togglesettings',
  'publishseason',
  'pauseseason',
  'resumeseason',
  'endseason',
  'archiveseason',
  'newmission',
  'editmission',
  'newsequence',
  'editsequence',
  'missionsettings',
  'missionlimits',
  'duplicatemission',
  'togglemission',
  'deletemission',
  'deletemissionconfirm',
  'newreward',
  'editreward',
  'deletereward',
  'deleterewardconfirm',
  'retryclaims',
  'newcommunity',
  'editcommunity',
  'communitylimits',
  'togglecommunity',
  'deletecommunity',
  'deletecommunityconfirm',
  'canceldelete',
  'correctuser',
  'correctmission',
  'adminsettings',
]);

const OPEN_PANELS = new Set(['passport', 'journey', 'missions', 'season', 'seasonleaderboard', 'journey-admin']);

function isAdmin(ctx) {
  return Boolean(ctx.grants?.has?.('admin') || ctx.grants?.has?.('restricted'));
}

function requireAdmin(ctx) {
  if (!isAdmin(ctx)) throw new ValidationError('Only administrators can manage Astro Journey.');
}

async function acknowledge(ctx) {
  if (typeof ctx.deferUpdate === 'function') await ctx.deferUpdate().catch(() => null);
}

function parseDate(value, label) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (/^\d{10,16}$/.test(text)) return Number(text);
  const parsed = Date.parse(text);
  if (Number.isNaN(parsed)) throw new ValidationError(`${label} is not a valid date. Use YYYY-MM-DD or an ISO date.`);
  return parsed;
}

function requireDate(value, label) {
  const parsed = parseDate(value, label);
  if (parsed == null) throw new ValidationError(`${label} is required. Use YYYY-MM-DD or an ISO date.`);
  return parsed;
}

function parseScope(value) {
  return String(value ?? '')
    .split(/[,\s]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function parseRewardText(value, fallback = { rewardType: 'cosmetic', rewardName: 'Astro Journey reward', rewardValue: null }) {
  const text = String(value ?? '').trim();
  if (!text) return fallback;
  const parts = text.split(':').map((entry) => entry.trim());
  const type = JOURNEY_REWARD_TYPES.some((entry) => entry.id === parts[0]) ? parts[0] : fallback.rewardType;
  const name = (parts[0] === type ? parts[1] : parts[0]) || fallback.rewardName;
  const rest = parts.slice(parts[0] === type ? 2 : 1).join(':');
  return {
    rewardType: type,
    rewardName: String(name).slice(0, 80),
    rewardValue: rest ? rest.slice(0, 200) : fallback.rewardValue,
  };
}

function eventTypeOptions(current = null) {
  return supportedJourneyEvents().map((entry) => ({
    label: entry.label,
    value: entry.id,
    description: entry.source,
    default: entry.id === current,
  }));
}

function missionTypesForSelect() {
  return supportedJourneyMissionTypes()
    .filter((entry) => entry.id !== 'mission_sequence')
    .map((entry) => ({
      label: entry.label,
      value: entry.id,
      description: entry.eventType ? `Verified event: ${entry.eventType}` : 'Uses completed missions',
    }));
}

function categoryOptions(current = 'event') {
  return JOURNEY_CATEGORIES.map((entry) => ({ label: entry.label, value: entry.id, default: entry.id === current }));
}

function rarityOptions(current = 'bronze') {
  return JOURNEY_RARITIES.map((entry) => ({ label: entry.label, value: entry.id, default: entry.id === current }));
}

function scheduleOptions(current = 'season') {
  return [
    { id: 'daily', label: 'Daily' },
    { id: 'weekly', label: 'Weekly' },
    { id: 'season', label: 'Season' },
    { id: 'limited', label: 'Limited time' },
  ].map((entry) => ({ label: entry.label, value: entry.id, default: entry.id === current }));
}

function rewardTypeOptions(current = 'cosmetic') {
  return JOURNEY_REWARD_TYPES.map((entry) => ({ label: entry.label, value: entry.id, default: entry.id === current }));
}

function sequenceTitlesFromIds(guildId, seasonId, ids) {
  const byId = new Map(listJourneyMissions(guildId, { seasonId }).map((mission) => [mission.id, mission.title]));
  return ids.map((id) => byId.get(id) ?? id).join(', ');
}

function resolveSequenceTitles(guildId, seasonId, raw, selfId = null) {
  const text = String(raw ?? '').trim();
  if (!text) throw new ValidationError('Enter at least one mission title for the sequence.');
  const missions = listJourneyMissions(guildId, { seasonId }).filter(
    (mission) => mission.id !== selfId && mission.missionType !== 'mission_sequence',
  );
  const byTitle = new Map(missions.map((mission) => [mission.title.toLowerCase(), mission]));
  const ids = [];
  const missing = [];
  for (const token of text.split(/[\n,|]+/).map((entry) => entry.trim()).filter(Boolean)) {
    const found = byTitle.get(token.toLowerCase()) ?? missions.find((mission) => mission.id === token);
    if (!found) {
      missing.push(token);
      continue;
    }
    if (!ids.includes(found.id)) ids.push(found.id);
  }
  if (missing.length) {
    throw new ValidationError(`Could not find mission title(s): ${missing.slice(0, 3).join(', ')}. Use exact mission titles from this season.`);
  }
  if (!ids.length) throw new ValidationError('Enter at least one mission title for the sequence.');
  return ids;
}

/** Astro Journey buttons, selects and modals for players and administrators. */
export default {
  id: 'journey',
  access: 'player',
  async execute(ctx) {
    const args = ctx.args ?? [];
    const [action, ...rest] = args;

    if (ADMIN_ACTIONS.has(action)) {
      requireAdmin(ctx);
      consume(`journey-admin:${ctx.userId}:${action}`, { limit: 30, windowMs: 3000 });
    } else if (action === 'retry') {
      consume(`journey-retry:${ctx.userId}`, { limit: 5, windowMs: 3000 });
    }

    if (action === 'open') {
      const panelId = String(rest[0] ?? '');
      if (!OPEN_PANELS.has(panelId)) throw new ValidationError('That panel is not part of Astro Journey.');
      if (panelId === 'journey-admin') requireAdmin(ctx);
      return ctx.panel(panelId);
    }

    if (action === 'page') {
      const page = Math.min(7, Math.max(1, Math.trunc(Number(rest[0])) || 1));
      return ctx.panel('passport', { page });
    }

    if (action === 'passportpage') {
      const page = Math.min(7, Math.max(1, Math.trunc(Number(ctx.values?.[0])) || 1));
      return ctx.panel('passport', { page });
    }

    if (action === 'archive') {
      const value = String(ctx.values?.[0] ?? '');
      return ctx.panel('passport', { season: value === 'current' ? null : value, page: 1 });
    }

    if (action === 'missioncat') {
      return ctx.panel('missions', { category: String(ctx.values?.[0] ?? 'all') });
    }

    if (action === 'missionpick') {
      return ctx.panel('missions', { mission: String(ctx.values?.[0] ?? ''), category: rest[0] && rest[0] !== 'all' ? rest[0] : 'all' });
    }

    if (action === 'boardseason') {
      return ctx.panel('seasonleaderboard', { season: String(ctx.values?.[0] ?? '') });
    }

    if (action === 'retry') {
      await acknowledge(ctx);
      const result = await deliverJourneyRewards({
        guildId: ctx.guildId,
        userId: ctx.userId,
        client: ctx.client,
        now: Date.now(),
        force: true,
      });
      return ctx.panel('journey', {
        notice: `Retried **${result.attempted}** reward claim(s): **${result.delivered}** delivered, **${result.failed}** still waiting.`,
      });
    }

    /* ── Administrator panel navigation ─────────────────────────────────── */
    if (action === 'admin') {
      const view = ['seasons', 'missions', 'rewards', 'community', 'audit', 'corrections'].includes(rest[0]) ? rest[0] : 'seasons';
      const season = rest[1] && rest[1] !== 'none' ? rest[1] : null;
      return ctx.panel('journey-admin', { view, ...(season ? { season } : {}) });
    }

    if (action === 'adminseason') {
      const view = ['seasons', 'missions', 'rewards', 'community', 'audit', 'corrections'].includes(rest[0]) ? rest[0] : 'seasons';
      const season = String(ctx.values?.[0] ?? '');
      const params = { view, season };
      if (view === 'corrections') {
        if (rest[1] && rest[1] !== 'none') params.mission = rest[1];
        if (rest[2] && rest[2] !== 'none') params.user = rest[2];
      } else if (view === 'community' && rest[1] && rest[1] !== 'none') {
        params.milestone = rest[1];
      }
      return ctx.panel('journey-admin', params);
    }

    if (action === 'adminmission') {
      return ctx.panel('journey-admin', { view: 'missions', season: rest[0], mission: String(ctx.values?.[0] ?? '') });
    }

    if (action === 'adminmissioncorr') {
      return ctx.panel('journey-admin', {
        view: 'corrections',
        season: rest[0],
        mission: String(ctx.values?.[0] ?? ''),
        ...(rest[1] && rest[1] !== 'none' ? { user: rest[1] } : {}),
      });
    }

    if (action === 'adminreward') {
      return ctx.panel('journey-admin', { view: 'rewards', season: rest[0], reward: String(ctx.values?.[0] ?? '') });
    }

    if (action === 'admincommunity') {
      return ctx.panel('journey-admin', { view: 'community', season: rest[0], milestone: String(ctx.values?.[0] ?? '') });
    }

    if (action === 'correctuser') {
      return ctx.panel('journey-admin', {
        view: 'corrections',
        season: rest[0],
        ...(rest[1] && rest[1] !== 'none' ? { mission: rest[1] } : {}),
        user: String(ctx.values?.[0] ?? ''),
      });
    }

    /* ── Season administration ──────────────────────────────────────────── */
    if (action === 'newseason') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('journey', 'newseason'),
            title: 'New Astro Journey Season',
            fields: [
              { id: 'name', label: 'Season name', required: true, maxLength: 80 },
              { id: 'theme', label: 'Theme (optional)', maxLength: 80 },
              { id: 'start', label: 'Start date (YYYY-MM-DD)', required: true, value: new Date().toISOString().slice(0, 10), maxLength: 40 },
              { id: 'end', label: 'End date (YYYY-MM-DD)', required: true, maxLength: 40 },
              { id: 'number', label: 'Season number (optional)', maxLength: 6 },
            ],
          }),
        );
      }
      const created = createJourneySeason({
        guildId: ctx.guildId,
        name: ctx.option('name'),
        theme: ctx.option('theme') ?? '',
        startAt: requireDate(ctx.option('start'), 'Start date'),
        endAt: requireDate(ctx.option('end'), 'End date'),
        seasonNumber: String(ctx.option('number') ?? '').trim() || null,
        actorId: ctx.userId,
      });
      return ctx.panel('journey-admin', {
        view: 'seasons',
        season: created.id,
        notice: `Created **Season ${created.seasonNumber} · ${created.name}** as a draft. Edit it, then press **Publish**.`,
      });
    }

    if (action === 'editseason') {
      const seasonId = rest[0];
      const current = getJourneySeason(ctx.guildId, seasonId);
      if (!current) throw new ValidationError('Choose a season first.');
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('journey', 'editseason', seasonId),
            title: 'Edit Season',
            fields: [
              { id: 'name', label: 'Season name', required: true, value: current.name, maxLength: 80 },
              { id: 'start', label: 'Start date (YYYY-MM-DD)', required: true, value: new Date(current.startAt).toISOString().slice(0, 10), maxLength: 40 },
              { id: 'end', label: 'End date (YYYY-MM-DD)', required: true, value: new Date(current.endAt).toISOString().slice(0, 10), maxLength: 40 },
              { id: 'levels', label: 'Total levels', value: String(current.totalLevels), maxLength: 4 },
              { id: 'pointsperlevel', label: 'Journey points per level', value: String(current.pointsPerLevel), maxLength: 7 },
            ],
          }),
        );
      }
      const updated = updateJourneySeason({
        guildId: ctx.guildId,
        seasonId,
        patch: {
          name: ctx.option('name'),
          startAt: requireDate(ctx.option('start'), 'Start date'),
          endAt: requireDate(ctx.option('end'), 'End date'),
          totalLevels: Number(ctx.option('levels')),
          pointsPerLevel: Number(ctx.option('pointsperlevel')),
        },
        actorId: ctx.userId,
      });
      return ctx.panel('journey-admin', {
        view: 'seasons',
        season: updated.id,
        notice: `Saved **${updated.name}** from **${new Date(updated.startAt).toISOString().slice(0, 10)}** to **${new Date(updated.endAt).toISOString().slice(0, 10)}** with **${updated.totalLevels}** levels and **${updated.pointsPerLevel}** points per level.`,
      });
    }

    if (action === 'editseasondetails') {
      const seasonId = rest[0];
      const current = getJourneySeason(ctx.guildId, seasonId);
      if (!current) throw new ValidationError('Choose a season first.');
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('journey', 'editseasondetails', seasonId),
            title: 'Season Theme & Art',
            fields: [
              { id: 'theme', label: 'Season theme (optional)', value: current.theme ?? '', maxLength: 80 },
              { id: 'artwork', label: 'Season artwork URL (optional)', value: current.artworkUrl ?? '', maxLength: 400 },
              { id: 'description', label: 'Season description (optional)', style: TextInputStyle.Paragraph, value: current.description ?? '', maxLength: 500 },
            ],
          }),
        );
      }
      const updated = updateJourneySeason({
        guildId: ctx.guildId,
        seasonId,
        patch: {
          theme: String(ctx.option('theme') ?? '').trim(),
          artworkUrl: String(ctx.option('artwork') ?? '').trim() || null,
          description: String(ctx.option('description') ?? '').trim() || null,
        },
        actorId: ctx.userId,
      });
      return ctx.panel('journey-admin', {
        view: 'seasons',
        season: updated.id,
        notice: `Saved the theme, artwork and description for **${updated.name}**.`,
      });
    }

    if (['publishseason', 'pauseseason', 'resumeseason', 'endseason', 'archiveseason'].includes(action)) {
      await acknowledge(ctx);
      const seasonId = rest[0];
      if (!seasonId || seasonId === 'none') throw new ValidationError('Choose a season first.');
      let updated;
      let message;
      if (action === 'publishseason') {
        updated = publishJourneySeason({ guildId: ctx.guildId, seasonId, actorId: ctx.userId });
        message = `Published **${updated.name}**. Status: **${updated.status}**.`;
      } else if (action === 'pauseseason') {
        updated = pauseJourneySeason({ guildId: ctx.guildId, seasonId, actorId: ctx.userId });
        message = `Paused **${updated.name}**. New progress stops until it resumes.`;
      } else if (action === 'resumeseason') {
        updated = resumeJourneySeason({ guildId: ctx.guildId, seasonId, actorId: ctx.userId });
        message = `Resumed **${updated.name}**.`;
      } else if (action === 'endseason') {
        updated = endJourneySeason({ guildId: ctx.guildId, seasonId, actorId: ctx.userId });
        message = `Ended **${updated.name}**. Passports are archived and earned records stay.`;
      } else {
        updated = archiveJourneySeason({ guildId: ctx.guildId, seasonId, actorId: ctx.userId });
        message = `Archived **${updated.name}**.`;
      }
      return ctx.panel('journey-admin', { view: 'seasons', season: updated.id, notice: message });
    }

    if (action === 'adminsettings') {
      if (!ctx.isModal) {
        const settings = getJourneySettings(ctx.guildId);
        return ctx.modal(
          modal({
            id: customId('journey', 'adminsettings'),
            title: 'Astro Journey Settings',
            fields: [
              { id: 'resetminute', label: 'Daily reset minute (0-1439 UTC)', value: String(settings.dailyResetMinute), maxLength: 4 },
              { id: 'weeklyday', label: 'Weekly reset day (0=Sun, 1=Mon)', value: String(settings.weeklyResetDay), maxLength: 1 },
              { id: 'utcoffset', label: 'UTC offset minutes (-720 to 840)', value: String(settings.utcOffsetMinutes), maxLength: 5 },
              { id: 'retryattempts', label: 'Reward retry attempts (1-10)', value: String(settings.retryAttempts), maxLength: 2 },
              { id: 'retryminutes', label: 'Minutes between reward retries', value: String(settings.retryMinutes), maxLength: 3 },
            ],
          }),
        );
      }
      const saved = saveJourneySettings(
        ctx.guildId,
        {
          dailyResetMinute: Number(ctx.option('resetminute')),
          weeklyResetDay: Number(ctx.option('weeklyday')),
          utcOffsetMinutes: Number(ctx.option('utcoffset')),
          retryAttempts: Number(ctx.option('retryattempts')),
          retryMinutes: Number(ctx.option('retryminutes')),
        },
        { actorId: ctx.userId },
      );
      return ctx.panel('journey-admin', {
        view: 'seasons',
        notice: `Saved journey settings: daily reset minute **${saved.dailyResetMinute}** UTC, weekly reset day **${saved.weeklyResetDay}**, offset **${saved.utcOffsetMinutes}** min, retry **${saved.retryAttempts}** tries every **${saved.retryMinutes}** min.`,
      });
    }

    if (action === 'togglesettings') {
      await acknowledge(ctx);
      const settings = getJourneySettings(ctx.guildId);
      const saved = saveJourneySettings(ctx.guildId, { enabled: !settings.enabled }, { actorId: ctx.userId });
      return ctx.panel('journey-admin', {
        view: 'seasons',
        notice: `Astro Journey is now **${saved.enabled ? 'enabled' : 'disabled'}**.`,
      });
    }

    /* ── Mission builder ────────────────────────────────────────────────── */
    if (action === 'newmission') {
      const seasonId = rest[0];
      if (!seasonId || seasonId === 'none') throw new ValidationError('Create a season first.');
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('journey', 'newmission', seasonId),
            title: 'New Mission Card',
            fields: [
              { id: 'title', label: 'Mission title', required: true, maxLength: 80 },
              { type: 'select', id: 'category', label: 'Card category', options: categoryOptions('event'), value: 'event' },
              { type: 'select', id: 'missiontype', label: 'Mission type', options: missionTypesForSelect(), value: 'event_complete' },
              { id: 'target', label: 'Required verified completions', value: '1', maxLength: 7 },
              { id: 'points', label: 'Journey points reward', value: '100', maxLength: 7 },
            ],
          }),
        );
      }
      const missionType = String(ctx.option('missiontype') ?? 'event_complete');
      const def = JOURNEY_MISSION_TYPES[missionType];
      const created = createJourneyMission({
        guildId: ctx.guildId,
        seasonId,
        actorId: ctx.userId,
        title: ctx.option('title'),
        category: String(ctx.option('category') ?? 'event'),
        missionType,
        eventType: def?.eventType ?? null,
        target: Number(ctx.option('target')),
        points: Number(ctx.option('points')),
        rarity: 'bronze',
        schedule: 'season',
        cardArt: String(ctx.option('category') ?? 'event'),
      });
      return ctx.panel('journey-admin', {
        view: 'missions',
        season: seasonId,
        mission: created.id,
        notice: `Created mission **${created.title}**. Preview it, adjust the rules, then enable it when ready.`,
      });
    }

    if (action === 'editmission') {
      const seasonId = rest[0];
      const missionId = rest[1];
      const current = getJourneyMission(ctx.guildId, missionId);
      if (!current) throw new ValidationError('Choose a mission first.');
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('journey', 'editmission', seasonId, missionId),
            title: 'Edit Mission',
            fields: [
              { id: 'title', label: 'Mission title', required: true, value: current.title, maxLength: 80 },
              { id: 'description', label: 'Description', style: TextInputStyle.Paragraph, value: current.description ?? '', maxLength: 500 },
              { type: 'select', id: 'category', label: 'Card category', options: categoryOptions(current.category), value: current.category },
              { id: 'target', label: 'Required completions', value: String(current.target), maxLength: 7 },
              { id: 'points', label: 'Journey points', value: String(current.points), maxLength: 7 },
            ],
          }),
        );
      }
      const updated = updateJourneyMission({
        guildId: ctx.guildId,
        missionId,
        actorId: ctx.userId,
        patch: {
          title: ctx.option('title'),
          description: String(ctx.option('description') ?? '').trim() || null,
          category: String(ctx.option('category') ?? current.category),
          target: Number(ctx.option('target')),
          points: Number(ctx.option('points')),
        },
      });
      return ctx.panel('journey-admin', {
        view: 'missions',
        season: seasonId,
        mission: updated.id,
        notice: `Saved mission **${updated.title}**.`,
      });
    }

    if (action === 'newsequence') {
      const seasonId = rest[0];
      if (!seasonId || seasonId === 'none') throw new ValidationError('Create a season first.');
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('journey', 'newsequence', seasonId),
            title: 'New Sequence Mission',
            fields: [
              { id: 'title', label: 'Sequence title', required: true, maxLength: 80 },
              { type: 'select', id: 'category', label: 'Card category', options: categoryOptions('event'), value: 'event' },
              { id: 'points', label: 'Journey points reward', value: '250', maxLength: 7 },
              {
                id: 'sequence',
                label: 'Mission titles in order (comma separated)',
                required: true,
                style: TextInputStyle.Paragraph,
                maxLength: 1000,
              },
            ],
          }),
        );
      }
      const ids = resolveSequenceTitles(ctx.guildId, seasonId, ctx.option('sequence'));
      const category = String(ctx.option('category') ?? 'event');
      const created = createJourneyMission({
        guildId: ctx.guildId,
        seasonId,
        actorId: ctx.userId,
        title: ctx.option('title'),
        category,
        missionType: 'mission_sequence',
        target: ids.length,
        points: Number(ctx.option('points')),
        rarity: 'bronze',
        schedule: 'season',
        cardArt: category,
        sequence: ids,
      });
      return ctx.panel('journey-admin', {
        view: 'missions',
        season: seasonId,
        mission: created.id,
        notice: `Created sequence **${created.title}** with **${ids.length}** mission(s).`,
      });
    }

    if (action === 'editsequence') {
      const missionId = rest[1];
      const current = getJourneyMission(ctx.guildId, missionId);
      if (!current) throw new ValidationError('Choose a mission first.');
      if (current.missionType !== 'mission_sequence') throw new ValidationError('That mission is not a sequence.');
      const seasonId = rest[0] && rest[0] !== 'none' ? rest[0] : current.seasonId;
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('journey', 'editsequence', seasonId, missionId),
            title: 'Edit Sequence Mission',
            fields: [
              { id: 'title', label: 'Sequence title', required: true, value: current.title, maxLength: 80 },
              { type: 'select', id: 'category', label: 'Card category', options: categoryOptions(current.category), value: current.category },
              { id: 'points', label: 'Journey points reward', value: String(current.points), maxLength: 7 },
              {
                id: 'sequence',
                label: 'Mission titles in order (comma separated)',
                required: true,
                style: TextInputStyle.Paragraph,
                value: sequenceTitlesFromIds(ctx.guildId, current.seasonId, current.sequence),
                maxLength: 1000,
              },
            ],
          }),
        );
      }
      const ids = resolveSequenceTitles(ctx.guildId, current.seasonId, ctx.option('sequence'), missionId);
      const updated = updateJourneyMission({
        guildId: ctx.guildId,
        missionId,
        actorId: ctx.userId,
        patch: {
          title: ctx.option('title'),
          category: String(ctx.option('category') ?? current.category),
          points: Number(ctx.option('points')),
          sequence: ids,
          target: ids.length,
        },
      });
      return ctx.panel('journey-admin', {
        view: 'missions',
        season: seasonId,
        mission: updated.id,
        notice: `Saved sequence **${updated.title}** with **${ids.length}** mission(s).`,
      });
    }

    if (action === 'missionsettings') {
      const seasonId = rest[0];
      const missionId = rest[1];
      const current = getJourneyMission(ctx.guildId, missionId);
      if (!current) throw new ValidationError('Choose a mission first.');
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('journey', 'missionsettings', seasonId, missionId),
            title: 'Mission Card & Type',
            fields: [
              { type: 'select', id: 'eventtype', label: 'Verified event type', options: eventTypeOptions(current.eventType), value: current.eventType ?? 'event_join' },
              { type: 'select', id: 'rarity', label: 'Card rarity', options: rarityOptions(current.rarity), value: current.rarity },
              { type: 'select', id: 'schedule', label: 'Schedule', options: scheduleOptions(current.schedule), value: current.schedule },
              { type: 'select', id: 'cardart', label: 'Card artwork', options: categoryOptions(current.cardArt ?? current.category), value: current.cardArt ?? current.category },
              { id: 'requirement', label: 'Requirement text', value: current.requirementText ?? '', maxLength: 200 },
            ],
          }),
        );
      }
      const updated = updateJourneyMission({
        guildId: ctx.guildId,
        missionId,
        actorId: ctx.userId,
        patch: {
          eventType: String(ctx.option('eventtype') ?? current.eventType ?? 'event_join'),
          rarity: String(ctx.option('rarity') ?? current.rarity),
          schedule: String(ctx.option('schedule') ?? current.schedule),
          cardArt: String(ctx.option('cardart') ?? current.cardArt ?? current.category),
          requirementText: String(ctx.option('requirement') ?? '').trim() || null,
        },
      });
      return ctx.panel('journey-admin', {
        view: 'missions',
        season: seasonId,
        mission: updated.id,
        notice: `Updated card settings for **${updated.title}**.`,
      });
    }

    if (action === 'missionlimits') {
      const seasonId = rest[0];
      const missionId = rest[1];
      const current = getJourneyMission(ctx.guildId, missionId);
      if (!current) throw new ValidationError('Choose a mission first.');
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('journey', 'missionlimits', seasonId, missionId),
            title: 'Mission Dates & Servers',
            fields: [
              { id: 'from', label: 'Available from (YYYY-MM-DD, optional)', value: current.availableFrom ? new Date(current.availableFrom).toISOString().slice(0, 10) : '', maxLength: 40 },
              { id: 'to', label: 'Available until (YYYY-MM-DD, optional)', value: current.availableTo ? new Date(current.availableTo).toISOString().slice(0, 10) : '', maxLength: 40 },
              { id: 'expires', label: 'Expires at (YYYY-MM-DD, optional)', value: current.expiresAt ? new Date(current.expiresAt).toISOString().slice(0, 10) : '', maxLength: 40 },
              { id: 'servers', label: 'Server IDs (comma separated, blank = all)', value: current.serverScope.join(', '), maxLength: 400 },
              {
                type: 'select',
                id: 'teammode',
                label: 'Team mission?',
                options: [
                  { label: 'Individual mission', value: 'no' },
                  { label: 'Team mission', value: 'yes' },
                ],
                value: current.teamMode ? 'yes' : 'no',
              },
            ],
          }),
        );
      }
      const updated = updateJourneyMission({
        guildId: ctx.guildId,
        missionId,
        actorId: ctx.userId,
        patch: {
          availableFrom: parseDate(ctx.option('from'), 'Available from'),
          availableTo: parseDate(ctx.option('to'), 'Available until'),
          expiresAt: parseDate(ctx.option('expires'), 'Expiry date'),
          serverScope: parseScope(ctx.option('servers')),
          teamMode: String(ctx.option('teammode') ?? 'no') === 'yes',
        },
      });
      return ctx.panel('journey-admin', {
        view: 'missions',
        season: seasonId,
        mission: updated.id,
        notice: `Updated dates and servers for **${updated.title}**.`,
      });
    }

    if (action === 'duplicatemission') {
      await acknowledge(ctx);
      const seasonId = rest[0];
      const missionId = rest[1];
      if (!missionId || missionId === 'none') throw new ValidationError('Choose a mission first.');
      const copy = duplicateJourneyMission({ guildId: ctx.guildId, missionId, actorId: ctx.userId });
      return ctx.panel('journey-admin', {
        view: 'missions',
        season: seasonId,
        mission: copy.id,
        notice: `Duplicated as **${copy.title}** (disabled until you enable it).`,
      });
    }

    if (action === 'togglemission') {
      await acknowledge(ctx);
      const seasonId = rest[0];
      const missionId = rest[1];
      const current = getJourneyMission(ctx.guildId, missionId);
      if (!current) throw new ValidationError('Choose a mission first.');
      const updated = setJourneyMissionEnabled({ guildId: ctx.guildId, missionId, enabled: !current.enabled, actorId: ctx.userId });
      return ctx.panel('journey-admin', {
        view: 'missions',
        season: seasonId,
        mission: updated.id,
        notice: `**${updated.title}** is now **${updated.enabled ? 'enabled' : 'disabled'}**.`,
      });
    }

    if (action === 'deletemission') {
      const seasonId = rest[0];
      const missionId = rest[1];
      if (!missionId || missionId === 'none' || !getJourneyMission(ctx.guildId, missionId)) {
        throw new ValidationError('Choose a mission first.');
      }
      return ctx.panel('journey-admin', {
        view: 'missions',
        season: seasonId,
        mission: missionId,
        confirmDelete: missionId,
      });
    }

    if (action === 'deletemissionconfirm') {
      await acknowledge(ctx);
      const seasonId = rest[0];
      const missionId = rest[1];
      if (!missionId || missionId === 'none') throw new ValidationError('Choose a mission first.');
      const removed = deleteJourneyMission({ guildId: ctx.guildId, missionId, actorId: ctx.userId });
      return ctx.panel('journey-admin', {
        view: 'missions',
        season: seasonId,
        notice: `Deleted mission **${removed.title}**.`,
      });
    }

    /* ── Milestone rewards ──────────────────────────────────────────────── */
    if (action === 'newreward') {
      const seasonId = rest[0];
      if (!seasonId || seasonId === 'none') throw new ValidationError('Create a season first.');
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('journey', 'newreward', seasonId),
            title: 'Add Milestone Reward',
            fields: [
              { id: 'level', label: 'Unlocked at level', required: true, value: '1', maxLength: 3 },
              { id: 'name', label: 'Reward name', required: true, maxLength: 80 },
              { type: 'select', id: 'type', label: 'Reward type', options: rewardTypeOptions('cosmetic'), value: 'cosmetic' },
              { id: 'value', label: 'Value (role id, badge id or cosmetic key)', maxLength: 200 },
              { id: 'description', label: 'Description (optional)', maxLength: 300 },
            ],
          }),
        );
      }
      const created = addJourneyReward({
        guildId: ctx.guildId,
        seasonId,
        level: Number(ctx.option('level')),
        name: ctx.option('name'),
        rewardType: String(ctx.option('type') ?? 'cosmetic'),
        rewardValue: String(ctx.option('value') ?? '').trim() || null,
        description: String(ctx.option('description') ?? '').trim() || null,
        actorId: ctx.userId,
      });
      return ctx.panel('journey-admin', {
        view: 'rewards',
        season: seasonId,
        reward: created.id,
        notice: `Added **${created.name}** at level **${created.level}**.`,
      });
    }

    if (action === 'editreward') {
      const seasonId = rest[0];
      const rewardId = rest[1];
      const current = listJourneyRewards(ctx.guildId, seasonId).find((entry) => entry.id === rewardId);
      if (!current) throw new ValidationError('Choose a reward first.');
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('journey', 'editreward', seasonId, rewardId),
            title: 'Edit Milestone Reward',
            fields: [
              { id: 'level', label: 'Unlocked at level', required: true, value: String(current.level), maxLength: 3 },
              { id: 'name', label: 'Reward name', required: true, value: current.name, maxLength: 80 },
              { type: 'select', id: 'type', label: 'Reward type', options: rewardTypeOptions(current.rewardType), value: current.rewardType },
              { id: 'value', label: 'Value (role id, badge id or cosmetic key)', value: current.rewardValue ?? '', maxLength: 200 },
              { id: 'description', label: 'Description (optional)', value: current.description ?? '', maxLength: 300 },
            ],
          }),
        );
      }
      const updated = updateJourneyReward({
        guildId: ctx.guildId,
        rewardId,
        actorId: ctx.userId,
        patch: {
          level: Number(ctx.option('level')),
          name: ctx.option('name'),
          rewardType: String(ctx.option('type') ?? current.rewardType),
          rewardValue: String(ctx.option('value') ?? '').trim() || null,
          description: String(ctx.option('description') ?? '').trim() || null,
        },
      });
      return ctx.panel('journey-admin', {
        view: 'rewards',
        season: seasonId,
        reward: updated.id,
        notice: `Saved reward **${updated.name}** at level **${updated.level}**. Pending claims now use the new details.`,
      });
    }

    if (action === 'deletereward') {
      const seasonId = rest[0];
      const rewardId = rest[1];
      if (!rewardId || rewardId === 'none' || !listJourneyRewards(ctx.guildId, seasonId).some((entry) => entry.id === rewardId)) {
        throw new ValidationError('Choose a reward first.');
      }
      return ctx.panel('journey-admin', {
        view: 'rewards',
        season: seasonId,
        reward: rewardId,
        confirmDelete: rewardId,
      });
    }

    if (action === 'deleterewardconfirm') {
      await acknowledge(ctx);
      const seasonId = rest[0];
      const rewardId = rest[1];
      if (!rewardId || rewardId === 'none') throw new ValidationError('Choose a reward first.');
      const removed = deleteJourneyReward({ guildId: ctx.guildId, rewardId, actorId: ctx.userId });
      return ctx.panel('journey-admin', {
        view: 'rewards',
        season: seasonId,
        notice: `Deleted reward **${removed.name}**. Pending and failed claims stay on record and can still deliver. Delivered claims stay in player passports.`,
      });
    }

    if (action === 'retryclaims') {
      await acknowledge(ctx);
      const result = await deliverJourneyRewards({ guildId: ctx.guildId, client: ctx.client, force: true });
      return ctx.panel('journey-admin', {
        view: 'rewards',
        notice: `Retried **${result.attempted}** claim(s): **${result.delivered}** delivered, **${result.failed}** failed.`,
      });
    }

    /* ── Community milestones ───────────────────────────────────────────── */
    if (action === 'newcommunity') {
      const seasonId = rest[0];
      if (!seasonId || seasonId === 'none') throw new ValidationError('Create a season first.');
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('journey', 'newcommunity', seasonId),
            title: 'New Community Milestone',
            fields: [
              { id: 'title', label: 'Community objective title', required: true, maxLength: 80 },
              { type: 'select', id: 'objective', label: 'Verified objective event', options: eventTypeOptions('rally_join'), value: 'rally_join' },
              { id: 'target', label: 'Required total', required: true, value: '100', maxLength: 7 },
              { id: 'reward', label: 'Reward (type:name:value)', value: 'cosmetic:Community Patron', maxLength: 200 },
              { id: 'window', label: 'Start | expiry dates (optional)', maxLength: 80 },
            ],
          }),
        );
      }
      const windowText = String(ctx.option('window') ?? '').trim();
      let availableFrom = null;
      let expiresAt = null;
      if (windowText) {
        const parts = windowText.split(/[|,]/).map((entry) => entry.trim());
        availableFrom = parts[0] ? parseDate(parts[0], 'Start date') : null;
        expiresAt = parts[1] ? parseDate(parts[1], 'Expiry date') : null;
      }
      const reward = parseRewardText(ctx.option('reward'));
      const created = createJourneyCommunity({
        guildId: ctx.guildId,
        seasonId,
        title: ctx.option('title'),
        eventType: String(ctx.option('objective') ?? 'rally_join'),
        target: Number(ctx.option('target')),
        rewardType: reward.rewardType,
        rewardName: reward.rewardName,
        rewardValue: reward.rewardValue,
        serverScope: [],
        availableFrom,
        expiresAt,
        actorId: ctx.userId,
      });
      return ctx.panel('journey-admin', {
        view: 'community',
        season: seasonId,
        milestone: created.id,
        notice: `Created community milestone **${created.title}** for **${created.target}** verified ${created.eventType} event(s).`,
      });
    }

    if (action === 'editcommunity') {
      const seasonId = rest[0];
      const milestoneId = rest[1];
      const current = getJourneyCommunityMilestone(ctx.guildId, milestoneId);
      if (!current) throw new ValidationError('Choose a community milestone first.');
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('journey', 'editcommunity', seasonId, milestoneId),
            title: 'Edit Community Milestone',
            fields: [
              { id: 'title', label: 'Community objective title', required: true, value: current.title, maxLength: 80 },
              { type: 'select', id: 'objective', label: 'Verified objective event', options: eventTypeOptions(current.eventType), value: current.eventType },
              { id: 'target', label: 'Required total', required: true, value: String(current.target), maxLength: 7 },
              { id: 'reward', label: 'Reward (type:name:value)', value: `${current.rewardType}:${current.rewardName}${current.rewardValue ? `:${current.rewardValue}` : ''}`, maxLength: 200 },
              { id: 'description', label: 'Description (optional)', style: TextInputStyle.Paragraph, value: current.description ?? '', maxLength: 400 },
            ],
          }),
        );
      }
      const reward = parseRewardText(ctx.option('reward'), {
        rewardType: current.rewardType,
        rewardName: current.rewardName,
        rewardValue: current.rewardValue,
      });
      const updated = updateJourneyCommunity({
        guildId: ctx.guildId,
        milestoneId,
        actorId: ctx.userId,
        patch: {
          title: ctx.option('title'),
          eventType: String(ctx.option('objective') ?? current.eventType),
          target: Number(ctx.option('target')),
          description: String(ctx.option('description') ?? '').trim() || null,
          ...reward,
        },
      });
      return ctx.panel('journey-admin', {
        view: 'community',
        season: seasonId,
        milestone: updated.id,
        notice: `Updated community milestone **${updated.title}**.`,
      });
    }

    if (action === 'communitylimits') {
      const seasonId = rest[0];
      const milestoneId = rest[1];
      const current = getJourneyCommunityMilestone(ctx.guildId, milestoneId);
      if (!current) throw new ValidationError('Choose a community milestone first.');
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('journey', 'communitylimits', seasonId, milestoneId),
            title: 'Community Limits & Dates',
            fields: [
              { id: 'servers', label: 'Server IDs (comma separated, blank = all)', value: current.serverScope.join(', '), maxLength: 400 },
              { id: 'start', label: 'Start date (YYYY-MM-DD, optional)', value: current.availableFrom ? new Date(current.availableFrom).toISOString().slice(0, 10) : '', maxLength: 40 },
              { id: 'expiry', label: 'Expiry date (YYYY-MM-DD, optional)', value: current.expiresAt ? new Date(current.expiresAt).toISOString().slice(0, 10) : '', maxLength: 40 },
            ],
          }),
        );
      }
      const updated = updateJourneyCommunity({
        guildId: ctx.guildId,
        milestoneId,
        actorId: ctx.userId,
        patch: {
          serverScope: parseScope(ctx.option('servers')),
          availableFrom: parseDate(ctx.option('start'), 'Start date'),
          expiresAt: parseDate(ctx.option('expiry'), 'Expiry date'),
        },
      });
      return ctx.panel('journey-admin', {
        view: 'community',
        season: seasonId,
        milestone: updated.id,
        notice: `Updated limits and dates for **${updated.title}**.`,
      });
    }

    if (action === 'togglecommunity') {
      await acknowledge(ctx);
      const seasonId = rest[0];
      const milestoneId = rest[1];
      const current = getJourneyCommunityMilestone(ctx.guildId, milestoneId);
      if (!current) throw new ValidationError('Choose a community milestone first.');
      const updated = updateJourneyCommunity({
        guildId: ctx.guildId,
        milestoneId,
        actorId: ctx.userId,
        patch: { enabled: !current.enabled },
      });
      return ctx.panel('journey-admin', {
        view: 'community',
        season: seasonId,
        milestone: updated.id,
        notice: `**${updated.title}** is now **${updated.enabled ? 'enabled' : 'disabled'}**.`,
      });
    }

    if (action === 'deletecommunity') {
      const seasonId = rest[0];
      const milestoneId = rest[1];
      if (!milestoneId || milestoneId === 'none' || !getJourneyCommunityMilestone(ctx.guildId, milestoneId)) {
        throw new ValidationError('Choose a community milestone first.');
      }
      return ctx.panel('journey-admin', {
        view: 'community',
        season: seasonId,
        milestone: milestoneId,
        confirmDelete: milestoneId,
      });
    }

    if (action === 'deletecommunityconfirm') {
      await acknowledge(ctx);
      const seasonId = rest[0];
      const milestoneId = rest[1];
      if (!milestoneId || milestoneId === 'none') throw new ValidationError('Choose a community milestone first.');
      const removed = deleteJourneyCommunity({ guildId: ctx.guildId, milestoneId, actorId: ctx.userId });
      return ctx.panel('journey-admin', {
        view: 'community',
        season: seasonId,
        notice: `Deleted community milestone **${removed.title}**.`,
      });
    }

    if (action === 'canceldelete') {
      const view = ['missions', 'rewards', 'community'].includes(rest[0]) ? rest[0] : 'missions';
      const season = rest[1] && rest[1] !== 'none' ? rest[1] : null;
      const selected = rest[2] && rest[2] !== 'none' ? rest[2] : null;
      const params = { view, ...(season ? { season } : {}) };
      if (selected) {
        if (view === 'missions') params.mission = selected;
        else if (view === 'rewards') params.reward = selected;
        else params.milestone = selected;
      }
      return ctx.panel('journey-admin', params);
    }

    /* ── Audited progress correction ────────────────────────────────────── */
    if (action === 'correctmission') {
      const seasonId = rest[0];
      const missionId = rest[1];
      const userId = rest[2];
      if (!seasonId || seasonId === 'none' || !missionId || missionId === 'none' || !userId || userId === 'none') {
        throw new ValidationError('Choose a season, a mission and a player first.');
      }
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('journey', 'correctmission', seasonId, missionId, userId),
            title: 'Audited Progress Correction',
            fields: [
              { id: 'value', label: 'New progress value', required: true, value: '0', maxLength: 7 },
              { id: 'reason', label: 'Reason (stored in audit log)', required: true, style: TextInputStyle.Paragraph, maxLength: 300 },
            ],
          }),
        );
      }
      const result = adminAdjustMissionProgress({
        guildId: ctx.guildId,
        actorId: ctx.userId,
        userId,
        missionId,
        seasonId,
        value: Number(ctx.option('value')),
        reason: ctx.option('reason'),
      });
      return ctx.panel('journey-admin', {
        view: 'corrections',
        season: seasonId,
        mission: missionId,
        user: userId,
        notice: `Corrected progress from **${result.previous}** to **${result.value}/${result.target}**. The change is in the audit log.`,
      });
    }

    return null;
  },
};
