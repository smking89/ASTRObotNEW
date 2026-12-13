import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { ValidationError } from '../../core/errors.js';
import { deleteNeonSign, listSigns } from '../../services/zones/neon-signs.js';
import { runtime } from '../../core/runtime.js';

export default {
  name: 'delete',
  description: 'Delete your sign, or any sign if you are staff.',
  access: 'player',
  configure(builder) {
    builder.addStringOption((option) => option.setName('name').setDescription('Sign name. Leave blank to delete your only sign.').setRequired(false).setMaxLength(20));
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const isStaff = ctx.grants?.has?.('restricted') || ctx.grants?.has?.('admin');
    const requested = ctx.option('name');

    let name = requested;
    if (!name) {
      const own = await listSigns({ guildId: ctx.guildId, ownerDiscordId: ctx.userId });
      if (own.length === 0) throw new ValidationError('You have no sign. Staff can delete any sign with `/sign delete name:<name>`.');
      if (own.length > 1) throw new ValidationError(`You have ${own.length} signs. Give a name: ${own.map((entry) => entry.name).join(', ')}`);
      name = own[0].name;
    }

    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    const entry = await deleteNeonSign({
      guildId: ctx.guildId,
      connection,
      signName: name,
      ownerDiscordId: ctx.userId,
      isAdmin: Boolean(isStaff),
    });

    await ctx.reply({
      embeds: [
        buildEmbed({
          description: `Deleted **${entry.text}** (${entry.zoneNames?.length ?? 0} zones).`,
          color: COLORS.success,
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
