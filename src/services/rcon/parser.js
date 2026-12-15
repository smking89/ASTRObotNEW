import { gridRef } from '../../utils/format.js';

/**
 * Parses WebRCON console lines into typed telemetry events.
 *
 * Supported shapes (Rust and Rust Console Edition differ):
 *   "Alice[76561198000000000] was killed by Bob[76561...] using AssaultRifle"
 *   "Bob killed Alice with AssaultRifle at (120.4, 3.0, -890.2)"
 *   "Alice committed suicide"
 *   "Alice joined the server" / "Alice left the server"
 *   "[CHAT] Alice: hello"
 *   "Wall took 250 damage from Alice[7656...]"
 *   "Cargo Ship spawned" / "Supply Drop inbound"
 */
// Every NPC name from the console spawn list (bear, boar, chicken, simpleshark,
// stag, wolf) plus the monument NPCs. A missing word here makes a shark read
// as a player called "Shark".
export const NPC_PATTERN =
  /\b(heavy\s*scientist|heavyscientist|scientistnpc|scientist|polar\s*bear|polarbear|bear|wolf|boar|stag|chicken|simpleshark|shark|scarecrow|murderer|tunnel\s*dweller|tunneldweller|tunnel|underwater\s*dweller|underwaterdweller|underwater|dweller|patrolhelicopter|helicopter|patrol|bradleyapc|bradley|tank|autoturret|auto\s*turret|guntrap|gun\s*trap|flameturret|samsite|scientistnpc_heavy|npc)\b/i;
// Console prefabs often carry an id: `scientist_1234`, `scientistnpc_2`,
// `bradleyapc`. A leading NPC word with a separator, a digit or the end of the
// name counts; a player name such as `ChickenWing` does not.
export const NPC_PREFIX_PATTERN =
  /^(?:heavy[ _-]?)?(?:scientist(?:npc)?|bradley(?:apc)?|patrol(?:helicopter)?|tunnel(?:dweller)?|underwater(?:dweller)?|dweller|polar[ _-]?bear|simpleshark|shark|scarecrow|murderer|bear|wolf|boar|stag|chicken|helicopter|autoturret|guntrap|flameturret|samsite|tank|npc)(?:[ _-]?\d|[ _-]|$)/i;
export const STRUCTURE_PATTERN = /\b(wall|door|foundation|roof|floor|gate|turret|tc|cupboard|box|furnace|sleeping bag|bed)\b/i;

const COORD_PATTERN = /\(?\s*(-?\d{1,4}(?:\.\d+)?)\s*,\s*(-?\d{1,4}(?:\.\d+)?)\s*,\s*(-?\d{1,4}(?:\.\d+)?)\s*\)?/;

const ID_SUFFIX = /^(?<name>.+?)\s*\[(?<externalId>\d{6,20})\]$/;

export function splitPlayer(raw) {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\s+/g, ' ');

  const match = ID_SUFFIX.exec(cleaned);
  if (match) return { name: match.groups.name.trim(), externalId: match.groups.externalId };
  return { name: cleaned, externalId: null };
}

export function extractCoordinates(line) {
  const match = COORD_PATTERN.exec(String(line ?? ''));
  if (!match) return null;
  const [x, y, z] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (![x, y, z].every(Number.isFinite)) return null;
  return { x, y, z, grid: gridRef(x, z) };
}

/**
 * Item shortnames from the console, with the name a player knows.
 * The death line may carry `rifle.ak`, `rifle.ak.item` or `AssaultRifle`.
 */
export const WEAPON_NAMES = new Map([
  ['rifle.ak', 'AK-47'],
  ['rifle.l96', 'L96'],
  ['knife.combat', 'Combat Knife'],
  ['knife.bone', 'Bone Knife'],
  ['rifle.lr300', 'LR-300'],
  ['rifle.bolt', 'Bolt Action Rifle'],
  ['rifle.semiauto', 'Semi-Automatic Rifle'],
  ['rifle.m39', 'M39 Rifle'],
  ['rifle.semiauto.item', 'Semi-Automatic Rifle'],
  ['lmg.m249', 'M249'],
  ['hmlmg', 'HMLMG'],
  ['smg.thompson', 'Thompson'],
  ['smg.mp5', 'MP5'],
  ['smg.2', 'Custom SMG'],
  ['smg.ins', 'Vector'],
  ['shotgun.pump', 'Pump Shotgun'],
  ['shotgun.waterpipe', 'Waterpipe Shotgun'],
  ['shotgun.doublebarrel', 'Double Barrel Shotgun'],
  ['shotgun.spas12', 'SPAS-12'],
  ['pistol.python', 'Python'],
  ['pistol.semiauto', 'Semi-Automatic Pistol'],
  ['pistol.revolver', 'Revolver'],
  ['pistol.m92', 'M92 Pistol'],
  ['pistol.eoka', 'Eoka'],
  ['bow.hunting', 'Hunting Bow'],
  ['bow.compound', 'Compound Bow'],
  ['crossbow', 'Crossbow'],
  ['spear.wooden', 'Wooden Spear'],
  ['spear.stone', 'Stone Spear'],
  ['spear.salvaged', 'Salvaged Spear'],
  ['salvaged.sword', 'Salvaged Sword'],
  ['salvaged.cleaver', 'Salvaged Cleaver'],
  ['mace', 'Mace'],
  ['rock', 'Rock'],
  ['torch', 'Torch'],
  ['snowballgun', 'Snowball Gun'],
  ['grenade.beancan', 'Beancan Grenade'],
  ['grenade.f1', 'F1 Grenade'],
  ['explosive.satchel', 'Satchel Charge'],
  ['explosive.timed', 'Timed Explosive'],
  ['ammo.rocket.basic', 'Rocket'],
  ['autoturret', 'Auto Turret'],
  ['guntrap', 'Shotgun Trap'],
  ['flameturret', 'Flame Turret'],
  ['samsite', 'SAM Site'],
]);

/** Reads a shortname such as `rifle.ak` and returns `AK-47`. */
export function weaponDisplayName(raw) {
  const value = String(raw ?? '').trim().toLowerCase();
  if (!value) return null;
  const direct = WEAPON_NAMES.get(value);
  if (direct) return direct;
  // Some builds append `.item`, `.world` or a skin suffix.
  const parts = value.split('.');
  for (let take = parts.length; take >= 2; take -= 1) {
    const hit = WEAPON_NAMES.get(parts.slice(0, take).join('.'));
    if (hit) return hit;
  }
  return null;
}

export function prettyWeapon(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return 'Unknown';
  const known = weaponDisplayName(value);
  if (known) return known;
  const cleaned = value
    .replace(/^.*\./, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replaceAll('_', ' ')
    .trim();
  const aliases = {
    'Assault Rifle': 'Assault Rifle',
    AssaultRifle: 'Assault Rifle',
    BoltActionRifle: 'Bolt Action Rifle',
    SemiAutomaticRifle: 'Semi-Automatic Rifle',
    HuntingBow: 'Hunting Bow',
    Crossbow: 'Crossbow',
    Rock: 'Rock',
    SalvagedSword: 'Salvaged Sword',
  };
  return aliases[cleaned] ?? cleaned;
}

export function isNpc(name) {
  const text = String(name ?? '').trim();
  if (!text) return false;
  return NPC_PATTERN.test(text) || NPC_PREFIX_PATTERN.test(text);
}

/**
 * Rust Console sends an unnamed NPC as its entity id, for example `8307901`.
 * A player always has a gamertag, so a bare id in a kill line is an NPC.
 */
export const ENTITY_ID_PATTERN = /^\d{3,12}$/;

export function isEntityId(name) {
  return ENTITY_ID_PATTERN.test(String(name ?? '').trim());
}

/**
 * Non-player killers. Console sends them in the killer slot ("was killed by
 * fall!"), and they must not count as a PvP elimination.
 */
export const ENVIRONMENT_CAUSES = new Map([
  ['fall', 'Fall Damage'],
  ['fall damage', 'Fall Damage'],
  ['drowned', 'Drowning'],
  ['drowning', 'Drowning'],
  ['starvation', 'Starvation'],
  ['starved', 'Starvation'],
  ['dehydration', 'Dehydration'],
  ['dehydrated', 'Dehydration'],
  ['cold', 'Cold'],
  ['heat', 'Heat'],
  ['radiation', 'Radiation'],
  ['bleeding', 'Bleeding'],
  ['suicide', 'Suicide'],
  ['entity', 'Entity'],
  ['cactus', 'Cactus'],
  ['bradley', 'Bradley APC'],
  ['patrolhelicopter', 'Patrol Helicopter'],
  ['patrol helicopter', 'Patrol Helicopter'],
  ['helicopter', 'Patrol Helicopter'],
]);

/** English cause name for an environmental killer, or null for a real player. */
export function environmentCause(name) {
  const cleaned = String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return ENVIRONMENT_CAUSES.get(cleaned) ?? null;
}

const KILL_PATTERNS = [
  // victim-first (Rust dedicated)
  {
    regex:
      /^(?<victim>.+?)\s+was killed by\s+(?<killer>.+?)(?:\s+using\s+(?<weapon>[^()\[]+?))?(?:\s+at\s+\(?-?\d.*)?$/i,
    build: (groups, line) => ({
      kind: 'kill',
      victim: splitPlayer(groups.victim),
      killer: splitPlayer(groups.killer),
      weapon: prettyWeapon(groups.weapon),
      coordinates: extractCoordinates(line),
    }),
  },
  // killer-first (console builds / plugins)
  {
    regex: /^(?<killer>.+?)\s+killed\s+(?<victim>.+?)(?:\s+with\s+(?<weapon>[^()\[]+?))?(?:\s+at\s+\(?-?\d.*)?$/i,
    build: (groups, line) => ({
      kind: 'kill',
      victim: splitPlayer(groups.victim),
      killer: splitPlayer(groups.killer),
      weapon: prettyWeapon(groups.weapon),
      coordinates: extractCoordinates(line),
    }),
  },
  {
    regex: /^(?<victim>.+?)\s+(?:committed suicide|died|was found dead)(?:\s+at\s+\(?-?\d.*)?$/i,
    build: (groups, line) => ({
      kind: 'suicide',
      victim: splitPlayer(groups.victim),
      coordinates: extractCoordinates(line),
    }),
  },
];

const DAMAGE_PATTERN = /^(?<structure>.+?)\s+took\s+(?<damage>\d+(?:\.\d+)?)\s+damage\s+from\s+(?<attacker>.+?)(?:\s+at\s+\(?-?\d.*)?$/i;

const JOIN_PATTERNS = [
  /^(?<name>.+?)\s+joined the (?:server|game)$/i,
  /^(?<name>.+?)\s+has joined$/i,
  /^Client connected:\s*(?<name>.+)$/i,
];

const LEAVE_PATTERNS = [
  /^(?<name>.+?)\s+left the (?:server|game)$/i,
  /^(?<name>.+?)\s+disconnected(?:\s*\((?<reason>.*)\))?$/i,
  /^Client disconnected:\s*(?<name>.+)$/i,
];

const CHAT_PATTERNS = [
  /^\[CHAT\]\s*(?<name>[^:]+):\s*(?<message>.+)$/i,
  /^CHAT:\s*(?<name>[^:]+):\s*(?<message>.+)$/i,
  /^(?<name>[A-Za-z0-9_ .\-[\]]{2,32}):\s*(?<message>.+)$/,
];

// `say` and the broadcast commands echo back as "SERVER: text" / "[SERVER] text".
// These are announcements, not player chat, so they are tagged separately.
const ANNOUNCEMENT_PATTERN = /^(?:SERVER|BROADCAST|SYSTEM|ADMIN)\s*:\s*(?<message>.+)$/i;

const PVE_PATTERN = /\b(cargo ship|supply drop|patrol helicopter|bradley apc|chinook|bradley|apc|airstrike|meteor|easter egg)\b/i;
const PVE_VERB_PATTERN = /\b(?:spawn(?:s|ed|ing)?|inbound|approaching|incoming|landed|destroyed)\b/i;
// Player notes can arrive as `[NOTE] Name: text`, `Name wrote a note: text`
// or a similar console shape. Keep the player and the text for the note feed.
const NOTE_PATTERNS = [
  /^\[(?:PLAYER\s*)?(?:NOTE|NOTES)\]\s*(?<name>[^:]{2,40}):\s*(?<message>.+)$/i,
  /^\[(?:PLAYER\s*)?(?:NOTE|NOTES)\]\s*(?<name>[^:\-\u2013\u2014]{2,40})\s*[-\u2013\u2014]\s*(?<message>.+)$/i,
  /^NOTE:\s*(?<name>[^:]{2,40}):\s*(?<message>.+)$/i,
  /^(?:NOTE|PLAYER NOTE)\s+(?:BY|FROM|WRITTEN BY|CREATED BY|EDITED BY|UPDATED BY|LEFT BY|PLACED BY)\s+(?<name>[^:]{2,40}):\s*(?<message>.+)$/i,
  /^(?<name>[A-Za-z0-9_ .\-[\]]{2,32})\s+(?:has\s+)?(?:wrote|written|updated|edited|placed|left|dropped|posted)\s+(?:a\s+|an\s+)?(?:new\s+)?note(?:\s+(?:saying|with(?:\s+text)?|:))?\s*:?\s*["']?(?<message>.+?)["']?$/i,
  /^(?<name>[A-Za-z0-9_ .\-[\]]{2,32})\s+(?:note|note text):\s*(?<message>.+)$/i,
  /^(?<name>[A-Za-z0-9_ .\-[\]]{2,32})'s\s+note:\s*(?<message>.+)$/i,
];
const ADMIN_PATTERN = /^(?:ADMIN|OWNER|MOD)\b|\b(?:banned|kicked|muted|teleported|granted|spawned)\b/i;

export function parseLine(rawLine, context = {}) {
  const line = String(rawLine ?? '').replaceAll(/\u0000/g, '').trim();
  if (!line) return null;

  for (const pattern of KILL_PATTERNS) {
    const match = pattern.regex.exec(line);
    if (match?.groups) {
      const event = pattern.build(match.groups, line);
      const victim = event.victim?.name ?? '';
      const killer = event.killer?.name ?? '';

      // "killed by fall!" is an environment death, not a PvP kill.
      const cause = event.kind === 'kill' ? environmentCause(killer) : null;
      if (cause) {
        return {
          kind: 'environment',
          victim: event.victim,
          cause,
          coordinates: event.coordinates,
          serverId: context.serverId ?? null,
          guildId: context.guildId ?? null,
          raw: line,
          at: Date.now(),
        };
      }
      event.entity = isEntityId(victim) || isEntityId(killer);
      event.npc = isNpc(victim) || isNpc(killer) || event.entity;
      event.suicide = event.kind === 'suicide';
      event.serverId = context.serverId ?? null;
      event.guildId = context.guildId ?? null;
      event.raw = line;
      event.at = Date.now();
      return event;
    }
  }

  const damage = DAMAGE_PATTERN.exec(line);
  if (damage?.groups) {
    // Some server plugins append "owned by <player>"; RaidLink needs the defender.
    const ownerMatch = /owned by\s+(?<owner>[^()\[\]]+)/i.exec(line);
    const targetName = damage.groups.structure.trim();
    // A direct player hit looks like `Alice took 50 damage from Bob`. Structure
    // names carry a building word; anything else is a player victim for Combat Lock.
    const looksLikeStructure = /\b(wall|door|gate|foundation|floor|roof|frame|window|barricade|cupboard|sleeping bag|bed|box|chest|furnace|turret|sam site|ramp|stairs|ceiling|ladder|hatch|shelf|sign|vending|workbench|recycler|vehicle|boat|car|heli|trap|siren|lock|building|structure|barrel)\b/i.test(targetName);
    return {
      kind: 'damage',
      structure: damage.groups.structure.trim(),
      ...(looksLikeStructure ? {} : { victim: splitPlayer(targetName) }),
      damage: Number(damage.groups.damage),
      attacker: splitPlayer(damage.groups.attacker),
      owner: ownerMatch?.groups?.owner ? splitPlayer(ownerMatch.groups.owner) : null,
      coordinates: extractCoordinates(line),
      serverId: context.serverId ?? null,
      guildId: context.guildId ?? null,
      raw: line,
      at: Date.now(),
    };
  }

  for (const regex of JOIN_PATTERNS) {
    const match = regex.exec(line);
    if (match?.groups?.name) {
      return { kind: 'join', player: splitPlayer(match.groups.name), raw: line, at: Date.now(), ...context };
    }
  }

  for (const regex of LEAVE_PATTERNS) {
    const match = regex.exec(line);
    if (match?.groups?.name) {
      return {
        kind: 'leave',
        player: splitPlayer(match.groups.name),
        reason: match.groups.reason ?? null,
        raw: line,
        at: Date.now(),
        ...context,
      };
    }
  }

  const announcement = ANNOUNCEMENT_PATTERN.exec(line);
  if (announcement?.groups?.message) {
    return {
      kind: 'announcement',
      message: announcement.groups.message.trim(),
      raw: line,
      at: Date.now(),
      ...context,
    };
  }

  for (const regex of NOTE_PATTERNS) {
    const match = regex.exec(line);
    if (!match?.groups?.name || !match.groups.message) continue;
    const message = match.groups.message.trim().replace(/^["']|[\"']$/g, '').trim();
    if (!message) continue;
    return {
      kind: 'note',
      player: splitPlayer(match.groups.name.trim()),
      message,
      raw: line,
      at: Date.now(),
      ...context,
    };
  }

  for (const regex of CHAT_PATTERNS) {
    const match = regex.exec(line);
    if (match?.groups?.name && match.groups.message) {
      return {
        kind: 'chat',
        player: splitPlayer(match.groups.name),
        message: match.groups.message.trim(),
        raw: line,
        at: Date.now(),
        ...context,
      };
    }
  }

  // Event spawns use the past tense (`Cargo Ship spawned`). Admin and moderator
  // console lines can also contain `spawned`, so the prefix stays an admin line.
  if (PVE_PATTERN.test(line) && PVE_VERB_PATTERN.test(line) && !/^(?:ADMIN|OWNER|MOD)\b/i.test(line)) {
    return { kind: 'pve', subject: PVE_PATTERN.exec(line)[0], raw: line, at: Date.now(), ...context };
  }

  if (ADMIN_PATTERN.test(line)) {
    return { kind: 'admin', raw: line, at: Date.now(), ...context };
  }

  if (/^server\.(?:worldsize|seed|hostname)|^playerlist$/i.test(line) || /^\d+ players? (?:online|connected)/i.test(line)) {
    return { kind: 'server_status', raw: line, at: Date.now(), ...context };
  }

  return null;
}

/**
 * Normalises a WebRCON chat frame.
 *
 * Rust Console sends `Username` beside the text. The dedicated server nests a
 * JSON payload in `Message` ({"Name":..., "SteamId":..., "Message":...}). A
 * plain "Name: text" line still falls back to parseLine().
 */
export function parseChatFrame(frame, context = {}) {
  const raw = frame?.raw ?? {};
  let text = String(frame?.message ?? '');
  let name = String(frame?.username ?? raw.Username ?? raw.Name ?? '').trim();
  let steamId = String(raw.SteamId ?? raw.SteamID ?? '').trim() || null;

  if (text.trim().startsWith('{')) {
    try {
      const payload = JSON.parse(text);
      text = String(payload.Message ?? payload.message ?? text);
      name ||= String(payload.Name ?? payload.Username ?? payload.User ?? '').trim();
      steamId ||= String(payload.SteamId ?? payload.SteamID ?? payload.SteamId64 ?? '').trim() || null;
    } catch {
      // Not JSON; keep the text exactly as the server sent it.
    }
  }

  if (!name) return parseLine(text, context);

  const base = splitPlayer(name);
  return {
    kind: 'chat',
    player: { name: base.name, externalId: base.externalId ?? steamId },
    message: text.trim(),
    raw: text.trim() || name,
    at: Date.now(),
    ...context,
  };
}

/**
 * Reads one JSON field by any of its known names, ignoring key case.
 * Builds differ: `DisplayName`, `displayname` and `DISPLAYNAME` all count.
 */
function readField(row, keys) {
  if (!row || typeof row !== 'object') return undefined;
  const byLower = new Map(Object.keys(row).map((key) => [key.toLowerCase(), key]));
  for (const key of keys) {
    const actual = byLower.get(key.toLowerCase());
    const value = actual === undefined ? undefined : row[actual];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

/** Parses a `playerlist` response, both the JSON array and the text table. */
export function parsePlayerList(message) {
  const text = String(message ?? '').trim();

  // Rust dedicated answers `playerlist` with an array of objects, or with one
  // wrapper object that holds the array under a key such as `Players`.
  if (text.startsWith('[') || text.startsWith('{')) return jsonRows(text) ?? [];

  return tableRows(text);
}

/** Maps a JSON player list, or null when the JSON is not one. */
function jsonRows(text) {
  try {
    const parsed = JSON.parse(text);
    const rows = Array.isArray(parsed)
      ? parsed
      : Object.entries(parsed ?? {}).find(([key, value]) => /player/i.test(key) && Array.isArray(value))?.[1];
    if (!Array.isArray(rows)) return null;
    return rows
      .map((row) => ({
        name: String(readField(row, ['DisplayName', 'Name', 'Username', 'PlayerName']) ?? '').trim(),
        // Prefer a Steam id when the build reports one, then the internal server id.
        externalId: readField(row, ['SteamID64', 'SteamID', 'SteamId', 'PlayerId', 'UserId', 'id']) ?? null,
        // The server's own short id, which `server.printpos` accepts.
        serverId: readField(row, ['id']) ?? null,
        ping: Number(readField(row, ['Ping'])) || null,
        // Rust Console reports `posi` as "(x, y, z)"; the text table has no
        // position. `/sign create` uses this for its default anchor.
        position: parsePosition(readField(row, ['posi', 'position', 'pos'])),
        extra: String(readField(row, ['Address', 'Endpoint']) ?? ''),
      }))
      .filter((player) => player.name.length > 0);
  } catch {
    return null;
  }
}

/**
 * Reads yaw in degrees from a `server.printrot` reply.
 * Euler replies use the Y value of three numbers. A four-number reply is read
 * as a quaternion (x,y,z,w), because a wrong raw value would rotate the booth.
 */
export function parseRotationYaw(value) {
  const numbers = (String(value ?? '').match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number).filter(Number.isFinite);
  if (numbers.length === 0) return null;
  if (numbers.length === 4) {
    const [x, y, z, w] = numbers;
    const yaw = Math.atan2(2 * (w * y + x * z), 1 - 2 * (y * y + z * z)) * (180 / Math.PI);
    return Number.isFinite(yaw) ? yaw : null;
  }
  const yaw = numbers.length >= 3 ? numbers[1] : numbers[numbers.length - 1];
  return Number.isFinite(yaw) ? yaw : null;
}

/** Parses "(500, 35, 90)", "500 35 90", "x=500 y=35 z=90", [500,35,90] or {x,y,z}. */
export function parsePosition(value) {
  if (Array.isArray(value)) value = value.join(',');
  if (value && typeof value === 'object') {
    const read = (key) => Object.entries(value).find(([name]) => name.toLowerCase() === key)?.[1];
    const x = Number(read('x'));
    const y = Number(read('y'));
    const z = Number(read('z'));
    return [x, y, z].every(Number.isFinite) ? { x, y, z } : null;
  }
  const numbers = (String(value ?? '').match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  if (numbers.length < 3 || numbers.slice(0, 3).some((number) => !Number.isFinite(number))) return null;
  return { x: numbers[0], y: numbers[1], z: numbers[2] };
}

/** Maps the `name  id  ping` text table. Rows without an id column are dropped. */
function tableRows(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^players?$/i.test(line))
    .map((line) => {
      const [name, id, ping, ...rest] = line.split(/\s{2,}|\t/);
      return { name: splitPlayer(name).name, externalId: /^\d{6,20}$/.test(id ?? '') ? id : null, ping: Number(ping) || null, extra: rest.join(' ') };
    })
    .filter((row) => row.name.length > 0 && row.externalId);
}

/**
 * True when a reply is shaped like a player list: a JSON array, a wrapper object
 * with a player array, or the text table. The manager, the capture tool and the
 * link check all use this one test.
 */
export function isPlayerListReply(message) {
  const text = String(message ?? '').trim();
  if (!text) return false;
  if (text.startsWith('[') || text.startsWith('{')) return (jsonRows(text) ?? []).length > 0;
  return tableRows(text).length > 0;
}

/**
 * Parses the Rust Console `serverinfo` response. The payload is JSON with
 * player, max-player and queue counts; key names have varied across builds, so
 * every numeric field is matched case-insensitively and deeply.
 */
export function parseServerInfo(message) {
  const text = String(message ?? '').trim();
  if (!text) return null;

  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }

  const found = {};
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      const normalized = key.toLowerCase().replace(/[^a-z]/g, '');
      const numeric = Number(value);
      if (Number.isFinite(numeric)) {
        if (['players', 'playercount', 'onlineplayers', 'activeplayers'].includes(normalized)) found.players ??= numeric;
        if (['maxplayers', 'maxplayercount', 'slots', 'maxslots'].includes(normalized)) found.maxPlayers ??= numeric;
        if (['queue', 'queued', 'queuedplayers', 'queuecount', 'inqueue', 'playersinqueue'].includes(normalized)) found.queue ??= numeric;
      }
      walk(value);
    }
  };
  walk(parsed);

  if (found.players == null && found.queue == null) {
    const pair = /(\d+)\s*(?:\/|of)\s*(\d+)\s*players?/i.exec(text);
    const players = pair ?? /players?\D{0,12}(\d+)/i.exec(text);
    const queue = /queu\w*\D{0,12}(\d+)/i.exec(text);
    if (players) {
      found.players = Number(players[1]);
      if (pair) found.maxPlayers = Number(pair[2]);
    }
    if (queue) found.queue = Number(queue[1]);
  }

  if (found.players == null && found.queue == null) return null;
  return { players: found.players ?? 0, maxPlayers: found.maxPlayers ?? null, queue: found.queue ?? null };
}

/** Quick Chat wheel phrases Rust Console can print in the chat log. */
export const QUICK_CHAT_PHRASES = Object.freeze([
  "Let's go!",
  'Yes',
  'No',
  'Thank You',
  'Wait Here',
  'Help',
  'Good Job',
  'Nice',
  'Sorry',
]);

/** Lowercase, straighten apostrophes and drop punctuation for chat matching. */
export function normalizeChatText(value) {
  return String(value ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .toLowerCase()
    .replace(/[^a-z0-9']+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses a player chat line into an event join/leave trigger. Matches Quick
 * Chat wheel text and optional global-chat aliases. Short phrases such as
 * "No" must match the whole line so normal chat does not trigger a leave.
 */
export function parseQuickChatTrigger(message, { joinPhrases = [], leavePhrases = [] } = {}) {
  const cleaned = String(message ?? '').replace(/^\s*\[qc\]\s*/i, '');
  const text = normalizeChatText(cleaned);
  if (!text) return null;
  const matches = (phrases) => {
    for (const raw of phrases) {
      const phrase = normalizeChatText(raw);
      if (!phrase) continue;
      if (text === phrase) return true;
      if (phrase.length >= 4 && text.startsWith(`${phrase} `)) return true;
    }
    return false;
  };
  if (matches(leavePhrases)) return 'leave';
  if (matches(joinPhrases)) return 'join';
  return null;
}

const WEAPON_TIER_ALIASES = Object.freeze({
  'rifle.ak': ['ak47', 'ak 47', 'assault rifle', 'assaultrifle'],
  'rifle.l96': ['l96', 'l96 rifle', 'l96rifle'],
  'smg.thompson': ['thompson', 'custom smg'],
  'smg.mp5': ['mp5'],
  'pistol.revolver': ['revolver'],
  'bow.hunting': ['hunting bow', 'bow', 'huntingbow'],
  'rock': ['rock'],
  'knife.combat': ['combat knife', 'knife', 'combatknife'],
});

/** True when a parsed kill weapon belongs to a configured ladder tier. */
export function weaponMatchesTier(weapon, tierShortname) {
  const incoming = String(weapon ?? '').trim();
  // RCE often omits the weapon; parseLine() stores the sentinel "Unknown".
  if (!incoming || /^(?:unknown|none|n\/?a)$/i.test(incoming)) return true;
  const tier = String(tierShortname ?? '').trim();
  if (!tier) return false;
  const canon = (value) =>
    String(value ?? '')
      .toLowerCase()
      .replace(/\.item$/i, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const seen = new Set([canon(incoming), canon(prettyWeapon(incoming)), canon(incoming.replace(/^.*\./, ''))]);
  const candidates = [
    tier,
    tier.replace(/^.*\./, ''),
    weaponDisplayName(tier),
    prettyWeapon(tier),
    ...(WEAPON_TIER_ALIASES[tier] ?? []),
  ];
  return candidates.filter(Boolean).some((candidate) => seen.has(canon(candidate)));
}
