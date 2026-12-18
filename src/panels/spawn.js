import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { SPAWN_CATEGORIES, findSpawnEntity, searchSpawnEntities } from '../config/entities.js';
import { listLinks } from '../db/repositories/links.js';
import { listSpawnPoints } from '../services/spawn-points.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, row, stringSelect } from '../ui/components.js';

import { icon } from '../ui/icons.js';
/** The order staff see first: the day-to-day NPCs, then loot and vehicles. */
const CATEGORY_ORDER = ['npc', 'crate', 'vehicle', 'interactable', 'world'];
const AMOUNTS = [1, 2, 3, 5, 10];
const categoryLabel = (key) => SPAWN_CATEGORIES[key] ?? key;

/**
 * /spawn picker. Bare `/spawn` opens this, so staff never type an entity id or a
 * coordinate: pick a category, an entity, where to spawn it, and a count.
 * Every custom id is (action, category, amount, entity, target).
 */
export default {
  id: 'spawn',
  async render({ ctx, params = {} }) {
    const category = CATEGORY_ORDER.includes(params.category) ? params.category : 'npc';
    const amount = AMOUNTS.includes(Number(params.amount)) ? Number(params.amount) : 1;
    const chosen = findSpawnEntity(params.entity);
    const entityArg = chosen?.shortname ?? 'none';
    const entities = searchSpawnEntities('', 200).filter((entry) => entry.category === category);
    const points = await listSpawnPoints({ guildId: ctx.guildId });

    // A target is a linked member, by Discord id: no gamertag is typed.
    const links = listLinks(ctx.guildId);
    const target = String(params.target ?? '') || null;
    const linked = links.find((entry) => String(entry.user_id) === target) ?? null;
    const targetArg = linked ? String(linked.user_id) : 'me';

    const embed = buildEmbed({
      title: 'Spawn an entity',
      color: COLORS.brand,
      description: [
        'Pick a category, an entity, where to spawn it, and a count. No coordinate is typed.',
        'Cargo ships and the magnet crane are under **World objects**. Ships need open water; the bot shows the console reply if the server refuses one.',
        linked
          ? `Spawn at: **${linked.gamertag}** (linked member).`
          : 'Spawn at: **you** (your live position). Pick a linked member to spawn at their feet instead.',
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
      footer: 'The target must stand still in game so the bot can read the position',
    });

    const controls = [
      row(
        stringSelect({
          // The other choices travel with each pick, so a change keeps them.
          id: customId('spawn', 'category', category, String(amount), 'none', targetArg),
          placeholder: 'Category',
          options: CATEGORY_ORDER.map((key) => ({ label: categoryLabel(key), value: key, default: key === category })),
        }),
      ),
      row(
        stringSelect({
          id: customId('spawn', 'entity', category, String(amount), 'none', targetArg),
          placeholder: chosen ? `Entity (${chosen.name})` : 'Entity',
          options: entities.slice(0, 25).map((entry) => ({
            label: entry.name,
            value: entry.shortname,
            description: categoryLabel(entry.category),
            default: chosen?.shortname === entry.shortname,
          })),
        }),
      ),
    ];

    if (links.length > 0) {
      controls.push(
        row(
          stringSelect({
            id: customId('spawn', 'target', category, String(amount), entityArg, targetArg),
            placeholder: linked ? `Spawn at ${linked.gamertag}` : 'Spawn at me (pick a linked member)',
            options: links.slice(0, 25).map((entry) => ({
              label: String(entry.gamertag).slice(0, 100),
              value: String(entry.user_id),
              description: 'Linked member · spawn at their feet',
              default: String(entry.user_id) === target,
            })),
          }),
        ),
      );
    }

    controls.push(
      row(
        stringSelect({
          id: customId('spawn', 'amount', category, String(amount), entityArg, targetArg),
          placeholder: `How many (${amount})`,
          options: AMOUNTS.map((value) => ({ label: `${value}`, value: String(value), default: value === amount })),
        }),
      ),
      row(
        button({
          id: customId('spawn', 'go', category, String(amount), entityArg, targetArg),
          label: 'Spawn now',
          emoji: icon('hub'),
          style: ButtonStyle.Success,
          disabled: !chosen,
        }),
        button({
          id: customId('spawn', 'repeat', category, String(amount), entityArg, targetArg),
          label: 'Repeat every…',
          emoji: icon('clock'),
          disabled: !chosen,
        }),
        button({
          id: customId('spawn', 'refresh', category, String(amount), entityArg, targetArg),
          label: 'Refresh',
          emoji: icon('refresh'),
        }),
        button({ id: customId('nav', 'back', 'spawn'), label: 'Back', emoji: icon('back') }),
        button({ id: customId('nav', 'close'), label: 'Close', emoji: icon('close'), style: ButtonStyle.Danger }),
      ),
    );

    return { embeds: [embed], components: controls };
  },
};
