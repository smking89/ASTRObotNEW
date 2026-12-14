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

export function domeView({ dome, notice = null } = {}) {
  const lines = [];
  if (notice) lines.push(notice);
  if (dome) {
    const destination = dome.portal?.destination ?? null;
    lines.push(
      `Dome **${dome.name}** at **(${number(dome.center.x)}, ${number(dome.center.y)}, ${number(dome.center.z)})**`,
      `${dome.rings?.length ?? 0} shell(s): ${(dome.colors ?? []).join(' → ') || 'none'}`,
      destination
        ? `Portal sends players to **(${number(destination.x)}, ${number(destination.y)}, ${number(destination.z)})**`
        : 'Portal destination: **not set**',
    );
  } else {
    lines.push('Dome not found.');
  }
  lines.push('Stand where the portal should send players, then press **Gather POS here**. You do not type coordinates.');

  return {
    embeds: [
      buildEmbed({
        title: dome ? `Dome: ${dome.name}` : 'Dome',
        description: lines.join('\n'),
        color: COLORS.brand,
      }),
    ],
    components: dome
      ? [
          row(
            button({ id: customId('tp', 'dome-save', dome.name), label: 'Gather POS here', emoji: '📍', style: ButtonStyle.Primary }),
            button({ id: customId('tp', 'dome-messages', dome.name), label: 'Messages', emoji: '💬' }),
          ),
        ]
      : [],
  };
}

export function boothView({ booth, notice = null } = {}) {
  const lines = [];
  if (notice) lines.push(notice);
  if (booth) {
    const kit = booth.kitName ?? (booth.actionType === 'kit' ? booth.actionData : null);
    const destination = booth.teleportData ?? (['teleport', 'both'].includes(booth.actionType) ? booth.actionData : null);
    lines.push(
      `Booth **${booth.name}** · where players step in: **(${number(booth.x)}, ${number(booth.y)}, ${number(booth.z)})**`,
      `Kit on entry: **${kit ?? 'none'}**`,
      destination ? `Sends players to: **(${destination})**` : 'Sends players to: **not set**',
    );
  } else {
    lines.push('Booth not found.');
  }
  lines.push(
    '**Gather POS here** sets where players arrive. Stand away from the booth and press it.',
    '**Move booth here** puts the booth box where you stand now.',
  );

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
            button({ id: customId('tp', 'booth-save', booth.name), label: 'Gather POS here', emoji: '📍', style: ButtonStyle.Primary }),
            button({ id: customId('tp', 'booth-move', booth.name), label: 'Move booth here', emoji: '📦' }),
            button({ id: customId('tp', 'booth-messages', booth.name), label: 'Messages', emoji: '💬' }),
            button({ id: customId('tp', 'booth-go', booth.name), label: 'Teleport me there', emoji: '🎯' }),
          ),
        ]
      : [],
  };
}
