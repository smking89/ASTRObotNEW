import { ButtonStyle } from 'discord.js';
import { getLink } from '../db/repositories/links.js';
import { listPendingSummonRequests } from '../db/repositories/unified-actions.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { truncate } from '../utils/format.js';

const PAGE_SIZE = 4;

/** /player-panel → Pending Summons: every unexpired request with Accept/Decline buttons. */
export default {
  id: 'summons',
  async render({ ctx, params }) {
    const pending = listPendingSummonRequests(ctx.guildId, ctx.userId).map((request) => ({
      ...request,
      fromGamertag: getLink(ctx.guildId, request.from_user_id)?.gamertag ?? 'Teammate',
    }));
    const pages = Math.max(1, Math.ceil(pending.length / PAGE_SIZE));
    const requested = Math.max(1, Math.trunc(Number(params.page) || 1));
    const page = Math.min(requested, pages);
    const start = (page - 1) * PAGE_SIZE;
    const requests = pending.slice(start, start + PAGE_SIZE);

    const lines = requests.map(
      (request, index) =>
        `${start + index + 1}. **${request.fromGamertag}** · expires <t:${Math.floor(Number(request.expires_at) / 1000)}:R>`,
    );

    const embed = buildEmbed({
      title: `${icon('mail')} Pending Summons`,
      color: COLORS.brand,
      description:
        params.notice ??
        'Accept a summon to teleport to the requester. Decline removes the request. All unexpired requests are listed here.',
      fields: [
        {
          name: `Pending requests · ${pending.length}`,
          value: truncate(lines.join('\n'), 1024) || 'No pending summon requests.',
        },
      ],
      footer: `Page ${page}/${pages} · ${pending.length} pending request${pending.length === 1 ? '' : 's'}`,
    });

    const controls = [];
    for (let index = 0; index < requests.length; index += 2) {
      const pair = requests.slice(index, index + 2);
      controls.push(
        row(
          ...pair.flatMap((request, offset) => {
            const number = start + index + offset + 1;
            return [
              button({
                id: customId('summons', 'accept', request.id, String(page)),
                label: `Accept ${number}`,
                emoji: icon('check'),
                style: ButtonStyle.Success,
              }),
              button({
                id: customId('summons', 'decline', request.id, String(page)),
                label: `Decline ${number}`,
                emoji: icon('close'),
                style: ButtonStyle.Danger,
              }),
            ];
          }),
        ),
      );
    }

    const pageButtons =
      pages > 1
        ? [
            button({
              id: customId('summons', 'page', String(page - 1)),
              label: 'Previous',
              emoji: icon('back'),
              disabled: page <= 1,
            }),
            button({
              id: customId('summons', 'page', String(page + 1)),
              label: 'Next',
              emoji: icon('play'),
              disabled: page >= pages,
            }),
          ]
        : [];

    controls.push(navRow({ backPanel: 'player-panel', extra: pageButtons }));
    return { embeds: [embed], components: controls };
  },
};
