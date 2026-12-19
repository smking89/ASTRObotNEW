import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import {
  CUSTOM_EVENT_DEFS,
  CUSTOM_EVENT_TYPES,
  activeCustomEvents,
  activeEventSummary,
  boothEventStatus,
  customEventProblems,
  eventConfigSummary,
  eventDef,
  eventStartBlockProblem,
  getCustomEventConfig,
  isParticipant,
  isSignedUp,
  listCustomEventConfigs,
  listEventSignups,
} from '../services/custom-event-service.js';
import { activeTheBoothRound } from '../services/the-booth-service.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect, userSelect } from '../ui/components.js';
import { icon } from '../ui/icons.js';
function isAdmin(ctx) {
  return Boolean(ctx.grants?.has?.('admin') || ctx.grants?.has?.('restricted'));
}

/** /events panel: players join events; admins configure and run them. */
export default {
  id: 'events',
  async render({ ctx, params = {} }) {
    const selected = eventDef(params.event)?.id ?? 'node_pyramid';
    const def = eventDef(selected);
    const configs = listCustomEventConfigs(ctx.guildId);
    const config = configs.find((entry) => entry.type === selected) ?? getCustomEventConfig(ctx.guildId, selected);
    const activeEvents = activeCustomEvents(ctx.guildId);
    const selectedActiveEvent = activeEvents.find((entry) => entry.event_type === selected) ?? null;
    const boothRound = activeTheBoothRound(ctx.guildId);
    const admin = isAdmin(ctx);

    const selectedActive = Boolean(selectedActiveEvent);
    const participant = selectedActiveEvent ? isParticipant(selectedActiveEvent.id, ctx.userId) : false;
    const signedUp = isSignedUp(ctx.guildId, selected, ctx.userId);
    const signups = listEventSignups(ctx.guildId, selected);
    const summary = activeEventSummary(ctx.guildId);

    const fields = [
      { name: 'Active event', value: summary.line, inline: false },
      {
        name: `${def.emoji} ${def.label}`,
        value: def.description,
        inline: false,
      },
    ];

    if (def.booth) {
      fields.push({
        name: 'Status',
        value: boothRound
          ? `Round running · **${boothRound.outcomes.length}** roll(s) · about **${Math.max(0, Math.ceil((boothRound.endsAt - Date.now()) / 60_000))} min** left.`
          : 'No Booth round is running.',
        inline: true,
      });
      fields.push({
        name: 'Joined queue',
        value: `${signups.length + (participant ? 1 : 0)} player(s)${signedUp ? ' · you are in' : ''}`,
        inline: true,
      });
    } else {
      const problems = customEventProblems(selected, config);
      fields.push({
        name: 'Status',
        value: config.enabled ? (problems.length ? `⚠️ ${problems[0]}` : 'Ready') : 'Off',
        inline: true,
      });
      fields.push({
        name: 'Prize',
        value: config.prize > 0 ? `${config.prize} coins` : 'No coin prize',
        inline: true,
      });
      fields.push({
        name: 'Length',
        value: `${config.durationMinutes} min`,
        inline: true,
      });
      fields.push({
        name: 'Points',
        value: eventConfigSummary(config, selected),
        inline: false,
      });
    }

    fields.push({
      name: 'Your entry',
      value: selectedActive
        ? participant
          ? 'You joined the running event.'
          : 'You are not in the running event.'
        : signedUp
          ? 'You joined the next event.'
          : def.booth
            ? 'The Booth is played in game. Press Join to mark yourself ready.'
            : 'Press Join to enter the next event.',
      inline: true,
    });

    fields.push({
      name: 'All events',
      value: CUSTOM_EVENT_TYPES.map((type) => {
        const entry = CUSTOM_EVENT_DEFS[type];
        const entryConfig = configs.find((item) => item.type === type);
        const status = entry.booth
          ? boothRound
            ? 'running'
            : 'ready'
          : !entryConfig?.enabled
            ? 'off'
            : customEventProblems(type, entryConfig).length
              ? 'needs setup'
              : activeEvents.some((entry) => entry.event_type === type)
                ? 'running'
                : 'ready';
        return `${entry.emoji} **${entry.label}** · ${status}`;
      }).join('\n'),
      inline: false,
    });

    if (params.notice) fields.unshift({ name: 'Notice', value: params.notice, inline: false });

    const embed = buildEmbed({
      title: '🎪 Server Events',
      color: summary.active ? COLORS.success : COLORS.brand,
      description:
        'Join a custom event. Admins can configure points with **Gather POS**, change rewards and start events. The Booth game settings live here too, in the Events panel.',
      fields,
      footer: admin ? 'Admin controls are visible' : 'Events open · pick an event to join'
    });

    const controls = [
      row(
        stringSelect({
          id: customId('events', 'pick'),
          placeholder: 'Choose an event',
          options: CUSTOM_EVENT_TYPES.map((type) => {
            const entry = CUSTOM_EVENT_DEFS[type];
            const entryConfig = configs.find((item) => item.type === type);
            const entryStatus = entry.booth
              ? boothRound
                ? 'Running now'
                : 'Booth game'
              : !entryConfig?.enabled
                ? 'Off'
                : customEventProblems(type, entryConfig).length
                  ? 'Needs setup'
                  : activeEvents.some((entry) => entry.event_type === type)
                    ? 'Running now'
                    : 'Ready to join';
            return {
              label: entry.label,
              value: type,
              description: entryStatus,
              emoji: entry.emoji,
              default: type === selected,
            };
          }),
        }),
      ),
    ];

    if (params.pickWinner && selectedActiveEvent && admin) {
      controls.push(
        row(
          userSelect({
            id: customId('events', 'winnerpick', selected),
            placeholder: 'Pick the event winner',
          }),
        ),
      );
    }

    const playerButtons = [
      button({
        id: customId('events', 'join', selected),
        label: def.booth ? 'Join' : participant || signedUp ? 'Joined' : 'Join',
        emoji: icon('check'),
        style: ButtonStyle.Success,
        disabled: (!def.booth && !config.enabled) || participant || signedUp,
      }),
      button({
        id: customId('events', 'leave', selected),
        label: 'Leave',
        emoji: icon('back'),
        disabled: !participant && !signedUp,
      }),
    ];

    if (selectedActiveEvent?.event_type === 'bridge_building' && participant) {
      playerButtons.push(
        button({
          id: customId('events', 'finish', 'bridge_building'),
          label: 'I Finished',
          emoji: icon('check'),
          style: ButtonStyle.Primary,
        }),
      );
    }
    if (selectedActiveEvent?.event_type === 'treasure_hunt' && participant) {
      playerButtons.push(
        button({
          id: customId('events', 'claim', 'treasure_hunt'),
          label: 'Claim Treasure',
          emoji: icon('trophy'),
          style: ButtonStyle.Primary,
        }),
      );
    }
    if (selectedActiveEvent?.event_type === 'vehicle_rally' && participant) {
      playerButtons.push(
        button({
          id: customId('events', 'checkpoint', 'vehicle_rally'),
          label: 'Rally Checkpoint',
          emoji: icon('map'),
          style: ButtonStyle.Primary,
        }),
      );
    }

    playerButtons.push(
      button({ id: customId('events', 'refresh', selected), label: 'Refresh', emoji: icon('refresh') }),
    );
    controls.push(row(...playerButtons));

    if (admin) {
      const adminButtons = [
        button({
          id: customId('events', 'config', selected),
          label: def.booth ? 'Booth settings' : 'Configure',
          emoji: icon('config'),
        }),
      ];

      const startProblem = def.booth ? (boothRound ? 'A round is running.' : null) : eventStartBlockProblem(ctx.guildId, selected, config);
      if (def.booth ? boothRound : selectedActive) {
        adminButtons.push(
          button({
            id: customId('events', 'stop', selected),
            label: def.booth ? 'Stop Booth' : 'End event',
            emoji: icon('stop'),
            style: ButtonStyle.Danger,
          }),
        );
      } else {
        adminButtons.push(
          button({
            id: customId('events', 'start', selected),
            label: def.booth ? 'Start Booth' : 'Start event',
            emoji: icon('play'),
            style: ButtonStyle.Success,
            disabled: Boolean(startProblem),
          }),
        );
      }

      if (selectedActiveEvent) {
        adminButtons.push(
          button({
            id: customId('events', 'winner', selected),
            label: 'Declare winner',
            emoji: icon('trophy'),
            style: ButtonStyle.Primary,
          }),
        );
      }

      controls.push(row(...adminButtons));
    }

    controls.push(navRow({ backPanel: 'hub', refreshArgs: ['events'] }));

    return { embeds: [embed], components: controls };
  },
};
