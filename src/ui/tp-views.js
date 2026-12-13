import { ButtonStyle } from 'discord.js';
import { button, customId, row } from './components.js';
import { buildEmbed } from './embeds.js';
import { COLORS } from '../config/constants.js';

const number = (value) => Math.round(Number(value) * 100) / 100;

/** Shared panels for /tp home and /tp booth, so buttons can redraw them. */
export function homeView({ home = null, notice = null } = {}) {
  const lines = [];
  if (notice) lines.push(notice);
  lines.push(
    home
      ? `Home: **(${number(home.x)}, ${number(home.y)}, ${number(home.z)})**\nSaved <t:${Math.floor(Number(home.updated_at) / 1000)}:R>`
      : 'No home saved yet.',
  );
  lines.push('Stand where you want your home and press **Gather POS**. The bot reads your live position from the server.');

  return {
    embeds: [
      buildEmbed({
        title: 'Teleport home',
        description: lines.join('\n\n'),
        color: COLORS.brand,
      }),
    ],
    components: [
      row(
        button({ id: customId('tp', 'home-save'), label: 'Gather POS', emoji: '📍', style: ButtonStyle.Primary }),
        button({ id: customId('tp', 'home-go'), label: 'Go home', emoji: '🏠', disabled: !home }),
      ),
    ],
  };
}

export function boothView({ booth, notice = null } = {}) {
  const lines = [];
  if (notice) lines.push(notice);
  if (booth) {
    const kit = booth.kitName ?? (booth.actionType === 'kit' ? booth.actionData : null);
    const destination = booth.teleportData ?? (['teleport', 'both'].includes(booth.actionType) ? booth.actionData : null);
    lines.push(
      `Booth **${booth.name}** at **(${number(booth.x)}, ${number(booth.y)}, ${number(booth.z)})**`,
      `Kit: **${kit ?? 'none'}** · Teleport: **${destination ? `(${destination})` : 'not set'}**`,
    );
  } else {
    lines.push('Booth not found.');
  }
  lines.push('Stand at the destination and press **Gather POS** to make this booth teleport there.');

  return {
    embeds: [
      buildEmbed({
        title: booth ? `Booth teleport: ${booth.name}` : 'Booth teleport',
        description: lines.join('\n'),
        color: COLORS.brand,
      }),
    ],
    components: booth
      ? [
          row(
            button({ id: customId('tp', 'booth-save', booth.name), label: 'Gather POS', emoji: '📍', style: ButtonStyle.Primary }),
            button({ id: customId('tp', 'booth-go', booth.name), label: 'Teleport me there', emoji: '🎯' }),
          ),
        ]
      : [],
  };
}
