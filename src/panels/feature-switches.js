import { ButtonStyle } from 'discord.js';
import { CONFIG_SECTIONS } from '../config/settings-schema.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { getPath } from '../utils/object.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, row, stringSelect } from '../ui/components.js';

import { icon } from '../ui/icons.js';
/** The same boolean switches the config editor uses, so the two cannot drift. */
const SWITCHES = CONFIG_SECTIONS.features.fields.filter((field) => field.type === 'boolean');

const isOn = (settings, field) => getPath(settings, field.path) !== false;

/** Server-owner panel: turn each feature on or off for this server only. */
export default {
  id: 'feature-switches',
  async render({ ctx, params = {} }) {
    const settings = ctx.guildConfig ?? getGuildSettings(ctx.guildId);
    const backPanel = params.backPanel ?? 'admin-hub';
    const onCount = SWITCHES.filter((field) => isOn(settings, field)).length;

    const fields = SWITCHES.map((field) => ({
      name: field.label,
      value: isOn(settings, field) ? '✅ On' : '❌ Off',
      inline: true,
    }));

    const embed = buildEmbed({
      title: '⚙️ Feature switches',
      color: COLORS.brand,
      description:
        params.notice ??
        `Turn features on or off for **${ctx.guild?.name ?? 'this server'}** only. A switch changes the commands, panels and feeds for this server. It does not change any other server.`,
      fields,
      footer: `${onCount}/${SWITCHES.length} on · saved immediately`,
    });

    return {
      embeds: [embed],
      components: [
        row(
          stringSelect({
            id: customId('feature-switches', 'toggle', backPanel),
            placeholder: 'Choose a feature to turn on or off',
            options: SWITCHES.slice(0, 25).map((field) => ({
              label: field.label,
              value: field.path,
              description: isOn(settings, field) ? 'On · choose to turn off' : 'Off · choose to turn on',
            })),
          }),
        ),
        row(
          button({ id: customId('nav', 'back', backPanel), label: 'Back', emoji: icon('back') }),
          button({ id: customId('feature-switches', 'refresh', backPanel), label: 'Refresh', emoji: icon('refresh') }),
          button({ id: customId('nav', 'close'), label: 'Close', emoji: icon('close'), style: ButtonStyle.Danger }),
        ),
      ],
    };
  },
};

export { SWITCHES };
