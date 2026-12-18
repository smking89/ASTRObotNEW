import { ChannelType } from 'discord.js';
import { convertLegacyStatsName } from './stats-channels.js';
import {
  stripLegacyEmojiPrefix,
  stripStructureIcon,
  withStructureIcon,
} from '../ui/structure-icons.js';
import { getGuildSettings } from '../db/repositories/guilds.js';

export { stripLegacyEmojiPrefix };

/**
 * Channel and category names stay plain. Old templates used unicode emoji,
 * custom icon markup or mangled icon prefixes; these helpers remove them.
 */

/**
 * The clean name for one channel, or null when it is already current.
 * Old count-only stats names (for example 🌐10｜⏰3) become the plain
 * 10-online-3-queue name.
 */
export function cleanChannelName(name, { kind = 'channel', type = null, configKey = null } = {}) {
  const raw = String(name ?? '');
  const converted = convertLegacyStatsName(raw);
  const plain = converted ?? stripStructureIcon(raw);
  if (!plain) return null;
  const next = withStructureIcon(plain, { kind, type, configKey });
  return !next || next === raw ? null : next;
}

function configKeyFor(channel, settings) {
  if (!settings) return null;
  const id = String(channel.id);
  if (settings.channels?.globalKillfeed && String(settings.channels.globalKillfeed) === id) return 'global-killfeed';
  if (settings.channels?.killfeed && String(settings.channels.killfeed) === id) return 'killfeed';
  return null;
}

/** Lists the channels and categories that need an icon or old-prefix cleanup. */
export function planChannelCleanup(guild) {
  const channels = [...(guild?.channels?.cache?.values?.() ?? [])];
  let settings = null;
  try {
    if (guild?.id) settings = getGuildSettings(guild.id);
  } catch {
    settings = null;
  }
  const plan = [];
  for (const channel of channels) {
    if (!channel || channel.id == null || typeof channel.setName !== 'function') continue;
    const category = channel.type === ChannelType.GuildCategory;
    const next = cleanChannelName(channel.name, {
      kind: category ? 'category' : 'channel',
      type: category ? null : channel.type,
      configKey: category ? null : configKeyFor(channel, settings),
    });
    if (!next || next === channel.name) continue;
    plan.push({
      channel,
      id: String(channel.id),
      oldName: String(channel.name ?? ''),
      newName: next,
      category,
    });
  }
  return plan;
}

/** Renames matching channels when apply is true. Always returns the plan. */
export async function applyChannelCleanup(
  guild,
  { apply = false, reason = 'Clean channel names' } = {},
) {
  const plan = planChannelCleanup(guild);
  const errors = [];
  let renamed = 0;
  if (apply) {
    for (const entry of plan) {
      try {
        await entry.channel.setName(entry.newName, reason);
        renamed += 1;
      } catch (error) {
        errors.push(`#${entry.oldName}: ${error.message}`);
      }
    }
  }
  return { planned: plan, renamed, errors };
}
