import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, row, stringSelect } from '../ui/components.js';
import { entryEmoji, icon } from '../ui/icons.js';
import { HUB_MOD_DESTINATIONS, HUB_PLAYER_DESTINATIONS } from '../config/panel-hub.js';

const optionsFor = (entries) =>
  entries.map((entry) => ({
    label: entry.label,
    value: entry.id,
    description: entry.description,
    emoji: entryEmoji(entry),
  }));

/** Player master panel: every player tool, no slash commands. */
export function hubPayload() {
  return {
    embeds: [
      buildEmbed({
        title: '🎮 AstroBot Player Panel',
        color: COLORS.brand,
        description:
          'Everything you can do as a player, without typing a slash command. Pick a destination from the menu below. `/player-panel` opens the same menu.',
        fields: [
          {
            name: '🎮 Player tools',
            value: 'My profile · History · Server timeline · Teleports & Raid · Daily, Kits & Rides · Shop · Marketplace · Free roles · Events · Games · Jackpot · Wallet · Leaderboards · Battle pass · Challenges · Bounties · Teams · LFG · Referrals · Support',
          },
        ],
        footer: 'AstroBot panel · hub · v2',
      }),
    ],
    components: [
      row(
        stringSelect({
          id: customId('hub', 'menu', 'hub'),
          placeholder: 'Player menu — teleports, rewards, kits, games…',
          options: optionsFor(HUB_PLAYER_DESTINATIONS),
        }),
      ),
      row(
        button({ id: customId('openpanel', 'claim'), label: 'Daily & Kits', emoji: icon('rewards'), style: ButtonStyle.Success }),
        button({ id: customId('openpanel', 'shop'), label: 'Shop', emoji: icon('shop') }),
        button({ id: customId('openpanel', 'play'), label: 'Play', emoji: icon('games') }),
        button({ id: customId('openpanel', 'support'), label: 'Support', emoji: icon('ticket') }),
      ),
    ],
  };
}

/** Staff master panel: moderation, staff management, wipes and live server status. */
export function staffHubPayload() {
  return {
    embeds: [
      buildEmbed({
        title: '🛡️ AstroBot Staff Panel',
        color: COLORS.gold,
        description:
          'Staff tools for moderation, staff management, wipes and live server status. These panels are protected: only members with a staff role can open them. Admin tools are in the Admin Panel.',
        fields: [
          {
            name: '🛡️ Staff tools',
            value: HUB_MOD_DESTINATIONS.map((entry) => {
              const mark = entryEmoji(entry);
              return `${mark ? `${mark} ` : ''}${entry.label}`;
            }).join(' · '),
          },
        ],
        footer: 'AstroBot panel · staff hub · v5',
      }),
    ],
    components: [
      row(
        stringSelect({
          id: customId('hub', 'menu', 'staff-hub'),
          placeholder: 'Staff menu — moderation, staff, wipes, status…',
          options: optionsFor(HUB_MOD_DESTINATIONS),
        }),
      ),
      row(
        button({ id: customId('openpanel-admin', 'mod'), label: 'Moderation', emoji: icon('mod') }),
        button({ id: customId('openpanel-admin', 'staff'), label: 'Staff', emoji: icon('staff') }),
        button({ id: customId('openpanel-admin', 'wipe'), label: 'Wipes', emoji: icon('wipe') }),
        button({ id: customId('openpanel-admin', 'status'), label: 'Status', emoji: icon('status') }),
      ),
    ],
  };
}

/** Panel entry: the player master panel templates post. */
export default {
  id: 'hub',
  public: true,
  async render() {
    return hubPayload();
  },
};
