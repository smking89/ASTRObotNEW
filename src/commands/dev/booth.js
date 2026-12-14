import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { ValidationError } from '../../core/errors.js';
import { runtime } from '../../core/runtime.js';
import { diagnoseBooth } from '../../services/zones/box-booths.js';
import { truncate } from '../../utils/format.js';

/** Plain words for the last entry result. */
function describeEntry(last) {
  if (last.reason === 'unknown-booth') return 'the zone marker had no saved booth';
  if (last.reason === 'position-unknown') return 'the server gave no position for this player';
  if (last.reason === 'outside') return 'the marker fired, but no online player was inside the box';
  if (last.reason === 'no-action') return 'the player inside was already counted';
  return last.action ?? last.reason ?? 'no action';
}

export default {
  name: 'booth',
  description: 'Developer: compare a booth with the console and show why an entry may not fire.',
  access: 'developer',
  configure(builder) {
    builder.addStringOption((option) => option.setName('name').setDescription('Booth name.').setRequired(true).setMaxLength(20));
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;

    // Works offline too: the saved file and the last entry attempt still answer.
    const result = await diagnoseBooth({ guildId: ctx.guildId, connection, boothName: ctx.option('name') });
    const booth = result.booth;
    const failures = result.checks.filter((check) => !check.ok);

    const checkLines = result.checks
      .map((check) => `${check.ok ? '✅' : '❌'} ${check.label}${check.detail ? `\n   ${truncate(check.detail, 120)}` : ''}`)
      .join('\n');

    const last = result.lastEntry;
    const lastPoint = last?.position
      ? ` at (${Math.round(last.position.x)}, ${Math.round(last.position.y)}, ${Math.round(last.position.z)}) from ${last.source ?? 'unknown'}`
      : '';
    const lastLine = last
      ? `${last.handled ? '✅' : '❌'} **${last.gamertag ?? 'unknown'}** · ${describeEntry(last)}${lastPoint} · <t:${Math.floor(last.at / 1000)}:R>`
      : 'No entry attempt since the bot started.';

    const history = (result.entryHistory ?? []).slice(-5).reverse();
    const historyText = history
      .map((entry) => {
        const outcome = entry.handled ? entry.action ?? 'handled' : entry.reason ?? 'refused';
        return `${entry.handled ? '✅' : '❌'} <t:${Math.floor(entry.at / 1000)}:t> **${entry.gamertag ?? 'unknown'}** · ${outcome}`;
      })
      .join('\n');

    const lines = result.recentLines.length
      ? result.recentLines.map((line) => `<t:${Math.floor(line.at / 1000)}:T> ${truncate(line.text, 160)}`).join('\n')
      : 'No booth marker line seen since the bot started.';

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: `Booth diagnose: ${booth.name}`,
          description:
            (failures.length === 0
              ? 'All checks pass. The zone is ready; if entry still fails, walk in and read the captured line below.'
              : `${failures.length} check(s) need attention.`) +
            `\n\n${checkLines}\n\n**Last entry:** ${lastLine}\n**Inside now:** ${result.occupants.length > 0 ? result.occupants.join(', ') : 'empty'}\n**Kit:** ${booth.kitName ?? 'none'} · **Teleport:** ${booth.teleportData ?? 'not set'}\n**Saved:** (${booth.x}, ${booth.y}, ${booth.z}) · ${booth.sizeX}×${booth.sizeY}×${booth.sizeZ} · yaw ${booth.yaw}°`,
          fields: [
            { name: 'Recent marker lines', value: truncate(lines, 1024) },
            ...(historyText ? [{ name: 'Entry history (last 5)', value: truncate(historyText, 1024) }] : []),
          ],
          color: failures.length === 0 ? COLORS.success : COLORS.warning,
          footer: 'Zone size shows Box (x,y,z) in the console.',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
