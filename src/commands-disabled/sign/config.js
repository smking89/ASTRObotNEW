import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { getGuildSettings } from '../../db/repositories/guilds.js';
import { saveSignSettings, signSettings } from '../../services/zones/sign-settings.js';

const FIELDS = [
  ['allow_player_signs', 'allowPlayerSigns'],
  ['role', 'requiredRoleId'],
  ['cooldown_minutes', 'cooldownSeconds'],
  ['max_signs', 'maxSignsPerPlayer'],
  ['max_characters', 'maxCharacters'],
  ['player_hours', 'playerSignDurationSeconds'],
  ['admin_expire', 'adminSignsExpire'],
  ['notify_channel', 'notifyChannelId'],
];

function describe(config) {
  const cooldown = Number(config.cooldownSeconds) || 0;
  const duration = Number(config.playerSignDurationSeconds) || 0;
  return [
    `Player signs: **${config.allowPlayerSigns ? 'on' : 'off'}**`,
    `Required role: ${config.requiredRoleId ? `<@&${config.requiredRoleId}>` : 'none'}`,
    `Cooldown: ${cooldown > 0 ? `${Math.round(cooldown / 60)} min` : 'off'}`,
    `Max signs per player: ${config.maxSignsPerPlayer}`,
    `Max characters: ${config.maxCharacters}`,
    `Player sign lifetime: ${duration > 0 ? `${(duration / 3600).toFixed(duration % 3600 === 0 ? 0 : 1)} h` : 'never expires'}`,
    `Admin signs expire: **${config.adminSignsExpire ? 'yes' : 'no'}**`,
    `Expiry notice channel: ${config.notifyChannelId ? `<#${config.notifyChannelId}>` : 'none'}`,
  ].join('\n');
}

export default {
  name: 'config',
  description: 'Staff: set who may make signs, their limits, lifetime and expiry notices.',
  access: 'restricted',
  configure(builder) {
    builder
      .addBooleanOption((option) => option.setName('allow_player_signs').setDescription('Let players make their own signs.').setRequired(false))
      .addRoleOption((option) => option.setName('role').setDescription('Optional role a player needs to make a sign.').setRequired(false))
      .addIntegerOption((option) => option.setName('cooldown_minutes').setDescription('Minutes between player signs (0 = off).').setRequired(false).setMinValue(0).setMaxValue(43_200))
      .addIntegerOption((option) => option.setName('max_signs').setDescription('How many signs one player may keep active.').setRequired(false).setMinValue(1).setMaxValue(5))
      .addIntegerOption((option) => option.setName('max_characters').setDescription('Longest player sign text (1-16).').setRequired(false).setMinValue(1).setMaxValue(16))
      .addNumberOption((option) => option.setName('player_hours').setDescription('Hours before a player sign expires (0 = never).').setRequired(false).setMinValue(0).setMaxValue(720))
      .addBooleanOption((option) => option.setName('admin_expire').setDescription('Also expire staff-made signs.').setRequired(false))
      .addChannelOption((option) => option.setName('notify_channel').setDescription('Post a short notice when a sign expires.').setRequired(false));
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const patch = {};

    for (const [optionName, setting] of FIELDS) {
      const value = ctx.option(optionName);
      if (value === null || value === undefined) continue;
      if (setting === 'cooldownSeconds') patch[setting] = Math.round(Number(value) * 60);
      else if (setting === 'playerSignDurationSeconds') patch[setting] = Math.round(Number(value) * 3600);
      else if (setting === 'requiredRoleId' || setting === 'notifyChannelId') patch[setting] = String(value) || null;
      else patch[setting] = value;
    }

    if (Object.keys(patch).length > 0) saveSignSettings(ctx.guildId, patch, ctx.userId);
    else if (!getGuildSettings(ctx.guildId).signs) saveSignSettings(ctx.guildId, {}, ctx.userId);

    const config = signSettings(getGuildSettings(ctx.guildId));
    await ctx.reply({
      embeds: [
        buildEmbed({
          title: 'Sign settings',
          description: describe(config),
          color: COLORS.info,
          footer: 'Active signs and expiry times are saved in data/signs.json.',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
