import { ButtonStyle } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { COLORS } from '../config/constants.js';
import { runtime } from '../core/runtime.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, roleSelect, row, stringSelect } from '../ui/components.js';
import { formatCoins, truncate } from '../utils/format.js';
import { serverKitNames } from '../services/kit-service.js';
import { assertOwnerAdmin } from '../core/permissions.js';

import { icon } from '../ui/icons.js';
const findKit = (kits, name) =>
  kits.find((kit) => String(kit.name).toLowerCase() === String(name ?? '').toLowerCase()) ?? null;

/** A role mention renders as its name, so the owner never sees a raw id. */
const roleLabel = (roleId) => (roleId ? `<@&${roleId}>` : 'Everyone');

/**
 * /kit-panel admin surface, built like the game kit editor: pick a kit from the
 * server, set a price and a role. No console command and no id is typed.
 */
/**
 * Triggers a kit can use, as a menu of quick chats. Rust Console has no chat
 * commands, so a typed `!word` is not offered.
 */
export function kitTriggerOptions(kit) {
  const choices = [
    { label: 'No trigger', value: 'kit-trigger:none' },
    { label: 'Quick chat: I need Wood', value: 'kit-trigger:phrase:I need Wood' },
    { label: 'Quick chat: I need Stone', value: 'kit-trigger:phrase:I need Stone' },
    { label: 'Quick chat: I need Metal Fragments', value: 'kit-trigger:phrase:I need Metal Fragments' },
    { label: 'Quick chat: I need Scrap', value: 'kit-trigger:phrase:I need Scrap' },
    { label: 'Quick chat: Can I Build Around Here?', value: 'kit-trigger:phrase:Can I Build Around Here?' },
  ];
  // Keep the saved trigger visible even when it is not one of the presets. A
  // chat word saved before this change is not offered: it cannot fire.
  if (kit?.bind && !String(kit.bind).startsWith('!') && !choices.some((choice) => choice.value.endsWith(`:${kit.bind}`))) {
    choices.push({ label: `Saved: ${String(kit.bind).slice(0, 70)}`, value: `kit-trigger:saved:${kit.bind}`.slice(0, 100) });
  }
  return choices.map((choice) => ({ ...choice, default: kit?.bind ? choice.value.endsWith(`:${kit.bind}`) : choice.value === 'kit-trigger:none' }));
}

export default {
  id: 'kit-panel',
  async render({ ctx, params }) {
    assertOwnerAdmin(ctx, 'Only the server owner and admins can use Kit Card Studio.');
    const kits = getGuildSettings(ctx.guildId).misc.kits ?? [];

    if (params.pick) {
      let names = [];
      let failure = null;
      try {
        const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
        names = await serverKitNames({ connection });
      } catch (error) {
        failure = error.message;
      }
      const registered = new Set(kits.map((kit) => String(kit.name).toLowerCase()));
      const available = names.filter((name) => !registered.has(name.toLowerCase())).slice(0, 25);

      const embed = buildEmbed({
        title: '🎒 Pick a kit from the game',
        color: failure ? COLORS.warning : COLORS.gold,
        description: failure
          ? `The server did not answer: ${failure}\nMake sure the Rust server is connected, then try again.`
          : available.length
            ? 'These kits exist in the game and are not in AstroBot yet. Pick one, then set its price and role. Kit contents stay in the game.'
            : 'Every kit on the server is already in AstroBot. Make a new kit in game, then press **Refresh**.',
        footer: 'Kit names come from the server kit list',
      });

      const controls = [];
      if (available.length) {
        controls.push(
          row(
            stringSelect({
              id: customId('kit', 'pick'),
              placeholder: 'Choose a kit to add',
              options: available.map((name) => ({ label: name.slice(0, 100), value: name.slice(0, 100) })),
            }),
          ),
        );
      }
      controls.push(row(button({ id: customId('kit', 'add'), label: 'Refresh list', emoji: icon('refresh') })));
      controls.push(row(button({ id: customId('kit', 'list'), label: 'Back to kits', emoji: icon('back') })));
      return { embeds: [embed], components: controls };
    }

    const selected = findKit(kits, params.kit);
    if (selected) {
      const removing = Boolean(params.confirm);
      const embed = buildEmbed({
        title: `🎒 ${selected.name}`,
        color: removing ? COLORS.warning : COLORS.gold,
        description: removing
          ? `Press **Yes, remove** to delete **${selected.name}** from AstroBot. The kit stays in the game.`
          : params.notice ?? 'Set the price and the role that may claim this kit. The kit contents are made in the game.',
        fields: [
          { name: 'Price', value: selected.price ? formatCoins(selected.price) : 'Free', inline: true },
          { name: 'Role', value: roleLabel(selected.roleId), inline: true },
          {
            name: 'Cooldown',
            value: Number(selected.cooldownMinutes) > 0 ? `${Number(selected.cooldownMinutes)} min` : 'None',
            inline: true,
          },
          {
            name: 'Server cooldown',
            value: Number(selected.serverCooldownMinutes) > 0 ? `${Number(selected.serverCooldownMinutes)} min` : 'None',
            inline: true,
          },
          {
            name: 'Messages',
            value: selected.claimMessage || selected.cooldownMessage ? 'Custom claim and cooldown text set' : 'Default text',
            inline: true,
          },
          {
            name: 'Trigger',
            value: selected.emoteBind
              ? `Emote bind: **${selected.emoteBind.emoteLabel}** (cooldown ${
                  Number(selected.emoteBind.cooldownMinutes) > 0 ? `${Number(selected.emoteBind.cooldownMinutes)} min` : 'none'
                })`
              : selected.bind
                ? selected.bind.startsWith('!')
                  ? `Chat word \`${selected.bind}\` (does not work on console)`
                  : `Quick chat: \`${selected.bind}\``
                : 'None',
            inline: true,
          },
          {
            name: 'Contents',
            value:
              Array.isArray(selected.items) && selected.items.length
                ? truncate(
                    selected.items
                      .map((item) => `**${item.name}** x${item.amount}${Number(item.skin) > 0 ? ` · skin ${item.skin}` : ''}`)
                      .join('\n'),
                    1024,
                  )
                : `Set in the game kit **${selected.name}**. AstroBot calls that kit, so changing the kit in game changes what players get here.`,
          },
        ],
        footer: 'No console command is needed',
      });

      const controls = removing
        ? [
            row(
              button({
                id: customId('kit', 'confirmremove', selected.name),
                label: 'Yes, remove',
                emoji: icon('trash'),
                style: ButtonStyle.Danger,
              }),
              button({ id: customId('kit', 'manage', selected.name), label: 'Cancel' }),
            ),
          ]
        : [
            row(
              button({ id: customId('kit', 'price', selected.name), label: 'Set price', emoji: icon('wallet') }),
              button({ id: customId('kit', 'bind', selected.name), label: 'Trigger phrase', emoji: icon('edit') }),
              button({ id: customId('kit', 'limits', selected.name), label: 'Cooldown & messages', emoji: icon('streak') }),
              button({
                id: customId('kit', 'remove', selected.name),
                label: 'Remove kit',
                emoji: icon('trash'),
                style: ButtonStyle.Danger,
              }),
              button({ id: customId('kit', 'list'), label: 'All kits', emoji: icon('back') }),
            ),
            row(
              stringSelect({
                id: customId('kit', 'bindpick', selected.name),
                placeholder: selected.bind ? `Trigger: ${selected.bind}` : 'Pick a claim trigger',
                min: 1,
                max: 1,
                options: kitTriggerOptions(selected),
              }),
            ),
            row(
              roleSelect({
                id: customId('kit', 'role', selected.name),
                placeholder: selected.roleId ? 'Change the role needed for this kit' : 'Optional: role needed for this kit',
              }),
            ),
            row(
              button({ id: customId('kit', 'rename', selected.name), label: 'Rename kit', emoji: icon('config') }),
              button({
                id: customId('kit', 'roleclear', selected.name),
                label: 'Clear role',
                emoji: icon('close'),
                disabled: !selected.roleId,
              }),
            ),
            navRow({ showRefresh: false }),
          ];

      return { embeds: [embed], components: controls };
    }

    const embed = buildEmbed({
      title: '🎒 Kit Manager',
      color: COLORS.gold,
      description:
        params.notice ??
        'Pick kits from the game, set a price, role, trigger and cooldowns. Use **Visual Kit Builder** to build a kit loadout and card. No console command is needed.',
      fields: [
        {
          name: `Kits (${kits.length})`,
          value:
            truncate(
              kits
                .map(
                  (kit) =>
                    `**${kit.name}** · ${kit.price ? formatCoins(kit.price) : 'free'} · ${roleLabel(kit.roleId)}${
                      kit.bind ? ` · \`${kit.bind}\`` : ''
                    }`,
                )
                .join('\n'),
              1024,
            ) || 'No kits yet. Press **Register kit** and pick one from the game.',
        },
      ],
      footer: 'Kit contents are made in the game; AstroBot only calls the kit',
    });

    const controls = [
      row(
        button({ id: customId('kit', 'add'), label: 'Register kit', emoji: icon('plus'), style: ButtonStyle.Success }),
        button({ id: customId('kit', 'sync'), label: 'Sync from game', emoji: icon('refresh'), style: ButtonStyle.Primary }),
        button({ id: customId('ppanel', 'open'), label: 'Player view', emoji: icon('profile') }),
        button({ id: customId('kbuilder', 'open'), label: 'Visual Kit Builder', emoji: icon('palette'), style: ButtonStyle.Primary }),
      ),
    ];

    if (kits.length) {
      controls.push(
        row(
          stringSelect({
            id: customId('kit', 'manage'),
            placeholder: 'Manage a kit',
            options: kits.slice(0, 25).map((kit) => ({
              label: String(kit.name).slice(0, 100),
              value: String(kit.name).slice(0, 100),
              description: `${kit.price ? formatCoins(kit.price) : 'free'} · ${kit.roleId ? 'role set' : 'everyone'}`.slice(0, 100),
            })),
          }),
        ),
      );
    }

    controls.push(navRow({ backPanel: 'admin-hub', refreshArgs: ['kit-panel'] }));
    return { embeds: [embed], components: controls };
  },
};
