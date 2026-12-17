import { getGuildSettings } from '../../db/repositories/guilds.js';
import { getLinkByGamertag } from '../../db/repositories/links.js';
import { getTeamForUser } from '../../db/repositories/teams.js';
import { getAccount } from '../../db/repositories/players.js';
import { totalBounty } from '../../db/repositories/bounties.js';
import { gridRef, truncate } from '../../utils/format.js';
import { COLORS } from '../../config/constants.js';
import { buildEmbed } from '../../ui/embeds.js';
import { iconAttachment, iconUrl } from '../../ui/badge-assets.js';
import { createLogger } from '../../core/logger.js';
import { applyPlaceholders, buildPlaceholders, rankForPlayer, usesPvePlaceholder } from './placeholders.js';
import { isEntityId, isNpc } from './parser.js';
import { entityCategoryAllowed, resolveEntity } from '../game-intelligence/catalog.js';
import { killfeedWeaponName } from '../game-intelligence/rce-weapons.js';

const log = createLogger('killfeed');

/**
 * Advanced killfeed layout with placeholders.
 *
 * Legacy tokens:
 *   {killer} {victim} {weapon} {distance} {grid} {killer_clan} {victim_clan}
 *   {killer_id} {victim_id} {server} {time}
 *
 * Stat tokens (see placeholders.js):
 *   {KillerPlayerName} {KillerKills} {KillerDeaths} {KillerKD}
 *   {KillerCurrentStreak} {KillerBestStreak} {KillerStreak}
 *   {KillerWallet} {VictimWallet} {Currency} {Stolen} {Distance}
 *   {KillerPvPKills} {KillerPvPDeaths} {KillerPvPKD} and victim equivalents
 *   {KillerPvEKills} {KillerPvEDeaths} {KillerPvEKD} and victim equivalents
 */
/** Removes a weapon clause such as "using {weapon}" when no weapon is known. */
function stripWeaponClause(template) {
  return String(template ?? '').replace(
    /\s*(?:[·•|/-]\s*)?(?:\b(?:with|using|by)\s+)?(?:<#[0-9a-fA-F]{6}>)?\*{0,2}\{weapon\}\*{0,2}(?:<#>)?/gi,
    '',
  );
}

/** The readable weapon name for a kill, or '' when the console did not send one. */
export function killWeapon(event) {
  return killfeedWeaponName(event?.weapon_resolution ?? event?.weapon ?? event?.weapon_raw ?? event?.weaponRaw ?? null);
}

export function formatKillfeed(event, { settings, serverLabel = 'server', identity = {}, layout = null, killerCoords = null }) {
  const config = settings ?? getGuildSettings(event.guildId);
  const killerClan = identity.killer?.teamTag ? `[${identity.killer.teamTag}]` : '';
  const victimClan = identity.victim?.teamTag ? `[${identity.victim.teamTag}]` : '';
  const weapon = killWeapon(event);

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
    killer: shownKillName(event.killer, 'Unknown'),
    victim: shownKillName(event.victim, 'Unknown'),
    weapon,
    Weapon: weapon,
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

  let template = layout ?? config.killfeed.layout ?? '{killer} killed {victim} using {weapon}';

  // Rust Console often sends no weapon, position or grid. Drop those clauses
  // instead of printing "Unknown", "?m" or "Grid --".
  if (!weapon) template = stripWeaponClause(template);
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
    .replace(/\s+(?:with|using)\s+\*{0,2}Unknown\*{0,2}(?!\s+weapon)/gi, '')
    .replace(/\s*·\s*\?m\b/g, '')
    .replace(/\s*·\s*Grid\s*--/gi, '')
    .replace(/\s*·\s*·\s*/g, ' · ')
    .replace(/\s*·\s*$/g, '')
    .replaceAll(/\s{2,}/g, ' ')
    .trim();
}

/**
 * A bare number is an entity id, not a player. The feed shows a plain word
 * instead, so a destroyed box never appears as `killed 4992346`.
 */
export function shownKillName(side, fallback = 'Unknown') {
  const raw = String(side?.name ?? '').trim();
  if (!raw) return fallback;
  if (isEntityId(raw)) return 'a world object';
  return truncate(raw, 40);
}

/**
 * One coloured line for game chat. The console uses `<#RRGGBB>` tags, and a
 * later tag changes the colour for the rest of the line.
 */
export function gameChatKillText({ event, settings, identity = {}, layout = null }) {
  const config = settings?.killfeed ?? {};
  const npcVictim = isNpc(event?.victim?.name) || isEntityId(event?.victim?.name);
  const npcKiller = isNpc(event?.killer?.name) || isEntityId(event?.killer?.name);
  const isPve = Boolean(event?.npc || npcVictim || npcKiller);

  const weapon = killWeapon(event);
  let template = String(
    layout ?? (isPve ? config.gameChatPveLayout ?? DEFAULT_GAME_CHAT_PVE_LAYOUT : config.gameChatLayout ?? DEFAULT_GAME_CHAT_LAYOUT),
  ).trim();
  if (!template) return null;
  if (!weapon) template = stripWeaponClause(template);

  const distance = event?.distance == null ? null : Number(event.distance);
  const built = buildPlaceholders({ guildId: event?.guildId, event, settings, identity });
  const values = {
    ...built,
    Server: built.Server || event?.serverLabel || 'Server',
    time: new Date(Number(event?.at) || Date.now()).toISOString().slice(11, 16) + ' UTC',
    verb: npcVictim && npcKiller ? 'killed' : npcKiller ? 'killed' : npcVictim ? npcKillVerb(npcLabel(event.victim?.name)) : pickVerb(config, distance),
    weapon,
    Weapon: weapon,
    npcName: npcLabel(npcVictim ? event?.victim?.name : event?.killer?.name),
    Distance: event?.distance == null ? 'Mystery Box' : `${Math.round(Number(event.distance))}m`,
  };

  return applyPlaceholders(template, values)
    .replace(/\s*·\s*(?:Mystery Box|)$/g, '')
    .replaceAll(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 200);
}

/** Plain line for chat, used when a guild has no layout of its own. */
export const DEFAULT_GAME_CHAT_LAYOUT =
  '<#FF5555>{KillerPlayerName}<#> {verb} <#FFD166>{VictimPlayerName}<#> using <#7CE38B>{weapon}<#> · <#7CE38B>{Distance}<#> · K/D <#7CE38B>{KillerKD}<#>';
export const DEFAULT_GAME_CHAT_PVE_LAYOUT = '<#60A5FA>{KillerPlayerName}<#> {verb} <#FFD166>{npcName}<#>';

/** PvP red, PvE blue, suicide amber. */
function parseHexColor(value, fallback) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const hex = String(value ?? '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(hex)) return Number.parseInt(hex, 16);
  return fallback;
}

export function killfeedColor(event, settings = null) {
  if (event?.suicide) return 0xfaa61a;
  const intel = settings?.intelligence ?? {};
  if (event?.npc) return parseHexColor(intel.pve?.color, 0x5865f2);
  return parseHexColor(intel.pvp?.color, 0xf80801);
}

/** Only the facts the console actually sent; no Unknown or "--" fields. */
export function killfeedFields(event) {
  const fields = [];
  const weapon = killWeapon(event);
  if (weapon) fields.push({ name: 'Weapon', value: weapon, inline: true });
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
  [/heavy\s*scientist|heavyscientist|scientistnpc_heavy/i, 'was taken out by a **Heavy Scientist**'],
  [/oil\s*rig|oilrig/i, 'was taken out by an **Oil Rig Scientist**'],
  [/cargo/i, 'was taken out by a **Cargo Scientist**'],
  [/underwater/i, 'was drowned by an **Underwater Dweller**'],
  [/tunnel/i, 'was taken out by a **Tunnel Dweller**'],
  [/scarecrow|murderer/i, 'was taken out by a **Scarecrow**'],
  [/autoturret|auto\s*turret/i, 'was shot by an **Auto Turret**'],
  [/guntrap|gun\s*trap/i, 'was shot by a **Shotgun Trap**'],
  [/flameturret/i, 'was burned by a **Flame Turret**'],
  [/samsite/i, 'was shot down by a **SAM Site**'],
  [/scientist/i, 'was taken out by a **Scientist**'],
  [/polar\s*bear|polarbear/i, 'was mauled by a **Polar Bear**'],
  [/bear/i, 'was mauled by a **Bear**'],
  [/wolf/i, 'was mauled by a **Wolf**'],
  [/boar/i, 'was gored by a **Boar**'],
  [/stag/i, 'was gored by a **Stag**'],
  [/shark/i, 'was eaten by a **Shark**'],
  [/bradley|apc/i, 'was destroyed by **Bradley APC**'],
  [/patrol|helicopter/i, 'was taken out by the **Patrol Helicopter**'],
];

/** Readable names for console NPC prefabs, in match order. */
const NPC_LABELS = [
  [/heavy\s*scientist|heavyscientist|scientistnpc_heavy/i, 'Heavy Scientist'],
  [/oil\s*rig|oilrig/i, 'Oil Rig Scientist'],
  [/cargo/i, 'Cargo Scientist'],
  [/underwater/i, 'Underwater Dweller'],
  [/tunnel/i, 'Tunnel Dweller'],
  [/scarecrow|murderer/i, 'Scarecrow'],
  [/autoturret|auto\s*turret/i, 'Auto Turret'],
  [/guntrap|gun\s*trap/i, 'Shotgun Trap'],
  [/flameturret/i, 'Flame Turret'],
  [/samsite/i, 'SAM Site'],
  [/scientistnpc_heavy|heavy\s*scientist|heavyscientist/i, 'Heavy Scientist'],
  [/scientist/i, 'Scientist'],
  [/bradley|apc/i, 'Bradley APC'],
  [/patrol|helicopter/i, 'Patrol Helicopter'],
  [/polar\s*bear|polarbear/i, 'Polar Bear'],
  [/bear/i, 'Bear'],
  [/wolf/i, 'Wolf'],
  [/boar/i, 'Boar'],
  [/stag/i, 'Stag'],
  [/chicken/i, 'Chicken'],
  [/shark/i, 'Shark'],
];

/**
 * Turns a console NPC name into a readable label.
 * The console sends names such as `bear (Bear)` and
 * `scientistnpc_1234 (Scientist)`, which must never show in the feed.
 */
/** One clean name for a console NPC line: no brackets, ids, dots or underscores. */
export function cleanNpcName(name) {
  const text = String(name ?? '').trim();
  if (!text) return '';
  const label = text.match(/\(([^)]+)\)\s*$/)?.[1];
  return (label || text)
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[_-]?\d[\w-]*$/g, ' ')
    .replace(/[_.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The mapped label for a console NPC name, or null when no prefab matches. */
export function knownNpcLabel(name) {
  const text = String(name ?? '').trim();
  if (!text) return null;
  const cleaned = cleanNpcName(text);
  return NPC_LABELS.find(([pattern]) => pattern.test(cleaned) || pattern.test(text))?.[1] ?? null;
}

export function npcLabel(name) {
  const text = String(name ?? '').trim();
  if (!text) return 'an NPC';
  const known = knownNpcLabel(text);
  if (known) return known;
  const cleaned = cleanNpcName(text);
  if (!cleaned || /^\d+$/.test(cleaned)) return 'an NPC';
  return cleaned.slice(0, 40);
}

/** Verb for a player who kills an NPC. */
function npcKillVerb(label) {
  if (/bradley|apc|patrol|helicopter|turret|trap|sam site/i.test(label)) return 'destroyed';
  if (/bear|wolf|boar|shark|stag|chicken/i.test(label)) return 'hunted';
  return 'took out';
}

/**
 * PvE line. It never uses PvP slang and never prints an NPC prefab id.
 * Covers both directions: a player kills an NPC, and an NPC kills a player.
 */
export function npcDeathText(event) {
  const victimRaw = String(event.victim?.name ?? '').trim();
  const killerRaw = String(event.killer?.name ?? '').trim();
  // A bare number is an unnamed NPC entity. It must never show as a name.
  const victimIsNpc = isNpc(victimRaw) || isEntityId(victimRaw);
  const killerIsNpc = isNpc(killerRaw) || isEntityId(killerRaw);

  if (victimIsNpc && !killerIsNpc) {
    const label = npcLabel(victimRaw);
    if (label === 'an NPC') return `**${truncate(killerRaw || 'Unknown', 40)}** killed an **NPC**`;
    const verb = npcKillVerb(label);
    if (verb === 'destroyed') return `**${truncate(killerRaw || 'Unknown', 40)}** destroyed **${label}**`;
    const article = /^(a|an)\s/i.test(label) ? '' : /^[aeiou]/i.test(label) ? 'an ' : 'a ';
    return `**${truncate(killerRaw || 'Unknown', 40)}** ${verb} ${article}**${label}**`.replace(/\s+/g, ' ');
  }

  if (killerIsNpc) {
    const label = npcLabel(killerRaw);
    if (label === 'an NPC') return `**${truncate(victimRaw || 'Unknown', 40)}** was killed by an **NPC**`;
    const phrase =
      NPC_PHRASES.find(([pattern]) => pattern.test(killerRaw) || pattern.test(label))?.[1] ?? `was killed by a **${label}**`;
    return `**${truncate(victimRaw || 'Unknown', 40)}** ${phrase}`;
  }

  return `**${truncate(killerRaw || 'Unknown', 40)}** killed **${truncate(victimRaw || 'Unknown', 40)}**`;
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
    color: milestone && milestone >= 5 ? 0xffd700 : killfeedColor(event, settings),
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

/** Channels for one kill, best first. A dead PvE channel falls back. */
export function killfeedChannelCandidates(settings, npc) {
  const main = settings?.channels?.killfeed ?? null;
  const intel = settings?.intelligence ?? {};
  const preferred = npc
    ? intel.pve?.channelId ?? settings?.channels?.pveFeed ?? main
    : intel.pvp?.channelId ?? main;
  return [...new Set([preferred, main].filter(Boolean))];
}

/** Applies the independent PvP/PvE feed switches and NPC category filter. */
export function killfeedAllowedByIntelligence(settings, event) {
  const intel = settings?.intelligence ?? {};
  if (intel.enabled === false) return true;
  if (event?.npc) {
    if (intel.pve?.enabled === false) return false;
    const raw = isNpc(event.killer?.name) || isEntityId(event.killer?.name) ? event.killer?.name : event.victim?.name;
    const category = resolveEntity(raw)?.category ?? 'unknown_npc';
    return entityCategoryAllowed(category, intel.pve?.categories);
  }
  if (event?.suicide) return intel.pvp?.suicides !== false;
  if (intel.pvp?.enabled === false) return false;
  if (event?.teamKill && intel.pvp?.teamKills === 'hide') return false;
  return true;
}

/** Sends the formatted line, tolerating deleted or unwritable channels. */
export async function dispatchKillfeed({ client, event, serverLabel, killerCoords = null }) {
  const settings = getGuildSettings(event.guildId);
  if (!settings.killfeed.enabled) return null;
  if (!killfeedAllowedByIntelligence(settings, event)) return null;
  const layout = settings.killfeed.layout;

  // Animal, scientist and other NPC kills go to their own feed when one is set.
  // If that channel was deleted, the main killfeed still gets the line.
  const channelIds = killfeedChannelCandidates(settings, event.npc);
  if (channelIds.length === 0) return null;

  const identity = {
    killer: resolveIdentity(event.guildId, event.killer?.name),
    victim: resolveIdentity(event.guildId, event.victim?.name),
  };

  // A staff layout that asks for a PvE stat replaces the stock PvE line. NPC
  // prefab names are cleaned first, so `scientistnpc_1234` never reaches a
  // template.
  const useNpcTemplate = event.npc && usesPvePlaceholder(layout);
  const displayEvent = event.npc
    ? {
        ...event,
        killer: {
          ...event.killer,
          name: isNpc(event.killer?.name) || isEntityId(event.killer?.name) ? npcLabel(event.killer?.name) : event.killer?.name,
        },
        victim: {
          ...event.victim,
          name: isNpc(event.victim?.name) || isEntityId(event.victim?.name) ? npcLabel(event.victim?.name) : event.victim?.name,
        },
      }
    : event;

  const content = event.npc && !useNpcTemplate
    ? npcDeathText(event)
    : formatKillfeed(displayEvent, { settings, serverLabel, identity, killerCoords, layout });
  if (!content) return null;

  // Embeds can show the real rank badge icon; plain content cannot.
  const rank = settings.killfeed.embed ? rankForPlayer(event.guildId, identity.killer?.userId) : null;
  const payload = settings.killfeed.embed
    ? {
        embeds: [
          buildKillfeedEmbed({
            event: displayEvent,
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

  for (const channelId of channelIds) {
    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel?.isTextBased()) continue;
    const sent = await channel.send(payload).catch((error) => {
      log.warn(`Killfeed send failed for ${event.guildId} in ${channelId}`, error);
      return null;
    });
    if (sent) {
      if (channelId !== channelIds[0]) {
        log.warn(`Killfeed channel ${channelIds[0]} is missing; the kill went to ${channelId}. Update /set killfeed channels.`);
      }
      return sent;
    }
  }
  return null;
}
