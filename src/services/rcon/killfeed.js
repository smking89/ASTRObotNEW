import { getGuildSettings } from '../../db/repositories/guilds.js';
import { getLinkByGamertag } from '../../db/repositories/links.js';
import { getTeamForUser, scoreWarKill } from '../../db/repositories/teams.js';
import { getAccount } from '../../db/repositories/players.js';
import { totalBounty } from '../../db/repositories/bounties.js';
import { gridRef, truncate } from '../../utils/format.js';
import { COLORS } from '../../config/constants.js';
import { buildEmbed } from '../../ui/embeds.js';
import { iconAttachment, iconUrl } from '../../ui/badge-assets.js';
import { createLogger } from '../../core/logger.js';
import { applyPlaceholders, buildPlaceholders, rankForPlayer } from './placeholders.js';

const log = createLogger('killfeed');

/**
 * Advanced killfeed layout with placeholders.
 *
 * Legacy tokens:
 *   {killer} {victim} {weapon} {distance} {grid} {killer_clan} {victim_clan}
 *   {killer_id} {victim_id} {server} {time}
 *
 * Helios stat tokens (see placeholders.js):
 *   {KillerPlayerName} {KillerKills} {KillerDeaths} {KillerKD}
 *   {KillerCurrentStreak} {KillerBestStreak} {KillerStreak}
 *   {KillerWallet} {VictimWallet} {Currency} {Stolen} {Distance}
 *   {KillerPvPKills} {KillerPvPDeaths} {KillerPvPKD} and victim equivalents
 *   {KillerPvEKills} {KillerPvEDeaths} {KillerPvEKD} and victim equivalents
 */
export function formatKillfeed(event, { settings, serverLabel = 'server', identity = {}, layout = null, killerCoords = null }) {
  const config = settings ?? getGuildSettings(event.guildId);
  const killerClan = identity.killer?.teamTag ? `[${identity.killer.teamTag}]` : '';
  const victimClan = identity.victim?.teamTag ? `[${identity.victim.teamTag}]` : '';

  const coords = event.coordinates;
  const tracked = killerCoords ?? identity.killer?.lastCoords ?? null;
  const storedDistance = event.distance == null ? NaN : Number(event.distance);
  const distance = Number.isFinite(storedDistance)
    ? Math.round(storedDistance)
    : coords && tracked
      ? Math.round(distanceBetween(tracked, coords))
      : null;

  const replacements = {
    ...buildPlaceholders({ guildId: event.guildId, event, settings: config, identity, killerCoords: tracked }),
    killer: truncate(event.killer?.name ?? 'Unknown', 40),
    victim: truncate(event.victim?.name ?? 'Unknown', 40),
    verb: pickVerb(config.killfeed, distance),
    distance: distance ?? '?',
    grid: coords?.grid ?? gridRef(coords?.x, coords?.z),
    killer_clan: killerClan,
    victim_clan: victimClan,
    killer_id: event.killer?.externalId ?? '',
    victim_id: event.victim?.externalId ?? '',
    server: serverLabel,
    time: `<t:${Math.floor((event.at ?? Date.now()) / 1000)}:t>`,
  };

  let template = layout ?? config.killfeed.layout ?? '{killer} killed {victim}';

  // Rust Console often sends no weapon, position or grid. Drop those clauses
  // instead of printing "Unknown", "?m" or "Grid --".
  if (!event.weapon) {
    template = template.replace(/\s*(?:with|using)\s*\*{0,2}\{weapon\}\*{0,2}/gi, '');
  }
  if (distance == null) {
    template = template.replace(/\s*·\s*\{distance\}m/gi, '').replace(/\{distance\}m/gi, '');
  }
  if (!replacements.grid) {
    template = template.replace(/\s*·\s*Grid\s*\{grid\}/gi, '').replace(/Grid\s*\{grid\}/gi, '');
  }
  // Older saved layouts say "eliminated"; swap that word for the chosen verb.
  if (!template.includes('{verb}')) template = template.replace(/\beliminated\b/i, '{verb}');

  // Accept {clan}, [clan] and [{clan}] styles, but never leave an empty "[]"
  // behind when a player has no team.
  template = template.replaceAll('[{killer_clan}]', '{killer_clan}').replaceAll('[{victim_clan}]', '{victim_clan}');
  if (!killerClan) template = template.replaceAll('[killer_clan]', '');
  if (!victimClan) template = template.replaceAll('[victim_clan]', '');

  return applyPlaceholders(template, replacements)
    // A player without a clan must never leave a stray "[]" behind, whichever
    // token style the template used.
    .replaceAll('[]', '')
    // Remove any leftover fallback text and empty separators.
    .replace(/\s+(?:with|using)\s+\*{0,2}Unknown\*{0,2}/gi, '')
    .replace(/\s*·\s*\?m\b/g, '')
    .replace(/\s*·\s*Grid\s*--/gi, '')
    .replace(/\s*·\s*·\s*/g, ' · ')
    .replace(/\s*·\s*$/g, '')
    .replaceAll(/\s{2,}/g, ' ')
    .trim();
}

/** PvP red, PvE blue, suicide amber. */
export function killfeedColor(event) {
  if (event?.suicide) return 0xfaa61a;
  return event?.npc ? 0x5865f2 : 0xf80801;
}

/** Only the facts the console actually sent; no Unknown or "--" fields. */
export function killfeedFields(event) {
  const fields = [];
  const distance = event?.distance == null ? NaN : Number(event.distance);
  if (Number.isFinite(distance) && distance > 0) fields.push({ name: 'Distance', value: `${Math.round(distance)}m`, inline: true });
  const grid = event?.coordinates?.grid;
  if (grid) fields.push({ name: 'Location', value: `Grid ${grid}`, inline: true });
  return fields;
}

const VERB_FALLBACK = ['eliminated', 'beamed', 'folded', 'sent back to the beach', 'clapped', 'smoked', 'wiped out', 'outplayed'];

/** Picks a kill verb, with separate pools for long and point-blank kills. */
export function pickVerb(config = {}, distance = null, random = Math.random) {
  const clean = (list, fallback) => (Array.isArray(list) && list.length > 0 ? list : fallback);
  let pool = clean(config.verbs, VERB_FALLBACK);
  if (Number.isFinite(distance) && distance >= 100) pool = clean(config.longRangeVerbs, pool);
  else if (Number.isFinite(distance) && distance < 5) pool = clean(config.closeRangeVerbs, pool);
  return pool[Math.floor(random() * pool.length)] ?? 'eliminated';
}

const NPC_PHRASES = [
  [/heavy scientist/i, 'was taken out by a **Heavy Scientist**'],
  [/scientist/i, 'was taken out by a **Scientist**'],
  [/tunnel/i, 'was taken out by a **Tunnel Dweller**'],
  [/bear/i, 'was mauled by a **Bear**'],
  [/wolf/i, 'was mauled by a **Wolf**'],
  [/boar/i, 'was gored by a **Boar**'],
  [/shark/i, 'was eaten by a **Shark**'],
  [/bradley|apc/i, 'was destroyed by **Bradley APC**'],
  [/patrol|helicopter/i, 'was taken out by the **Patrol Helicopter**'],
];

/** PvE death line. It never uses PvP slang. */
export function npcDeathText(event) {
  const victim = truncate(event.victim?.name ?? 'Unknown', 40);
  const killer = String(event.killer?.name ?? '').trim();
  const phrase = NPC_PHRASES.find(([pattern]) => pattern.test(killer))?.[1] ?? `was killed by **${truncate(killer || 'an NPC', 40)}**`;
  return `**${victim}** ${phrase}`;
}

const STREAK_LABELS = new Map([
  [3, '🔥 **KILLING SPREE!**'],
  [5, '🔥 **RAMPAGE!**'],
  [10, '💀 **UNSTOPPABLE!**'],
  [15, '⚡ **GODLIKE!**'],
  [20, '👑 **LEGENDARY!**'],
]);

/** One kill as a Discord embed: server header, colour by type, stat footer. */
export function buildKillfeedEmbed({ event, settings, serverLabel, identity = {}, killerCoords = null, content, rank = null }) {
  const config = settings.killfeed ?? {};
  const killerAccount = identity.killer?.userId ? getAccount(event.guildId, identity.killer.userId) : null;
  const victimAccount = identity.victim?.userId ? getAccount(event.guildId, identity.victim.userId) : null;
  // Local dispatch runs before the streak is written, so add this kill. A queued
  // global row is published after the write, so its streak is already current.
  const killerStreak = Number(killerAccount?.kill_streak ?? 0) + (event.npc || event.fromQueue ? 0 : 1);
  const victimStreak = Number(victimAccount?.kill_streak ?? 0);
  const milestones = Array.isArray(config.streakMilestones) ? config.streakMilestones.map(Number) : [3, 5, 10, 15, 20];
  const milestone = !event.npc && milestones.includes(killerStreak) ? killerStreak : null;

  const banners = [];
  if (milestone) {
    const label = STREAK_LABELS.get(milestone) ?? `🔥 **${milestone}x KILLSTREAK!**`;
    banners.push(`${label} ${identity.killer?.gamertag ?? event.killer?.name} is on a **${milestone}x Killstreak!**`);
  }
  if (!event.npc && victimStreak >= Number(config.shutdownMinStreak ?? 3)) {
    banners.push(
      `🛑 **SHUTDOWN!** ${identity.killer?.gamertag ?? event.killer?.name} ended ${identity.victim?.gamertag ?? event.victim?.name}'s **${victimStreak}x Killstreak!**`,
    );
  }

  const bounty = !event.npc && config.showBounties !== false && identity.victim?.userId
    ? totalBounty(event.guildId, identity.victim.userId)
    : 0;
  if (bounty > 0) banners.push(`💰 **Bounty claimed:** +${bounty} coins`);

  const description = [content, ...banners].filter(Boolean).join('\n\n');
  const kills = Number(killerAccount?.kills ?? 0) + (event.npc || event.fromQueue ? 0 : 1);
  const deaths = Math.max(1, Number(killerAccount?.deaths ?? 0));
  const footer = identity.killer?.userId
    ? `${identity.killer.gamertag} · ${killerStreak} killstreak · K/D ${(kills / deaths).toFixed(2)}`
    : null;

  return buildEmbed({
    author: serverLabel ? { name: `🌐 ${serverLabel}` } : null,
    description,
    // A big streak turns the border gold, so it stands out in a busy feed.
    color: milestone && milestone >= 5 ? 0xffd700 : killfeedColor(event),
    fields: killfeedFields(event),
    footer: footer ? truncate(footer, 2000) : null,
    thumbnail: rank ? iconUrl(rank.icon) : null,
  });
}

export function distanceBetween(a, b) {
  if (!a || !b) return 0;
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/**
 * Resolves a gamertag to { userId, teamTag, teamId } using the link table, so
 * killfeeds can show clan tags without trusting in-game names.
 */
export function resolveIdentity(guildId, gamertag) {
  try {
    const link = getLinkByGamertag(guildId, gamertag);
    if (!link) return null;
    const team = getTeamForUser(guildId, link.user_id);
    return {
      userId: link.user_id,
      gamertag: link.gamertag,
      platform: link.platform,
      teamId: team?.id ?? null,
      teamTag: team?.tag ?? null,
      teamName: team?.name ?? null,
    };
  } catch (error) {
    log.warn(`Identity lookup failed for ${gamertag}`, error);
    return null;
  }
}

/** Sends the formatted line, tolerating deleted or unwritable channels. */
export async function dispatchKillfeed({ client, event, serverLabel, killerCoords = null }) {
  const settings = getGuildSettings(event.guildId);
  if (!settings.killfeed.enabled) return null;

  // Animal, scientist and other NPC kills go to their own feed when one is set.
  const channelId = event.npc && settings.channels.pveFeed ? settings.channels.pveFeed : settings.channels.killfeed;
  if (!channelId) return null;

  const identity = {
    killer: resolveIdentity(event.guildId, event.killer?.name),
    victim: resolveIdentity(event.guildId, event.victim?.name),
  };

  // A confirmed kill between two teams at war counts for the score.
  if (!event.npc) scoreWarKill(identity.killer?.teamId, identity.victim?.teamId);

  const content = event.npc
    ? npcDeathText(event)
    : formatKillfeed(event, { settings, serverLabel, identity, killerCoords });
  if (!content) return null;

  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased()) return null;

  // Embeds can show the real rank badge icon; plain content cannot.
  const rank = settings.killfeed.embed ? rankForPlayer(event.guildId, identity.killer?.userId) : null;
  const payload = settings.killfeed.embed
    ? {
        embeds: [
          buildKillfeedEmbed({
            event,
            settings,
            serverLabel,
            identity,
            killerCoords,
            content,
            rank,
          }),
        ],
        files: rank ? [iconAttachment(rank.icon)] : [],
        allowedMentions: { parse: [] },
      }
    : { content: truncate(content, 2000), allowedMentions: { parse: [] } };

  return channel.send(payload).catch((error) => {
    log.warn(`Killfeed send failed for ${event.guildId}`, error);
    return null;
  });
}
