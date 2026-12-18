import { ButtonStyle, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { findSpawnEntity, searchSpawnEntities, SPAWN_CATEGORIES } from '../config/entities.js';
import { button, customId, row } from '../ui/components.js';
import { listSpawnPoints, removeSpawnPoint, saveSpawnPoint, spawnEntityAtStaff } from '../services/spawn-points.js';
import { positionForUser } from '../services/player-pose.js';
import {
  NODE_SHAPES,
  createPendingNodeOneOff,
  getNodeZone,
  listNodeZones,
  spawnNodeZone,
} from '../services/node-spawner-service.js';
import { nodeTypeSelect } from '../components/nodezone.js';
import { interceptAstroBotAdminScope } from '../services/admin-scope.js';

import { icon } from '../ui/icons.js';
export default {
  data: new SlashCommandBuilder()
    .setName('spawn')
    .setDescription('Spawn an entity at your feet, or repeat it on a timer. Staff only.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option.setName('entity').setDescription('Pick an entity. Start typing to search.').setRequired(false).setAutocomplete(true),
    )
    .addIntegerOption((option) =>
      option.setName('amount').setDescription('How many per run (1-10). Default 1.').setRequired(false).setMinValue(1).setMaxValue(10),
    )
    .addStringOption((option) =>
      option.setName('name').setDescription('Save this as a repeating spawn point with this name.').setRequired(false).setMaxLength(20),
    )
    .addIntegerOption((option) =>
      option
        .setName('every')
        .setDescription('Minutes between runs for a saved point (1-1440).')
        .setRequired(false)
        .setMinValue(1)
        .setMaxValue(1440),
    )
    .addBooleanOption((option) => option.setName('remove').setDescription('Remove a saved spawn point by name.').setRequired(false))
    .addBooleanOption((option) => option.setName('list').setDescription('List saved spawn points.').setRequired(false))
    .addStringOption((option) =>
      option.setName('node_zone').setDescription('Force-spawn a saved node zone now. Start typing to search.').setRequired(false).setAutocomplete(true),
    )
    .addStringOption((option) =>
      option
        .setName('shape')
        .setDescription('One-off node spawn shape at your position')
        .setRequired(false)
        .addChoices(
          { name: 'SINGLE', value: 'SINGLE' },
          { name: 'RADIUS', value: 'RADIUS' },
          { name: 'RING', value: 'RING' },
          { name: 'GRID', value: 'GRID' },
          { name: 'LINE', value: 'LINE' },
          { name: 'WALL', value: 'WALL' },
          { name: 'CYLINDER', value: 'CYLINDER' },
          { name: 'DOME', value: 'DOME' },
        ),
    )
    .addStringOption((option) =>
      option
        .setName('size')
        .setDescription('One-off node spawn size preset')
        .setRequired(false)
        .addChoices(
          { name: 'SMALL', value: 'SMALL' },
          { name: 'MEDIUM', value: 'MEDIUM' },
          { name: 'LARGE', value: 'LARGE' },
        ),
    ),
  access: 'restricted',
  cooldownMs: 3000,
  /** Shows the entity list while the admin types. */
  async autocomplete(ctx) {
    const focused = ctx.interaction.options.getFocused(true);
    if (focused.name === 'node_zone') {
      const needle = String(focused.value ?? '').trim().toLowerCase();
      const rows = listNodeZones(ctx.guildId)
        .filter((zone) => !needle || zone.name.toLowerCase().includes(needle))
        .slice(0, 25)
        .map((zone) => ({
          name: `${zone.name} · ${zone.shape}/${zone.size}`.slice(0, 100),
          value: zone.name.slice(0, 100),
        }));
      await ctx.interaction.respond(rows);
      return;
    }
    if (focused.name !== 'entity') {
      await ctx.interaction.respond([]);
      return;
    }
    const rows = searchSpawnEntities(focused.value).map((entry) => ({
      name: `${entry.name} · ${SPAWN_CATEGORIES[entry.category]}`.slice(0, 100),
      value: entry.shortname.slice(0, 100),
    }));
    await ctx.interaction.respond(rows);
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });

    const entity = findSpawnEntity(ctx.option('entity'));
    const name = ctx.option('name');
    const every = ctx.option('every');
    const wantsRemove = Boolean(ctx.option('remove'));
    const wantsList = Boolean(ctx.option('list'));
    const nodeZoneName = String(ctx.option('node_zone') ?? '').trim();
    const nodeShapeRaw = String(ctx.option('shape') ?? '').toUpperCase();
    const nodeSizeRaw = String(ctx.option('size') ?? '').toUpperCase();

    if (nodeZoneName) {
      const zone = getNodeZone(ctx.guildId, nodeZoneName);
      if (!zone) throw new ValidationError('That node zone does not exist.');
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      const result = await spawnNodeZone({ guildId: ctx.guildId, zone, connection });
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: 'Node zone spawned',
            color: result.spawned === result.total ? COLORS.success : COLORS.warning,
            description: `**${zone.name}** · ${zone.shape} / ${zone.size} · **${result.spawned}/${result.total}** node(s) spawned at (${Math.round(zone.anchor.x)}, ${Math.round(zone.anchor.y)}, ${Math.round(zone.anchor.z)}).\nNext scheduled spawn: <t:${Math.floor(Number(result.nextSpawnAt) / 1000)}:R>.`,
            footer: 'Commands sent through the 200ms RCON queue',
          }),
        ],
      });
      return;
    }

    if (nodeShapeRaw || nodeSizeRaw) {
      if (!nodeShapeRaw || !nodeSizeRaw) {
        throw new ValidationError('Give both `shape` and `size` for a one-off node spawn.');
      }
      if (!NODE_SHAPES.includes(nodeShapeRaw)) throw new ValidationError('Pick a valid node shape.');
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection });
      const token = createPendingNodeOneOff({
        guildId: ctx.guildId,
        shape: nodeShapeRaw,
        size: nodeSizeRaw,
        anchor: pose.position,
        userId: ctx.userId,
      });
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: 'One-off node spawn',
            color: COLORS.brand,
            description: `**${nodeShapeRaw}** / **${nodeSizeRaw}** at (${Math.round(pose.position.x)}, ${Math.round(pose.position.y)}, ${Math.round(pose.position.z)}).\nPick 1 to 3 node types below to spawn now.`,
            footer: 'Commands sent through the 200ms RCON queue',
          }),
        ],
        components: [row(nodeTypeSelect(customId('nodezone', 'oneshot', token), [], 'Pick 1 to 3 node types'))],
      });
      return;
    }

    // Bare `/spawn` opens a picker, so staff never have to type an entity id.
    if (!entity && !wantsList && !wantsRemove && !name && !every) {
      await ctx.panel('spawn');
      return;
    }

    if (wantsList) {
      const points = await listSpawnPoints({ guildId: ctx.guildId });

      // An empty list is a dead end. Show the picker, so the next step is clear.
      if (points.length === 0 && !wantsRemove && !entity) {
        await ctx.panel('spawn', {
          notice: 'No saved spawns yet. Pick an entity below to spawn one, or press **Repeat every…** to add a timer.',
        });
        return;
      }

      await ctx.reply({
        embeds: [
          buildEmbed({
            title: `Repeating spawns (${points.length})`,
            description:
              points
                .map(
                  (point) =>
                    `**${point.name}** · ${point.amount} × ${point.entityName} every ${point.everyMinutes} min at (${Math.round(point.x)}, ${Math.round(point.y)}, ${Math.round(point.z)})`,
                )
                .join('\n') || 'No saved spawn points. Add one with `/spawn entity:… name:… every:30`.',
            color: COLORS.brand,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // Removing touches the saved file only, so it works while the game server is offline.
    if (wantsRemove) {
      if (!name) throw new ValidationError('Give the saved point name with `name:`.');
      const removed = await removeSpawnPoint({ guildId: ctx.guildId, name });
      await ctx.reply({
        embeds: [buildEmbed({ title: 'Spawn point removed', description: `**${removed}** no longer repeats.`, color: COLORS.success })],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    if (!entity) throw new ValidationError('Pick an entity from the suggestions.');
    if (name && !every) throw new ValidationError('Give `every:<minutes>` to repeat this spawn.');
    if (every && !name) throw new ValidationError('Give `name:<name>` to save this repeating spawn.');
    const amount = Math.max(1, Math.min(10, Number(ctx.option('amount')) || 1));

    const scope = await interceptAstroBotAdminScope({
      guildId: ctx.guildId,
      actorId: ctx.userId,
      actorMember: ctx.member ?? null,
      actorGrants: ctx.grants ?? null,
      guild: ctx.guild ?? null,
      client: ctx.client ?? null,
      kind: 'spawn',
      shortname: entity.shortname,
      quantity: amount,
      recipientId: ctx.userId,
      connection,
      source: 'AstroBot Command',
    });
    if (scope.blocked) {
      throw new ValidationError(`Admin Scope blocked **${entity.name}**: unauthorized restricted spawn. Case ${scope.caseId}.`);
    }

    // No coordinates are typed: the bot reads the staff member's live position.
    const { pose, spawned, lastReply, ids } = await spawnEntityAtStaff({
      guildId: ctx.guildId,
      userId: ctx.userId,
      connection,
      shortname: entity.shortname,
      amount,
      client: ctx.client,
      actorId: ctx.userId,
      actorName: ctx.member?.displayName ?? ctx.member?.nickname ?? ctx.user?.username ?? null,
      source: 'Spawn command',
    });

    // A refused spawn must not become a saved point that fails forever.
    if (name && spawned === 0) {
      throw new ValidationError(`The server refused ${entity.name}. The spawn point was not saved. ${lastReply.slice(0, 200)}`);
    }

    let saved = null;
    if (name) {
      saved = await saveSpawnPoint({
        guildId: ctx.guildId,
        name,
        shortname: entity.shortname,
        amount,
        minutes: every,
        x: pose.position.x,
        y: pose.position.y,
        z: pose.position.z,
      });
    }

    // A refused spawn needs one press to clear it, and a good spawn needs a way
    // to take the entity back out of the world.
    const controls = [];
    if (spawned > 0 && ids.length > 0) {
      controls.push(row(button({ id: customId('spawn', 'undo', ...ids), label: 'Remove this spawn', emoji: icon('trash'), style: ButtonStyle.Danger })));
    } else if (spawned === 0) {
      controls.push(row(button({ id: customId('spawn', 'dismiss'), label: 'Dismiss', emoji: icon('close'), style: ButtonStyle.Secondary })));
    }

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: spawned > 0 ? `Spawned ${spawned} × ${entity.name}` : `The server refused ${entity.name}`,
          description: [
            `Position from **${pose.source}**: (${pose.position.x}, ${pose.position.y}, ${pose.position.z})`,
            lastReply ? `Console: \`${lastReply.slice(0, 300)}\`` : null,
            saved ? `Repeats every **${saved.everyMinutes} min** as **${saved.name}**.` : null,
            saved ? `Stop it with \`/spawn name:${saved.name} remove:True\`.` : null,
          ]
            .filter(Boolean)
            .join('\n'),
          color: spawned > 0 ? COLORS.success : COLORS.neutral,
        }),
      ],
      components: controls,
      flags: MessageFlags.Ephemeral,
    });
  },
};
