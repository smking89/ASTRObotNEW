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
    // Every custom id is (action, category, amount, entity, target).
    const [action, category = 'npc', amountArg = '1', entityArg = 'none', targetArg = 'me'] = ctx.args;
    const amount = clampAmount(amountArg);
    const target = targetArg && targetArg !== 'me' ? String(targetArg) : null;
    const entity = findSpawnEntity(entityArg);
    const keep = {
      category,
      amount,
      entity: entity?.shortname ?? null,
      target,
    };

    // The spawn reply carries its own buttons: one clears a refusal, the other
    // takes a good spawn back out of the world with `entid kill <id>`.
    if (action === 'dismiss') {
      await ctx.interaction?.deleteReply?.().catch(() => null);
      return null;
    }

    if (action === 'undo') {
      const ids = ctx.args.slice(1).join(',').split(',').map((value) => value.trim()).filter((value) => /^\d+$/.test(value));
      if (ids.length === 0) throw new ValidationError('That spawn is no longer available. Run `/spawn` again.');
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      let removed = 0;
      const failures = [];
      for (const id of ids) {
        try {
          const reply = String(await connection.request(`entid kill ${id}`, 6000) ?? '');
          if (/killed|removed|success/i.test(reply) || reply.trim() === '') removed += 1;
          else failures.push(reply.slice(0, 120));
        } catch (error) {
          failures.push(error.message);
        }
      }
      return ctx.update({
        embeds: [
          buildEmbed({
            title: removed > 0 ? `Removed ${removed} spawn${removed === 1 ? '' : 's'}` : 'The server did not remove it',
            description:
              failures.length > 0
                ? `Console: \`${failures[0]}\`${removed > 0 ? `\n${removed} of ${ids.length} removed.` : ''}`
                : 'The entity is gone from the world.',
            color: removed > 0 && failures.length === 0 ? COLORS.success : COLORS.warning,
          }),
        ],
        components: [],
      });
    }

    if (action === 'category') return ctx.panel('spawn', { ...keep, category: ctx.values?.[0] ?? category });
    if (action === 'entity') return ctx.panel('spawn', { ...keep, entity: ctx.values?.[0] ?? null });
    if (action === 'target') return ctx.panel('spawn', { ...keep, target: ctx.values?.[0] ?? null });
    if (action === 'amount') return ctx.panel('spawn', { ...keep, amount: clampAmount(ctx.values?.[0]) });
    if (action === 'refresh') return ctx.panel('spawn', keep);

    if (!entity) throw new ValidationError('Pick an entity on the panel first.');

    if (action === 'repeat' && !ctx.isModal) {
      return ctx.modal(
        modal({
          id: customId('spawn', 'repeat', category, String(amount), entity.shortname, targetArg),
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
      targetUserId: target,
      client: ctx.client,
      actorId: ctx.userId,
      actorName: ctx.member?.displayName ?? ctx.member?.nickname ?? ctx.user?.username ?? null,
      source: action === 'repeat' ? 'Spawn panel · repeating spawn' : 'Spawn panel',
    });

    const at = `(${result.pose.position.x}, ${result.pose.position.y}, ${result.pose.position.z})`;
    const who = result.pose.gamertag && target ? ` at **${result.pose.gamertag}**` : '';

    if (action === 'go') {
      return ctx.panel('spawn', {
        ...keep,
        notice:
          result.spawned > 0
            ? `Spawned **${result.spawned} × ${entity.name}**${who} ${at}.`
            : `The server refused **${entity.name}**${who}: ${String(result.lastReply || 'no reply').slice(0, 150)}`,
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
            description: `**${saved.amount} × ${saved.entityName}** every **${saved.everyMinutes} min** as **${saved.name}**${who} ${at}. Stop it with \`/spawn name:${saved.name} remove:True\`.`,
            color: COLORS.success,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    return ctx.panel('spawn', keep);
  },
};
