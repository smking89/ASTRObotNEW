import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { footerHas, footerStarts } from '../ui/embed-markers.js';
import { normalizeStructureName } from './template-builder.js';

/**
 * The public update feed. One channel, one post per release or hotfix.
 * Posts are staff-written with /changelog; no database table is needed.
 */

export const UPDATE_CHANNEL = 'bot-updates';
export const UPDATE_MARKER = 'AstroBot update';

export function findUpdateChannel(guild) {
  return [...guild.channels.cache.values()].find(
    (channel) => normalizeStructureName(channel.name) === UPDATE_CHANNEL,
  );
}

function updateEmbed({ kind, version, notes }) {
  const hotfix = kind === 'hotfix';
  return buildEmbed({
    title: `${hotfix ? 'Hotfix' : 'Update'} · v${version}`,
    color: hotfix ? COLORS.warning : COLORS.success,
    description: String(notes ?? '').slice(0, 4000),
    footer: `${UPDATE_MARKER} · ${new Date().toISOString().slice(0, 10)}`,
  });
}

/** Posts one update. Returns the message that now carries it. */
export async function postUpdate({ guild, kind = 'update', version, notes, actorId = null }) {
  const channel = findUpdateChannel(guild);
  if (!channel) throw new Error('There is no #bot-updates channel yet. Run /deploy-panels or create it first.');
  if (!String(notes ?? '').trim()) throw new Error('Write the change notes first.');

  const embed = updateEmbed({ kind, version, notes });

  const message = await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });

  // Pin the latest release, and unpin older releases so the pin list stays
  // short. The intro card keeps its own pin.
  const recent = await channel.messages.fetch({ limit: 25 }).catch(() => null);
  for (const old of recent ? [...recent.values()] : []) {
    const footer = String(old.embeds?.[0]?.footer?.text ?? '');
    if (old.id !== message.id && old.pinned && footerStarts(footer, `${UPDATE_MARKER} · `) && !footerHas(footer, 'intro')) {
      await old.unpin().catch(() => null);
    }
  }
  if (typeof message.pin === 'function') await message.pin().catch(() => null);
  return message;
}

/** The pinned card that tells players what the channel is for. */
export async function ensureUpdateIntro(guild) {
  const channel = findUpdateChannel(guild);
  if (!channel) return null;
  const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
  const messages = recent ? [...recent.values()] : [];
  const intro = messages.find((message) => footerStarts(message.embeds?.[0]?.footer?.text, `${UPDATE_MARKER} · intro`));
  if (intro) return intro;

  const embed = buildEmbed({
    title: 'AstroBot updates',
    color: COLORS.brand,
    description: [
      'Every new version and hotfix is posted here.',
      '',
      'Newest posts are at the bottom. Turn on notifications for this channel to hear about fixes first.',
    ].join('\n'),
    footer: `${UPDATE_MARKER} · intro`,
  });
  const message = await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
  if (typeof message.pin === 'function') await message.pin().catch(() => null);
  return message;
}
