import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { positionForUser } from '../services/player-pose.js';
import {
  buildEntitySignPlan,
  buildSignEditPlan,
  cleanSignName,
  directionYaw,
  findEntitySign,
  listEntitySigns,
  protectSign,
  rebuildSignRow,
  swapSignDots,
  renderSignPreview,
  removeSignEntities,
  restoreEntitySign,
  saveEntitySign,
  SIGN_PIXELS,
  spawnEntitySign,
  takeEntitySign,
  updateEntitySign,
  MAX_PLAYER_SIGN_PIXELS,
  MAX_PLAYER_SIGNS,
  MAX_PLAYER_SPACING,
  MAX_SIGN_PIXELS,
} from '../services/entity-signs.js';
import {
  buildSignCommands as buildNeonSignCommands,
  createNeonSign,
  deleteNeonSign,
  findSign as findNeonSign,
  listSigns as listNeonSigns,
  rebuildNeonSign,
} from '../services/zones/neon-signs.js';
import { deleteProtectBox, listProtectBoxes } from '../services/zones/protect-boxes.js';
import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import { clearServerZones, listServerZones } from '../services/zones/zone-cleanup.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('sign');

export default {
  data: new SlashCommandBuilder()
    .setName('sign')
    .setDescription('Build a sign from game entities, or a neon sign from small zones with colors. Staff only.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option.setName('text').setDescription('Letters, numbers and basic punctuation (up to 12).').setRequired(false).setMaxLength(12),
    )
    .addStringOption((option) =>
      option
        .setName('pixel')
        .setDescription('What each dot is made from.')
        .setRequired(false)
        .addChoices(
          { name: 'Stone node', value: 'stone' },
          { name: 'Metal node', value: 'metal' },
          { name: 'Sulphur node', value: 'sulfur' },
          { name: 'Wood storage box', value: 'woodbox' },
          { name: 'Barrel', value: 'barrel' },
        ),
    )
    .addNumberOption((option) =>
      option
        .setName('spacing')
        .setDescription('Metres between dots (1-5, entity signs only). Default 3.')
        .setRequired(false)
        .setMinValue(1)
        .setMaxValue(5),
    )
    .addStringOption((option) =>
      option.setName('name').setDescription('Name for this sign, so you can remove it later (up to 20).').setRequired(false).setMaxLength(20),
    )
    .addBooleanOption((option) => option.setName('flip').setDescription('Turn the text around, for a sign that reads from the far side.').setRequired(false))
    .addStringOption((option) =>
      option
        .setName('rotate')
        .setDescription('Turn the whole sign. Default 0.')
        .setRequired(false)
        .addChoices(
          { name: '0°', value: '0' },
          { name: '90°', value: '90' },
          { name: '180°', value: '180' },
          { name: '270°', value: '270' },
        ),
    )
    .addStringOption((option) =>
      option
        .setName('colors')
        .setDescription('Neon sign, staff only: 2-5 colours, comma separated (red orange, sky blue or #FF5F1F).')
        .setRequired(false)
        .setMaxLength(150),
    )
    .addStringOption((option) =>
      option
        .setName('text2')
        .setDescription('Neon sign: a second line under the first (up to 12).')
        .setRequired(false)
        .setMaxLength(12),
    )
    .addBooleanOption((option) =>
      option.setName('protect').setDescription('Put one Box zone around the sign, so players cannot build there or break it. Default yes.').setRequired(false),
    )
    .addBooleanOption((option) => option.setName('preview').setDescription('Show the dots as text. Nothing is spawned.').setRequired(false))
    .addBooleanOption((option) =>
      option.setName('autobuild').setDescription('Turn the rebuild after a game-server start on or off for this server.').setRequired(false),
    )
    .addBooleanOption((option) => option.setName('edit').setDescription('Change the text of a saved sign. It stays in the same place.').setRequired(false))
    .addBooleanOption((option) => option.setName('rebuild').setDescription('Spawn a saved sign again, for example after a restart.').setRequired(false))
    .addBooleanOption((option) => option.setName('remove').setDescription('Remove a saved sign and its entities by name.').setRequired(false))
    .addStringOption((option) =>
      option
        .setName('direction')
        .setDescription('Which way the sign faces: a compass point, or use rotate for 90° steps.')
        .setRequired(false)
        .addChoices(
          { name: 'North', value: 'N' },
          { name: 'North-east', value: 'NE' },
          { name: 'East', value: 'E' },
          { name: 'South-east', value: 'SE' },
          { name: 'South', value: 'S' },
          { name: 'South-west', value: 'SW' },
          { name: 'West', value: 'W' },
          { name: 'North-west', value: 'NW' },
        ),
    )
    .addBooleanOption((option) =>
      option.setName('players').setDescription('Staff: let players make their own signs. On or off.').setRequired(false),
    )
    .addBooleanOption((option) => option.setName('list').setDescription('List saved signs.').setRequired(false))
    .addBooleanOption((option) =>
      option.setName('clear').setDescription('Staff: remove every saved sign, its dots and its Box zone.').setRequired(false),
    )
    .addBooleanOption((option) =>
      option.setName('panel').setDescription('Staff: open the Signs panel to manage saved signs by name.').setRequired(false),
    ),
  access: 'player',
  cooldownMs: 10_000,
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });

    const staff = Boolean(ctx.grants?.has?.('restricted') || ctx.grants?.has?.('admin'));
    const signSettings = getGuildSettings(ctx.guildId).entitySigns ?? {};

    // Staff get the Signs panel from a bare /sign or panel:true. Players keep
    // the normal build flow and never see the staff list of saved signs.
    const optionNames = [
      'text', 'pixel', 'spacing', 'name', 'flip', 'rotate', 'colors', 'text2', 'protect',
      'preview', 'autobuild', 'edit', 'rebuild', 'remove', 'direction', 'players', 'list', 'clear', 'panel',
    ];
    const bare = optionNames.every((name) => ctx.option(name) == null);
    if (ctx.option('panel') || (bare && staff)) {
      if (!staff) throw new ValidationError('The Signs panel is for staff only. Use `/sign text:...` to build your own sign.');
      await ctx.panel('signs');
      return;
    }

    // Staff keep the switch: players only get signs when they turn it on.
    if (ctx.option('players') != null) {
      if (!staff) throw new ValidationError('Only staff can change who may make signs.');
      const on = Boolean(ctx.option('players'));
      patchGuildSetting(ctx.guildId, 'entitySigns.allowPlayers', on, { actorId: ctx.userId });
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: `Player signs: ${on ? 'on' : 'off'}`,
            description: on
              ? 'Players can now use `/sign text:…` at their own position. Staff keep the remove, rebuild and protect options.'
              : 'Only staff can make signs again. Saved signs stay in the world.',
            color: on ? COLORS.success : COLORS.neutral,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (ctx.option('autobuild') != null) {
      if (!staff) throw new ValidationError('Only staff can change sign auto rebuild.');
      const on = Boolean(ctx.option('autobuild'));
      patchGuildSetting(ctx.guildId, 'entitySigns.autoRebuild', on, { actorId: ctx.userId });
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: `Sign auto rebuild: ${on ? 'on' : 'off'}`,
            description: on
              ? 'A game-server start puts every saved sign back up. Old dots are removed first.'
              : 'Saved signs stay down after a game-server start. `/sign rebuild:true name:…` still works.',
            color: on ? COLORS.success : COLORS.neutral,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (ctx.option('preview')) {
      const text = ctx.option('text');
      if (!text) throw new ValidationError('Give the sign text to preview, for example `/sign preview:true text:WELCOME`.');
      const preview = renderSignPreview({ text, spacing: ctx.option('spacing') ?? 3 });
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: `Sign preview: ${preview.text}`,
            description: [
              `\`\`\`\n${preview.grid}\n\`\`\``,
              `${preview.dots} dots · ${preview.spacing} m apart · about ${Math.round(preview.columns * preview.spacing)} × ${Math.round(preview.rows * preview.spacing)} m`,
              'Nothing was spawned. Run the same command without `preview:true` to build it.',
            ].join('\n'),
            color: COLORS.brand,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (ctx.option('list')) {
      const [allRows, neonRows] = await Promise.all([
        listEntitySigns({ guildId: ctx.guildId }),
        listNeonSigns({ guildId: ctx.guildId }),
      ]);
      // Players see their own signs here, so they can find the name to remove.
      const rows = staff
        ? allRows
        : allRows.filter((row) => String(row.ownerDiscordId ?? '') === String(ctx.userId));
      const visibleNeon = staff ? neonRows : [];
      const lines = [
        ...rows.map(
          (row) =>
            `**${row.name}** · "${row.text}" · ${row.ids.length} dots · (${Math.round(row.x)}, ${Math.round(row.y)}, ${Math.round(row.z)})` +
            (row.protect ? ' · protected' : ' · no Box zone'),
        ),
        ...visibleNeon.map(
          (row) =>
            `**${row.name}** · neon "${row.text}${row.text2 ? ` / ${row.text2}` : ''}" · ${row.zoneNames?.length ?? 0} zones · ${(row.colors ?? []).join(' ')}`,
        ),
      ];
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: `Saved signs (${lines.length})`,
            description: lines.join('\n') || 'No saved signs. Build one with `/sign text:WELCOME name:welcome`.',
            color: COLORS.brand,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const action = ['edit', 'rebuild', 'clear', 'remove'].some((name) => Boolean(ctx.option(name)));
    const text = ctx.option('text');

    // Permission and input checks run before the connection check, so offline
    // replies still name the real problem.
    if (ctx.option('edit') && !staff) throw new ValidationError('Only staff can edit saved signs.');
    if (ctx.option('rebuild') && !staff) throw new ValidationError('Only staff can rebuild saved signs.');
    if (ctx.option('clear') && !staff) throw new ValidationError('Only staff can clear every sign.');
    if (!staff && !ctx.option('remove') && ctx.option('colors')) {
      throw new ValidationError('Only staff can make neon signs. Leave `colors` empty for a small sign.');
    }
    if (ctx.option('colors') && ctx.option('spacing') != null) {
      throw new ValidationError('Neon signs have a fixed dot spacing. Leave `spacing` empty, or build an entity sign without `colors`.');
    }
    if (!action && !text) {
      throw new ValidationError('Give the sign text, or use `remove:true` with a name.');
    }

    // Player signs are small and short, so one bad sign cannot flood the map.
    if (!staff && !ctx.option('remove')) {
      if (String(text ?? '').trim().length > 8) {
        throw new ValidationError('Player signs hold up to 8 letters. Ask staff for a longer sign.');
      }
      if (String(ctx.option('text2') ?? '').trim().length > 8) {
        throw new ValidationError('Player signs hold up to 8 letters per line. Ask staff for a longer sign.');
      }
      const wantedSpacing = Number(ctx.option('spacing'));
      if (Number.isFinite(wantedSpacing) && wantedSpacing > MAX_PLAYER_SPACING) {
        throw new ValidationError(`Player signs use spacing 1-${MAX_PLAYER_SPACING} m. Ask staff for a bigger sign.`);
      }
      if (ctx.option('protect') === true) {
        throw new ValidationError('Only staff can protect a sign with a Box zone.');
      }
      const mine = (await listEntitySigns({ guildId: ctx.guildId })).filter(
        (row) => String(row.ownerDiscordId ?? '') === String(ctx.userId),
      );
      if (mine.length >= MAX_PLAYER_SIGNS) {
        const names = mine.map((row) => `\`${row.name}\``).join(', ');
        throw new ValidationError(
          `You already have ${MAX_PLAYER_SIGNS} saved signs (${names}). Remove one with \`/sign remove:true name:<name>\` before you build another.`,
        );
      }
    }

    if (!staff && !signSettings.allowPlayers && !ctx.option('remove')) {
      throw new ValidationError('Only staff can make signs on this server.');
    }

    // Validate sign input before asking the server for a connection or position.
    if (!action && ctx.option('colors')) {
      const neonPlan = buildNeonSignCommands({
        signName: ctx.option('name') ?? text,
        text,
        text2: ctx.option('text2') ?? null,
        anchor: { x: 0, y: 0, z: 0 },
        yaw: 0,
        colors: ctx.option('colors'),
      });
      const duplicate = await findNeonSign({ guildId: ctx.guildId, signName: neonPlan.signName });
      if (duplicate) {
        throw new ValidationError(`A sign named **${duplicate.name}** already exists on this server. Delete it first.`);
      }
    }
    if (!action && !ctx.option('colors')) {
      if (!SIGN_PIXELS[String(ctx.option('pixel') ?? 'stone')]) {
        throw new ValidationError('Pick a dot type from the list.');
      }
      const plan = buildEntitySignPlan({
        text,
        x: 0,
        y: 0,
        z: 0,
        spacing: ctx.option('spacing') ?? 3,
        flip: Boolean(ctx.option('flip')),
        rotate: Number(ctx.option('rotate')) || 0,
        maxPixels: staff ? MAX_SIGN_PIXELS : MAX_PLAYER_SIGN_PIXELS,
      });
      cleanSignName(ctx.option('name') ?? plan.text, plan.text);
    }

    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;

    if (ctx.option('remove')) {
      const name = ctx.option('name');
      if (!name) throw new ValidationError('Give the sign name with `name:`. Use `/sign list:true` to see names.');

      // A neon sign is a set of zones, not entities, so it has its own delete.
      // The ownership check runs before the connection check, so an offline
      // server still shows the real reason.
      const neonRow = await findNeonSign({ guildId: ctx.guildId, signName: name });
      if (neonRow) {
        if (!staff && String(neonRow.ownerDiscordId ?? '') !== String(ctx.userId)) {
          throw new ValidationError('You can only delete your own sign.');
        }
        const removed = await deleteNeonSign({
          guildId: ctx.guildId,
          connection,
          signName: name,
          ownerDiscordId: ctx.userId,
          isAdmin: staff,
        });
        await ctx.reply({
          embeds: [
            buildEmbed({
              title: `Neon sign removed: ${removed.name}`,
              description: `${removed.zoneNames?.length ?? 0} dot zone(s) removed.`,
              color: COLORS.success,
            }),
          ],
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const existing = await findEntitySign({ guildId: ctx.guildId, name });
      if (!existing) throw new ValidationError(`No saved sign named \`${name}\` on this server.`);
      if (!staff && String(existing.ownerDiscordId ?? '') !== String(ctx.userId)) {
        throw new ValidationError('You can only delete your own sign.');
      }
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

      const row = await takeEntitySign({ guildId: ctx.guildId, name });
      const result = await removeSignEntities({ connection, ids: row.ids, missingIsRemoved: true });
      let zoneNote = null;
      if (row.protect?.name) {
        try {
          await deleteProtectBox({ guildId: ctx.guildId, connection, name: row.protect.name });
          zoneNote = `Box zone \`${row.protect.name}\` removed.`;
        } catch (error) {
          zoneNote = `The Box zone stayed: ${error.message.slice(0, 160)}. Remove it with \`/protect name:${row.protect.name} remove:true\`.`;
        }
      }

      // Keep the ids that did not die, so a second try can finish the job.
      if (result.remaining.length > 0) {
        await restoreEntitySign({ ...row, ids: result.remaining });
      }

      await ctx.reply({
        embeds: [
          buildEmbed({
            title: result.remaining.length === 0 ? `Sign removed: ${row.name}` : `Sign partly removed: ${row.name}`,
            description: [
              `${result.removed} of ${row.ids.length} entities removed with \`entid kill\`.`,
              zoneNote,
              result.remaining.length ? `${result.remaining.length} entities stay. Run the command again.` : null,
              result.failures[0] ? `Console: \`${result.failures[0]}\`` : null,
              row.ids.length !== row.ids.filter((id) => /^\d+$/.test(id)).length ? 'Some entities were not saved; use `/sign list:true` to check.' : null,
            ]
              .filter(Boolean)
              .join('\n'),
            color: result.remaining.length === 0 ? COLORS.success : COLORS.neutral,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (ctx.option('edit')) {
      const name = ctx.option('name');
      if (!name) throw new ValidationError('Give the sign name with `name:`. Use `/sign list:true` to see names.');
      const editText = ctx.option('text');
      if (!editText) throw new ValidationError('Give the new sign text with `text:`.');
      const row = await findEntitySign({ guildId: ctx.guildId, name });
      if (!row) throw new ValidationError(`No saved sign named \`${name}\` on this server.`);

      // The new dots go up before the old ones go down, so a refused sign does
      // not leave an empty space.
      const plan = buildSignEditPlan({
        row,
        text: editText,
        spacing: ctx.option('spacing') != null ? Number(ctx.option('spacing')) : undefined,
        flip: ctx.option('flip') ?? undefined,
        rotate: ctx.option('rotate') != null ? Number(ctx.option('rotate')) : undefined,
      });
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      // One helper owns the swap for an edit and for a rebuild.
      const result = await swapSignDots({ connection, row, plan, extra: { editedAt: Date.now() } });
      let updated = result.row;

      let protectNote = null;
      if (updated?.protect) {
        try {
          const protect = await protectSign({ guildId: ctx.guildId, connection, row: updated });
          updated = (await updateEntitySign({ guildId: ctx.guildId, name: updated.name, patch: { protect } })) ?? updated;
          protectNote = `Box zone \`${protect.name}\` is now ${protect.size.x}×${protect.size.y}×${protect.size.z} m.`;
        } catch (error) {
          // ensureProtectBox removes the old zone before it makes the new one, so
          // a refusal means no zone at all.
          protectNote = `The Box zone is gone and the sign has no protection: ${error.message.slice(0, 160)} Put one back with \`/protect\`.`;
        }
      }

      await ctx.reply({
        embeds: [
          buildEmbed({
            title: `Sign edited: ${plan.text}`,
            description: [
              `${result.spawned} new dot(s), ${result.removed} old dot(s) removed.`,
              `New size about ${Math.round(plan.columns * plan.spacing)} × ${Math.round(plan.rows * plan.spacing)} m.`,
              result.failed ? `${result.failed} new dot(s) failed. The sign has gaps.` : null,
              `Name stays \`${row.name}\` · position (${Math.round(row.x)}, ${Math.round(row.y)}, ${Math.round(row.z)}).`,
              protectNote,
              `Remove it with \`/sign remove:true name:${row.name}\`.`,
            ]
              .filter(Boolean)
              .join('\n'),
            color: COLORS.success,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (ctx.option('rebuild')) {
      const name = ctx.option('name');
      if (!name) throw new ValidationError('Give the sign name with `name:`. Use `/sign list:true` to see names.');
      const row = await findEntitySign({ guildId: ctx.guildId, name });
      if (!row) {
        const neonRow = await findNeonSign({ guildId: ctx.guildId, signName: name });
        if (!neonRow) throw new ValidationError(`No saved sign named \`${name}\` on this server.`);
        if (ctx.option('spacing') != null) {
          throw new ValidationError('Neon signs have a fixed dot spacing. Remove `spacing` to rebuild this sign.');
        }
        if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
        const result = await rebuildNeonSign({ guildId: ctx.guildId, connection, row: neonRow });
        await ctx.reply({
          embeds: [
            buildEmbed({
              title: `Neon sign rebuilt: ${neonRow.name}`,
              description: [
                `${result.dots} dot zone(s) back in the world.`,
                result.failures.length
                  ? `${result.failures.length} command(s) failed: \`${result.failures[0].slice(0, 200)}\``
                  : null,
              ]
                .filter(Boolean)
                .join('\n'),
              color: result.failures.length ? COLORS.neutral : COLORS.success,
            }),
          ],
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      // Old dots are removed first, so a rebuild never doubles the sign.
      // A spacing value rebuilds the dots at the new distance.
      const spacing = ctx.option('spacing') != null ? Number(ctx.option('spacing')) : undefined;
      const plan =
        spacing != null && spacing !== row.spacing
          ? buildEntitySignPlan({
              text: row.text,
              x: row.x,
              y: row.y,
              z: row.z,
              yaw: row.yaw ?? 0,
              spacing,
              flip: row.flip,
              rotate: row.rotate,
            })
          : { pixels: row.pixels };
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      const result = await rebuildSignRow({ connection, row, plan });

      await ctx.reply({
        embeds: [
          buildEmbed({
            title: `Sign rebuilt: ${row.name}`,
            description: [
              `${result.spawned} of ${plan.pixels.length} dots back in the world.`,
              result.row?.spacing !== row.spacing ? `Spacing is now ${result.row.spacing} m.` : null,
              result.removed ? `Removed ${result.removed} old dot(s) first.` : null,
              row.protect
                ? result.protectError
                  ? `The Box zone did not come back: ${result.protectError.slice(0, 160)}`
                  : `Box zone \`${row.protect.name}\` is up again.`
                : null,
              result.failed ? `${result.failed} dot(s) failed${result.firstError ? `: \`${result.firstError.slice(0, 200)}\`` : ''}` : null,
              `Position (${Math.round(row.x)}, ${Math.round(row.y)}, ${Math.round(row.z)}).`,
            ]
              .filter(Boolean)
              .join('\n'),
            color: COLORS.success,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (ctx.option('clear')) {
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      const rows = await listEntitySigns({ guildId: ctx.guildId });
      let entities = 0;
      let zones = 0;
      const stuck = [];
      const neonRows = await listNeonSigns({ guildId: ctx.guildId });
      let neonZones = 0;
      for (const saved of neonRows) {
        try {
          const removed = await deleteNeonSign({ guildId: ctx.guildId, connection, signName: saved.name, isAdmin: true });
          neonZones += removed.zoneNames?.length ?? 0;
        } catch (error) {
          stuck.push(`${saved.name} (${error.message.slice(0, 80)})`);
        }
      }
      for (const saved of rows) {
        const row = await takeEntitySign({ guildId: ctx.guildId, name: saved.name });
        const result = await removeSignEntities({ connection, ids: row.ids, missingIsRemoved: true });
        entities += result.removed;
        if (result.remaining.length > 0) {
          await restoreEntitySign({ ...row, ids: result.remaining });
          stuck.push(`${row.name} (${result.remaining.length} dot(s))`);
        }
        if (row.protect?.name) {
          try {
            await deleteProtectBox({ guildId: ctx.guildId, connection, name: row.protect.name });
            zones += 1;
          } catch (error) {
            stuck.push(`${row.protect.name} (zone: ${error.message.slice(0, 80)})`);
          }
        }
      }

      // A sign whose saved row was lost still leaves its glow zone behind. The
      // bot names those zones `sign-…` and `protect_sign-…`, so clean them too.
      let orphans = 0;
      try {
        const { names } = await listServerZones({ guildId: ctx.guildId, connection });
        const left = names.filter((entry) => /^(protect_sign-|sign-)/i.test(entry));
        if (left.length > 0) {
          const result = await clearServerZones({ guildId: ctx.guildId, connection, names: left });
          orphans = result.removed.length;
          for (const failure of result.failures) stuck.push(failure.slice(0, 120));
        }
      } catch (error) {
        stuck.push(`Leftover zones were not checked: ${error.message.slice(0, 100)}`);
      }

      // A sign Box zone can outlive its saved sign row, especially after a map
      // wipe or an old neon test. Clear those protect records too.
      const linked = new Set(rows.map((row) => row.protect?.name).filter(Boolean));
      try {
        for (const box of await listProtectBoxes({ guildId: ctx.guildId })) {
          if (!/^sign-/i.test(box.name) || linked.has(box.name)) continue;
          try {
            await deleteProtectBox({ guildId: ctx.guildId, connection, name: box.name });
            zones += 1;
          } catch (error) {
            stuck.push(`${box.name} (stale zone: ${error.message.slice(0, 80)})`);
          }
        }
      } catch (error) {
        stuck.push(`Stale sign zones were not checked: ${error.message.slice(0, 100)}`);
      }

      await ctx.reply({
        embeds: [
          buildEmbed({
            title: `Signs cleared (${rows.length + neonRows.length})`,
            description: [
              `${entities} dot(s) removed with \`entid kill\` · ${zones} Box zone(s) removed.`,
              neonZones ? `${neonZones} neon dot zone(s) removed.` : null,
              orphans ? `${orphans} leftover sign zone(s) removed too.` : null,
              stuck.length ? `Still there: ${stuck.join(', ')}. Run the command again.` : null,
              rows.length === 0 && neonRows.length === 0 && orphans === 0
                ? 'There were no saved signs or leftover sign zones on this server.'
                : null,
            ]
              .filter(Boolean)
              .join('\n'),
            color: stuck.length === 0 ? COLORS.success : COLORS.neutral,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    // A colour list makes a neon sign from small zones. Without it the sign is
    // made from real game entities, as before.
    if (ctx.option('colors')) {
      const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection, withYaw: true });
      const yaw = directionYaw(ctx.option('direction')) ?? (pose.yaw ?? 0);
      const entry = await createNeonSign({
        guildId: ctx.guildId,
        connection,
        signName: ctx.option('name') ?? text,
        text,
        text2: ctx.option('text2') ?? null,
        anchor: pose.position,
        yaw,
        colors: ctx.option('colors'),
        ownerDiscordId: ctx.userId,
        isAdmin: staff,
      });
      const minutes = Math.max(1, Math.ceil((entry.zoneNames.length * 4) / 6 / 60));
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: `Neon sign built: ${entry.text}${entry.text2 ? ` / ${entry.text2}` : ''}`,
            description: [
              `${entry.zoneNames.length} dot zones · ${entry.colors.join(' ')}`,
              `Size about ${Math.round(entry.width * entry.spacing)} × ${Math.round(entry.height * entry.spacing)} m · dots ${entry.spacing.toFixed(2)} m apart, so they overlap and blend.`,
              `Position from **${pose.source}**${pose.yaw == null ? '' : ` · yaw ${Math.round(pose.yaw)}°`}`,
              `The dots took about ${minutes} minute(s) to place.`,
              `Remove it with \`/sign remove:true name:${entry.name}\`.`,
            ].join('\n'),
            color: COLORS.success,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const pixel = SIGN_PIXELS[String(ctx.option('pixel') ?? 'stone')];

    // The sign faces the direction staff pick, or the way the player looks.
    const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection, withYaw: true });
    const yaw = directionYaw(ctx.option('direction')) ?? (pose.yaw ?? 0);
    const plan = buildEntitySignPlan({
      text,
      x: pose.position.x,
      y: pose.position.y,
      z: pose.position.z,
      yaw,
      spacing: ctx.option('spacing') ?? 3,
      flip: Boolean(ctx.option('flip')),
      rotate: Number(ctx.option('rotate')) || 0,
      maxPixels: staff ? MAX_SIGN_PIXELS : MAX_PLAYER_SIGN_PIXELS,
    });

    const result = await spawnEntitySign({ guildId: ctx.guildId, connection, shortname: pixel.shortname, plan });
    log.info(`Sign "${plan.text}" from ${pixel.shortname}: ${result.spawned}/${plan.pixels.length} dots, ${result.failed} failed.`);
    let saved = null;
    if (result.spawned > 0 && result.ids.length > 0) {
      try {
        saved = await saveEntitySign({
          guildId: ctx.guildId,
          name: ctx.option('name') ?? plan.text,
          text: plan.text,
          shortname: pixel.shortname,
          spacing: plan.spacing,
          x: pose.position.x,
          y: pose.position.y,
          z: pose.position.z,
          yaw,
          ids: result.ids,
          pixels: plan.pixels,
          flip: plan.flip,
          rotate: plan.rotate,
          ownerDiscordId: ctx.userId,
        });
      } catch (error) {
        // Never leave spawned dots in the world without a saved sign row.
        const cleanup = await removeSignEntities({ connection, ids: result.ids }).catch((cleanupError) => ({
          removed: 0,
          remaining: result.ids,
          failures: [cleanupError.message],
        }));
        if (cleanup.remaining.length > 0) {
          const reason = String(cleanup.failures[0] ?? 'no reply').slice(0, 120);
          log.warn(`Sign save failed; ${cleanup.remaining.length} dot(s) stayed: ${reason}`);
          error.message = `${error.message} ${cleanup.remaining.length} dot(s) could not be removed: ${reason}.`;
        }
        throw error;
      }
    }

    // Protection is on unless the staff member says no. The sign stays useful
    // without it, so a refused box is reported, not thrown.
    let protectNote = null;
    if (saved && staff && ctx.option('protect') !== false) {
      try {
        const protect = await protectSign({ guildId: ctx.guildId, connection, row: saved });
        saved = (await updateEntitySign({ guildId: ctx.guildId, name: saved.name, patch: { protect } })) ?? saved;
        protectNote = `Box zone \`${protect.name}\` (${protect.size.x}×${protect.size.y}×${protect.size.z} m) keeps players out.`;
      } catch (error) {
        protectNote = `The Box zone failed: ${error.message.slice(0, 160)}. The sign is still there. Try \`/protect\`.`;
      }
    }

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: result.spawned > 0 ? `Sign built: ${plan.text}` : 'The server refused the sign',
          description: [
            `${result.spawned} × **${pixel.name}** · dots ${plan.spacing} m apart`,
            `Size about ${Math.round(plan.columns * plan.spacing)} × ${Math.round(plan.rows * plan.spacing)} m`,
            `Position from **${pose.source}**${pose.yaw == null ? '' : ` · yaw ${Math.round(pose.yaw)}°`}`,
            result.failed
              ? `${result.failed} dot(s) failed${result.firstError ? `: \`${result.firstError.slice(0, 200)}\`` : ''}. The sign has gaps.`
              : null,
            result.failed && saved ? `Fill the gaps with \`/sign rebuild:true name:${saved.name}\`.` : null,
            protectNote,
            saved ? `Remove it with \`/sign remove:true name:${saved.name}\`` : 'The entities were not saved, so the bot cannot remove this sign.',
          ]
            .filter(Boolean)
            .join('\n'),
          color: result.spawned > 0 ? COLORS.success : COLORS.neutral,
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
