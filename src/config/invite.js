import { COLORS } from './constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { linkButton, row } from '../ui/components.js';

import { icon } from '../ui/icons.js';
/** Bot invite card. The URL needs no login state, so it is safe to cache. */
export function botInviteUrl(clientId = process.env.DISCORD_CLIENT_ID || process.env.CLIENT_ID) {
  if (!clientId) return null;
  // Administrator: the bot needs channel, role, emoji and message management.
  return `https://discord.com/oauth2/authorize?client_id=${clientId}&permissions=8&scope=bot%20applications.commands`;
}

export function invitePayload() {
  const url = botInviteUrl();
  const embed = buildEmbed({
    title: '➕ Add AstroBot to your server',
    color: COLORS.brand,
    description: [
      'AstroBot runs Rust servers: wipes, kits, shop, tickets, analytics and partner boards.',
      '',
      '**How to add it**',
      '1. Press **Add to server**.',
      '2. Pick your server and approve the permissions.',
      '3. Run `/server template` in your server to build the channels and panels.',
      '',
      'You need the **Manage Server** permission to add a bot.',
    ].join('\n'),
    fields: [{ name: 'Permissions', value: 'Administrator, so every panel and channel tool works.', inline: false }],
    footer: 'AstroBot invite',
  });

  const components = url ? [row(linkButton({ label: 'Add to server', url, emoji: icon('plus') }))] : [];
  return { embeds: [embed], components };
}
