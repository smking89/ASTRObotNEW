import { MessageFlags, PermissionFlagsBits, TextInputStyle } from 'discord.js';
import {
  createTicket,
  getTicket,
  listOpenTickets,
  listTickets,
  openTicketsFor,
} from '../db/repositories/tickets.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { modal, customId } from '../ui/components.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { relativeTimestamp, truncate } from '../utils/format.js';
import { archiveTicketChannel, openTicketChannel } from '../services/ticket-service.js';
import { SUPPORT } from '../config/support.js';

/** Ticket intakes; the key is stored on the ticket row. */
const CATEGORIES = {
  bug: { label: 'Bug report', title: 'Bug Report', emoji: '❗' },
  appeal: { label: 'Ban appeal', title: 'Ban Appeal', emoji: '🔒' },
  refund: { label: 'Refund request', title: 'Refund', emoji: '📦' },
  tech: { label: 'Tech help', title: 'Tech Help', emoji: '🛠️' },
  bot: { label: 'Bot help', title: 'Bot Help', emoji: '🤖' },
  help: { label: 'Player help', title: 'Player Help', emoji: '❓' },
  general: { label: 'Support ticket', title: 'Support Ticket', emoji: '🎫' },
};

function canManageTickets(ctx, settings) {
  const roleIds = new Set(
    [settings.tickets.staffRoleId, ...(settings.tickets.supportRoleIds ?? [])].filter(Boolean),
  );
  if (roleIds.size > 0 && ctx.member?.roles?.cache) {
    if ([...roleIds].some((roleId) => ctx.member.roles.cache.has(roleId))) return true;
  }
  return Boolean(ctx.member?.permissions?.has?.(PermissionFlagsBits.ManageGuild));
}

/** Closed tickets are a private archive for bot owners and admins only. */
function canSeeClosedArchive(ctx, settings) {
  const roleId = settings.tickets?.botOwnerRoleId;
  if (roleId && ctx.member?.roles?.cache?.has?.(roleId)) return true;
  return Boolean(
    ctx.member?.permissions?.has?.(PermissionFlagsBits.Administrator) ||
      ctx.member?.permissions?.has?.(PermissionFlagsBits.ManageGuild),
  );
}

/** /support panel buttons and the pre-ticket modal. */
export default {
  id: 'ticket',
  access: 'player',
  async execute(ctx) {
    const [action, categoryArg] = ctx.args;
    const settings = getGuildSettings(ctx.guildId);

    if (action === 'list') {
      if (!canManageTickets(ctx, settings)) throw new ValidationError('Only staff can view the support queue.');
      const tickets = listOpenTickets(ctx.guildId, 15);
      return ctx.reply({
        embeds: [
          buildEmbed({
            title: 'Support queue',
            color: COLORS.info,
            description:
              truncate(tickets.map((ticket) => `\`${ticket.id}\` · <@${ticket.owner_id}> · ${ticket.subject}`).join('\n'), 4000) ||
              'The queue is empty.',
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (action === 'closed') {
      if (!canSeeClosedArchive(ctx, settings)) {
        throw new ValidationError('Only bot owners and admins can view the closed-ticket archive.');
      }
      const closed = listTickets(ctx.guildId, { status: 'closed', limit: 15 });
      return ctx.reply({
        embeds: [
          buildEmbed({
            title: '🛑 Closed tickets',
            color: COLORS.info,
            description:
              truncate(
                closed
                  .map(
                    (ticket) =>
                      `\`${ticket.id}\` · **${ticket.subject}** · <@${ticket.owner_id}> · closed ${relativeTimestamp(ticket.closed_at, 'R')}`,
                  )
                  .join('\n'),
                4000,
              ) || 'No closed tickets yet.',
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (action === 'close') {
      const ticket = getTicket(categoryArg);
      if (!ticket) throw new ValidationError('That ticket was not found.');
      if (ticket.status !== 'open') throw new ValidationError('That ticket is already closed.');
      if (ticket.owner_id !== ctx.userId && !canManageTickets(ctx, settings)) {
        throw new ValidationError('Only the ticket owner or staff can close this ticket.');
      }

      await archiveTicketChannel({
        guild: ctx.guild,
        channel: ctx.channel,
        ticket,
        closedBy: ctx.userId,
        settings,
      });

      return ctx.reply({
        embeds: [
          buildEmbed({
            description: `🔒 ${SUPPORT.closedReply}`,
            color: COLORS.success,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (action === 'open') {
      const category = categoryArg && categoryArg in CATEGORIES ? categoryArg : 'general';
      const meta = CATEGORIES[category];

      const existing = openTicketsFor(ctx.guildId, ctx.userId);
      if (existing.length >= Number(settings.tickets.maxOpenPerUser ?? 1)) {
        throw new ValidationError('You already have an open ticket.');
      }

      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('ticket', 'open', category),
            title: meta.title,
            fields: [
              {
                id: 'server',
                label: 'Server name / ID',
                required: true,
                maxLength: 100,
                placeholder: 'Your Rust server name or Discord server ID',
              },
              {
                id: 'gamertag',
                label: 'Gamertag',
                required: true,
                maxLength: 100,
                placeholder: 'The gamertag on your account',
              },
              {
                id: 'details',
                label: 'Describe the issue',
                style: TextInputStyle.Paragraph,
                required: true,
                maxLength: 1500,
              },
            ],
          }),
        );
      }

      const answers = {
        server: String(ctx.option('server') ?? '').trim(),
        gamertag: String(ctx.option('gamertag') ?? '').trim(),
        details: String(ctx.option('details') ?? '').trim(),
      };
      if (!answers.server || !answers.gamertag || !answers.details) {
        throw new ValidationError('Fill in every field before you open the ticket.');
      }

      const subject = truncate(`${meta.label} · ${answers.gamertag}`, 80);
      const ticket = createTicket({ guildId: ctx.guildId, ownerId: ctx.userId, subject, category });
      const channel = await openTicketChannel({
        guild: ctx.guild,
        member: ctx.member,
        ticket,
        meta,
        answers,
        settings,
      });

      return ctx.reply({
        embeds: [
          buildEmbed({
            description: channel
              ? `${meta.emoji} **${meta.label}** ticket \`${ticket.id}\` created in <#${channel.id}>.\n${SUPPORT.privacyFooter}`
              : `${meta.emoji} **${meta.label}** ticket \`${ticket.id}\` created, but the ticket channels are not set up. Ask an admin to run \`/support-setup\`.`,
            color: COLORS.success,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    return ctx.panel('support');
  },
};
