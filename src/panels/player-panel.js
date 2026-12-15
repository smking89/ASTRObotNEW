import { ButtonStyle } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { listHomes } from '../db/repositories/homes.js';
import { runtime } from '../core/runtime.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { listLinkedOnlineTeammates } from '../services/action-engine.js';
import { homeSlotLimit } from '../services/tp-service.js';
import { truncate } from '../utils/format.js';

const number = (value) => Math.round(Number(value) * 100) / 100;
const accessLabel = (value) => {
  if (value === false || String(value ?? 'on').toLowerCase() === 'off') return 'Off';
  if (String(value ?? '').toLowerCase() === 'vip') return 'VIP Only';
  return 'On';
};

/** /player-panel: teleport home, team teleports and the kit/DAR shortcut. */
export default {
  id: 'player-panel',
  async render({ ctx, params }) {
    const settings = getGuildSettings(ctx.guildId);
    const homes = listHomes(ctx.guildId, ctx.userId);
    const slotLimit = homeSlotLimit(settings, ctx.member);
    const requestedSlot = Math.trunc(Number(params.homeSlot) || 0);
    const selectedSlot = requestedSlot >= 1 && requestedSlot <= slotLimit ? requestedSlot : Number(homes[0]?.slot ?? 1);
    const home = homes.find((entry) => Number(entry.slot) === selectedSlot) ?? null;
    const connection = runtime.rconManager?.connectionFor?.(ctx.guildId) ?? null;

    let teamInfo = { team: null, teammates: [], offline: false };
    try {
      teamInfo = await listLinkedOnlineTeammates({
        guildId: ctx.guildId,
        userId: ctx.userId,
        connection,
      });
    } catch {
      teamInfo = { team: null, teammates: [], offline: true };
    }

    const teammates = teamInfo.teammates ?? [];
    const requestedId = params.teammateId ? String(params.teammateId) : null;
    const selected = teammates.find((entry) => entry.userId === requestedId) ?? teammates[0] ?? null;
    const teleports = settings.teleports ?? {};
    const combat = settings.combat ?? {};

    const embed = buildEmbed({
      title: '📍 Teleports',
      color: COLORS.brand,
      description:
        params.notice ??
        'Set your home, teleport home, or move between linked online teammates. Every button shares cooldowns and Combat Lock with in-game Quick Chat.',
      fields: [
        {
          name: `Home · slot ${selectedSlot}/${slotLimit}`,
          value: truncate(
            homes.length > 0
              ? `${homes
                  .map(
                    (entry) =>
                      `${Number(entry.slot) === selectedSlot ? '▶ ' : ''}**Slot ${entry.slot}** (${number(entry.x)}, ${number(entry.y)}, ${number(entry.z)}) · <t:${Math.floor(Number(entry.updated_at) / 1000)}:R>`,
                  )
                  .join('\n')}\nStand offset: +0.75 Y.`
              : `No home saved yet in slot ${selectedSlot}. Stand where you want your home and press **Gather POS (Set Home)**.`,
            1024,
          ),
        },
        {
          name: 'Teleport settings',
          value: `TP Home: **${accessLabel(teleports.tpHome)}** · Team TP: **${accessLabel(teleports.teamTp)}** · Team Summon: **${accessLabel(teleports.teamSummon)}**\nWarmup: **${Number(teleports.warmupSeconds ?? 3)}s** · Cooldown: **${Number(teleports.cooldownSeconds ?? 60)}s** · Team cooldown: **${Number(teleports.teamCooldownSeconds ?? 60)}s**\nCombat Lock: **${combat.enabled === false ? 'Off' : `On (${Number(combat.durationSeconds ?? 45)}s)`}**`,
        },
        {
          name: teamInfo.team ? `Team: ${teamInfo.team.name}` : 'Team',
          value: truncate(
            teamInfo.team
              ? teammates.length > 0
                ? teammates.map((entry) => `**${entry.gamertag}**${entry.rank ? ` · ${entry.rank}` : ''}`).join('\n')
                : teamInfo.offline
                  ? 'The Rust server is offline, so the online teammate list is unavailable.'
                  : 'No linked online teammates right now.'
              : 'Join a registered team to use Team TP and Team Summon.',
            1024,
          ),
        },
        {
          name: 'Selected teammate',
          value: selected ? `**${selected.gamertag}**` : 'Pick a teammate from the dropdown below.',
        },
        {
          name: 'Kits & Dial-A-Ride',
          value: 'Use **Claim Kits & Rides** for the Discord fallback kit claim and vehicle summon.',
        },
      ],
      footer: 'Gather POS runs server.printpos and saves Y + 0.75 · Combat Lock is shared with in-game actions',
    });

    const controls = [];
    controls.push(
      row(
        button({
          id: customId('ppanel', 'home-save', String(selectedSlot)),
          label: 'Gather POS (Set Home)',
          emoji: icon('map'),
          style: ButtonStyle.Primary,
        }),
        button({
          id: customId('ppanel', 'home-go', String(selectedSlot)),
          label: 'TP Home',
          emoji: icon('play'),
          disabled: !home,
        }),
        button({
          id: customId('ppanel', 'home-slot', String(selectedSlot)),
          label: `Home Slot ${selectedSlot}/${slotLimit}`,
          emoji: icon('map'),
          disabled: slotLimit <= 1,
        }),
      ),
    );

    if (teammates.length > 0) {
      controls.push(
        row(
          stringSelect({
            id: customId('ppanel', 'teammate-select'),
            placeholder: 'Choose a linked online teammate',
            options: teammates.slice(0, 25).map((entry) => ({
              label: entry.gamertag,
              value: entry.userId,
              description: entry.rank ? `${entry.rank} · linked teammate` : 'linked teammate',
              emoji: icon('team'),
              default: selected?.userId === entry.userId,
            })),
          }),
        ),
      );
    }

    controls.push(
      row(
        button({
          id: customId('ppanel', 'team-tp', selected?.userId ?? 'none'),
          label: 'TP to Teammate',
          emoji: icon('team'),
          disabled: !selected,
        }),
        button({
          id: customId('ppanel', 'team-summon', selected?.userId ?? 'none'),
          label: 'Summon Teammate',
          emoji: icon('mail'),
          disabled: !selected,
        }),
      ),
    );

    controls.push(
      row(
        button({
          id: customId('ppanel', 'open-claim'),
          label: 'Claim Kits & Rides',
          emoji: icon('kit'),
          style: ButtonStyle.Success,
        }),
        button({
          id: customId('nav', 'refresh', 'player-panel'),
          label: 'Refresh',
          emoji: icon('refresh'),
        }),
      ),
    );

    controls.push(navRow({ backPanel: 'player-panel', showRefresh: false }));

    return { embeds: [embed], components: controls };
  },
};
