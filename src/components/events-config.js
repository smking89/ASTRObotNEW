import { TextInputStyle } from 'discord.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { parseIntStrict } from '../utils/parse.js';
import {
  clearEventPoint,
  eventDef,
  getCustomEventConfig,
  saveCustomEventConfig,
  saveEventPoint,
} from '../services/custom-event-service.js';
import { positionForUser } from '../services/player-pose.js';
import { customId, modal } from '../ui/components.js';

async function acknowledge(ctx) {
  if (typeof ctx.deferUpdate === 'function') await ctx.deferUpdate().catch(() => null);
}

/** Admin configuration buttons for one custom event. */
export default {
  id: 'events-config',
  access: 'admin',
  async execute(ctx) {
    const [action, typeArg, pointArg] = ctx.args ?? [];
    const def = eventDef(typeArg);
    if (!def || def.booth) throw new ValidationError('Choose a custom event to configure.');

    if (action === 'toggle') {
      const current = getCustomEventConfig(ctx.guildId, def.id);
      saveCustomEventConfig(ctx.guildId, def.id, { enabled: !current.enabled });
      return ctx.panel('events-config', {
        event: def.id,
        notice: `**${def.label}** is now ${current.enabled ? 'off' : 'on'}.`,
      });
    }

    if (action === 'rules') {
      const config = getCustomEventConfig(ctx.guildId, def.id);
      if (!ctx.isModal) {
        const fields = [
          { id: 'prize', label: 'Coin prize (0 = none)', value: String(config.prize), required: true, maxLength: 12 },
          { id: 'duration', label: 'Event length in minutes (1-720)', value: String(config.durationMinutes), required: true, maxLength: 4 },
          { id: 'radius', label: 'Finish reach radius in metres', value: String(config.radius), required: true, maxLength: 3 },
        ];
        if (def.id === 'node_pyramid') {
          fields.push({
            id: 'layers',
            label: 'Pyramid layers (1-5)',
            value: String(config.options?.layers ?? 3),
            required: false,
            maxLength: 2,
          });
          fields.push({
            id: 'spacing',
            label: 'Node spacing in metres (1-12)',
            value: String(config.options?.spacing ?? 4),
            required: false,
            maxLength: 2,
          });
        }
        return ctx.modal(
          modal({
            id: customId('events-config', 'rules', def.id),
            title: `${def.label} rules`,
            fields: fields.map((field) => ({ ...field, style: TextInputStyle.Short })),
          }),
        );
      }

      const prize = parseIntStrict(ctx.option('prize') ?? '0', { min: 0, max: 100_000_000, label: 'prize' });
      const durationMinutes = parseIntStrict(ctx.option('duration') ?? String(config.durationMinutes), {
        min: 1,
        max: 720,
        label: 'event length',
      });
      const radius = parseIntStrict(ctx.option('radius') ?? String(config.radius), { min: 1, max: 100, label: 'reach radius' });
      const patch = { prize, durationMinutes, radius };
      if (def.id === 'node_pyramid') {
        const rawLayers = String(ctx.option('layers') ?? '').trim();
        const rawSpacing = String(ctx.option('spacing') ?? '').trim();
        patch.options = {
          ...config.options,
          layers: rawLayers ? parseIntStrict(rawLayers, { min: 1, max: 5, label: 'layers' }) : config.options?.layers ?? 3,
          spacing: rawSpacing ? parseIntStrict(rawSpacing, { min: 1, max: 12, label: 'spacing' }) : config.options?.spacing ?? 4,
        };
      }
      saveCustomEventConfig(ctx.guildId, def.id, patch);
      return ctx.panel('events-config', {
        event: def.id,
        notice: `Saved: prize **${prize}**, length **${durationMinutes} min**, reach radius **${radius} m**.`,
      });
    }

    if (action === 'channel') {
      const channelId = String(ctx.values?.[0] ?? '').trim() || null;
      saveCustomEventConfig(ctx.guildId, def.id, { channelId });
      return ctx.panel('events-config', {
        event: def.id,
        notice: channelId ? `Announcements go to <#${channelId}>.` : 'Announcement channel cleared.',
      });
    }

    if (action === 'channelclear') {
      saveCustomEventConfig(ctx.guildId, def.id, { channelId: null });
      return ctx.panel('events-config', { event: def.id, notice: 'Announcement channel set to the server events default.' });
    }

    if (action === 'pos') {
      const point = def.points.find((entry) => entry.key === pointArg);
      if (!point) throw new ValidationError('That event point does not exist.');
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      await acknowledge(ctx);
      const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection });
      const { position } = pose;
      saveEventPoint({
        guildId: ctx.guildId,
        type: def.id,
        point: point.key,
        x: position.x,
        y: position.y,
        z: position.z,
      });
      return ctx.panel('events-config', {
        event: def.id,
        notice: `📍 ${point.label} saved for **${pose.gamertag}** at (${Math.round(position.x * 100) / 100}, ${Math.round(position.y * 100) / 100}, ${Math.round(position.z * 100) / 100}) from server.printpos.`,
      });
    }

    if (action === 'clearpos') {
      for (const point of def.points) clearEventPoint({ guildId: ctx.guildId, type: def.id, point: point.key });
      return ctx.panel('events-config', { event: def.id, notice: 'Event points cleared.' });
    }

    return ctx.panel('events-config', { event: def.id });
  },
};
