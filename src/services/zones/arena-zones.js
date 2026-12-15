import { readFileSync } from 'node:fs';
import path from 'node:path';
import { env } from '../../config/env.js';
import { createLogger } from '../../core/logger.js';
import { ValidationError } from '../../core/errors.js';
import { getGuildSettings } from '../../db/repositories/guilds.js';
import { getLinkByGamertag } from '../../db/repositories/links.js';
import { createJsonStore, runZoneCommands } from './zone-store.js';
import { queueZoneCommand } from './zone-queue.js';
import { parseColorList, rgbTuple } from './colors.js';
import { buildTeleportCommand } from './portal-domes.js';
import { provideKit } from '../kit-service.js';
import { trackedPosition } from '../position-tracker.js';
import { playerPose } from '../player-pose.js';

const log = createLogger('arena');

/**
 * Interactive arena zones.
 *
 * One custom zone is the lobby. The console already shows its own
 * "You have entered the zone" banner with the enter message, so the popup text
 * is the zone message, not a separate command. The bot only keeps it current.
 *
 * A live position check decides who is inside, because this console sends no
 * player name with a zone message. Quick chat words then run the match:
 *   move out    -> start: teleport everyone in the lobby, give the kit
 *   be careful  -> switch public / private
 *   retreat     -> leave the lobby, back to its centre
 *
 * No coordinates are typed by staff: the lobby and the spawn are taken from a
 * live player position.
 */

const store = createJsonStore({
  file: () => path.join(path.dirname(path.resolve(env.databasePath)), 'arena-zones.json'),
  key: 'arenas',
  label: 'arena',
});

/** Dome colour: white while open, hot pink while the match runs. */
export const ARENA_COLORS = Object.freeze({ open: '#ffffff', live: '#ff0064' });
export const ARENA_LIMITS = Object.freeze({ minRadius: 2, maxRadius: 50, minPlayers: 2, maxPlayers: 16, minMinutes: 1, maxMinutes: 60 });
export const DEFAULT_ARENA_PHRASES = Object.freeze({ start: 'move out', toggle: 'be careful', leave: 'retreat' });
export const ARENA_CHAT_ALIASES = Object.freeze({
  start: ['start', 'begin', 'go'],
  toggle: ['public', 'private', 'toggle'],
  leave: ['leave', 'exit', 'stop'],
});
/** Default match length in minutes when staff do not pick one. */
export const DEFAULT_ARENA_MINUTES = 5;
/** The console cuts a zone enter message at 100 characters. */
export const MAX_POPUP_LENGTH = 100;

const round = (value) => Math.round(Number(value) * 100) / 100;
const same = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();
const escapeQuotes = (value) => String(value ?? '').replaceAll('"', "'");

/** Name on the sign and in Discord: letters, numbers, dash and underscore. */
export function cleanArenaName(value) {
  const name = String(value ?? '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 20);
  if (!name) throw new ValidationError('Give the arena a name with letters or numbers.');
  if (!/^[A-Za-z0-9]/.test(name)) throw new ValidationError('The arena name must start with a letter or number.');
  return name;
}

/** The custom zone title in the world. It shows in the banner header. */
export function arenaZoneName(name) {
  return cleanArenaName(name).slice(0, 48);
}

export function arenaLimit(value, { min, max, fallback }) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

/** Match length in minutes, kept inside the allowed range. */
export function arenaMinutes(value, fallback = DEFAULT_ARENA_MINUTES) {
  return arenaLimit(value, {
    min: ARENA_LIMITS.minMinutes,
    max: ARENA_LIMITS.maxMinutes,
    fallback: DEFAULT_ARENA_MINUTES,
  }) || fallback;
}

/** Seconds left in a live match, or the full match length while the lobby is open. */
export function arenaTimerSeconds(arena, now = Date.now()) {
  const minutes = arenaMinutes(arena?.matchMinutes);
  if (arena?.status === 'live' && Number.isFinite(Number(arena.matchEndsAt))) {
    return Math.max(0, Math.ceil((Number(arena.matchEndsAt) - now) / 1000));
  }
  return minutes * 60;
}

/** `M:SS`, the same short shape on every screen. */
export function formatArenaTimer(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

/** Staff words, with the three defaults filled in. */
export function arenaPhrases(value = {}) {
  const clean = (text, fallback) => {
    const words = String(text ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 30);
    return words || fallback;
  };
  return {
    start: clean(value?.start, DEFAULT_ARENA_PHRASES.start),
    toggle: clean(value?.toggle, DEFAULT_ARENA_PHRASES.toggle),
    leave: clean(value?.leave, DEFAULT_ARENA_PHRASES.leave),
  };
}

/**
 * Lower-case words from a console chat line. Rust Console sends some quick-chat
 * lines as locale tokens (`d11_quick_chat_move_out_phrase_format`), so the token
 * body is kept and the wrapper is dropped.
 */
export function normaliseChat(value) {
  return String(value ?? '')
    .replace(/\u0000/g, '')
    .replace(/d11_quick_chat_/gi, ' ')
    .replace(/_phrase_format/gi, ' ')
    .toLowerCase()
    .replace(/[.!?,;:'"`]+/g, ' ')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ACTION_ALIASES = ARENA_CHAT_ALIASES;

/** The arena action a chat line asks for, or null. Pure, so it is testable. */
export function arenaChatAction(message, phrases = DEFAULT_ARENA_PHRASES) {
  const raw = String(message ?? '');
  const texts = [normaliseChat(raw), normaliseChat(raw.split(' - ')[0])].filter(Boolean);
  if (texts.length === 0) return null;
  const words = arenaPhrases(phrases);
  for (const action of ['start', 'toggle', 'leave']) {
    const wanted = [normaliseChat(words[action]), ...ACTION_ALIASES[action]];
    if (texts.some((text) => wanted.includes(text))) return action;
  }
  return null;
}

/** The popup the console shows on entry: title, state, mode and the controls. */
export function arenaPopupText({ arena, players = null } = {}) {
  const count = (players ?? arena?.queue ?? []).length;
  const max = Number(arena?.maxPlayers) || ARENA_LIMITS.minPlayers;
  const state = arena?.status === 'live' ? 'LIVE' : 'OPEN';
  const mode = arena?.mode === 'private' ? 'Private' : 'Public';
  const words = arenaPhrases(arena?.phrases);
  const title = String(arena?.name ?? 'ARENA').replace(/_/g, ' ').toUpperCase();
  const timer = formatArenaTimer(arenaTimerSeconds(arena));
  const text = `${title} | ${state} ${count}/${max} | ${timer} | ${mode}\\n${words.start}=start | ${words.toggle}=public/private | ${words.leave}=leave`;
  return text.slice(0, MAX_POPUP_LENGTH);
}

function zoneColorWord(arena) {
  return ARENA_COLORS[arena?.status] ?? ARENA_COLORS.open;
}

/** Values a staff popup text may use, so the count stays current by itself. */
export function arenaPopupTokens({ arena, players = null } = {}) {
  const count = (players ?? arena?.queue ?? []).length;
  return {
    title: String(arena?.name ?? 'ARENA').replace(/_/g, ' ').toUpperCase(),
    state: arena?.status === 'live' ? 'Live' : 'Open',
    count: String(count),
    max: String(Number(arena?.maxPlayers) || ARENA_LIMITS.minPlayers),
    mode: arena?.mode === 'private' ? 'Private' : 'Public',
    start: arenaPhrases(arena?.phrases).start,
    toggle: arenaPhrases(arena?.phrases).toggle,
    leave: arenaPhrases(arena?.phrases).leave,
    timer: formatArenaTimer(arenaTimerSeconds(arena)),
  };
}

/** Drops Discord-only `<#hex>` tags. Native `<color=#hex>` tags stay. */
export function stripPopupColors(text) {
  return String(text ?? '').replace(/<#[0-9a-fA-F]{3,8}>/g, '');
}

/** Staff text with `{title}`, `{count}`, `{state}` and the rest filled in. */
export function fillArenaPopup({ arena, players = null, text = null }) {
  const template = String(text ?? arena?.popup ?? '').trim();
  if (!template) return '';
  const values = arenaPopupTokens({ arena, players });
  const filled = template
    .replace(/\{(title|state|count|max|mode|start|toggle|leave|timer)\}/gi, (match, key) => values[String(key).toLowerCase()] ?? match)
    .replace(/\r\n?/g, '\n')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/\n/g, '\\n');
  return stripPopupColors(filled).slice(0, MAX_POPUP_LENGTH);
}

/** The native `\n` break as a real line break for Discord replies. */
export function arenaPopupForDiscord(text) {
  return String(text ?? '').replace(/\\n/g, '\n');
}

/**
 * The popup words for the native Custom Zone banner. The dome colour shows
 * open (white) or live (hot pink).
 */
export function arenaPopupLine({ arena, players = null } = {}) {
  const custom = fillArenaPopup({ arena, players });
  if (custom) return custom;
  return arenaPopupText({ arena, players });
}

/** Commands that create the lobby zone with its first look and popup text. */
export function buildArenaZoneCommands({ arena }) {
  const zoneName = arena.zoneName ?? arenaZoneName(arena.name);
  const rgb = parseColorList(zoneColorWord(arena), { max: 1, fallback: 'white' })[0];
  return [
    `zones.createcustomzone "${zoneName}" (${round(arena.x)},${round(arena.y)},${round(arena.z)}) 0 Sphere ${round(arena.radius)} 0 0 0 0 0`,
    `zones.editcustomzone "${zoneName}" showarea 1`,
    `zones.editcustomzone "${zoneName}" color ${rgbTuple(rgb)}`,
    `zones.editcustomzone "${zoneName}" showchatmessage 1`,
    `zones.editcustomzone "${zoneName}" entermessage "${escapeQuotes(arenaPopupLine({ arena }))}"`,
    `zones.editcustomzone "${zoneName}" leavemessage "You left ${escapeQuotes(String(arena.name).replace(/_/g, ' '))}."`,
  ];
}

/** The dome colour and the popup text after a state or queue change. */
export function buildArenaStateCommands({ arena }) {
  const zoneName = arena.zoneName ?? arenaZoneName(arena.name);
  const rgb = parseColorList(zoneColorWord(arena), { max: 1, fallback: 'white' })[0];
  return [
    `zones.editcustomzone "${zoneName}" color ${rgbTuple(rgb)}`,
    `zones.editcustomzone "${zoneName}" entermessage "${escapeQuotes(arenaPopupLine({ arena }))}"`,
  ];
}

/** Saves a staff popup text (tokens filled later) and writes it now. */
export async function setArenaPopup({ guildId, connection, name, text }) {
  const clean = String(text ?? '').replace(/\s+$/g, '').slice(0, 250);
  const arena = await writeArena(guildId, name, (row) => {
    row.popup = clean || null;
  });
  if (!arena) throw new ValidationError(`There is no arena named **${name}**.`);
  await refreshArenaPopup({ guildId, connection, arena });
  return arena;
}

/** Saves the match length in minutes and writes the popup again. */
export async function setArenaMinutes({ guildId, connection, name, minutes }) {
  const arena = await writeArena(guildId, name, (row) => {
    row.matchMinutes = arenaMinutes(minutes);
  });
  if (!arena) throw new ValidationError(`There is no arena named **${name}**.`);
  await refreshArenaPopup({ guildId, connection, arena });
  return arena;
}

/** A circle test on X and Z, with half a metre of slack for a moving player. */
export function arenaAtPosition(arena, position) {
  if (!arena || !position) return false;
  const dx = Number(position.x) - Number(arena.x);
  const dz = Number(position.z) - Number(arena.z);
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return false;
  return Math.hypot(dx, dz) <= Number(arena.radius) + 0.5;
}

/** One line for Discord replies. */
export function describeArena(arena) {
  if (!arena) return 'No arena.';
  const state = arena.status === 'live' ? 'live' : 'open';
  const mode = arena.mode === 'private' ? 'private' : 'public';
  const spawn = arena.spawn ? `spawn set` : 'no spawn yet';
  const kit = arena.kitName ? `kit ${arena.kitName}` : 'no kit';
  const timer = formatArenaTimer(arenaTimerSeconds(arena));
  return `**${String(arena.name).replace(/_/g, ' ')}** · ${state} · ${mode} · ${(arena.queue ?? []).length}/${arena.maxPlayers} · ${timer} · radius ${arena.radius} m · ${spawn} · ${kit}`;
}

async function read() {
  return store.read();
}

/** Every chat phrase an arena in this guild owns, including aliases. */
export function arenaChatPhrasesForGuild(guildId) {
  const phrases = new Set(Object.values(DEFAULT_ARENA_PHRASES));
  for (const aliases of Object.values(ARENA_CHAT_ALIASES)) {
    for (const alias of aliases) phrases.add(alias);
  }
  try {
    const parsed = JSON.parse(readFileSync(store.path(), 'utf8'));
    for (const arena of Array.isArray(parsed?.arenas) ? parsed.arenas : []) {
      if (!arena || String(arena.guildId) !== String(guildId)) continue;
      for (const word of Object.values(arenaPhrases(arena.phrases))) {
        if (word) phrases.add(word);
      }
    }
  } catch {
    // No arena file or unreadable file: the built-in phrases still count.
  }
  return [...phrases];
}

async function saveNext(mutator) {
  const state = await read();
  const result = mutator(state);
  await store.write(state);
  return result;
}

export async function listArenas({ guildId = null } = {}) {
  const state = await read();
  return state.arenas
    .filter((arena) => guildId == null || String(arena.guildId) === String(guildId))
    .map((arena) => ({ ...arena, phrases: arenaPhrases(arena.phrases), queue: [...(arena.queue ?? [])] }));
}

export async function findArena({ guildId, name }) {
  const arenas = await listArenas({ guildId });
  return arenas.find((arena) => same(arena.name, name) || same(arena.zoneName, name)) ?? null;
}

/** Saves a lobby. `position` is the live point of the staff member. */
export async function addArena({
  guildId,
  connection,
  name,
  position,
  radius = 6,
  kitName = null,
  maxPlayers = 4,
  phrases = DEFAULT_ARENA_PHRASES,
  minutes = DEFAULT_ARENA_MINUTES,
  now = () => Date.now(),
}) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const label = cleanArenaName(name);
  const state = await read();
  if (state.arenas.some((arena) => String(arena.guildId) === String(guildId) && same(arena.name, label))) {
    throw new ValidationError(`An arena named **${label}** already exists. Remove it first.`);
  }

  const arena = {
    name: label,
    zoneName: arenaZoneName(label),
    guildId: String(guildId),
    x: round(position.x),
    y: round(position.y),
    z: round(position.z),
    radius: arenaLimit(radius, { min: ARENA_LIMITS.minRadius, max: ARENA_LIMITS.maxRadius, fallback: 6 }),
    spawn: null,
    kitName: kitName ? String(kitName).trim().slice(0, 40) : null,
    maxPlayers: arenaLimit(maxPlayers, { min: ARENA_LIMITS.minPlayers, max: ARENA_LIMITS.maxPlayers, fallback: 4 }),
    status: 'open',
    mode: 'public',
    queue: [],
    matchMinutes: arenaMinutes(minutes),
    matchStartedAt: null,
    matchEndsAt: null,
    matchPlayers: [],
    phrases: arenaPhrases(phrases),
    createdAt: now(),
    updatedAt: now(),
  };

  const failures = await runZoneCommands({ guildId, connection, commands: buildArenaZoneCommands({ arena }) });
  if (failures.length > 0) {
    await runZoneCommands({
      guildId,
      connection,
      commands: [`zones.deletecustomzone "${arena.zoneName}"`],
      stopAfter: 1,
    }).catch(() => null);
    throw new ValidationError(`The server refused the arena zone: ${String(failures[0]).slice(0, 250)}`);
  }

  await saveNext((next) => {
    next.arenas.push(arena);
  });
  log.info(`Arena ${arena.name} created at ${arena.x},${arena.z} radius ${arena.radius}.`);
  return arena;
}

/** Moves the arena spawn to a live point, so no numbers are typed. */
export async function setArenaSpawn({ guildId, name, position }) {
  const point = { x: round(position.x), y: round(position.y), z: round(position.z) };
  if (![point.x, point.y, point.z].every(Number.isFinite)) throw new ValidationError('The server did not report a position.');
  const arena = await saveNext((state) => {
    const row = state.arenas.find((entry) => String(entry.guildId) === String(guildId) && same(entry.name, name));
    if (!row) return null;
    row.spawn = point;
    row.updatedAt = Date.now();
    return row;
  });
  if (!arena) throw new ValidationError(`There is no arena named **${name}**.`);
  log.info(`Arena ${arena.name} spawn set to ${point.x},${point.y},${point.z}.`);
  return arena;
}

/** Deletes the arena row and its zone. */
export async function removeArena({ guildId, connection, name }) {
  const state = await read();
  const index = state.arenas.findIndex((arena) => String(arena.guildId) === String(guildId) && same(arena.name, name));
  if (index === -1) throw new ValidationError(`There is no arena named **${name}**.`);
  const arena = state.arenas[index];

  if (connection?.connected) {
    const failures = await runZoneCommands({
      guildId,
      connection,
      commands: [`zones.deletecustomzone "${arena.zoneName}"`],
      stopAfter: 1,
    });
    // A zone already gone from the world is not a reason to keep the row.
    if (failures.length > 0 && !/not found|could not find/i.test(String(failures[0]))) {
      throw new ValidationError(`The world still has ${arena.zoneName}: ${String(failures[0]).slice(0, 200)}`);
    }
  }

  state.arenas.splice(index, 1);
  await store.write(state);
  log.info(`Arena ${arena.name} removed.`);
  return arena;
}

async function writeArena(guildId, name, mutator) {
  return saveNext((state) => {
    const arena = state.arenas.find((entry) => String(entry.guildId) === String(guildId) && same(entry.name, name));
    if (!arena) return null;
    mutator(arena);
    arena.updatedAt = Date.now();
    arena.phrases = arenaPhrases(arena.phrases);
    arena.queue = [...(arena.queue ?? [])];
    return arena;
  });
}

/**
 * Replaces the live occupant list. Returns who came in and who went out, so the
 * caller can refresh the popup once.
 */
export async function setArenaOccupants({ guildId, name, gamertags = [] }) {
  const entered = [];
  const left = [];
  const arena = await saveNext((state) => {
    const row = state.arenas.find((entry) => String(entry.guildId) === String(guildId) && same(entry.name, name));
    if (!row) return null;
    const before = [...(row.queue ?? [])];
    const after = [];
    for (const gamertag of gamertags) {
      if (after.some((nameIn) => same(nameIn, gamertag))) continue;
      if (after.length >= (Number(row.maxPlayers) || 4)) break;
      after.push(String(gamertag));
      if (!before.some((nameIn) => same(nameIn, gamertag))) entered.push(String(gamertag));
    }
    for (const gamertag of before) {
      if (!after.some((nameIn) => same(nameIn, gamertag))) left.push(gamertag);
    }
    row.queue = after;
    row.phrases = arenaPhrases(row.phrases);
    return { ...row };
  });
  return { arena, entered, left };
}

/** Writes the current colour and popup text to the zone. */
export async function refreshArenaPopup({ guildId, connection, arena }) {
  if (!connection?.connected || !arena) return;
  const failures = await runZoneCommands({ guildId, connection, commands: buildArenaStateCommands({ arena }), stopAfter: 1 });
  if (failures.length > 0) log.warn(`Arena ${arena.name} popup update failed: ${String(failures[0]).slice(0, 160)}`);
}

/** Chat line to every player. Quotes are printed by the console, so they go. */
export async function sayInGame(connection, text) {
  if (!connection?.connected) return false;
  const safe = String(text ?? '').replaceAll('"', "'").replace(/\s+/g, ' ').trim().slice(0, 220);
  if (!safe) return false;
  return connection
    .request(`say ${safe}`, 5000)
    .then(() => true)
    .catch((error) => {
      log.warn(`Arena say failed: ${error.message}`);
      return false;
    });
}

/** One registered kit, free, given at the arena spawn. */
async function giveArenaKit({ guildId, connection, arena, gamertag }) {
  if (!arena?.kitName) return 'no-kit';
  const link = getLinkByGamertag(guildId, gamertag);
  if (!link) return 'no-link';
  const kit = (getGuildSettings(guildId).misc?.kits ?? []).find((entry) => same(entry.name, arena.kitName));
  if (!kit) return 'unknown-kit';
  const result = await provideKit({ guildId, userId: link.user_id, kit: { ...kit, price: 0 }, gamertag, connection }).catch(
    (error) => ({ delivered: false, reason: error.message }),
  );
  return result?.delivered ? 'given' : result?.queued ? 'queued' : 'refused';
}

/** Moves every player in the lobby to the spawn, then starts the match. */
export async function startArena({ guildId, connection, arena, gamertag = null }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  if (arena.status === 'live' && Number(arena.matchEndsAt) > Date.now()) {
    throw new ValidationError(`**${String(arena.name).replace(/_/g, ' ')}** already has a live match. Wait for its timer to end.`);
  }
  const players = [...(arena.queue ?? [])];
  if (gamertag && !players.some((nameIn) => same(nameIn, gamertag))) players.unshift(String(gamertag));
  if (!arena.spawn) throw new ValidationError(`**${String(arena.name).replace(/_/g, ' ')}** has no spawn yet. Staff: stand on the arena pad and use \`/createarena spawn\`.`);
  if (players.length === 0) throw new ValidationError('No one is in the lobby. Step into the zone first.');

  const sent = [];
  for (const nameIn of players.slice(0, arena.maxPlayers)) {
    const command = buildTeleportCommand({ gamertag: nameIn, ...arena.spawn });
    try {
      await queueZoneCommand(guildId, connection, command);
      sent.push(nameIn);
    } catch (error) {
      log.warn(`Arena ${arena.name} teleport ${nameIn} failed: ${error.message}`);
    }
  }
  if (sent.length === 0) throw new ValidationError('The server refused every teleport. Check the spawn point.');

  const minutes = arenaMinutes(arena.matchMinutes);
  const now = Date.now();
  const started = await writeArena(guildId, arena.name, (row) => {
    row.status = 'live';
    row.matchMinutes = minutes;
    row.matchStartedAt = now;
    row.matchEndsAt = now + minutes * 60_000;
    row.matchPlayers = [...sent];
  });
  await refreshArenaPopup({ guildId, connection, arena: started ?? arena });

  const results = [];
  for (const nameIn of sent) results.push(await giveArenaKit({ guildId, connection, arena, gamertag: nameIn }));
  await sayInGame(connection, `ARENA ${String(arena.name).replace(/_/g, ' ')} is live for ${minutes} min: ${sent.length} player(s).`);
  log.info(`Arena ${arena.name} started for ${minutes} min with ${sent.length} player(s); kits: ${results.join(', ') || 'none'}.`);
  return { arena: started ?? arena, players: sent, kits: results };
}

/** Ends a live match and opens the lobby again for the next one. */
export async function finishArenaMatch({ guildId, connection, arena, reason = 'timer' }) {
  const next = await writeArena(guildId, arena.name, (row) => {
    row.status = 'open';
    row.matchEndsAt = null;
    row.matchPlayers = [];
    row.lastMatchEndedAt = Date.now();
    row.lastMatchEndReason = reason;
  });
  if (!next) throw new ValidationError(`There is no arena named **${arena.name}**.`);
  await refreshArenaPopup({ guildId, connection, arena: next });
  await sayInGame(connection, `ARENA ${String(next.name).replace(/_/g, ' ')} is open again.`);
  return next;
}

/** Public and private are labels: this console cannot block teams. */
export async function toggleArenaMode({ guildId, connection, arena }) {
  const next = await writeArena(guildId, arena.name, (row) => {
    row.mode = row.mode === 'private' ? 'public' : 'private';
  });
  if (!next) throw new ValidationError(`There is no arena named **${arena.name}**.`);
  await refreshArenaPopup({ guildId, connection, arena: next });
  await sayInGame(connection, `ARENA ${String(next.name).replace(/_/g, ' ')} is now ${next.mode.toUpperCase()}.`);
  return next;
}

/** Takes a player out of the lobby and puts them back at its centre. */
export async function leaveArena({ guildId, connection, arena, gamertag }) {
  const next = await writeArena(guildId, arena.name, (row) => {
    row.queue = (row.queue ?? []).filter((nameIn) => !same(nameIn, gamertag));
    // Retreat resets the arena: the dome goes back to joinable and the popup
    // shows OPEN again.
    row.status = 'open';
    row.matchEndsAt = null;
    row.matchPlayers = [];
  });
  if (connection?.connected) {
    const command = buildTeleportCommand({ gamertag, x: arena.x, y: arena.y + 1, z: arena.z });
    await queueZoneCommand(guildId, connection, command).catch((error) => {
      log.warn(`Arena ${arena.name} exit teleport failed for ${gamertag}: ${error.message}`);
    });
  }
  if (next) await refreshArenaPopup({ guildId, connection, arena: next });
  return next;
}

/** Live point of a speaker: the tracker first, then the console. */
export async function arenaSpeakerPosition({ guildId, connection, gamertag }) {
  const known = trackedPosition(guildId, gamertag, 120_000);
  if (known) return { x: known.x, y: known.y, z: known.z };
  const pose = await playerPose({ connection, gamertag }).catch(() => null);
  return pose?.position ?? null;
}

/**
 * Runs the action a quick-chat word asks for, but only when the speaker stands
 * in that arena. Returns null when the line is not an arena control word.
 */
export async function handleArenaChat({ guildId, connection, gamertag, message }) {
  if (!gamertag || !connection?.connected) return null;

  const arenas = await listArenas({ guildId });
  if (arenas.length === 0) return null;
  const options = arenas
    .map((arena) => ({ arena, action: arenaChatAction(message, arena.phrases) ?? arenaChatAction(message) }))
    .filter((entry) => entry.action);
  if (options.length === 0) return null;

  const position = await arenaSpeakerPosition({ guildId, connection, gamertag });
  if (!position) return { action: options[0].action, skipped: 'no-position' };

  const hit = options.find(({ arena }) => arenaAtPosition(arena, position));
  if (!hit) return { action: options[0].action, skipped: 'outside' };
  const { arena, action } = hit;

  try {
    if (action === 'toggle') return { action, arena: await toggleArenaMode({ guildId, connection, arena }) };
    if (action === 'leave') return { action, arena: await leaveArena({ guildId, connection, arena, gamertag }) };
    return { action, ...(await startArena({ guildId, connection, arena, gamertag })) };
  } catch (error) {
    log.warn(`Arena ${arena.name} ${action} failed: ${error.message}`);
    await sayInGame(connection, `${gamertag}: ${error.message}`.slice(0, 200));
    return { action, arena, error: error.message };
  }
}
