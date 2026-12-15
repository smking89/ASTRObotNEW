import { ButtonStyle, MessageFlags, TextInputStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { customId, stringSelect } from '../ui/components.js';
import { buildEmbed } from '../ui/embeds.js';
import { icon } from '../ui/icons.js';
import {
  NODE_TYPES,
  consumePendingNodeOneOff,
  getNodeZone,
  setNodeZoneNodeTypes,
  spawnNodeOneOff,
  spawnNodeZone,
} from '../services/node-spawner-service.js';

export function nodeTypeSelect(custom, selected = [], placeholder = 'Pick 1 to 3 node types') {
  const chosen = new Set(selected);
  return stringSelect({
    id: custom,
    placeholder,
    min: 1,
    max: 3,
    options: NODE_TYPES.map((entry) => ({
      label: entry.label,
      value: entry.value,
      description: `Valid Rust Console entity: ${entry.value}`,
      emoji: icon('item'),
      default: chosen.has(entry.value),
    })),
  });
}

function notice(ctx, message, color = COLORS.success) {
  const flags = ctx.deferred || ctx.replied ? undefined : MessageFlags.Ephemeral;
  return ctx.reply({
    embeds: [buildEmbed({ description: message, color })],
    flags,
  });
}

/** Multi-select node menus for /zone add and /spawn, plus one-off spawn execution. */
export default {
  id: 'nodezone',
  access: 'restricted',
  async execute(ctx) {
    const [action, arg] = ctx.args;
    const connection = runtime.rconManager?.connectionFor?.(ctx.guildId) ?? null;

    if (action === 'pick') {
      const zone = getNodeZone(ctx.guildId, arg);
      if (!zone) return notice(ctx, 'That node zone no longer exists.', COLORS.warning);
      const types = setNodeZoneNodeTypes(ctx.guildId, zone.id, ctx.values ?? []);
      return ctx.update({
        embeds: [
          buildEmbed({
            title: 'Node zone ready',
            color: COLORS.success,
            description: `**${types.name}** · ${types.shape} / ${types.size} · every ${types.intervalMinutes} min\nNode types: ${types.allowedNodeTypes.join(', ')}\nAnchor: (${Math.round(types.anchor.x)}, ${Math.round(types.anchor.y)}, ${Math.round(types.anchor.z)})\nNext spawn: <t:${Math.floor(Number(types.next_spawn_at) / 1000)}:R>`,
            footer: 'Scheduler checks every 60 seconds · nodezone',
          }),
        ],
        components: [],
      });
    }

    if (action === 'oneshot') {
      const pending = consumePendingNodeOneOff(arg);
      if (!pending || String(pending.guildId) !== String(ctx.guildId)) {
        return notice(ctx, 'That one-off node spawn expired. Run `/spawn` again.', COLORS.warning);
      }
      if (!connection?.connected) return notice(ctx, 'The Rust server is not connected right now.', COLORS.warning);
      await ctx.deferUpdate();
      const result = await spawnNodeOneOff({
        guildId: ctx.guildId,
        shape: pending.shape,
        size: pending.size,
        anchor: pending.anchor,
        allowedNodeTypes: ctx.values ?? [],
        connection,
      });
      return ctx.edit({
        embeds: [
          buildEmbed({
            title: 'One-off node spawn complete',
            color: result.spawned === result.total ? COLORS.success : COLORS.warning,
            description: `Shape **${result.shape}** · size **${result.size}** · **${result.spawned}/${result.total}** node(s) spawned.\nAnchor: (${Math.round(pending.anchor.x)}, ${Math.round(pending.anchor.y)}, ${Math.round(pending.anchor.z)})${
              result.failures.length > 0 ? `\n${result.failures.length} command(s) failed; the first said: ${String(result.failures[0].reply).slice(0, 120)}` : ''
            }`,
            footer: 'Commands sent through the 200ms RCON queue',
          }),
        ],
        components: [],
      });
    }

    throw new ValidationError('That node spawner action is not known.');
  },
};
