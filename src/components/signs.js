import { TextInputStyle } from 'discord.js';
import { ValidationError } from '../core/errors.js';
import { createLogger } from '../core/logger.js';
import { runtime } from '../core/runtime.js';
import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import { customId, modal } from '../ui/components.js';
import { positionForUser } from '../services/player-pose.js';
import {
  SIGN_DIRECTIONS,
  SIGN_PIXELS,
  buildEntitySignPlan,
  cleanSignName,
  directionYaw,
  findEntitySign,
  protectSign,
  rebuildSignRow,
  removeSignEntities,
  restoreEntitySign,
  saveEntitySign,
  spawnEntitySign,
  takeEntitySign,
  updateEntitySign,
} from '../services/entity-signs.js';
import {
  buildSignCommands as buildNeonSignCommands,
  createNeonSign,
  deleteNeonSign,
  findSign as findNeonSign,
  rebuildNeonSign,
} from '../services/zones/neon-signs.js';
import { deleteProtectBox } from '../services/zones/protect-boxes.js';

const log = createLogger('signs-panel');

function parseToken(value) {
  const raw = String(value ?? '');
  if (raw.startsWith('entity-')) return { kind: 'entity', name: raw.slice(7) };
  if (raw.startsWith('neon-')) return { kind: 'neon', name: raw.slice(5) };
  const index = raw.indexOf(':');
  if (index < 0) return null;
  const kind = raw.slice(0, index);
  if (kind !== 'entity' && kind !== 'neon') return null;
  return { kind, name: raw.slice(index + 1) };
}

function directionOptions() {
  const options = [{ label: 'Use where I look', value: 'look', description: 'Face the same way as your player' }];
  for (const [key, angle] of Object.entries(SIGN_DIRECTIONS)) {
    options.push({ label: `${key} (${angle} degrees)`, value: key });
  }
  return options;
}

async function selectedEntry(ctx, id) {
  const parsed = parseToken(id);
  if (!parsed || id === 'none') throw new ValidationError('Pick a saved sign first.');
  if (parsed.kind === 'entity') {
    const row = await findEntitySign({ guildId: ctx.guildId, name: parsed.name });
    if (!row) return null;
    return { kind: 'entity', row, token: `entity:${row.name}`, dashToken: `entity-${row.name}` };
  }
  const row = await findNeonSign({ guildId: ctx.guildId, signName: parsed.name });
  if (!row) return null;
  return { kind: 'neon', row, token: `neon:${row.name}`, dashToken: `neon-${row.name}` };
}

async function deferUpdate(ctx) {
  try {
    await ctx.deferUpdate?.();
  } catch {
    // A late click can already have an expired interaction; the panel reply will report it.
  }
}

function alreadyGone(ctx, id) {
  const name = parseToken(id)?.name ?? 'That sign';
  return ctx.panel('signs', {
    notice: `**${name}** is already gone. The saved sign list is now up to date.`,
  });
}

function yawFor(ctx, pose) {
  const direction = String(ctx.option('direction') ?? 'look');
  return direction === 'look' ? pose.yaw ?? 0 : directionYaw(direction) ?? pose.yaw ?? 0;
}

/** Signs panel actions. Every target is picked by name, never by id. */
export default {
  id: 'signs',
  access: 'restricted',
  async execute(ctx) {
    const [action, id] = ctx.args;

    if (action === 'open') return ctx.panel('signs');

    if (action === 'select') {
      return ctx.panel('signs', { selected: ctx.values?.[0] ?? 'none' });
    }

    if (action === 'new-entity') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('signs', 'new-entity'),
            title: 'New entity sign',
            fields: [
              { id: 'name', label: 'Sign name', required: true, maxLength: 20, placeholder: 'welcome' },
              { id: 'text', label: 'Sign text (up to 12)', required: true, maxLength: 12, placeholder: 'WELCOME' },
              {
                type: 'select',
                id: 'pixel',
                label: 'Dot type',
                value: 'stone',
                options: Object.entries(SIGN_PIXELS).map(([value, entry]) => ({ label: entry.name, value })),
              },
              {
                type: 'select',
                id: 'spacing',
                label: 'Space between dots',
                value: '3',
                options: [1, 2, 3, 4, 5].map((value) => ({ label: `${value} m`, value: String(value) })),
              },
              {
                type: 'select',
                id: 'direction',
                label: 'Facing',
                value: 'look',
                options: directionOptions(),
              },
            ],
          }),
        );
      }

      const text = String(ctx.option('text') ?? '').trim();
      const pixel = SIGN_PIXELS[String(ctx.option('pixel') ?? 'stone')];
      if (!pixel) throw new ValidationError('Pick a dot type from the list.');
      const spacing = Number(ctx.option('spacing') ?? 3);
      const check = buildEntitySignPlan({ text, x: 0, y: 0, z: 0, spacing });
      const wantedName = ctx.option('name') ?? check.text;
      cleanSignName(wantedName, check.text);

      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection, withYaw: true });
      const yaw = yawFor(ctx, pose);
      const plan = buildEntitySignPlan({
        text,
        x: pose.position.x,
        y: pose.position.y,
        z: pose.position.z,
        yaw,
        spacing,
      });

      const result = await spawnEntitySign({ guildId: ctx.guildId, connection, shortname: pixel.shortname, plan });
      log.info(`Panel sign "${plan.text}" from ${pixel.shortname}: ${result.spawned}/${plan.pixels.length} dots, ${result.failed} failed.`);
      if (result.spawned === 0) {
        throw new ValidationError(
          `The server refused the sign${result.firstError ? `: ${String(result.firstError).slice(0, 200)}` : '. Nothing was saved.'}`,
        );
      }

      let saved = null;
      if (result.ids.length > 0) {
        try {
          saved = await saveEntitySign({
            guildId: ctx.guildId,
            name: wantedName,
            text: plan.text,
            shortname: pixel.shortname,
            spacing: plan.spacing,
            x: pose.position.x,
            y: pose.position.y,
            z: pose.position.z,
            yaw,
            ids: result.ids,
            pixels: plan.pixels,
            flip: false,
            rotate: 0,
            ownerDiscordId: ctx.userId,
          });
        } catch (error) {
          const cleanup = await removeSignEntities({ connection, ids: result.ids }).catch((cleanupError) => ({
            removed: 0,
            remaining: result.ids,
            failures: [cleanupError.message],
          }));
          if (cleanup.remaining.length > 0) {
            error.message = `${error.message} ${cleanup.remaining.length} dot(s) could not be removed.`;
          }
          throw error;
        }
      }

      let protectNote = null;
      if (saved) {
        try {
          const protect = await protectSign({ guildId: ctx.guildId, connection, row: saved });
          saved = (await updateEntitySign({ guildId: ctx.guildId, name: saved.name, patch: { protect } })) ?? saved;
          protectNote = `Box zone \`${protect.name}\` (${protect.size.x}×${protect.size.y}×${protect.size.z} m) keeps players out.`;
        } catch (error) {
          protectNote = `The Box zone failed: ${error.message.slice(0, 160)}. The sign is still there.`;
        }
      }

      if (!saved) {
        return ctx.panel('signs', { notice: `${result.spawned} dot(s) were built, but the server did not confirm the entities, so the sign was not saved.` });
      }
      return ctx.panel('signs', {
        selected: `entity-${saved.name}`,
        notice: [
          `Built **${saved.name}** · ${result.spawned} × ${pixel.name} · dots ${plan.spacing} m apart.`,
          result.failed ? `${result.failed} dot(s) failed, so the sign has gaps.` : null,
          protectNote,
        ]
          .filter(Boolean)
          .join('\n'),
      });
    }

    if (action === 'new-neon') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('signs', 'new-neon'),
            title: 'New neon sign',
            fields: [
              { id: 'name', label: 'Sign name', required: true, maxLength: 20, placeholder: 'neon' },
              { id: 'text', label: 'Top line (up to 12)', required: true, maxLength: 12, placeholder: 'ASTRO' },
              { id: 'text2', label: 'Bottom line (optional)', required: false, maxLength: 12, placeholder: 'BOT' },
              {
                id: 'colors',
                label: 'Colours (2 to 5, comma separated)',
                required: true,
                maxLength: 150,
                placeholder: 'cyan, magenta',
                style: TextInputStyle.Paragraph,
              },
              {
                type: 'select',
                id: 'direction',
                label: 'Facing',
                value: 'look',
                options: directionOptions(),
              },
            ],
          }),
        );
      }

      const text = String(ctx.option('text') ?? '').trim();
      const text2 = String(ctx.option('text2') ?? '').trim() || null;
      const colors = String(ctx.option('colors') ?? '').trim();
      const signName = cleanSignName(ctx.option('name') ?? text, text);
      buildNeonSignCommands({ signName, text, text2, anchor: { x: 0, y: 0, z: 0 }, yaw: 0, colors });
      const duplicate = await findNeonSign({ guildId: ctx.guildId, signName });
      if (duplicate) throw new ValidationError(`A sign named **${duplicate.name}** already exists on this server. Remove it first.`);

      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection, withYaw: true });
      const entry = await createNeonSign({
        guildId: ctx.guildId,
        connection,
        signName,
        text,
        text2,
        anchor: pose.position,
        yaw: yawFor(ctx, pose),
        colors,
        ownerDiscordId: ctx.userId,
        isAdmin: true,
      });
      const minutes = Math.max(1, Math.ceil((entry.zoneNames.length * 4) / 6 / 60));
      return ctx.panel('signs', {
        selected: `neon-${entry.name}`,
        notice: `Built neon sign **${entry.name}** · ${entry.zoneNames.length} dot zones · ${entry.colors.join(' ')}. Placing the dots took about ${minutes} minute(s).`,
      });
    }

    if (action === 'rebuild') {
      const entry = await selectedEntry(ctx, id);
      if (!entry) return alreadyGone(ctx, id);
      await deferUpdate(ctx);
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      if (entry.kind === 'neon') {
        const result = await rebuildNeonSign({ guildId: ctx.guildId, connection, row: entry.row });
        return ctx.panel('signs', {
          selected: entry.token,
          notice: [
            `Neon sign **${entry.row.name}** rebuilt · ${result.dots} dot zone(s) back in the world.`,
            result.failures.length ? `${result.failures.length} command(s) failed: \`${String(result.failures[0]).slice(0, 160)}\`` : null,
          ]
            .filter(Boolean)
            .join('\n'),
        });
      }
      const result = await rebuildSignRow({ connection, row: entry.row });
      return ctx.panel('signs', {
        selected: entry.token,
        notice: [
          `Sign **${entry.row.name}** rebuilt · ${result.spawned} of ${(entry.row.pixels ?? []).length} dots back in the world.`,
          result.protectError ? `The Box zone did not come back: ${String(result.protectError).slice(0, 160)}` : null,
          result.failed ? `${result.failed} dot(s) failed.` : null,
        ]
          .filter(Boolean)
          .join('\n'),
      });
    }

    if (action === 'remove') {
      const entry = await selectedEntry(ctx, id);
      if (!entry) return alreadyGone(ctx, id);
      return ctx.panel('signs', { selected: entry.dashToken, confirm: entry.dashToken });
    }

    if (action === 'remove-confirm') {
      const entry = await selectedEntry(ctx, id);
      if (!entry) return alreadyGone(ctx, id);
      await deferUpdate(ctx);
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected. The sign stays saved and can be removed later.');

      if (entry.kind === 'neon') {
        const removed = await deleteNeonSign({
          guildId: ctx.guildId,
          connection,
          signName: entry.row.name,
          isAdmin: true,
        });
        return ctx.panel('signs', {
          notice: `Removed neon sign **${removed.name}** · ${removed.zoneNames?.length ?? 0} dot zone(s) deleted.`,
        });
      }

      const row = await takeEntitySign({ guildId: ctx.guildId, name: entry.row.name });
      const result = await removeSignEntities({ connection, ids: row.ids, missingIsRemoved: true });
      let zoneNote = null;
      if (row.protect?.name) {
        try {
          await deleteProtectBox({ guildId: ctx.guildId, connection, name: row.protect.name });
          zoneNote = `Box zone \`${row.protect.name}\` removed.`;
        } catch (error) {
          zoneNote = `The Box zone stayed: ${String(error.message).slice(0, 160)}.`;
        }
      }
      if (result.remaining.length > 0) {
        await restoreEntitySign({ ...row, ids: result.remaining });
        return ctx.panel('signs', {
          selected: `entity-${row.name}`,
          notice: [
            `Sign **${row.name}** is partly removed · ${result.removed} of ${row.ids.length} dots removed.`,
            `${result.remaining.length} dot(s) stay. Press **Remove** again.`,
            zoneNote,
          ]
            .filter(Boolean)
            .join('\n'),
        });
      }
      return ctx.panel('signs', {
        notice: [`Removed **${row.name}** · ${result.removed} dot(s) removed.`, zoneNote].filter(Boolean).join('\n'),
      });
    }

    if (action === 'cancel') {
      return ctx.panel('signs', { selected: id && id !== 'none' ? id : undefined });
    }

    if (action === 'toggle-players') {
      const settings = getGuildSettings(ctx.guildId);
      const on = !Boolean(settings.entitySigns?.allowPlayers);
      patchGuildSetting(ctx.guildId, 'entitySigns.allowPlayers', on, { actorId: ctx.userId });
      return ctx.panel('signs', {
        selected: id && id !== 'none' ? id : undefined,
        notice: on ? 'Player signs are on. Players can use `/sign` at their own position.' : 'Player signs are off. Only staff can build signs.',
      });
    }

    return ctx.panel('signs', { selected: id && id !== 'none' ? id : undefined });
  },
};
