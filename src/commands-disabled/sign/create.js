import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { ValidationError } from '../../core/errors.js';
import { getGuildSettings } from '../../db/repositories/guilds.js';
import { cleanSignName, createNeonSign, listSigns } from '../../services/zones/neon-signs.js';
import { isPlayerSignAllowed, positionForUser, signSettings } from '../../services/player-pose.js';
import { runtime } from '../../core/runtime.js';

export default {
  name: 'create',
  description: 'Spawn a floating dot-matrix sign at your position or at x, y, z.',
  access: 'player',
  cooldownMs: 5000,
  configure(builder) {
    builder
      .addStringOption((option) =>
        option.setName('text').setDescription('Text on the sign (A-Z, 0-9 and basic punctuation).').setRequired(true).setMaxLength(24),
      )
      .addStringOption((option) =>
        option
          .setName('colors')
          .setDescription('1-3 colours: #00FFFF, cyan, or cyan,purple (default cyan).')
          .setRequired(false)
          .setMaxLength(60),
      )
      .addStringOption((option) =>
        option
          .setName('gradient')
          .setDescription('How the colours spread across the sign.')
          .setRequired(false)
          .addChoices(
            { name: 'Solid (first colour only)', value: 'solid' },
            { name: 'Horizontal (left to right)', value: 'horizontal' },
            { name: 'Vertical (top to bottom)', value: 'vertical' },
          ),
      )
      .addNumberOption((option) => option.setName('yaw').setDescription('Facing angle in degrees (default 0).').setRequired(false))
      .addNumberOption((option) => option.setName('scale').setDescription('Dot size multiplier, 0.5-4 (default 1).').setRequired(false))
      .addNumberOption((option) => option.setName('x').setDescription('Anchor X. Leave blank with y and z to use your position.').setRequired(false))
      .addNumberOption((option) => option.setName('y').setDescription('Anchor Y, height.').setRequired(false))
      .addNumberOption((option) => option.setName('z').setDescription('Anchor Z.').setRequired(false))
      .addStringOption((option) => option.setName('name').setDescription('Staff only: a name for this sign.').setRequired(false).setMaxLength(20));
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });

    const config = signSettings(getGuildSettings(ctx.guildId));
    if (!config.enabled) throw new ValidationError('Neon signs are turned off on this server.');

    const isStaff = ctx.grants?.has?.('restricted') || ctx.grants?.has?.('admin');
    if (!isStaff) {
      const gate = isPlayerSignAllowed({ member: ctx.member, config });
      if (!gate.allowed) throw new ValidationError(gate.reason);
    }

    const text = String(ctx.option('text') ?? '').trim();
    const maxCharacters = isStaff ? 24 : Math.max(1, Number(config.maxCharacters) || 10);
    if (text.length > maxCharacters) throw new ValidationError(`The text is too long. The limit is ${maxCharacters} characters.`);

    const existing = await listSigns({ guildId: ctx.guildId, ownerDiscordId: isStaff ? null : ctx.userId });
    if (!isStaff) {
      const own = existing.filter((entry) => String(entry.ownerDiscordId) === String(ctx.userId));
      const max = Math.max(1, Number(config.maxSignsPerPlayer) || 1);
      if (own.length >= max) {
        throw new ValidationError(`You already have ${own.length} sign(s). Delete one with \`/sign delete\` first.`);
      }
      if (own.length > 0) {
        const newest = Math.max(...own.map((entry) => Number(entry.createdAt) || 0));
        const cooldownMs = Math.max(0, Number(config.cooldownSeconds) || 0) * 1000;
        const readyAt = newest + cooldownMs;
        if (cooldownMs > 0 && Date.now() < readyAt) {
          throw new ValidationError(`You can make another sign <t:${Math.floor(readyAt / 1000)}:R>.`);
        }
      }
    }

    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now. Try again in a moment.');

    const x = ctx.option('x');
    const y = ctx.option('y');
    const z = ctx.option('z');
    let anchor;
    if (x !== null && y !== null && z !== null) {
      anchor = { x: Number(x), y: Number(y), z: Number(z) };
    } else if (x === null && y === null && z === null) {
      const found = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection });
      anchor = found.position;
    } else {
      throw new ValidationError('Give all three of x, y and z, or leave all three blank to use your in-game position.');
    }

    const scale = Math.max(0.5, Math.min(4, Number(ctx.option('scale')) || 1));
    const durationSeconds = Math.max(0, Number(config.playerSignDurationSeconds) || 0);
    const expiresAt = isStaff && !config.adminSignsExpire ? null : durationSeconds > 0 ? Date.now() + durationSeconds * 1000 : null;
    const name = isStaff && ctx.option('name') ? cleanSignName(ctx.option('name')) : `p${String(ctx.userId).slice(-6)}`;

    const entry = await createNeonSign({
      guildId: ctx.guildId,
      connection,
      signName: name,
      text,
      anchor,
      yaw: Number(ctx.option('yaw')) || 0,
      colors: ctx.option('colors') || 'cyan',
      gradientMode: ctx.option('gradient') || 'solid',
      scale,
      ownerDiscordId: ctx.userId,
      isAdmin: Boolean(isStaff),
      expiresAt,
    });

    const expiry = entry.expiresAt ? `<t:${Math.floor(entry.expiresAt / 1000)}:R>` : 'Never expires';
    await ctx.reply({
      embeds: [
        buildEmbed({
          title: 'Neon sign spawned',
          description: [
            `**${entry.text}** at (${entry.anchor.x}, ${entry.anchor.y}, ${entry.anchor.z}) · yaw ${entry.yaw}°`,
            `${entry.zoneNames.length} zones · colours ${entry.colors.join(' → ')} · ${entry.gradientMode}`,
            `Expires: ${expiry}`,
            `Delete with \`/sign delete name:${entry.name}\`.`,
          ].join('\n'),
          color: COLORS.success,
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
