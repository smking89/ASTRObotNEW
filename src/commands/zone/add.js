import { MessageFlags } from 'discord.js';
import { addZone } from '../../services/zone-service.js';
import { planHasFeature } from '../../services/plan-service.js';
import { ValidationError } from '../../core/errors.js';
import { runtime } from '../../core/runtime.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { customId, row } from '../../ui/components.js';
import { positionForUser } from '../../services/player-pose.js';
import {
  NODE_SHAPES,
  createNodeZone,
} from '../../services/node-spawner-service.js';
import { nodeTypeSelect } from '../../components/nodezone.js';

export default {
  name: 'add',
  description: 'Add a staff zone, or create a recurring node spawner zone.',
  configure(sub) {
    sub.addStringOption((option) =>
      option.setName('zone_name').setDescription('Unique node zone name, for example Sulfur_Cylinder').setRequired(false).setMaxLength(60),
    );
    sub.addStringOption((option) =>
      option
        .setName('shape')
        .setDescription('Node shape, or the legacy staff zone shape (Sphere/Box)')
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
          { name: 'Sphere (staff zone)', value: 'sphere' },
          { name: 'Box (staff zone)', value: 'box' },
        ),
    );
    sub.addStringOption((option) =>
      option
        .setName('size')
        .setDescription('Node zone size preset')
        .setRequired(false)
        .addChoices(
          { name: 'SMALL', value: 'SMALL' },
          { name: 'MEDIUM', value: 'MEDIUM' },
          { name: 'LARGE', value: 'LARGE' },
        ),
    );
    sub.addIntegerOption((option) =>
      option.setName('interval_minutes').setDescription('Recurring node respawn timer in minutes').setRequired(false).setMinValue(1).setMaxValue(10080),
    );
    sub.addBooleanOption((option) =>
      option.setName('announce_in_chat').setDescription('Announce the node zone spawn in game chat').setRequired(false),
    );
    sub.addStringOption((option) => option.setName('name').setDescription('Staff zone or node zone name').setRequired(false).setMaxLength(60));
    sub.addStringOption((option) =>
      option
        .setName('mode')
        .setDescription('Staff zone mode: safe stops war and event credit, pvp and nobuild are markers')
        .setRequired(false)
        .addChoices({ name: 'safe', value: 'safe' }, { name: 'pvp', value: 'pvp' }, { name: 'nobuild', value: 'nobuild' }),
    );
    sub.addNumberOption((option) => option.setName('x').setDescription('Staff zone centre X').setRequired(false));
    sub.addNumberOption((option) => option.setName('z').setDescription('Staff zone centre Z').setRequired(false));
    sub.addIntegerOption((option) => option.setName('radius').setDescription('Sphere radius').setRequired(false).setMinValue(1).setMaxValue(5000));
    sub.addNumberOption((option) => option.setName('width').setDescription('Box width (X)').setRequired(false).setMinValue(1).setMaxValue(5000));
    sub.addNumberOption((option) => option.setName('depth').setDescription('Box depth (Z)').setRequired(false).setMinValue(1).setMaxValue(5000));
    sub.addNumberOption((option) => option.setName('height').setDescription('Box height (Y)').setRequired(false).setMinValue(1).setMaxValue(5000));
    sub.addNumberOption((option) =>
      option.setName('rotation').setDescription('Box rotation in degrees (default 0)').setRequired(false).setMinValue(-360).setMaxValue(360),
    );
  },
  async execute(ctx) {
    if (!planHasFeature(ctx.guildId, 'zones')) {
      throw new ValidationError('Custom zones are a Pro feature. Ask the server owner to upgrade.');
    }

    const shapeRaw = String(ctx.option('shape') ?? '').trim();
    const isNodeShape = NODE_SHAPES.includes(shapeRaw.toUpperCase());
    const zoneName = String(ctx.option('zone_name') ?? '').trim();
    const legacyName = String(ctx.option('name') ?? '').trim();
    const sizeOption = ctx.option('size');
    const intervalOption = ctx.option('interval_minutes');
    const announceOption = ctx.option('announce_in_chat');
    const isNodeRequest = Boolean(zoneName || isNodeShape || sizeOption || intervalOption !== null || announceOption !== null);

    if (isNodeRequest) {
      const name = zoneName || legacyName;
      if (!name) throw new ValidationError('Give the node zone a name with `zone_name:`.');
      if (!isNodeShape) {
        throw new ValidationError('Pick a node shape: SINGLE, RADIUS, RING, GRID, LINE, WALL, CYLINDER or DOME.');
      }
      const connection = runtime.rconManager?.connectionFor?.(ctx.guildId) ?? null;
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      await ctx.defer({ ephemeral: true });
      const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection });
      const zone = createNodeZone({
        guildId: ctx.guildId,
        name,
        shape: shapeRaw.toUpperCase(),
        size: String(sizeOption ?? 'MEDIUM').toUpperCase(),
        intervalMinutes: Number(intervalOption ?? 60),
        announceInChat: announceOption !== false,
        anchor: pose.position,
        createdBy: ctx.userId,
      });
      // The multi-select comes right after /zone add and saves allowed_node_types.
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: 'Node spawner saved',
            color: COLORS.brand,
            description: `**${zone.name}** · ${zone.shape} / ${zone.size} · every **${zone.intervalMinutes} min**\nAnchor: (${Math.round(zone.anchor.x)}, ${Math.round(zone.anchor.y)}, ${Math.round(zone.anchor.z)}) from ${pose.source}.\nPick 1 to 3 node types below to finish the zone.`,
            footer: 'Node Spawners · /zone list',
          }),
        ],
        components: [row(nodeTypeSelect(customId('nodezone', 'pick', zone.id), [], 'Pick 1 to 3 node types'))],
      });
      return;
    }

    const shapeChoice = shapeRaw.toLowerCase();
    const mode = ctx.option('mode');
    if (!legacyName) throw new ValidationError('Give the zone a name with `name:`.');
    if (!mode) throw new ValidationError('Pick a zone mode: safe, pvp or nobuild.');
    const x = Number(ctx.option('x'));
    const z = Number(ctx.option('z'));
    const width = Number(ctx.option('width'));
    const depth = Number(ctx.option('depth'));
    const height = Number(ctx.option('height'));
    const wantsBox =
      shapeChoice === 'box' ||
      (shapeChoice !== 'sphere' && [ctx.option('width'), ctx.option('depth'), ctx.option('height')].some((value) => value !== null && value !== undefined));

    let shape;
    if (wantsBox) {
      if (![x, z, width, depth, height].every(Number.isFinite) || width <= 0 || depth <= 0 || height <= 0) {
        throw new ValidationError('For a Box give x, z, width, depth and height.');
      }
      const rotation = Number(ctx.option('rotation') ?? 0);
      shape = {
        type: 'box',
        x,
        z,
        width,
        depth,
        height,
        rotation: Number.isFinite(rotation) ? rotation : 0,
      };
    } else {
      const radius = Number(ctx.option('radius'));
      if (![x, z, radius].every(Number.isFinite) || radius <= 0) {
        throw new ValidationError('For a Sphere give x, z and radius, or choose Box with width, depth and height.');
      }
      shape = { type: 'circle', x, z, radius };
    }

    const zone = addZone({
      guildId: ctx.guildId,
      name: legacyName,
      mode,
      shape,
      createdBy: ctx.userId,
    });

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: 'Zone saved',
          color: COLORS.success,
          description: `**${zone.name}** · ${zone.mode} · ${zone.shape.type === 'box' ? 'Box' : 'Sphere'}`,
          footer: 'Staff zones · /zone list',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
