import { TextInputStyle } from 'discord.js';
import { ValidationError } from '../core/errors.js';
import { customId, modal } from '../ui/components.js';
import {
  getNodeZone,
  setNodeZoneNodeTypes,
  updateNodeZone,
} from '../services/node-spawner-service.js';

const SIZES = ['SMALL', 'MEDIUM', 'LARGE'];
const nextSize = (size) => SIZES[(SIZES.indexOf(size) + 1) % SIZES.length];

/** /config Node Spawners panel: toggle, size, interval and node type controls. */
export default {
  id: 'nodezones',
  access: 'restricted',
  async execute(ctx) {
    const [action, arg] = ctx.args;
    const zone = arg ? getNodeZone(ctx.guildId, arg) : null;

    if (action === 'select-zone') {
      return ctx.panel('node-spawners', { zoneId: ctx.values?.[0] });
    }

    if (!zone) throw new ValidationError('That node zone no longer exists.');

    if (action === 'refresh') {
      return ctx.panel('node-spawners', { zoneId: zone.id });
    }

    if (action === 'toggle') {
      const updated = updateNodeZone(ctx.guildId, zone.id, { enabled: !zone.enabled });
      return ctx.panel('node-spawners', {
        zoneId: updated.id,
        notice: `**${updated.name}** is now ${updated.enabled ? 'on' : 'off'}.`,
      });
    }

    if (action === 'cyclesize') {
      const updated = updateNodeZone(ctx.guildId, zone.id, { size: nextSize(zone.size) });
      return ctx.panel('node-spawners', {
        zoneId: updated.id,
        notice: `**${updated.name}** size is now **${updated.size}**.`,
      });
    }

    if (action === 'types') {
      const updated = setNodeZoneNodeTypes(ctx.guildId, zone.id, ctx.values ?? []);
      return ctx.panel('node-spawners', {
        zoneId: updated.id,
        notice: `**${updated.name}** node types saved: ${updated.allowedNodeTypes.join(', ')}.`,
      });
    }

    if (action === 'interval') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('nodezones', 'interval', zone.id),
            title: `Interval for ${zone.name}`,
            fields: [
              {
                id: 'minutes',
                label: 'Minutes between spawns (1-10080)',
                value: String(zone.intervalMinutes),
                style: TextInputStyle.Short,
                required: true,
                maxLength: 5,
              },
            ],
          }),
        );
      }
      const minutes = Number.parseInt(String(ctx.option('minutes') ?? '').trim(), 10);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10080) {
        throw new ValidationError('Interval must be a whole number from 1 to 10080 minutes.');
      }
      const updated = updateNodeZone(ctx.guildId, zone.id, { intervalMinutes: minutes });
      return ctx.panel('node-spawners', {
        zoneId: updated.id,
        notice: `**${updated.name}** now spawns every **${updated.intervalMinutes} min**. Next spawn timer reset.`,
      });
    }

    throw new ValidationError('That node spawner action is not known.');
  },
};
