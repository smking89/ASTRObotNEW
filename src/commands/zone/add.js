import { MessageFlags } from 'discord.js';
import { addZone } from '../../services/zone-service.js';
import { planHasFeature } from '../../services/plan-service.js';
import { ValidationError } from '../../core/errors.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';

function parsePoints(raw) {
  const points = String(raw ?? '')
    .split(';')
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const [x, z] = pair.split(',').map((value) => Number(value.trim()));
      return { x, z };
    });
  if (points.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.z))) {
    throw new ValidationError('Points look like `x1,z1;x2,z2;x3,z3`. Use numbers only.');
  }
  return points;
}

export default {
  name: 'add',
  description: 'Add a zone by circle or polygon.',
  configure(sub) {
    sub.addStringOption((option) => option.setName('name').setDescription('Zone name').setRequired(true).setMaxLength(60));
    sub.addStringOption((option) =>
      option
        .setName('mode')
        .setDescription('safe stops war and event credit, pvp and nobuild are markers')
        .setRequired(true)
        .addChoices({ name: 'safe', value: 'safe' }, { name: 'pvp', value: 'pvp' }, { name: 'nobuild', value: 'nobuild' }),
    );
    sub.addNumberOption((option) => option.setName('x').setDescription('Circle centre X').setRequired(false));
    sub.addNumberOption((option) => option.setName('z').setDescription('Circle centre Z').setRequired(false));
    sub.addIntegerOption((option) => option.setName('radius').setDescription('Circle radius').setRequired(false).setMinValue(1).setMaxValue(5000));
    sub.addStringOption((option) =>
      option.setName('points').setDescription('Polygon points: x1,z1;x2,z2;x3,z3').setRequired(false).setMaxLength(500),
    );
  },
  async execute(ctx) {
    if (!planHasFeature(ctx.guildId, 'zones')) {
      throw new ValidationError('Custom zones are a Pro feature. Ask the server owner to upgrade.');
    }

    const pointsRaw = ctx.option('points');
    let shape;
    if (pointsRaw) {
      const points = parsePoints(pointsRaw);
      if (points.length < 3) throw new ValidationError('A polygon needs three points or more.');
      shape = { type: 'polygon', points };
    } else {
      const x = Number(ctx.option('x'));
      const z = Number(ctx.option('z'));
      const radius = Number(ctx.option('radius'));
      if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(radius)) {
        throw new ValidationError('Give a circle with x, z and radius, or a polygon with points.');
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
          description: `**${zone.name}** · ${zone.mode} · ${zone.shape.type} · id \`${zone.id}\``,
          footer: 'Staff zones · /zone list',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
