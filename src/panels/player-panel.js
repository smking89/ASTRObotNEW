import { ButtonStyle } from 'discord.js';
import { getLink } from '../db/repositories/links.js';
import { getTeamForUser } from '../db/repositories/teams.js';
import { HUB_PLAYER_DESTINATIONS } from '../config/panel-hub.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, row, stringSelect } from '../ui/components.js';
import { entryEmoji, icon } from '../ui/icons.js';
import { truncate } from '../utils/format.js';

/** /player-panel: one player home for every player panel and action. */
export default {
  id: 'player-panel',
  async render({ ctx, params = {} }) {
    const link = getLink(ctx.guildId, ctx.userId);
    const team = getTeamForUser(ctx.guildId, ctx.userId);

    const embed = buildEmbed({
      title: '🎮 Player Panel',
      color: COLORS.brand,
      description:
        params.notice ??
        'Everything a player needs in one place: teleports and raid alerts, daily rewards, kits and Dial-A-Ride, shop, market, games, teams, events and support. Choose a section from the menu.',
      fields: [
        {
          name: 'Game account',
          value: link
            ? `Linked as **${link.gamertag}** (${link.platform ?? 'console'})`
            : 'Not linked. Run `/link` while online on the Rust server to link your gamertag.',
          inline: true,
        },
        {
          name: 'Team',
          value: team ? `**${team.name}**` : 'Use **Teams** to create or join a team.',
          inline: true,
        },
        {
          name: 'Sections',
          value: truncate(
            HUB_PLAYER_DESTINATIONS.map((entry) => {
              const mark = entryEmoji(entry);
              return `${mark ? `${mark} ` : ''}**${entry.label}**`;
            }).join(' · '),
            1024,
          ),
        },
      ],
      footer: 'AstroBot panel · player',
    });

    return {
      embeds: [embed],
      components: [
        row(
          stringSelect({
            id: customId('hub', 'menu', 'hub'),
            placeholder: 'Choose a player section',
            options: HUB_PLAYER_DESTINATIONS.slice(0, 25).map((entry) => ({
              label: entry.label,
              value: entry.id,
              description: entry.description,
              emoji: entryEmoji(entry),
            })),
          }),
        ),
        row(
          button({ id: customId('openpanel', 'claim'), label: 'Daily & Kits', emoji: icon('rewards'), style: ButtonStyle.Success }),
          button({ id: customId('openpanel', 'shop'), label: 'Shop', emoji: icon('shop') }),
          button({ id: customId('openpanel', 'play'), label: 'Games', emoji: icon('games') }),
          button({ id: customId('openpanel', 'support'), label: 'Support', emoji: icon('ticket') }),
          button({ id: customId('nav', 'close'), label: 'Close', emoji: icon('close'), style: ButtonStyle.Danger }),
        ),
      ],
    };
  },
};
