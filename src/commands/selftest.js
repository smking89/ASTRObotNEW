import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { createLogger } from '../core/logger.js';
import { runtime } from '../core/runtime.js';
import { fetchOnlinePlayers, findOnlinePlayer } from '../services/link-service.js';
import { parsePosition, parseRotationYaw } from '../services/rcon/parser.js';
import { truncate } from '../utils/format.js';

const log = createLogger('selftest');

/** The raw reply, safe inside an embed code block. */
function raw(reply) {
  const text = String(reply ?? '').trim();
  if (!text) return '(no reply)';
  return truncate(text.replaceAll('`', "'"), 1000);
}

/**
 * /selftest — admin check of the three Console commands the booth needs.
 * It reads the chosen player's pose, then teleports them to their own point,
 * so the reply shapes can be recorded without moving anyone across the map.
 */
export default {
  data: new SlashCommandBuilder()
    .setName('selftest')
    .setDescription('Admin: test server.printpos, server.printrot and global.teleportpos on one online player.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option.setName('player').setDescription('Online gamertag to test with.').setRequired(true).setMaxLength(60),
    ),
  access: 'admin',
  cooldownMs: 5000,
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });

    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    const wanted = String(ctx.option('player')).trim();
    const players = await fetchOnlinePlayers(connection);
    const match = findOnlinePlayer(players, wanted);
    if (!match) {
      const names = players.map((player) => player.name).slice(0, 20).join(', ') || 'none';
      throw new ValidationError(`**${wanted}** is not online. Online now: ${names}.`);
    }

    const name = match.name.replaceAll('"', '').trim();
    const results = [];

    const posReply = await connection.request(`server.printpos "${name}"`, 6000).catch((error) => `ERROR: ${error.message}`);
    results.push({ label: 'server.printpos', reply: posReply, parsed: parsePosition(posReply) });

    const rotReply = await connection.request(`server.printrot "${name}"`, 6000).catch((error) => `ERROR: ${error.message}`);
    results.push({ label: 'server.printrot', reply: rotReply, parsed: parseRotationYaw(rotReply) });

    const point = parsePosition(posReply) ?? match.position;
    if (!point) {
      results.push({ label: 'global.teleportpos', reply: 'Skipped: no coordinates to teleport to.', parsed: null });
    } else {
      const command = `global.teleportpos (${point.x},${point.y + 0.1},${point.z}) "${name}"`;
      const teleReply = await connection.request(command, 8000).catch((error) => `ERROR: ${error.message}`);
      results.push({ label: 'global.teleportpos', reply: teleReply, parsed: command });
    }

    for (const entry of results) log.info(`${entry.label} ${name}: ${JSON.stringify(String(entry.reply ?? '').slice(0, 300))}`);

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: `Self-test · ${name}`,
          color: COLORS.info,
          description: 'Raw server replies. Nothing is guessed; the teleport moves the player 0.1 m up to their own point.',
          fields: results.map((entry) => ({
            name: `${entry.label} · ${entry.parsed == null ? 'no value' : 'ok'}`,
            value: `\`\`\`\n${raw(entry.reply)}\n\`\`\``,
          })),
          footer: 'Copy these replies back so the parsers can match the real shapes.',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
