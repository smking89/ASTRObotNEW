import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { findOrpZone, orpConfig, orpHex, orpLimitsText, orpPickOptions, orpStateText } from '../services/orp-zones.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, row, stringSelect } from '../ui/components.js';

import { icon } from '../ui/icons.js';
const onOff = (value) => (value ? 'on' : 'off');

/** /orp panel: players set and remove their dome, staff change the rules. */
export default {
  id: 'orp',
  async render({ ctx, params = {} }) {
    const config = orpConfig(getGuildSettings(ctx.guildId));
    const staff = Boolean(ctx.grants?.has?.('restricted') || ctx.grants?.has?.('admin'));
    const section = params.section ? String(params.section) : null;
    const pick = (action, value = null) => customId('orp', action, ...(value ? [String(value)] : []));
    const toggle = (value) => (value ? ButtonStyle.Success : ButtonStyle.Secondary);

    if (!staff) {
      const mine = await findOrpZone({ guildId: ctx.guildId, userId: ctx.userId });
      return {
        embeds: [
          buildEmbed({
            title: mine ? `🛡️ ORP: ${mine.name}` : '🛡️ Offline raid protection',
            description: [
              params.notice ? `${params.notice}\n` : null,
              mine
                ? `Your dome: **(${mine.x}, ${mine.z})** · radius **${mine.radius} m**.\nState: **${orpStateText(mine, config)}**`
                : config.enabled
                  ? 'No dome yet. Stand at your base and press **Set ORP here**. The bot reads your live position, so you type no numbers.'
                  : 'ORP is turned off on this server. Ask staff to turn it on.',
              '',
              'A dome is **online** while you or a team member play. When the last member leaves it is **pending** for the activation time, then **protected**: building damage is off. It is deleted after the expiry time offline.',
            ]
              .filter(Boolean)
              .join('\n'),
            color: orpHex(mine?.state ?? 'online'),
          }),
        ],
        components: [
          row(
            button({ id: pick('set'), label: 'Set ORP here', emoji: icon('team'), style: ButtonStyle.Success, disabled: !config.enabled }),
            button({ id: pick('remove'), label: 'Remove my dome', emoji: icon('trash'), style: ButtonStyle.Danger, disabled: !mine }),
            button({ id: pick('refresh'), label: 'Refresh', emoji: icon('refresh') }),
          ),
        ],
      };
    }

    if (section) {
      return {
        embeds: [
          buildEmbed({
            title: `ORP · ${orpLimitsText(section)}`,
            description: `Current: **${config[section] ?? 0}**. Pick a new value below.`,
            color: COLORS.brand,
          }),
        ],
        components: [
          row(
            stringSelect({
              id: pick('pick', section),
              placeholder: orpLimitsText(section),
              min: 1,
              max: 1,
              options: orpPickOptions(section).map((value) => ({
                label: String(value),
                // Discord wants select values of 10 characters or more.
                value: `orp-setting:${section}:${value}`,
                default: Number(config[section]) === Number(value),
              })),
            }),
          ),
          row(button({ id: pick('back'), label: 'Back', emoji: icon('back') })),
        ],
      };
    }

    return {
      embeds: [
        buildEmbed({
          title: '🛡️ ORP · offline raid protection',
          description: [
            params.notice ? `${params.notice}\n` : null,
            config.enabled
              ? 'Players make one dome at their base. A dome is **online** while a tracked member plays, **pending** for the activation time after the last member leaves, then **protected** with building damage off. It is deleted after the expiry time offline.'
              : 'ORP is **off**. Turn it on below, then players can press **Set ORP here**.',
            '',
            `Dome radius: **${config.radius} m** · Minimum distance: **${config.minDistance} m**`,
            `Activation: **${config.activationMinutes} min** · Expires: **${config.expiresHours} h**`,
            `Building damage in a protected dome: **${onOff(config.buildingDamage)}** · NPC damage: **${onOff(config.npcDamage)}** · Radiation: **${config.radiation || 'off'}**`,
          ]
            .filter(Boolean)
            .join('\n'),
          color: config.enabled ? COLORS.brand : COLORS.neutral,
        }),
      ],
      components: [
        row(
          button({ id: pick('enabled'), label: config.enabled ? 'ORP: on' : 'ORP: off', style: toggle(config.enabled), emoji: icon('team') }),
          button({ id: pick('buildingDamage'), label: `Building damage: ${onOff(config.buildingDamage)}`, style: toggle(config.buildingDamage) }),
          button({ id: pick('npcDamage'), label: `NPC damage: ${onOff(config.npcDamage)}`, style: toggle(config.npcDamage) }),
        ),
        row(
          button({ id: pick('section', 'radius'), label: `Size: ${config.radius} m` }),
          button({ id: pick('section', 'minDistance'), label: `Spacing: ${config.minDistance} m` }),
          button({ id: pick('section', 'activationMinutes'), label: `Activation: ${config.activationMinutes} min` }),
        ),
        row(
          button({ id: pick('section', 'expiresHours'), label: `Expires: ${config.expiresHours} h` }),
          button({ id: pick('section', 'radiation'), label: `Radiation: ${config.radiation || 'off'}` }),
          button({ id: pick('refresh'), label: 'Refresh', emoji: icon('refresh') }),
        ),
        row(
          button({ id: pick('set'), label: 'Set ORP here', emoji: icon('team'), style: ButtonStyle.Success, disabled: !config.enabled }),
          button({ id: pick('remove'), label: 'Remove my dome', emoji: icon('trash'), style: ButtonStyle.Danger }),
          button({ id: customId('nav', 'close'), label: 'Close', emoji: icon('close'), style: ButtonStyle.Danger }),
        ),
      ],
    };
  },
};
