import { MessageFlags, TextInputStyle } from 'discord.js';
import { findSpawnEntity } from '../config/entities.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { saveSpawnPoint, spawnEntityAtStaff } from '../services/spawn-points.js';
import { buildEmbed } from '../ui/embeds.js';
import { customId, modal } from '../ui/components.js';

const clampAmount = (value) => Math.max(1, Math.min(10, Number(value) || 1));

/** /spawn picker buttons and the repeat modal. */
export default {
  id: 'spawn',
  access: 'restricted',
  async execute(ctx) {
    const [action, category = 'npc', amountArg = '1', entityArg = 'none'] = ctx.args;
    const amount = clampAmount(amountArg);

    if (action === 'category') return ctx.panel('spawn', { category: ctx.values?.[0] ?? category, amount });
    if (action === 'entity') {
      return ctx.panel('spawn', { category, entity: ctx.values?.[0] ?? null, amount });
    }
    if (action === 'amount') return ctx.panel('spawn', { category, entity: entityArg, amount: clampAmount(ctx.values?.[0]) });
    if (action === 'refresh') {
      return ctx.panel('spawn', { category, amount, entity: entityArg === 'none' ? null : entityArg });
    }

    const entity = findSpawnEntity(entityArg);
    if (!entity) throw new ValidationError('Pick an entity on the panel first.');

    if (action === 'repeat' && !ctx.isModal) {
      return ctx.modal(
        modal({
          id: customId('spawn', 'repeat', category, String(amount), entity.shortname),
          title: 'Repeat this spawn',
          fields: [
            { id: 'name', label: 'Save the point as', placeholder: 'boat_run', required: true, maxLength: 20 },
            { id: 'every', label: 'Minutes between runs (1-1440)', placeholder: '30', required: true, maxLength: 4 },
          ],
        }),
      );
    }

    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    const result = await spawnEntityAtStaff({
      guildId: ctx.guildId,
      userId: ctx.userId,
      connection,
      shortname: entity.shortname,
      amount,
    });

    if (action === 'go') {
      return ctx.panel('spawn', {
        category,
        entity: entity.shortname,
        amount,
        notice:
          result.spawned > 0
            ? `Spawned **${result.spawned} × ${entity.name}** at (${result.pose.position.x}, ${result.pose.position.y}, ${result.pose.position.z}).`
            : `The server refused **${entity.name}**: ${String(result.lastReply || 'no reply').slice(0, 150)}`,
      });
    }

    if (action === 'repeat') {
      // A refused spawn must not become a saved point that fails forever.
      if (result.spawned === 0) {
        throw new ValidationError(`The server refused ${entity.name}. The spawn point was not saved. ${result.lastReply.slice(0, 200)}`);
      }
      const saved = await saveSpawnPoint({
        guildId: ctx.guildId,
        name: ctx.option('name'),
        shortname: entity.shortname,
        amount,
        minutes: ctx.option('every'),
        x: result.pose.position.x,
        y: result.pose.position.y,
        z: result.pose.position.z,
      });
      return ctx.reply({
        embeds: [
          buildEmbed({
            title: `Repeating ${entity.name}`,
            description: `**${saved.amount} × ${saved.entityName}** every **${saved.everyMinutes} min** as **${saved.name}**. Stop it with \`/spawn name:${saved.name} remove:True\`.`,
            color: COLORS.success,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    return ctx.panel('spawn', { category, entity: entity.shortname, amount });
  },
};
