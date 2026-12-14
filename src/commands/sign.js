import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { positionForUser } from '../services/player-pose.js';
import {
  buildEntitySignPlan,
  listEntitySigns,
  removeSignEntities,
  restoreEntitySign,
  saveEntitySign,
  SIGN_PIXELS,
  spawnEntitySign,
  takeEntitySign,
} from '../services/entity-signs.js';

export default {
  data: new SlashCommandBuilder()
    .setName('sign')
    .setDescription('Build a sign from real game entities. Remove a bad sign by name. Staff only.')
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
      option.setName('spacing').setDescription('Metres between dots (1-5). Default 3.').setRequired(false).setMinValue(1).setMaxValue(5),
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
    .addBooleanOption((option) => option.setName('rebuild').setDescription('Spawn a saved sign again, for example after a restart.').setRequired(false))
    .addBooleanOption((option) => option.setName('remove').setDescription('Remove a saved sign and its entities by name.').setRequired(false))
    .addBooleanOption((option) => option.setName('list').setDescription('List saved signs.').setRequired(false)),
  access: 'restricted',
  cooldownMs: 10_000,
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });

    if (ctx.option('list')) {
      const rows = await listEntitySigns({ guildId: ctx.guildId });
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: `Saved signs (${rows.length})`,
            description:
              rows
                .map((row) => `**${row.name}** · "${row.text}" · ${row.ids.length} dots · (${Math.round(row.x)}, ${Math.round(row.y)}, ${Math.round(row.z)})`)
                .join('\n') || 'No saved signs. Build one with `/sign text:HELIOS name:helios`.',
            color: COLORS.brand,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    if (ctx.option('rebuild')) {
      const name = ctx.option('name');
      if (!name) throw new ValidationError('Give the sign name with `name:`. Use `/sign list:true` to see names.');
      const row = await takeEntitySign({ guildId: ctx.guildId, name });
      if (!Array.isArray(row.pixels) || row.pixels.length === 0) {
        await restoreEntitySign(row);
        throw new ValidationError('This saved sign has no dot list, so it cannot be rebuilt. Build it again.');
      }

      const result = await spawnEntitySign({ connection, shortname: row.shortname, plan: { pixels: row.pixels } });
      if (result.spawned === 0) {
        await restoreEntitySign(row);
        throw new ValidationError(`The server refused the sign${result.firstError ? `: ${result.firstError.slice(0, 200)}` : '.'}`);
      }
      await restoreEntitySign({ ...row, ids: result.ids, rebuiltAt: Date.now() });

      await ctx.reply({
        embeds: [
          buildEmbed({
            title: `Sign rebuilt: ${row.name}`,
            description: [
              `${result.spawned} of ${row.pixels.length} dots back in the world.`,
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

    if (ctx.option('remove')) {
      const name = ctx.option('name');
      if (!name) throw new ValidationError('Give the sign name with `name:`. Use `/sign list:true` to see names.');
      const row = await takeEntitySign({ guildId: ctx.guildId, name });
      const result = await removeSignEntities({ connection, ids: row.ids });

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
              result.remaining.length ? `${result.remaining.length} entities stay. Run the command again.` : null,
              result.failures[0] ? `Console: \`${result.failures[0]}\`` : null,
              row.ids.length !== row.ids.filter((id) => /^\d+$/.test(id)).length ? 'Some ids were not saved; use `/sign list:true` to check.' : null,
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

    const text = ctx.option('text');
    if (!text) throw new ValidationError('Give the sign text, or use `remove:true` with a name.');

    const key = String(ctx.option('pixel') ?? 'stone');
    const pixel = SIGN_PIXELS[key];
    if (!pixel) throw new ValidationError('Pick a dot type from the list.');

    // The sign faces the staff member. Yaw comes from the live server.
    const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection, withYaw: true });
    const plan = buildEntitySignPlan({
      text,
      x: pose.position.x,
      y: pose.position.y,
      z: pose.position.z,
      yaw: pose.yaw ?? 0,
      spacing: Number(ctx.option('spacing')) || 3,
      flip: Boolean(ctx.option('flip')),
      rotate: Number(ctx.option('rotate')) || 0,
    });

    const result = await spawnEntitySign({ connection, shortname: pixel.shortname, plan });
    let saved = null;
    if (result.spawned > 0 && result.ids.length > 0) {
      saved = await saveEntitySign({
        guildId: ctx.guildId,
        name: ctx.option('name') ?? plan.text,
        text: plan.text,
        shortname: pixel.shortname,
        spacing: plan.spacing,
        x: pose.position.x,
        y: pose.position.y,
        z: pose.position.z,
        ids: result.ids,
        pixels: plan.pixels,
        flip: plan.flip,
        rotate: plan.rotate,
      });
    }

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: result.spawned > 0 ? `Sign built: ${plan.text}` : 'The server refused the sign',
          description: [
            `${result.spawned} × **${pixel.name}** · dots ${plan.spacing} m apart`,
            `Size about ${Math.round(plan.columns * plan.spacing)} × ${Math.round(plan.rows * plan.spacing)} m`,
            `Position from **${pose.source}**${pose.yaw == null ? '' : ` · yaw ${Math.round(pose.yaw)}°`}`,
            result.failed ? `${result.failed} dot(s) failed${result.firstError ? `: \`${result.firstError.slice(0, 200)}\`` : ''}` : null,
            saved ? `Remove it with \`/sign remove:true name:${saved.name}\`` : 'The ids were not saved, so the bot cannot remove this sign.',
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
