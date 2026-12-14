import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { SPAWN_CATEGORIES, findSpawnEntity, searchSpawnEntities } from '../config/entities.js';
import { listSpawnPoints } from '../services/spawn-points.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, row, stringSelect } from '../ui/components.js';

/** The order staff see first: the day-to-day NPCs, then loot and vehicles. */
const CATEGORY_ORDER = ['npc', 'crate', 'vehicle', 'interactable', 'world'];
const AMOUNTS = [1, 2, 3, 5, 10];
const categoryLabel = (key) => SPAWN_CATEGORIES[key] ?? key;

/**
 * /spawn picker. Bare `/spawn` opens this, so staff never type an entity id or a
 * coordinate: pick a category, pick an entity, pick a count, press Spawn.
 */
export default {
  id: 'spawn',
  async render({ ctx, params = {} }) {
    const category = CATEGORY_ORDER.includes(params.category) ? params.category : 'npc';
    const amount = AMOUNTS.includes(Number(params.amount)) ? Number(params.amount) : 1;
    const chosen = findSpawnEntity(params.entity);
    const entities = searchSpawnEntities('', 200).filter((entry) => entry.category === category);
    const points = await listSpawnPoints({ guildId: ctx.guildId });

    const embed = buildEmbed({
      title: 'Spawn an entity',
      color: COLORS.brand,
      description: [
        'Pick a category, then an entity, then a count. The bot spawns it at your live position, so no coordinate is typed.',
        'Cargo ships and the magnet crane are under **World objects**. Ships need open water; the bot shows the console reply if the server refuses one.',
        chosen ? `Ready: **${amount} × ${chosen.name}**.` : 'Pick an entity below to start.',
        params.notice ? `\n${params.notice}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      fields: [
        {
          name: `Repeating spawns (${points.length})`,
          value:
            points
              .slice(0, 5)
              .map((point) => `**${point.name}** · ${point.amount} × ${point.entityName} every ${point.everyMinutes} min`)
              .join('\n') || 'None yet. Pick an entity and press **Repeat every…** to add one.',
        },
      ],
      footer: 'Be in the game and linked with /link so the bot can read your position',
    });

    const controls = [
      row(
        stringSelect({
          // The amount travels with the pick, so changing the category keeps it.
          id: customId('spawn', 'category', category, String(amount)),
          placeholder: 'Category',
          options: CATEGORY_ORDER.map((key) => ({ label: categoryLabel(key), value: key, default: key === category })),
        }),
      ),
      row(
        stringSelect({
          id: customId('spawn', 'entity', category, String(amount)),
          placeholder: chosen ? `Entity (${chosen.name})` : 'Entity',
          options: entities.slice(0, 25).map((entry) => ({
            label: entry.name,
            value: entry.shortname,
            description: categoryLabel(entry.category),
            default: chosen?.shortname === entry.shortname,
          })),
        }),
      ),
      row(
        stringSelect({
          id: customId('spawn', 'amount', category, String(amount), chosen?.shortname ?? 'none'),
          placeholder: `How many (${amount})`,
          options: AMOUNTS.map((value) => ({ label: `${value}`, value: String(value), default: value === amount })),
        }),
      ),
      row(
        button({
          id: customId('spawn', 'go', category, String(amount), chosen?.shortname ?? 'none'),
          label: 'Spawn now',
          emoji: '✨',
          style: ButtonStyle.Success,
          disabled: !chosen,
        }),
        button({
          id: customId('spawn', 'repeat', category, String(amount), chosen?.shortname ?? 'none'),
          label: 'Repeat every…',
          emoji: '⏰',
          disabled: !chosen,
        }),
      ),
      row(
        // Refresh keeps the picks; a nav refresh would drop them.
        button({
          id: customId('spawn', 'refresh', category, String(amount), chosen?.shortname ?? 'none'),
          label: 'Refresh',
          emoji: '🔄',
        }),
        button({ id: customId('nav', 'back', 'spawn'), label: 'Back', emoji: '↩️' }),
        button({ id: customId('nav', 'close'), label: 'Close', emoji: '✖️', style: ButtonStyle.Danger }),
      ),
    ];

    return { embeds: [embed], components: controls };
  },
};
