import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { ACCESS, hasAccess } from '../core/permissions.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import {
  describeOrpZone,
  findOrpZone,
  listOrpZones,
  orpConfig,
  orpHex,
  orpStateText,
  removeOrpZone,
  setOrpHere,
} from '../services/orp-zones.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';

/** /orp: one dome per player, set where they stand. No numbers to type. */
export default {
  data: new SlashCommandBuilder()
    .setName('orp')
    .setDescription('Offline raid protection: make a dome at your base, or see its state. Staff set the rules.')
    .setDMPermission(false)
    .addBooleanOption((option) => option.setName('set').setDescription('Make an ORP dome where you stand now.').setRequired(false))
    .addStringOption((option) =>
      option.setName('name').setDescription('A short name for your base (up to 20 letters).').setRequired(false).setMaxLength(20),
    )
    .addBooleanOption((option) => option.setName('remove').setDescription('Remove your ORP dome.').setRequired(false))
    .addBooleanOption((option) => option.setName('list').setDescription('Staff: list every dome and its state.').setRequired(false))
    .addBooleanOption((option) => option.setName('settings').setDescription('Staff: open the ORP settings.').setRequired(false)),
  access: 'player',
  cooldownMs: 5000,
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const staff = hasAccess(ctx.grants, ACCESS.RESTRICTED);
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    const config = orpConfig(getGuildSettings(ctx.guildId));

    if (ctx.option('settings')) {
      if (!staff) throw new ValidationError('Only staff can change ORP settings.');
      return ctx.panel('orp');
    }

    if (ctx.option('list')) {
      if (!staff) throw new ValidationError('Only staff can list every dome.');
      const zones = await listOrpZones({ guildId: ctx.guildId });
      return ctx.reply({
        embeds: [
          buildEmbed({
            title: `ORP domes (${zones.length})`,
            description:
              zones
                .map((zone) => `**${zone.name}** · owner <@${zone.ownerUserId}> · ${orpStateText(zone, config)}\n(${zone.x}, ${zone.z}) · radius ${zone.radius} m`)
                .join('\n') || 'No ORP domes on this server.',
            color: COLORS.brand,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (ctx.option('remove')) {
      const zone = await findOrpZone({ guildId: ctx.guildId, userId: ctx.userId });
      const target = zone ?? (ctx.option('name') ? await findOrpZone({ guildId: ctx.guildId, zoneName: ctx.option('name') }) : null);
      if (!target) throw new ValidationError('You have no ORP dome. Press **Set ORP here** on `/orp` to make one.');
      if (!staff && String(target.ownerUserId) !== String(ctx.userId)) throw new ValidationError('You can only remove your own dome.');
      const removed = await removeOrpZone({ guildId: ctx.guildId, connection, zoneName: target.zoneName, userId: ctx.userId, isStaff: staff });
      return ctx.reply({
        embeds: [
          buildEmbed({
            title: 'ORP dome removed',
            description: `**${removed.name}** is gone. The base can be raided as normal.`,
            color: COLORS.neutral,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (!config.enabled && !staff) throw new ValidationError('ORP is turned off on this server.');

    if (ctx.option('set') || !ctx.option('name')) {
      if (!ctx.option('set')) return ctx.panel('orp');
      const zone = await setOrpHere({
        guildId: ctx.guildId,
        connection,
        userId: ctx.userId,
        config,
        name: ctx.option('name'),
      });
      return ctx.reply({
        embeds: [
          buildEmbed({
            title: 'ORP dome created',
            description: [
              describeOrpZone(zone),
              `Tracks: **${zone.teamId ? 'your team' : 'you'}** online.`,
              `Activation: **${config.activationMinutes} min** after the last member leaves. Expires: **${config.expiresHours} h**.`,
              'Press **Set ORP here** again to move it, or **Remove** to take it down.',
            ].join('\n'),
            color: COLORS.success,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    const mine = await findOrpZone({ guildId: ctx.guildId, userId: ctx.userId });
    return ctx.reply({
      embeds: [
        buildEmbed({
          title: mine ? `ORP: ${mine.name}` : 'ORP',
          description: mine
            ? [
                describeOrpZone(mine),
                `State: **${orpStateText(mine, config)}**`,
                `Building damage: **${config.buildingDamage ? 'allowed' : 'off'}** · NPC damage: **${config.npcDamage ? 'on' : 'off'}** · Radiation: **${config.radiation || 'off'}**`,
              ].join('\n')
            : 'No dome yet. Stand at your base and use `/orp set:True`.',
          color: orpHex(mine?.state ?? 'online'),
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
