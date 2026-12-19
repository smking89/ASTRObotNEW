import { TextInputStyle } from 'discord.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { customId, modal } from '../ui/components.js';
import { formatCoins, gridRef } from '../utils/format.js';
import { positionForUser } from '../services/player-pose.js';
import {
  acceptContract,
  cancelContract,
  completeVisitContract,
  createContract,
  getContract,
} from '../services/contract-service.js';
import {
  addWarZone,
  captureWarZone,
  getWarZone,
  resetWarMapPoints,
} from '../services/war-map-service.js';
import { claimPassportMission, passportMission } from '../services/passport-service.js';
import {
  approveEventRequest,
  denyEventRequest,
  getEventQueueSettings,
  requestEvent,
  saveEventQueueSettings,
} from '../services/event-queue-service.js';
import {
  getDirectorConfig,
  saveDirectorConfig,
  tickAdaptiveDirector,
} from '../services/adaptive-director-service.js';
import {
  CUSTOM_EVENT_DEFS,
  CUSTOM_EVENT_TYPES,
  customEventProblems,
  getCustomEventConfig,
} from '../services/custom-event-service.js';
import {
  buildLiveMapPayload,
  listChannelLiveMaps,
  isLiveMapMissingError,
  liveMapCapacityIssue,
  registerLiveMap,
  removeLiveMap,
} from '../services/live-map-service.js';
import {
  MAP_DESCRIPTION_PRESETS,
  MONUMENT_IDS,
  createMapPlan,
  deleteMapPlan,
  getMapPlan,
  getMonumentCategory,
  listMapPlans,
  updateMapPlan,
} from '../services/map-maker-service.js';
import { RUST_WORLD_SIZES, formatWorldSize, getGuildMapInfo } from '../services/map-info-service.js';

function isAdmin(ctx) {
  return Boolean(ctx.grants?.has?.('admin') || ctx.grants?.has?.('restricted'));
}

function requireAdmin(ctx) {
  if (!isAdmin(ctx)) throw new ValidationError('Only staff can use this community control.');
}

async function acknowledge(ctx) {
  if (typeof ctx.deferUpdate === 'function') await ctx.deferUpdate().catch(() => null);
}

function liveConnection(ctx) {
  return runtime.rconManager?.connectionFor?.(ctx.guildId) ?? null;
}

function eventSelectOptions(guildId) {
  return CUSTOM_EVENT_TYPES.filter((type) => !CUSTOM_EVENT_DEFS[type]?.booth).map((type) => {
    const def = CUSTOM_EVENT_DEFS[type];
    const config = getCustomEventConfig(guildId, type);
    const ready = config.enabled && customEventProblems(type, config).length === 0;
    return {
      label: def.label,
      value: type,
      description: !config.enabled ? 'Turned off' : ready ? 'Ready' : 'Needs setup',
    };
  });
}

/** Community panel actions for all seven community features. */
export default {
  id: 'community',
  access: 'player',
  async execute(ctx) {
    const args = ctx.args ?? [];
    const [action, arg] = args;
    const keep = { section: arg || 'contracts' };

    if (action === 'section') {
      const section = String(ctx.values?.[0] ?? 'contracts');
      return ctx.panel('community', { section });
    }

    if (action === 'refresh') {
      return ctx.panel('community', { section: ['contracts', 'warmap', 'passport', 'queue', 'director', 'recap', 'heatmap', 'mapmaker'].includes(arg) ? arg : 'contracts' });
    }

    /* ── Contracts ──────────────────────────────────────────────────────── */
    if (action === 'contractpick') {
      return ctx.panel('community', { section: 'contracts', contract: ctx.values?.[0] });
    }

    if (action === 'bounty') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('community', 'bounty'),
            title: 'New Bounty Contract',
            fields: [
              { id: 'title', label: 'Title', required: true, maxLength: 80 },
              { id: 'target', label: 'Target gamertag', required: true, maxLength: 60 },
              { id: 'reward', label: 'Reward in coins', required: true, maxLength: 12 },
              { id: 'ttl', label: 'Time limit in minutes', value: '120', maxLength: 4 },
              { id: 'note', label: 'Note (optional)', style: TextInputStyle.Paragraph, maxLength: 300 },
            ],
          }),
        );
      }
      const contract = createContract({
        guildId: ctx.guildId,
        creatorId: ctx.userId,
        kind: 'bounty',
        title: String(ctx.option('title') ?? '').trim(),
        targetName: String(ctx.option('target') ?? '').trim(),
        reward: Number(ctx.option('reward')),
        ttlMinutes: Number(ctx.option('ttl')) || 120,
        description: String(ctx.option('note') ?? '').trim() || null,
      });
      return ctx.panel('community', {
        section: 'contracts',
        contract: contract.id,
        notice: `Bounty **${contract.title}** opened with **${formatCoins(contract.reward)}** in escrow.`,
      });
    }

    if (action === 'visit') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('community', 'visit'),
            title: 'New Visit Job',
            fields: [
              { id: 'title', label: 'Title', required: true, maxLength: 80 },
              { id: 'reward', label: 'Reward in coins', required: true, maxLength: 12 },
              { id: 'radius', label: 'Reach radius in metres', value: '12', maxLength: 4 },
              { id: 'ttl', label: 'Time limit in minutes', value: '120', maxLength: 4 },
              { id: 'note', label: 'Note (optional)', style: TextInputStyle.Paragraph, maxLength: 300 },
            ],
          }),
        );
      }
      const connection = liveConnection(ctx);
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection });
      const position = pose.position;
      const contract = createContract({
        guildId: ctx.guildId,
        creatorId: ctx.userId,
        kind: 'visit',
        title: String(ctx.option('title') ?? '').trim(),
        reward: Number(ctx.option('reward')),
        radius: Number(ctx.option('radius')) || 12,
        ttlMinutes: Number(ctx.option('ttl')) || 120,
        description: String(ctx.option('note') ?? '').trim() || null,
        x: position.x,
        y: position.y,
        z: position.z,
      });
      return ctx.panel('community', {
        section: 'contracts',
        contract: contract.id,
        notice: `Visit job **${contract.title}** saved at grid **${gridRef(position.x, position.z)}** with **${formatCoins(contract.reward)}** in escrow.`,
      });
    }

    if (action === 'acceptcontract') {
      await acknowledge(ctx);
      const contract = acceptContract({ guildId: ctx.guildId, contractId: arg, userId: ctx.userId });
      return ctx.panel('community', {
        section: 'contracts',
        contract: contract.id,
        notice: `Accepted **${contract.title}**. ${contract.kind === 'bounty' ? 'Eliminate the target to claim the reward.' : 'Reach the visit point and press Verify Visit.'}`,
      });
    }

    if (action === 'verifyvisit') {
      await acknowledge(ctx);
      const contract = getContract(ctx.guildId, arg);
      if (!contract) throw new ValidationError('That contract does not exist.');
      if (contract.kind !== 'visit') throw new ValidationError('That contract is not a visit job.');
      if (contract.status !== 'accepted' || String(contract.hunter_id) !== String(ctx.userId)) {
        throw new ValidationError('Accept that visit contract before you verify it.');
      }
      const connection = liveConnection(ctx);
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection });
      const position = pose.position;
      const distance = Math.hypot(
        Number(position.x) - Number(contract.target_x),
        Number(position.y) - Number(contract.target_y),
        Number(position.z) - Number(contract.target_z),
      );
      if (distance > Number(contract.radius)) {
        throw new ValidationError(
          `You are **${Math.round(distance)} m** from the visit point. Get within **${Math.round(contract.radius)} m** and verify again.`,
        );
      }
      const done = completeVisitContract({ guildId: ctx.guildId, contractId: contract.id, userId: ctx.userId, distance });
      return ctx.panel('community', {
        section: 'contracts',
        contract: contract.id,
        notice: `Visit verified (${Math.round(distance)} m away). **${formatCoins(done.paid)}** paid.`,
      });
    }

    if (action === 'cancelcontract') {
      await acknowledge(ctx);
      const cancelled = cancelContract({ guildId: ctx.guildId, contractId: arg, actorId: ctx.userId, isAdmin: isAdmin(ctx) });
      return ctx.panel('community', {
        section: 'contracts',
        contract: cancelled.id,
        notice: `Contract **${cancelled.title}** cancelled and **${formatCoins(cancelled.refunded)}** returned to the creator.`,
      });
    }

    /* ── Faction War Map ────────────────────────────────────────────────── */
    if (action === 'zonepick') {
      return ctx.panel('community', { section: 'warmap', zone: ctx.values?.[0] });
    }

    if (action === 'capturezone') {
      await acknowledge(ctx);
      const zoneId = arg && arg !== 'none' ? arg : null;
      if (!zoneId) throw new ValidationError('Add or choose a war zone first.');
      const zone = getWarZone(ctx.guildId, zoneId);
      if (!zone) throw new ValidationError('That war zone does not exist.');
      const connection = liveConnection(ctx);
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection });
      const position = pose.position;
      const captured = captureWarZone({ guildId: ctx.guildId, zoneId, userId: ctx.userId, position });
      return ctx.panel('community', {
        section: 'warmap',
        zone: zone.id,
        notice: captured.captured
          ? `**${captured.team.name}** captured **${captured.name}** at grid **${captured.grid}**.`
          : `**${captured.name}** is already held by **${captured.team.name}**; hold time refreshed.`,
      });
    }

    if (action === 'addzone') {
      requireAdmin(ctx);
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('community', 'addzone'),
            title: 'Add War Zone Here',
            fields: [
              { id: 'name', label: 'Zone name', required: true, maxLength: 60 },
              { id: 'radius', label: 'Radius in metres', value: '30', maxLength: 4 },
            ],
          }),
        );
      }
      const connection = liveConnection(ctx);
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection });
      const position = pose.position;
      const zone = addWarZone({
        guildId: ctx.guildId,
        name: String(ctx.option('name') ?? '').trim(),
        radius: Number(ctx.option('radius')) || 30,
        x: position.x,
        y: position.y,
        z: position.z,
        createdBy: ctx.userId,
      });
      return ctx.panel('community', {
        section: 'warmap',
        zone: zone.id,
        notice: `War zone **${zone.name}** added at grid **${zone.grid}** (radius ${Math.round(zone.radius)} m).`,
      });
    }

    if (action === 'resetwar') {
      requireAdmin(ctx);
      await acknowledge(ctx);
      const changed = resetWarMapPoints({ guildId: ctx.guildId });
      return ctx.panel('community', { section: 'warmap', notice: `Reset points on **${changed}** war zone(s).` });
    }

    if (action === 'postlive') {
      requireAdmin(ctx);
      await acknowledge(ctx);
      const mode = arg === 'warmap' ? 'warmap' : 'heatmap';
      const channel = ctx.channel ?? (await ctx.client?.channels?.fetch?.(ctx.channelId).catch(() => null));
      if (!channel?.send) throw new ValidationError('I cannot post a map in this channel.');
      const channelId = String(channel.id ?? ctx.channelId ?? '');
      if (!channelId) throw new ValidationError('I cannot find this channel.');
      const payload = buildLiveMapPayload(ctx.guildId, { mode });
      const existing = listChannelLiveMaps(channelId)[0] ?? null;
      let message = null;
      let reused = false;
      if (existing) {
        let oldMessage = null;
        if (typeof channel.messages?.fetch === 'function') {
          try {
            oldMessage = await channel.messages.fetch(existing.message_id);
          } catch (error) {
            if (!isLiveMapMissingError(error)) {
              throw new ValidationError('I could not load the existing live map message. Try again later.');
            }
            oldMessage = null;
          }
        }
        if (oldMessage?.edit) {
          try {
            await oldMessage.edit(payload);
            message = oldMessage;
            reused = true;
          } catch (error) {
            if (!isLiveMapMissingError(error)) {
              throw new ValidationError('I could not update the existing live map message. Try again later.');
            }
            message = null;
          }
        }
        if (!reused) {
          removeLiveMap(existing.message_id);
          await oldMessage?.delete?.().catch(() => null);
        }
      }
      if (!message) {
        const issue = liveMapCapacityIssue({ guildId: ctx.guildId, channelId });
        if (issue) throw new ValidationError(issue);
        message = await channel.send(payload);
      }
      try {
        registerLiveMap({
          guildId: ctx.guildId,
          channelId: message.channelId ?? channelId,
          messageId: message.id,
          mode,
          createdBy: ctx.userId,
        });
      } catch (error) {
        if (!reused) await message.delete?.().catch(() => null);
        throw error;
      }
      return ctx.panel('community', {
        section: mode,
        notice: reused
          ? `Live map updated in <#${channelId}>. It updates by itself every 10 seconds.`
          : `Live map posted in <#${channelId}>. It updates by itself every 10 seconds.`,
      });
    }

    if (action === 'stoplive') {
      requireAdmin(ctx);
      await acknowledge(ctx);
      const message = ctx.interaction?.message;
      const messageId = message?.id ?? arg;
      const removed = removeLiveMap(messageId);
      if (removed && typeof message?.edit === 'function') {
        await message.edit({ components: [] }).catch(() => null);
      }
      return ctx.followUp({
        content: removed ? 'Live map stopped.' : 'This map is not on the live list.',
        ephemeral: true,
      });
    }

    /* ── Event Passport ─────────────────────────────────────────────────── */
    if (action === 'passportclaim') {
      await acknowledge(ctx);
      const missionKey = String(ctx.values?.[0] ?? '');
      if (!missionKey || missionKey === 'none') return ctx.panel('community', { section: 'passport' });
      const mission = passportMission(missionKey);
      const result = claimPassportMission({ guildId: ctx.guildId, userId: ctx.userId, mission: missionKey });
      return ctx.panel('community', {
        section: 'passport',
        notice: `Claimed **${mission?.label ?? missionKey}** and received **${formatCoins(result.paid)}**.`,
      });
    }

    /* ── Player Event Queue ─────────────────────────────────────────────── */
    if (action === 'requestevent') {
      if (!ctx.isModal) {
        const options = eventSelectOptions(ctx.guildId);
        return ctx.modal(
          modal({
            id: customId('community', 'requestevent'),
            title: 'Request an Event',
            fields: [
              { type: 'select', id: 'event', label: 'Event', options, placeholder: 'Choose an event' },
              { id: 'note', label: 'Note for staff (optional)', style: TextInputStyle.Paragraph, maxLength: 200 },
            ],
          }),
        );
      }
      const request = requestEvent({
        guildId: ctx.guildId,
        requesterId: ctx.userId,
        eventType: String(ctx.option('event') ?? ''),
        note: String(ctx.option('note') ?? '').trim() || null,
      });
      return ctx.panel('community', {
        section: 'queue',
        notice: `Request for **${CUSTOM_EVENT_DEFS[request.event_type]?.label ?? request.event_type}** sent to staff with **${formatCoins(request.cost)}** in escrow.`,
      });
    }

    if (action === 'requestpick') {
      return ctx.panel('community', { section: 'queue', request: ctx.values?.[0] });
    }

    if (action === 'queuesettings') {
      requireAdmin(ctx);
      if (!ctx.isModal) {
        const current = getEventQueueSettings(ctx.guildId);
        return ctx.modal(
          modal({
            id: customId('community', 'queuesettings'),
            title: 'Event Request Settings',
            fields: [
              {
                type: 'select',
                id: 'enabled',
                label: 'Allow player event requests',
                options: [
                  { label: 'Yes', value: 'yes' },
                  { label: 'No', value: 'no' },
                ],
                value: current.enabled ? 'yes' : 'no',
              },
              { id: 'cost', label: 'Coin cost', value: String(current.cost), maxLength: 12 },
              { id: 'cooldown', label: 'Cooldown minutes per player', value: String(current.cooldownMinutes), maxLength: 4 },
              { id: 'ttl', label: 'Request lasts in minutes', value: String(current.ttlMinutes), maxLength: 4 },
            ],
          }),
        );
      }
      const saved = saveEventQueueSettings(ctx.guildId, {
        enabled: String(ctx.option('enabled') ?? 'yes') === 'yes',
        cost: Number(ctx.option('cost')),
        cooldownMinutes: Number(ctx.option('cooldown')),
        ttlMinutes: Number(ctx.option('ttl')),
      });
      return ctx.panel('community', {
        section: 'queue',
        notice: `Event requests ${saved.enabled ? 'on' : 'off'} · cost **${formatCoins(saved.cost)}** · cooldown **${saved.cooldownMinutes} min** · lasts **${saved.ttlMinutes} min**.`,
      });
    }

    if (action === 'queueapprove') {
      requireAdmin(ctx);
      await acknowledge(ctx);
      const result = await approveEventRequest({
        guildId: ctx.guildId,
        requestId: arg,
        actorId: ctx.userId,
        client: ctx.client,
        rconManager: runtime.rconManager,
        connection: liveConnection(ctx),
      });
      const type = result.request.event_type;
      const label = CUSTOM_EVENT_DEFS[type]?.label ?? type;
      const notice = result.result?.lobby
        ? `Approved **${label}**. Lobby is open.`
        : `Approved **${label}** and started the event.`;
      return ctx.panel('community', { section: 'queue', notice });
    }

    if (action === 'queuedeny') {
      requireAdmin(ctx);
      await acknowledge(ctx);
      const result = denyEventRequest({ guildId: ctx.guildId, requestId: arg, actorId: ctx.userId });
      return ctx.panel('community', {
        section: 'queue',
        notice: `Denied the request and refunded **${formatCoins(result.refunded)}** to the requester.`,
      });
    }

    /* ── Adaptive Event Director ────────────────────────────────────────── */
    if (action === 'directortoggle') {
      requireAdmin(ctx);
      await acknowledge(ctx);
      const current = getDirectorConfig(ctx.guildId);
      const saved = saveDirectorConfig(ctx.guildId, { enabled: !current.enabled });
      return ctx.panel('community', {
        section: 'director',
        notice: `Adaptive Event Director is now **${saved.enabled ? 'on' : 'off'}**.`,
      });
    }

    if (action === 'directorsettings') {
      requireAdmin(ctx);
      const current = getDirectorConfig(ctx.guildId);
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('community', 'directorsettings'),
            title: 'Adaptive Director Settings',
            fields: [
              {
                type: 'select',
                id: 'enabled',
                label: 'Director enabled',
                options: [
                  { label: 'Yes', value: 'yes' },
                  { label: 'No', value: 'no' },
                ],
                value: current.enabled ? 'yes' : 'no',
              },
              { id: 'cooldown', label: 'Cooldown minutes', value: String(current.cooldownMinutes), maxLength: 4 },
              { id: 'min_players', label: 'Minimum online players', value: String(current.minPlayers), maxLength: 3 },
            ],
          }),
        );
      }
      const saved = saveDirectorConfig(ctx.guildId, {
        enabled: String(ctx.option('enabled') ?? 'yes') === 'yes',
        cooldownMinutes: Number(ctx.option('cooldown')),
        minPlayers: Number(ctx.option('min_players')),
      });
      return ctx.panel('community', {
        section: 'director',
        notice: `Director ${saved.enabled ? 'on' : 'off'} · cooldown **${saved.cooldownMinutes} min** · min players **${saved.minPlayers}**.`,
      });
    }

    if (action === 'directorrun') {
      requireAdmin(ctx);
      await acknowledge(ctx);
      const result = await tickAdaptiveDirector({
        client: ctx.client,
        rconManager: runtime.rconManager,
        forceGuildId: ctx.guildId,
      });
      const started = result.started?.[0];
      if (!started) {
        return ctx.panel('community', {
          section: 'director',
          notice: 'The director could not start an event now. Check active events, ready setups and minimum players.',
        });
      }
      const label = CUSTOM_EVENT_DEFS[started.type]?.label ?? started.type;
      return ctx.panel('community', {
        section: 'director',
        notice: `Director started **${label}**. ${started.reason}`,
      });
    }

    /* ── Map Maker ──────────────────────────────────────────────────────── */
    if (action === 'mapplan') {
      return ctx.panel('community', { section: 'mapmaker', plan: ctx.values?.[0] });
    }

    if (action === 'mapbuild') {
      requireAdmin(ctx);
      const source = arg && arg !== 'new' ? getMapPlan(ctx.guildId, arg) : null;
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('community', 'mapbuild', source?.id ?? 'new'),
            title: 'Build a Rust Map',
            fields: [
              {
                id: 'description',
                label: 'Describe your map',
                style: TextInputStyle.Paragraph,
                required: true,
                maxLength: 400,
                placeholder: 'Big snowy island with lots of rivers and mountains',
                value: source?.description ?? '',
              },
              {
                type: 'select',
                id: 'worldsize',
                label: 'World size',
                options: RUST_WORLD_SIZES.map((size) => ({
                  label: `${formatWorldSize(size)} world (${size} m)`,
                  value: String(size),
                })),
                value: String(source?.worldSize ?? 4000),
              },
              {
                id: 'seed',
                label: 'Seed (optional whole number)',
                required: false,
                maxLength: 12,
                placeholder: 'Blank = random seed',
                value: source?.seed ?? '',
              },
              {
                type: 'select',
                id: 'host',
                label: 'Server host',
                options: [
                  { label: 'G-Portal', value: 'gportal' },
                  { label: 'Nitrado', value: 'nitrado' },
                ],
                value: source?.host ?? 'gportal',
              },
            ],
          }),
        );
      }
      const fields = {
        description: String(ctx.option('description') ?? '').trim(),
        worldSize: Number(ctx.option('worldsize')),
        seed: String(ctx.option('seed') ?? '').trim(),
        host: String(ctx.option('host') ?? 'gportal'),
      };
      const plan = source
        ? updateMapPlan(ctx.guildId, source.id, fields)
        : createMapPlan({ guildId: ctx.guildId, ...fields, monuments: source?.monuments, createdBy: ctx.userId });
      return ctx.panel('community', {
        section: 'mapmaker',
        plan: plan.id,
        notice: `${source ? 'Updated' : 'Built'} a **${formatWorldSize(plan.worldSize)}** map plan with seed **${plan.seed}**. Preview and boot commands are ready.`,
      });
    }

    if (action === 'mappreset') {
      requireAdmin(ctx);
      const preset = MAP_DESCRIPTION_PRESETS.find((entry) => entry.id === String(ctx.values?.[0] ?? ''));
      if (!preset) throw new ValidationError('Pick a map description preset.');
      const plans = listMapPlans(ctx.guildId);
      const base = plans[0] ?? null;
      const info = base ? null : getGuildMapInfo(ctx.guildId);
      const plan = createMapPlan({
        guildId: ctx.guildId,
        description: preset.description,
        worldSize: base?.worldSize ?? info?.worldSize ?? 4000,
        seed: base?.seed ?? info?.seed ?? null,
        host: base?.host ?? 'gportal',
        monuments: base?.monuments,
        createdBy: ctx.userId,
      });
      return ctx.panel('community', {
        section: 'mapmaker',
        plan: plan.id,
        notice: `Preset **${preset.label}** built with seed **${plan.seed}**.`,
      });
    }

    if (action === 'mapsize') {
      requireAdmin(ctx);
      const plan = getMapPlan(ctx.guildId, arg);
      if (!plan) throw new ValidationError('Choose a map plan first.');
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('community', 'mapsize', plan.id),
            title: 'Seed & World Size',
            fields: [
              {
                type: 'select',
                id: 'worldsize',
                label: 'World size',
                options: RUST_WORLD_SIZES.map((size) => ({
                  label: `${formatWorldSize(size)} world (${size} m)`,
                  value: String(size),
                })),
                value: String(plan.worldSize),
              },
              {
                id: 'seed',
                label: 'Seed (whole number)',
                required: false,
                maxLength: 12,
                placeholder: 'Blank = new random seed',
                value: plan.seed ?? '',
              },
              {
                type: 'select',
                id: 'host',
                label: 'Server host',
                options: [
                  { label: 'G-Portal', value: 'gportal' },
                  { label: 'Nitrado', value: 'nitrado' },
                ],
                value: plan.host,
              },
            ],
          }),
        );
      }
      const updated = updateMapPlan(ctx.guildId, plan.id, {
        worldSize: Number(ctx.option('worldsize')),
        seed: String(ctx.option('seed') ?? '').trim(),
        host: String(ctx.option('host') ?? plan.host),
      });
      return ctx.panel('community', {
        section: 'mapmaker',
        plan: updated.id,
        notice: `Plan now uses **${formatWorldSize(updated.worldSize)}** and seed **${updated.seed}**.`,
      });
    }

    if (action === 'mapuse') {
      requireAdmin(ctx);
      const plan = getMapPlan(ctx.guildId, arg);
      if (!plan) throw new ValidationError('Choose a map plan first.');
      const info = getGuildMapInfo(ctx.guildId);
      const patch = { worldSize: info.worldSize };
      if (info.seed) patch.seed = info.seed;
      const updated = updateMapPlan(ctx.guildId, plan.id, patch);
      return ctx.panel('community', {
        section: 'mapmaker',
        plan: updated.id,
        notice: `Synced ${info.seed ? `seed **${info.seed}** and ` : ''}**${formatWorldSize(updated.worldSize)}** world size from ${info.source}. RCON cannot list monuments, so choose them in the Monuments menu.`,
      });
    }

    if (action === 'mapdelete') {
      requireAdmin(ctx);
      const plan = getMapPlan(ctx.guildId, arg);
      if (!plan) throw new ValidationError('That map plan does not exist.');
      return ctx.panel('community', { section: 'mapmaker', plan: plan.id, confirmDelete: plan.id });
    }

    if (action === 'mapdeleteconfirm') {
      requireAdmin(ctx);
      const plan = getMapPlan(ctx.guildId, arg);
      if (!plan) throw new ValidationError('That map plan does not exist.');
      deleteMapPlan(ctx.guildId, plan.id);
      return ctx.panel('community', { section: 'mapmaker', notice: `Deleted map plan **${plan.name}**.` });
    }

    if (action === 'mapdeletecancel') {
      requireAdmin(ctx);
      return ctx.panel('community', { section: 'mapmaker', ...(arg && arg !== 'none' ? { plan: arg } : {}) });
    }

    if (action === 'mapmon') {
      requireAdmin(ctx);
      const plan = getMapPlan(ctx.guildId, arg);
      if (!plan) throw new ValidationError('Choose a map plan first.');
      return ctx.panel('community', { section: 'mapmaker', plan: plan.id, cat: 'major' });
    }

    if (action === 'mapmonback') {
      return ctx.panel('community', { section: 'mapmaker', plan: arg });
    }

    if (action === 'mapmoncat') {
      requireAdmin(ctx);
      return ctx.panel('community', { section: 'mapmaker', plan: arg, cat: String(ctx.values?.[0] ?? 'major') });
    }

    if (action === 'mapmonsave') {
      requireAdmin(ctx);
      const plan = getMapPlan(ctx.guildId, args[1]);
      const category = getMonumentCategory(args[2]);
      if (!plan || !category) throw new ValidationError('That map plan or monument category does not exist.');
      const categoryIds = new Set(category.items.map((item) => item.id));
      const chosen = (ctx.values ?? []).map(String).filter((id) => categoryIds.has(id));
      const others = plan.monuments.filter((id) => !categoryIds.has(id));
      const updated = updateMapPlan(ctx.guildId, plan.id, { monuments: [...others, ...chosen] });
      return ctx.panel('community', {
        section: 'mapmaker',
        plan: updated.id,
        cat: category.id,
        notice: `${chosen.length}/${category.items.length} **${category.label}** monuments selected.`,
      });
    }

    if (action === 'mapmonall' || action === 'mapmonclear') {
      requireAdmin(ctx);
      const plan = getMapPlan(ctx.guildId, args[1]);
      const category = getMonumentCategory(args[2]);
      if (!plan || !category) throw new ValidationError('That map plan or monument category does not exist.');
      const categoryIds = new Set(category.items.map((item) => item.id));
      const others = plan.monuments.filter((id) => !categoryIds.has(id));
      const next =
        action === 'mapmonall' ? [...others, ...category.items.map((item) => item.id)] : others;
      const updated = updateMapPlan(ctx.guildId, plan.id, { monuments: next });
      return ctx.panel('community', {
        section: 'mapmaker',
        plan: updated.id,
        cat: category.id,
        notice: action === 'mapmonall'
          ? `Selected all **${category.items.length}** ${category.label} monuments.`
          : `Cleared **${category.label}** monuments.`,
      });
    }

    if (action === 'mapmonallall') {
      requireAdmin(ctx);
      const plan = getMapPlan(ctx.guildId, arg);
      if (!plan) throw new ValidationError('That map plan does not exist.');
      const updated = updateMapPlan(ctx.guildId, plan.id, { monuments: [...MONUMENT_IDS] });
      return ctx.panel('community', {
        section: 'mapmaker',
        plan: updated.id,
        cat: 'major',
        notice: `Selected all **${MONUMENT_IDS.length}** monuments.`,
      });
    }

    return ctx.panel('community', { section: keep.section });
  },
};
