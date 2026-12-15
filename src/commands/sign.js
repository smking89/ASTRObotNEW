import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { positionForUser } from '../services/player-pose.js';
import {
  buildEntitySignPlan,
  cleanSignName,
  cleanSignText,
  directionYaw,
  findEntitySign,
  listEntitySigns,
  protectSign,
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
} from '../services/zones/neon-signs.js';
import { deleteProtectBox } from '../services/zones/protect-boxes.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('sign');

function previewLines(text, spacing) {
  const preview = renderSignPreview({ text, spacing });
  return [
    `\`\`\`\n${preview.grid}\n\`\`\``,
    `${preview.dots} dots · ${preview.spacing} m apart · about ${Math.round(preview.columns * preview.spacing)} × ${Math.round(preview.rows * preview.spacing)} m`,
  ];
}

export default {
  data: new SlashCommandBuilder()
    .setName('sign')
    .setDescription('Create a sign where you stand. Staff can also make neon signs with colors.')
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
        .setDescription('Metres between dots (1-5). Default 3.')
        .setRequired(false)
        .setMinValue(1)
        .setMaxValue(5),
    )
    .addStringOption((option) =>
      option.setName('name').setDescription('Name for this sign, so you can find it later (up to 20).').setRequired(false).setMaxLength(20),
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
      option.setName('text2').setDescription('Neon sign: a second line under the first (up to 12).').setRequired(false).setMaxLength(12),
    )
    .addBooleanOption((option) => option.setName('protect').setDescription('Put one Box zone around the sign, so players cannot build there or break it. Default yes.').setRequired(false))
    .addBooleanOption((option) => option.setName('preview').setDescription('Show the dot layout in the reply. The sign still builds.').setRequired(false))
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
    .addBooleanOption((option) => option.setName('remove').setDescription('Remove a saved sign and its entities by name.').setRequired(false))
    .addBooleanOption((option) => option.setName('list').setDescription('List saved signs.').setRequired(false)),
  access: 'player',
  cooldownMs: 10_000,
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });

    const staff = Boolean(ctx.grants?.has?.('restricted') || ctx.grants?.has?.('admin'));
    const signSettings = getGuildSettings(ctx.guildId).entitySigns ?? {};
    const text = String(ctx.option('text') ?? '').trim();
    const optionNames = [
      'text', 'pixel', 'spacing', 'name', 'flip', 'rotate', 'colors', 'text2', 'protect',
      'preview', 'direction', 'remove', 'list',
    ];
    const bare = optionNames.every((name) => ctx.option(name) == null);

    // Sign text always builds the sign. Old management/config flags can no
    // longer take over a build command. Player sign settings live in /config.
    if (text) {
      if (ctx.option('remove')) throw new ValidationError('Use `/sign remove:true name:<name>` for removal, or give sign text to build a new sign, not both.');
      if (!staff && ctx.option('colors')) {
        throw new ValidationError('Only staff can make neon signs. Leave `colors` empty for a small sign.');
      }
      if (!staff) {
        if (text.length > 8) {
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
        if (!signSettings.allowPlayers) {
          throw new ValidationError('Only staff can make signs on this server. Ask staff to turn player signs on in `/config`.');
        }
      }

      // Validate sign input before asking the server for a connection or position.
      if (ctx.option('colors')) {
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
      } else {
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
      const cleanRequestedName = ctx.option('name')
        ? cleanSignName(ctx.option('name'), cleanSignText(text))
        : cleanSignText(text);
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection, withYaw: true });
      const yaw = directionYaw(ctx.option('direction')) ?? (pose.yaw ?? 0);
      const preview =
        ctx.option('preview') ? previewLines(text, ctx.option('spacing') ?? (ctx.option('colors') ? 1 : 3)) : null;

      // A colour list makes a neon sign from small zones. Without it the sign
      // is made from real game entities.
      if (ctx.option('colors')) {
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
                ...(preview ?? []),
                `${entry.zoneNames.length} dot zones · ${entry.colors.join(' ')}`,
                `Size about ${Math.round(entry.width * entry.spacing)} × ${Math.round(entry.height * entry.spacing)} m · dots ${entry.spacing.toFixed(2)} m apart, so they overlap and blend.`,
                ctx.option('spacing') != null ? 'Neon signs use fixed dot spacing; the spacing value is not used.' : null,
                `Position from **${pose.source}**${pose.yaw == null ? '' : ` · yaw ${Math.round(pose.yaw)}°`}`,
                `The dots took about ${minutes} minute(s) to place.`,
                `Remove it with \`/sign remove:true name:${entry.name}\`.`,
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

      const pixel = SIGN_PIXELS[String(ctx.option('pixel') ?? 'stone')];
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
            name: cleanRequestedName,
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
              ...(preview ?? []),
              `${result.spawned} × **${pixel.name}** · dots ${plan.spacing} m apart`,
              `Size about ${Math.round(plan.columns * plan.spacing)} × ${Math.round(plan.rows * plan.spacing)} m`,
              `Position from **${pose.source}**${pose.yaw == null ? '' : ` · yaw ${Math.round(pose.yaw)}°`}`,
              result.failed
                ? `${result.failed} dot(s) failed${result.firstError ? `: \`${result.firstError.slice(0, 200)}\`` : ''}. The sign has gaps.`
                : null,
              result.failed && saved ? `Fill the gaps from the Signs panel.` : null,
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
      return;
    }

    if (ctx.option('remove')) {
      const name = ctx.option('name');
      if (!name) throw new ValidationError('Give the sign name with `name:`. Use `/sign list:true` to see names.');
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;

      // A neon sign is a set of zones, not entities, so it has its own delete.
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

    if (ctx.option('list')) {
      const [allRows, neonRows] = await Promise.all([
        listEntitySigns({ guildId: ctx.guildId }),
        listNeonSigns({ guildId: ctx.guildId }),
      ]);
      const rows = staff
        ? allRows
        : allRows.filter((row) => String(row.ownerDiscordId ?? '') === String(ctx.userId));
      const visibleNeon = staff ? neonRows : neonRows.filter((row) => String(row.ownerDiscordId ?? '') === String(ctx.userId));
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

    if (!staff && ctx.option('colors') && !ctx.option('remove') && !ctx.option('list')) {
      throw new ValidationError('Only staff can make neon signs. Leave `colors` empty for a small sign.');
    }
    if (bare && staff) {
      await ctx.panel('signs');
      return;
    }
    throw new ValidationError('Give the sign text, for example `/sign text:WELCOME name:welcome`.');
  },
};
