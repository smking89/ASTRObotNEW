import { ButtonStyle } from 'discord.js';
import { openTicketsFor } from '../db/repositories/tickets.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row } from '../ui/components.js';
import { SUPPORT } from '../config/support.js';

import { icon } from '../ui/icons.js';
/** Bot-owner intakes shown in the private bot-owner channel. */
const OWNER_CATEGORIES = [
  { category: 'bug', label: 'Bug Report', icon: 'warning' },
  { category: 'appeal', label: 'Ban Appeal', icon: 'gavel' },
  { category: 'refund', label: 'Refund', icon: 'refund' },
  { category: 'tech', label: 'Tech Help', icon: 'wrench' },
  { category: 'bot', label: 'Bot Help', icon: 'bot' },
];

/** Player intakes shown in the public player-support channel. */
const PLAYER_CATEGORIES = [
  { category: 'bug', label: 'Bug Report', icon: 'warning' },
  { category: 'appeal', label: 'Ban Appeal', icon: 'gavel' },
  { category: 'refund', label: 'Refund', icon: 'refund' },
  { category: 'tech', label: 'Tech Help', icon: 'wrench' },
];

/**
 * The support card itself. The same payload backs the posted channel card and
 * the ephemeral panel. Bot owners get the full intake; players get four
 * intakes plus the open control. Closed tickets are a private archive and
 * never show as a panel button.
 */
export function supportPayload({ audience = 'player', atLimit = false } = {}) {
  const categories = audience === 'owner' ? OWNER_CATEGORIES : PLAYER_CATEGORIES;
  const options = categories.map((entry) => `${icon(entry.icon)} ${entry.label}`);
  if (audience === 'player') options.push('🎫 OPEN TICKET');

  const embed = buildEmbed({
    title: '🎫  𝙎𝙐𝙋𝙋𝙊𝙍𝙏',
    color: COLORS.info,
    description: 'Need help with bans, bugs, or account issues? Tap a button below to open a private ticket.',
    fields: [{ name: 'Options', value: options.join('\n') }],
    footer: SUPPORT.privacyFooter,
  });

  const controls = [
    row(
      ...categories.map((entry) =>
        button({
          id: customId('ticket', 'open', entry.category),
          label: entry.label,
          emoji: icon(entry.icon),
          style: entry.category === 'appeal' ? ButtonStyle.Danger : ButtonStyle.Secondary,
          disabled: atLimit,
        }),
      ),
    ),
  ];

  if (audience === 'player') {
    controls.push(
      row(
        button({
          id: customId('ticket', 'open', 'general'),
          label: 'OPEN TICKET',
          emoji: icon('ticket'),
          style: ButtonStyle.Success,
          disabled: atLimit,
        }),
      ),
    );
  }

  return { embeds: [embed], components: controls };
}

function isBotOwner(ctx, settings) {
  const roleId = settings.tickets?.botOwnerRoleId;
  return Boolean(roleId && ctx.member?.roles?.cache?.has(roleId));
}

/** /support panel. */
export default {
  id: 'support',
  async render({ ctx }) {
    const settings = getGuildSettings(ctx.guildId);
    const mine = openTicketsFor(ctx.guildId, ctx.userId);
    const atLimit = mine.length >= Number(settings.tickets.maxOpenPerUser ?? 1);
    const payload = supportPayload({ audience: isBotOwner(ctx, settings) ? 'owner' : 'player', atLimit });

    return {
      ...payload,
      components: [...payload.components, navRow({ backPanel: 'hub' })],
    };
  },
};
