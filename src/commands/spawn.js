import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { positionForUser } from '../services/player-pose.js';
import { buildEntitySpawnCommand, findSpawnEntity, searchSpawnEntities, SPAWN_CATEGORIES } from '../config/entities.js';
import { queueZoneCommand } from '../services/zones/zone-queue.js';

export default {
  data: new SlashCommandBuilder()
    .setName('spawn')
    .setDescription('Spawn a game entity at your feet. Staff only. Pick from the list, no ids to type.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option.setName('entity').setDescription('Pick an entity. Start typing to search.').setRequired(true).setAutocomplete(true),
    )
    .addIntegerOption((option) =>
      option.setName('amount').setDescription('How many to spawn (1-10). Default 1.').setRequired(false).setMinValue(1).setMaxValue(10),
    ),
  access: 'restricted',
  cooldownMs: 3000,
  /** Shows the entity list while the admin types. */
  async autocomplete(ctx) {
    const focused = ctx.interaction.options.getFocused(true);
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

    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    const entity = findSpawnEntity(ctx.option('entity'));
    if (!entity) throw new ValidationError('That entity is not on the list. Pick one from the suggestions.');
    const amount = Math.max(1, Math.min(10, Number(ctx.option('amount')) || 1));

    // No coordinates are typed: the bot reads the staff member's live position.
    const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection });
    const command = buildEntitySpawnCommand({ shortname: entity.shortname, ...pose.position });

    let spawned = 0;
    let lastReply = '';
    for (let index = 0; index < amount; index += 1) {
      try {
        lastReply = String((await queueZoneCommand(ctx.guildId, connection, command)) ?? '');
        spawned += 1;
      } catch (error) {
        lastReply = error.message;
        break;
      }
    }

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: spawned > 0 ? `Spawned ${spawned} × ${entity.name}` : `The server refused ${entity.name}`,
          description: [
            `Position from **${pose.source}**: (${pose.position.x}, ${pose.position.y}, ${pose.position.z})`,
            lastReply ? `Console: \`${lastReply.slice(0, 300)}\`` : null,
          ]
            .filter(Boolean)
            .join('\n'),
          color: spawned > 0 ? COLORS.success : COLORS.neutral,
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
