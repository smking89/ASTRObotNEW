import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import {
  GENERAL_PLACEHOLDERS,
  LEGACY_PLACEHOLDERS,
  PVE_PLACEHOLDERS,
  PVP_PLACEHOLDERS,
} from '../services/rcon/placeholders.js';

const codeList = (tokens) => tokens.map((token) => `\`${token}\``).join(', ');

export function placeholdersPayload() {
  return {
    embeds: [
      buildEmbed({
        title: 'Killfeed Placeholders',
        color: COLORS.brand,
        description: [
          'Use these tokens in the killfeed layouts in `/config` → Killfeed, or in the local and global killfeed and game chat templates. Unknown tokens stay visible so typos are easy to spot.',
          'Example: `{KillerPlayerName} killed {VictimPlayerName} from {Distance}`',
        ].join('\n\n'),
        fields: [
          { name: 'General Placeholders', value: codeList(GENERAL_PLACEHOLDERS), inline: false },
          { name: 'PvP Stat Placeholders', value: codeList(PVP_PLACEHOLDERS), inline: false },
          { name: 'PvE Stat Placeholders', value: codeList(PVE_PLACEHOLDERS), inline: false },
          { name: 'Legacy and Game Feed Tokens', value: codeList(LEGACY_PLACEHOLDERS), inline: false },
          {
            name: 'Formatting',
            value: [
              '- Use `{KillerPlayerName}` and `{VictimPlayerName}` for names.',
              '- Ratios like `{KillerKD}` are rounded to 2 decimals.',
              '- PvE K/D uses PvE kills and PvE deaths; PvP K/D uses PvP kills and PvP deaths.',
              '- A template containing a PvE stat placeholder replaces the stock message for PvE events.',
            ].join('\n'),
            inline: false,
          },
          {
            name: 'Wallet and Distance',
            value: [
              '- `{Currency}`, `{KillerWallet}` and `{VictimWallet}` use the linked players and your guild economy settings.',
              '- `{Stolen}` shows the amount taken from the victim wallet on that kill.',
              '- `{Distance}` shows killer-to-victim meters when tracked, or `Mystery Box` when no distance is available.',
              '- Game chat accepts colour tags like `<#FF5555>` before text.',
            ].join('\n'),
            inline: false,
          },
        ],
        footer: 'AstroBot · placeholders · /placeholders',
      }),
    ],
    flags: MessageFlags.Ephemeral,
  };
}

/** /placeholders: list every killfeed and game-feed placeholder token. */
export default {
  data: new SlashCommandBuilder()
    .setName('placeholders')
    .setDescription('List every killfeed and game-feed placeholder token.')
    .setDMPermission(false),
  access: 'player',
  async execute(ctx) {
    return ctx.reply(placeholdersPayload());
  },
};
