import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import {
  CUSTOM_EVENT_TYPES,
  customEventProblems,
  eventDef,
  getCustomEventConfig,
  saveCustomEventConfig,
} from '../services/custom-event-service.js';
import { lobbyStateFor } from '../services/event-lobby-service.js';
import { importEventConfigText } from '../services/event-config-import.js';
import { buildEmbed } from '../ui/embeds.js';

const EVENT_CHOICES = CUSTOM_EVENT_TYPES.filter((type) => !eventDef(type)?.booth).map((type) => ({
  name: eventDef(type)?.label ?? type,
  value: type,
}));

const OPTION_MAP = {
  interval_minutes: ['intervalMinutes', 'number'],
  min_server_players: ['minServerPlayers', 'number'],
  trigger_mode: ['triggerMode', 'string'],
  lobby_duration_seconds: ['lobbyDurationSeconds', 'number'],
  min_participants: ['minParticipants', 'number'],
  max_participants: ['maxParticipants', 'number'],
  surge_cooldown_minutes: ['surgeCooldownMinutes', 'number'],
  cancel_retry_minutes: ['cancelRetryMinutes', 'number'],
  allow_concurrent: ['allowConcurrent', 'boolean'],
  requires_lobby: ['requiresLobby', 'boolean'],
  enabled: ['enabled', 'boolean'],
};

/** Live admin settings for the 60-second event scheduler and lobby rules. */
export default {
  data: new SlashCommandBuilder()
    .setName('event-config')
    .setDescription('Change event scheduler and lobby rules live, without a restart.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option
        .setName('event')
        .setDescription('Event to configure')
        .setRequired(true)
        .addChoices(...EVENT_CHOICES),
    )
    .addIntegerOption((option) =>
      option
        .setName('interval_minutes')
        .setDescription('Cooldown between runs in minutes (0 = off).')
        .setMinValue(0)
        .setMaxValue(10080),
    )
    .addIntegerOption((option) =>
      option
        .setName('min_server_players')
        .setDescription('Minimum players online to trigger (0 = off).')
        .setMinValue(0)
        .setMaxValue(100),
    )
    .addStringOption((option) =>
      option
        .setName('trigger_mode')
        .setDescription('AND needs time and players. OR needs either one.')
        .addChoices({ name: 'AND — time AND players', value: 'AND' }, { name: 'OR — time OR players', value: 'OR' }),
    )
    .addIntegerOption((option) =>
      option
        .setName('lobby_duration_seconds')
        .setDescription('Lobby sign-up window in seconds (5–3600).')
        .setMinValue(5)
        .setMaxValue(3600),
    )
    .addIntegerOption((option) =>
      option
        .setName('min_participants')
        .setDescription('Minimum lobby sign-ups needed to start (1–100).')
        .setMinValue(1)
        .setMaxValue(100),
    )
    .addIntegerOption((option) =>
      option
        .setName('max_participants')
        .setDescription('Maximum lobby sign-ups, 0 = unlimited (early start when full).')
        .setMinValue(0)
        .setMaxValue(100),
    )
    .addIntegerOption((option) =>
      option
        .setName('surge_cooldown_minutes')
        .setDescription('OR mode player-surge guard in minutes.')
        .setMinValue(0)
        .setMaxValue(10080),
    )
    .addIntegerOption((option) =>
      option
        .setName('cancel_retry_minutes')
        .setDescription('Short retry cooldown after a lobby cancels (minutes).')
        .setMinValue(0)
        .setMaxValue(10080),
    )
    .addBooleanOption((option) =>
      option.setName('requires_lobby').setDescription('Open a timed sign-up lobby before the event starts.'),
    )
    .addBooleanOption((option) =>
      option.setName('allow_concurrent').setDescription('Allow a non-major event to run beside another non-major event.'),
    )
    .addBooleanOption((option) => option.setName('enabled').setDescription('Master switch for automatic scheduling.'))
    .addStringOption((option) =>
      option
        .setName('config')
        .setDescription('Paste YAML or JSON config text to import event settings.')
        .setMaxLength(6000),
    ),
  access: 'admin',
  async execute(ctx) {
    const type = String(ctx.option('event') ?? '');
    const def = eventDef(type);
    if (!def || def.booth) throw new ValidationError('Choose a custom event.');

    const configText = String(ctx.option('config') ?? '').trim();
    const updates = {};
    for (const [optionName, [key, kind]] of Object.entries(OPTION_MAP)) {
      const raw = ctx.option(optionName);
      if (raw === undefined || raw === null) continue;
      if (kind === 'boolean') updates[key] = Boolean(raw);
      else if (kind === 'number') updates[key] = Math.trunc(Number(raw));
      else if (key === 'triggerMode') updates[key] = String(raw).toUpperCase() === 'OR' ? 'OR' : 'AND';
      else updates[key] = String(raw);
    }
    if (configText) {
      if (Object.keys(updates).length > 0) {
        throw new ValidationError('Use config alone, or use the single-setting options without config.');
      }
      const result = importEventConfigText({ guildId: ctx.guildId, type, text: configText });
      const lines = result.imported.map((entry) => {
        const entryDef = eventDef(entry.type);
        const o = entry.config.options;
        return `**${entryDef?.label ?? entry.type}** imported · enabled **${entry.config.enabled ? 'yes' : 'no'}** · trigger **${o.triggerMode}** · interval **${o.intervalMinutes} min** · min server players **${o.minServerPlayers}**`;
      });
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: '📥 Event config imported',
            color: COLORS.success,
            description: `${lines.join('\n')}\nNo restart is needed.`,
            footer: 'AstroBot · /event-config',
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (Object.keys(updates).length === 0) {
      throw new ValidationError('Give at least one setting to change.');
    }

    const current = getCustomEventConfig(ctx.guildId, type);
    const min = updates.minParticipants ?? current.options.minParticipants;
    const max = updates.maxParticipants ?? current.options.maxParticipants;
    if (max > 0 && max < min) {
      throw new ValidationError('max_participants must be 0 (unlimited) or at least min_participants.');
    }

    const { enabled, ...optionUpdates } = updates;
    const patch = { options: optionUpdates };
    if (enabled !== undefined) patch.enabled = enabled;
    const saved = saveCustomEventConfig(ctx.guildId, type, patch);
    const o = saved.options;
    const problems = customEventProblems(type, saved);
    const state = lobbyStateFor(ctx.guildId);
    const lines = [
      `**${def.label}** settings saved live. No restart is needed.`,
      `**Trigger:** ${o.triggerMode} · interval **${o.intervalMinutes} min** · min server players **${o.minServerPlayers}**`,
      `**Lobby:** ${o.requiresLobby ? 'required' : 'instant start'} · window **${o.lobbyDurationSeconds}s** · **${o.minParticipants}–${o.maxParticipants || '∞'}** players · retry **${o.cancelRetryMinutes} min** after cancel`,
      `**Flow:** surge guard **${o.surgeCooldownMinutes} min** · allow concurrent **${o.allowConcurrent ? 'yes' : 'no'}** · enabled **${o.enabled ? 'yes' : 'no'}**`,
      `**Current state:** ${state}`,
    ];
    if (problems.length > 0) lines.push(`**Needs setup before it can start:** ${problems[0]}`);

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: `⚙️ ${def.label} configuration`,
          color: problems.length > 0 ? COLORS.warning : COLORS.success,
          description: lines.join('\n'),
          footer: 'AstroBot · /event-config',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
