import { MessageFlags } from 'discord.js';
import { addZone } from '../../services/zone-service.js';
import { planHasFeature } from '../../services/plan-service.js';
import { ValidationError } from '../../core/errors.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';

export default {
  name: 'add',
  description: 'Add a staff zone by Sphere or Box.',
  configure(sub) {
    sub.addStringOption((option) => option.setName('name').setDescription('Zone name').setRequired(true).setMaxLength(60));
    sub.addStringOption((option) =>
      option
        .setName('mode')
        .setDescription('safe stops war and event credit, pvp and nobuild are markers')
        .setRequired(true)
        .addChoices({ name: 'safe', value: 'safe' }, { name: 'pvp', value: 'pvp' }, { name: 'nobuild', value: 'nobuild' }),
    );
    sub.addStringOption((option) =>
      option
        .setName('shape')
        .setDescription('Zone shape: Sphere or Box')
        .setRequired(false)
        .addChoices({ name: 'Sphere (circle)', value: 'sphere' }, { name: 'Box', value: 'box' }),
    );
    sub.addNumberOption((option) => option.setName('x').setDescription('Zone centre X').setRequired(false));
    sub.addNumberOption((option) => option.setName('z').setDescription('Zone centre Z').setRequired(false));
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

    const shapeChoice = String(ctx.option('shape') ?? '').toLowerCase();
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
      name: ctx.option('name'),
      mode: ctx.option('mode'),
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
