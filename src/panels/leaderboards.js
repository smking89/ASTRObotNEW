import { AttachmentBuilder } from 'discord.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS, EMOJI } from '../config/constants.js';
import { button, customId, navRow, row, stringSelect } from '../ui/components.js';
import { LEADERBOARD_METRICS, leaderboardBoard } from '../services/leaderboard-service.js';
import { periodLabel } from '../services/leaderboard-prizes.js';
import { renderLeaderboardImage } from '../services/leaderboard-image.js';
import { topUcordPlayers } from '../db/repositories/ucord-stats.js';
import { formatNumber } from '../utils/format.js';

/** Verified board: kills come from confirmed RCON rows, not from game totals. */
const RCON_METRIC = Object.freeze({ id: 'rcon_kills', label: 'PvP kills (RCON)' });

/** The select and its handler share this list, so a new metric needs no handler edit. */
export const METRICS = Object.freeze([...LEADERBOARD_METRICS, RCON_METRIC]);

const STRIP_EMOJI = /[\p{Extended_Pictographic}\uFE0F\u200D\u20E3]/gu;
const cleanName = (value) =>
  String(value ?? '')
    .normalize('NFKC')
    .replace(STRIP_EMOJI, '')
    .replace(/\s+/g, ' ')
    .trim();

function controls(metric) {
  return [
    row(
      stringSelect({
        id: customId('lb', 'metric'),
        placeholder: 'Switch leaderboard',
        options: METRICS.map((entry) => ({ label: entry.label, value: entry.id, default: entry.id === metric })),
      }),
    ),
    navRow({ backPanel: 'leaderboards' }),
  ];
}

/**
 * Builds the verified board. Returns null when UCORD has no rows, so the caller
 * can use the existing board instead of showing an empty picture.
 */
async function rconBoard(ctx) {
  const stats = topUcordPlayers(ctx.guildId, { layer: 'wipe', metric: 'kills', limit: 15 });
  const rows = stats
    .map((row) => ({ name: cleanName(row.player_name).slice(0, 40), value: `${formatNumber(row.kills)} kills` }))
    .filter((row) => row.name && row.value !== '0 kills');
  if (rows.length === 0) return null;

  const buffer = await renderLeaderboardImage({
    title: RCON_METRIC.label,
    subtitle: cleanName(ctx.guild?.name) || 'This server',
    eyebrow: 'ASTROBOT',
    theme: 'brand',
    rows,
    prizes: [0, 0, 0],
    footer: 'Verified RCON kills · current wipe · no NPC kills',
  });

  return {
    label: RCON_METRIC.label,
    rows,
    attachment: new AttachmentBuilder(buffer, { name: 'leaderboard.png' }),
    prizes: null,
    period: null,
  };
}

/** /leaderboards panel: a picture board that refreshes, plus a metric picker. */
export default {
  id: 'leaderboards',
  public: true,
  async render({ ctx, params }) {
    const requested = METRICS.some((entry) => entry.id === params.metric) ? params.metric : 'wallet';

    let board = null;
    if (requested === RCON_METRIC.id) {
      try {
        board = await rconBoard(ctx);
      } catch {
        // A missing stats table or a font problem falls back to the old board.
        board = null;
      }
    }

    // Fall back to the existing PvP kills board when UCORD has no verified rows.
    const metric = requested === RCON_METRIC.id && !board ? 'kills' : requested;
    if (!board) {
      board = await leaderboardBoard({
        guild: ctx.guild ?? null,
        guildId: ctx.guildId,
        metric,
        limit: 15,
        // Every board carries the same AstroBot branding and logo.
        theme: 'brand',
        eyebrow: 'ASTROBOT',
      });
    }

    const { label, rows, attachment, prizes, period } = board;

    const embed = buildEmbed({
      title: `${EMOJI.trophy} ${label} Leaderboard`,
      color: metric === 'wallet' || metric === 'bank' ? COLORS.gold : COLORS.brand,
      description: requested === RCON_METRIC.id && !board?.prizes
        ? rows.length
          ? 'Confirmed RCON kills for the current wipe. NPC kills are not counted.'
          : 'No verified RCON kills yet. Play a round on the Rust server to appear here.'
        : rows.length
          ? 'The picture below is the live board — it updates on its own, no refresh needed.'
          : 'No data yet — play a round or link an account to appear here.',
      fields: prizes?.some((amount) => amount > 0)
        ? [
            {
              name: `Prizes · ${periodLabel(period)}`,
              value: prizes
                .map((amount, index) => `${['🥇', '🥈', '🥉'][index]} ${amount.toLocaleString('en-US')} coins`)
                .join(' · '),
            },
          ]
        : [],
      footer: 'Top 15 · picture refreshes automatically',
    }).setImage('attachment://leaderboard.png');

    return { embeds: [embed], files: [attachment], components: controls(metric) };
  },
};
