/**
 * Offline checks for KOBA Game Intelligence and Quick Chat rewards.
 *
 * Every fixture is a console line, not a fabricated API response. Supplied
 * pattern lines stay `pattern-unverified`; no test claims live RCE proof for
 * them. GPORTAL and Nitrado adapters are validated against the same fixtures.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initDatabase, closeDatabase } from '../src/db/index.js';
import {
  classifyEvent,
  ingestConsoleLine,
  ingestParsedEvent,
  parseProvidedPatternLine,
  resolveEntity,
  resolveWeapon,
  subscribeGameEvents,
  EVENT_SCHEMA_VERSION,
  PARSER_VERSION,
} from '../src/services/game-intelligence/index.js';
import { ingestProviderLine, INTELLIGENCE_PROVIDERS, providerInfo } from '../src/services/game-intelligence/providers.js';
import { getGameEvent, listGameEvents, listQuickChatRewards, listUnresolvedEntities, listUnresolvedWeaponEvents } from '../src/db/repositories/game-intelligence.js';
import { resolveWeapon as catalogueWeapon } from '../src/services/game-intelligence/catalog.js';
import {
  allRceWeapons,
  normalizeWeaponKey,
  rceWeaponCatalogueMeta,
  rceWeaponCount,
  resolveWeapon as resolveRceWeapon,
} from '../src/services/game-intelligence/rce-weapons.js';
import {
  COMBO_SETTINGS,
  QUICK_CHAT_TRIGGERS,
  WATER_DIRECT_OPTIONS,
} from '../src/config/quick-chat-triggers.js';
import {
  QuickChatRewardEngine,
  detectQuickChat,
  directKitFor,
  extractQuickChatKey,
  handleQuickChatRewards,
  resolveQuickChatKit,
  summarizeDeliveryResult,
} from '../src/services/quick-chat-rewards.js';
import { chatTriggerKey, quickChatPhrase, stripQuickChatMenuLabel } from '../src/utils/chat-text.js';
import { claimKitFromChatUnified, sendGameSay } from '../src/services/action-engine.js';
import { bindMatches, normalizeBind } from '../src/services/kit-service.js';
import { TelemetryRouter } from '../src/services/rcon/telemetry.js';
import { ensureGuild, patchGuildSetting } from '../src/db/repositories/guilds.js';
import { upsertLink } from '../src/db/repositories/links.js';
import { addMember, createTeam } from '../src/db/repositories/teams.js';
import {
  formatKillfeed,
  gameChatKillText,
  killWeapon,
  killfeedAllowedByIntelligence,
  killfeedChannelCandidates,
} from '../src/services/rcon/killfeed.js';
import { parseLine, parseQuickChatTrigger } from '../src/services/rcon/parser.js';
import { eventChatTriggerProblems } from '../src/services/chat-trigger-service.js';

initDatabase({ path: ':memory:' });

const GUILD = 'koba-test-guild';
const SERVER = 'server-astrostation';
let passed = 0;
const failures = [];

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    return;
  }
  failures.push(`${name}${detail ? `: ${detail}` : ''}`);
}

async function checkAsync(name, fn) {
  try {
    const result = await fn();
    if (result === false) failures.push(name);
    else passed += 1;
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
  }
}

/* ------------------------------------------------------------------ */
/* 1. Event parser fixtures (supplied expected patterns)              */
/* ------------------------------------------------------------------ */

const KILL_LINE = '[Kill] Alpha [1001] killed Bravo [1002] with rifle.ak from 42.5m';
const KILL_NO_WEAPON = '[Kill] Alpha [1001] killed Bravo [1002]';
const KILL_NO_DISTANCE = '[Kill] Alpha [1001] killed Bravo [1002] with rifle.ak';
const DOWNED_LINE = '[Downed] Bravo [1002] was downed by Alpha [1001]';
const DEATH_LINE = '[Death] Bravo [1002] died (fall)';
const TEAM_LINE = '[Team] Alpha [1001] joined';
const CONNECTION_LINE = '[Connection] Alpha [1001] joined from IP 203.0.113.7';
const AUTH_LINE = '[Auth] Alpha [1001] authorized on cupboard';
const CHAT_LINE = '[Chat] Alpha [1001]: I need Wood';

check('kill with weapon and distance parses', (() => {
  const parsed = parseProvidedPatternLine(KILL_LINE, { guildId: GUILD, serverId: SERVER });
  return (
    parsed?.kind === 'kill' &&
    parsed.killer.name === 'Alpha' &&
    parsed.victim.name === 'Bravo' &&
    parsed.weapon === 'rifle.ak' &&
    parsed.distance === 42.5
  );
})());

check('kill without weapon leaves weapon null', (() => {
  const event = classifyEvent(parseProvidedPatternLine(KILL_NO_WEAPON, { guildId: GUILD, serverId: SERVER }));
  return event.event_type === 'kill' && event.weapon === null && event.distance === null;
})());

check('kill without distance leaves distance null', (() => {
  const event = classifyEvent(parseProvidedPatternLine(KILL_NO_DISTANCE, { guildId: GUILD, serverId: SERVER }));
  return event.weapon?.shortname === 'rifle.ak' && event.distance === null;
})());

check('downed event is not a confirmed kill', (() => {
  const event = classifyEvent(parseProvidedPatternLine(DOWNED_LINE, { guildId: GUILD, serverId: SERVER }));
  return event.event_type === 'downed' && event.confirmed_kill === false;
})());

check('death event keeps cause', (() => {
  const event = classifyEvent(parseProvidedPatternLine(DEATH_LINE, { guildId: GUILD, serverId: SERVER }));
  return event.event_type === 'death' && event.classification === 'environmental' && event.cause === 'Fall Damage';
})());

check('team event parses action', (() => {
  const event = classifyEvent(parseProvidedPatternLine(TEAM_LINE, { guildId: GUILD, serverId: SERVER }));
  return event.event_type === 'team' && event.classification === 'team' && event.metadata.action === 'joined';
})());

check('connection event hides IP from normalized metadata', (() => {
  const event = classifyEvent(parseProvidedPatternLine(CONNECTION_LINE, { guildId: GUILD, serverId: SERVER }));
  return (
    event.event_type === 'join' &&
    event.classification === 'session' &&
    event.metadata.hasIp === true &&
    !JSON.stringify(event.metadata).includes('203.0.113.7') &&
    event.raw_event.includes('203.0.113.7')
  );
})());

check('auth event parses entity', (() => {
  const event = classifyEvent(parseProvidedPatternLine(AUTH_LINE, { guildId: GUILD, serverId: SERVER }));
  return event.event_type === 'auth' && event.metadata.entity === 'cupboard';
})());

check('chat event parses player and message', (() => {
  const event = classifyEvent(parseProvidedPatternLine(CHAT_LINE, { guildId: GUILD, serverId: SERVER }));
  return event.event_type === 'chat' && event.classification === 'chat' && event.metadata.message === 'I need Wood';
})());

check('damage and non-weapon events still ingest through the shared classifier', (() => {
  const damage = ingestConsoleLine({
    line: 'Stone Wall took 250 damage from Alice[76561198000000001]',
    guildId: GUILD,
    serverId: SERVER,
    now: 1200,
  });
  return damage?.stored === true && damage.event?.event_type === 'damage' && damage.event?.classification === 'raid_damage';
})());

check('supplied patterns are marked unverified and keep raw source', (() => {
  const event = classifyEvent(parseProvidedPatternLine(KILL_LINE, { guildId: GUILD, serverId: SERVER }));
  return event.confidence === 'pattern-unverified' && event.raw_event === KILL_LINE && event.schema_version === EVENT_SCHEMA_VERSION;
})());

/* ------------------------------------------------------------------ */
/* 2. Catalogues                                                      */
/* ------------------------------------------------------------------ */

check('weapon catalogue resolves AK by id, shortname and alias', (() => {
  const byId = resolveWeapon('1545779598');
  const byShort = resolveWeapon('rifle.ak');
  const byName = resolveWeapon('AssaultRifle');
  return (
    byId?.item_id === 1545779598 &&
    byId.shortname === 'rifle.ak' &&
    byId.display_name === 'Assault Rifle' &&
    byShort?.shortname === 'rifle.ak' &&
    byName?.shortname === 'rifle.ak' &&
    byName.platform === 'rust_console'
  );
})());

check('unknown weapon is not invented', (() => {
  const weapon = resolveWeapon('WeaponThatDoesNotExist');
  return weapon?.verification === 'unmatched' && weapon.display_name === null && weapon.item_id === null;
})());

check('entity catalogue identifies scientists, animals and vehicles', (() => {
  const heavy = resolveEntity('scientistnpc_heavy');
  const scientist = resolveEntity('scientistnpc_1234 (Scientist)');
  const bear = resolveEntity('bear (Bear)');
  const bradley = resolveEntity('bradleyapc');
  const heli = resolveEntity('patrolhelicopter');
  return (
    heavy?.name === 'Heavy Scientist' && heavy.category === 'scientist' && heavy.subtype === 'heavy_scientist' &&
    scientist?.name === 'Scientist' && scientist.category === 'scientist' &&
    bear?.name === 'Bear' && bear.category === 'animal' &&
    bradley?.name === 'Bradley APC' && bradley.category === 'vehicle' &&
    heli?.name === 'Patrol Helicopter' && heli.category === 'vehicle'
  );
})());

check('unknown entity stays unknown, never a scientist', (() => {
  const entity = resolveEntity('123456');
  return entity?.name === 'Unknown Entity' && entity.category === 'unknown_entity' && entity.known === false;
})());

check('player names that contain an animal word stay players', (() => {
  return (
    resolveEntity('BigBear') === null &&
    resolveEntity('Wolfman') === null &&
    resolveEntity('MyChicken') === null &&
    resolveEntity('ChickenWing') === null &&
    resolveEntity('bear (Bear)')?.category === 'animal'
  );
})());

check('kill between two player names with animal words is PvP', (() => {
  const line = '[Kill] BigBear [1001] killed Wolfman [1002] with rifle.ak from 10m';
  const event = classifyEvent(parseProvidedPatternLine(line, { guildId: GUILD, serverId: SERVER }));
  return event?.classification === 'pvp' && event.killer.category === 'player' && event.victim.category === 'player';
})());

/* ------------------------------------------------------------------ */
/* 2b. RCE weapon catalogue extraction and resolution                 */
/* ------------------------------------------------------------------ */

check('RCE weapon catalogue matches the CorrosionHour reference entries', (() => {
  const reference = JSON.parse(readFileSync(new URL('../src/data/rust-items.json', import.meta.url), 'utf8'));
  const referenceByShort = new Map(reference.items.map((item) => [String(item['Short Name']).trim(), item]));
  const entries = allRceWeapons();
  const mismatched = entries.filter((entry) => {
    const item = referenceByShort.get(entry.shortname);
    return (
      !item ||
      String(item.Name ?? '').trim() !== entry.display_name ||
      String(item.ItemID ?? '') !== String(entry.item_id) ||
      entry.source_url !== 'https://www.corrosionhour.com/rust-item-list/' ||
      entry.platform !== (entry.console_status === 'confirmed' ? 'rust_console' : 'shared_reference') ||
      entry.verification !== (entry.console_status === 'confirmed' ? 'rce_catalogue' : 'corrosionhour_reference')
    );
  });
  const meta = rceWeaponCatalogueMeta();
  const ak = entries.find((entry) => entry.shortname === 'rifle.ak');
  const thompson = entries.find((entry) => entry.shortname === 'smg.thompson');
  const python = entries.find((entry) => entry.shortname === 'pistol.python');
  return (
    entries.length === rceWeaponCount() &&
    entries.length >= 80 &&
    mismatched.length === 0 &&
    meta.source === 'https://www.corrosionhour.com/rust-item-list/' &&
    meta.rce_reference.includes('rust-console-edition.gitbook.io') &&
    meta.console_confirmed_entries === 16 &&
    meta.reference_only_entries === entries.length - 16 &&
    ak?.display_name === 'Assault Rifle' &&
    ak?.item_id === '1545779598' &&
    ak?.console_status === 'confirmed' &&
    thompson?.display_name === 'Thompson' &&
    thompson?.item_id === '-1758372725' &&
    python?.display_name === 'Python Revolver' &&
    python?.item_id === '1373971859'
  );
})());

check('every RCE catalogue entry resolves by shortname, display name and item id', (() => {
  const entries = allRceWeapons();
  for (const entry of entries) {
    const byShort = resolveRceWeapon(entry.shortname);
    const byDisplay = resolveRceWeapon(entry.display_name);
    if (byShort?.resolution_status !== 'resolved' || byShort.shortname !== entry.shortname || byShort.raw_identifier !== entry.shortname) return false;
    if (byDisplay?.resolution_status !== 'resolved' || byDisplay.display_name !== entry.display_name) return false;
    if (entry.item_id) {
      const byId = resolveRceWeapon(entry.item_id);
      if (byId?.resolution_status !== 'resolved' || byId.shortname !== entry.shortname) return false;
    }
  }
  return entries.length > 0;
})());

check('supplied killfeed examples resolve to official RCE display names', (() => {
  const ak = resolveRceWeapon('rifle.ak');
  const thompson = resolveRceWeapon('smg.thompson');
  const python = resolveRceWeapon('pistol.python');
  return (
    ak?.raw_identifier === 'rifle.ak' &&
    ak.display_name === 'Assault Rifle' &&
    ak.resolution_status === 'resolved' &&
    ak.resolution_method === 'shortname' &&
    ak.item_id === 1545779598 &&
    ak.platform === 'rust_console' &&
    ak.verification === 'catalogue' &&
    thompson?.display_name === 'Thompson' &&
    thompson.item_id === -1758372725 &&
    thompson.resolution_status === 'resolved' &&
    python?.display_name === 'Python Revolver' &&
    python.item_id === 1373971859 &&
    python.resolution_status === 'resolved' &&
    python.platform === 'shared_reference' &&
    python.verification === 'reference_catalogue'
  );
})());

check('RCE catalogue resolves negative item ids and unknown ids stay unresolved', (() => {
  const thompson = resolveRceWeapon('-1758372725');
  const python = resolveRceWeapon('1373971859');
  const ak = resolveRceWeapon('1545779598');
  const missing = resolveRceWeapon('-123456789');
  return (
    thompson?.shortname === 'smg.thompson' &&
    thompson.resolution_method === 'item_id' &&
    thompson.raw_identifier === '-1758372725' &&
    python?.shortname === 'pistol.python' &&
    ak?.shortname === 'rifle.ak' &&
    missing?.resolution_status === 'unresolved' &&
    missing.resolution_reason === 'item_id_not_in_catalogue' &&
    missing.shortname === null
  );
})());

check('RCE aliases, display names, case, whitespace and suffix variants resolve', (() => {
  const expectations = [
    ['  RIFLE.AK  ', 'Assault Rifle'],
    ['rifle.ak.item', 'Assault Rifle'],
    ['RIFLE.AK.ENTITY', 'Assault Rifle'],
    ['AssaultRifle', 'Assault Rifle'],
    ['Assault_Rifle', 'Assault Rifle'],
    ['assault rifle', 'Assault Rifle'],
    ['AK-47', 'Assault Rifle'],
    ['ak47', 'Assault Rifle'],
    ['AK', 'Assault Rifle'],
    ['  pistol.python  ', 'Python Revolver'],
    ['Python', 'Python Revolver'],
    ['MP5', 'MP5A4'],
    ['smg.2', 'Custom SMG'],
    ['shotgun.double', 'Double Barrel Shotgun'],
    ['Spas-12', 'Spas-12 Shotgun'],
    ['C4', 'Timed Explosive Charge'],
    ['military flamethrower', 'Military Flame Thrower'],
  ];
  for (const [input, expected] of expectations) {
    const resolved = resolveRceWeapon(input);
    if (resolved?.resolution_status !== 'resolved' || resolved.display_name !== expected) return false;
  }
  return normalizeWeaponKey('  RIFLE.AK  ') === 'rifle ak' && resolveRceWeapon('unknown') === null && resolveRceWeapon('') === null;
})());

check('unknown weapon keeps raw identifier and a structured unresolved reason', (() => {
  const weapon = resolveRceWeapon('WeaponThatDoesNotExist');
  return (
    weapon?.verification === 'unmatched' &&
    weapon.resolution_status === 'unresolved' &&
    weapon.resolved === false &&
    weapon.raw_identifier === 'WeaponThatDoesNotExist' &&
    weapon.normalized_identifier === 'weaponthatdoesnotexist' &&
    weapon.display_name === null &&
    weapon.item_id === null &&
    weapon.shortname === null &&
    weapon.resolution_reason === 'not_in_rce_catalogue' &&
    weapon.lookup?.normalized_key === 'weaponthatdoesnotexist' &&
    weapon.lookup?.attempted?.includes('shortname') &&
    weapon.lookup?.catalogue_entries === rceWeaponCount()
  );
})());

check('Combat-tagged raw event resolves rifle.ak and preserves the raw identifier', (() => {
  const line = '[Combat] PlayerA killed PlayerB with rifle.ak';
  const parsed = parseProvidedPatternLine(line, { guildId: GUILD, serverId: SERVER });
  const event = classifyEvent(parsed, { guildId: GUILD, serverId: SERVER, source: 'nitrado' });
  const lookup = event?.metadata?.weapon_lookup;
  return (
    parsed?.killer?.name === 'PlayerA' &&
    parsed?.victim?.name === 'PlayerB' &&
    parsed?.weapon === 'rifle.ak' &&
    parsed?.weapon_raw === 'rifle.ak' &&
    event?.event_type === 'kill' &&
    event.classification === 'pvp' &&
    event.weapon?.raw_identifier === 'rifle.ak' &&
    event.weapon.display_name === 'Assault Rifle' &&
    event.weapon.shortname === 'rifle.ak' &&
    event.weapon.resolution_status === 'resolved' &&
    event.confidence === 'pattern-unverified' &&
    event.raw_event === line &&
    lookup?.resolution_status === 'resolved' &&
    lookup?.resolution_method === 'shortname' &&
    lookup?.event_source === 'nitrado' &&
    lookup?.parser_version === PARSER_VERSION &&
    lookup?.parser_result?.raw_weapon === 'rifle.ak'
  );
})());

check('live parseLine path handles Combat tag, negative item id and stored classification', (() => {
  const tagged = parseLine('[Combat] PlayerA killed PlayerB with rifle.ak', { guildId: GUILD, serverId: SERVER });
  const idLine = parseLine('Alice was killed by Bob using -1758372725', { guildId: GUILD, serverId: SERVER });
  const taggedEvent = classifyEvent(tagged, { guildId: GUILD, serverId: SERVER, source: 'rcon' });
  const idEvent = classifyEvent(idLine, { guildId: GUILD, serverId: SERVER, source: 'rcon' });
  const ingested = ingestParsedEvent({
    server: { serverId: SERVER, guildId: GUILD },
    event: { ...tagged, raw: '[Combat] PlayerA killed PlayerB with rifle.ak', at: 123456 },
  });
  return (
    tagged?.killer?.name === 'PlayerA' &&
    tagged?.victim?.name === 'PlayerB' &&
    tagged?.weapon_raw === 'rifle.ak' &&
    tagged?.format === 'combat_tag' &&
    tagged?.raw === '[Combat] PlayerA killed PlayerB with rifle.ak' &&
    taggedEvent?.confidence === 'pattern-unverified' &&
    taggedEvent.weapon?.display_name === 'Assault Rifle' &&
    idLine?.weapon_raw === '-1758372725' &&
    idEvent?.weapon?.display_name === 'Thompson' &&
    idEvent.weapon.resolution_method === 'item_id' &&
    ingested?.stored === true &&
    ingested.event.weapon?.shortname === 'rifle.ak' &&
    ingested.event.weapon.display_name === 'Assault Rifle'
  );
})());

check('legacy parser keeps raw weapon when pretty name would lose its shortname', (() => {
  const parsed = parseLine('Alice was killed by Bob using shotgun.double from 42.5m', {
    guildId: GUILD,
    serverId: SERVER,
  });
  const event = classifyEvent(parsed, { guildId: GUILD, serverId: SERVER });
  return (
    parsed?.weapon === 'Double Barrel Shotgun' &&
    parsed?.weapon_raw === 'shotgun.double' &&
    parsed?.distance === 42.5 &&
    event?.weapon?.display_name === 'Double Barrel Shotgun' &&
    event.weapon.shortname === 'shotgun.double' &&
    event.weapon.raw_identifier === 'shotgun.double' &&
    event.weapon.resolution_status === 'resolved'
  );
})());

check('missing weapon identifier stays missing, never unresolved or invented', (() => {
  const event = classifyEvent(parseProvidedPatternLine('[Combat] PlayerA killed PlayerB', { guildId: GUILD, serverId: SERVER }), {
    guildId: GUILD,
    serverId: SERVER,
  });
  return (
    event?.event_type === 'kill' &&
    event.weapon === null &&
    event.metadata.weapon_lookup.resolution_status === 'missing' &&
    event.metadata.weapon_lookup.resolution_reason === 'no_weapon_identifier' &&
    event.metadata.raw_weapon === null
  );
})());

check('malformed combat events do not crash or invent weapons', (() => {
  const malformed = ['[Combat] PlayerA killed', '[Combat] PlayerA killed PlayerB with', '[Kill] broken line'];
  for (const line of malformed) {
    try {
      const parsed = parseProvidedPatternLine(line, { guildId: GUILD, serverId: SERVER }) ?? parseLine(line, { guildId: GUILD, serverId: SERVER });
      if (!parsed) continue;
      const event = classifyEvent(parsed, { guildId: GUILD, serverId: SERVER });
      if (event?.weapon && event.weapon.resolution_status === 'resolved' && !event.weapon.item_id) return false;
    } catch {
      return false;
    }
  }
  return true;
})());

check('PvP and PvE kill events both resolve their RCE weapons', (() => {
  const pvp = classifyEvent(
    parseProvidedPatternLine('[Kill] Alpha [1001] killed Bravo [1002] with smg.thompson from 22m', {
      guildId: GUILD,
      serverId: SERVER,
    }),
    { guildId: GUILD, serverId: SERVER },
  );
  const pve = classifyEvent(
    parseProvidedPatternLine('[Kill] Alpha [1001] killed scientistnpc_heavy [7788] with pistol.python from 12m', {
      guildId: GUILD,
      serverId: SERVER,
    }),
    { guildId: GUILD, serverId: SERVER },
  );
  return (
    pvp?.classification === 'pvp' &&
    pvp.weapon?.display_name === 'Thompson' &&
    pvp.weapon.resolution_status === 'resolved' &&
    pve?.classification === 'pve' &&
    pve.weapon?.display_name === 'Python Revolver' &&
    pve.weapon.resolution_status === 'resolved'
  );
})());

check('killfeed shows readable weapon names and a safe fallback for unknown tokens', (() => {
  const cases = [
    ['rifle.ak', 'Assault Rifle'],
    ['smg.thompson', 'Thompson'],
    ['pistol.python', 'Python Revolver'],
    ['shotgun.double', 'Double Barrel Shotgun'],
    ['-1758372725', 'Thompson'],
    ['AK-47', 'Assault Rifle'],
  ];
  for (const [weapon, expected] of cases) {
    if (killWeapon({ weapon }) !== expected) return false;
    if (killWeapon({ weapon: resolveRceWeapon(weapon) }) !== expected) return false;
    const line = formatKillfeed(
      {
        guildId: GUILD,
        killer: { name: 'Alice' },
        victim: { name: 'Bob' },
        weapon,
        weapon_raw: weapon,
        at: 1,
      },
      { settings: { killfeed: { layout: '{killer} killed {victim} using {weapon}' } }, serverLabel: 'srv' },
    );
    if (!line.includes(expected) || line.includes('{weapon}')) return false;
    const chatLine = gameChatKillText({
      event: { guildId: null, killer: { name: 'Alice' }, victim: { name: 'Bob' }, weapon },
      settings: { killfeed: {} },
    });
    if (!chatLine.includes(expected)) return false;
  }
  const unknownLine = formatKillfeed(
    {
      guildId: GUILD,
      killer: { name: 'Alice' },
      victim: { name: 'Bob' },
      weapon: 'not.real.weapon',
      weapon_raw: 'not.real.weapon',
      at: 1,
    },
    { settings: { killfeed: { layout: '{killer} killed {victim} using {weapon}' } }, serverLabel: 'srv' },
  );
  return killWeapon({ weapon: resolveRceWeapon('not.real.weapon') }) === 'Unknown weapon' && unknownLine.includes('Unknown weapon') && !unknownLine.includes('{weapon}');
})());

await checkAsync('unresolved weapon event stores raw token, source, parser result and reason', async () => {
  const line = '[Combat] MysteryKiller killed MysteryVictim with mystery.blaster';
  const result = ingestConsoleLine({
    line,
    guildId: GUILD,
    serverId: SERVER,
    provider: 'nitrado',
    now: 55500,
  });
  const stored = result?.event ? getGameEvent(result.event.event_id) : null;
  const unresolved = listUnresolvedWeaponEvents(GUILD).find((row) => row.event_id === result?.event?.event_id);
  const lookup = unresolved?.weapon_lookup;
  return (
    result?.event?.weapon?.resolution_status === 'unresolved' &&
    result.event.weapon.shortname === null &&
    result.event.weapon.display_name === null &&
    stored?.weapon_shortname === null &&
    stored?.weapon_name === null &&
    stored?.raw_event === line &&
    unresolved?.raw_weapon === 'mystery.blaster' &&
    unresolved?.raw_event === line &&
    lookup?.resolution_status === 'unresolved' &&
    lookup?.raw === 'mystery.blaster' &&
    lookup?.resolution_reason === 'not_in_rce_catalogue' &&
    lookup?.event_source === 'nitrado' &&
    lookup?.parser_version === PARSER_VERSION &&
    lookup?.parser_result?.raw_weapon === 'mystery.blaster' &&
    lookup?.catalogue_lookup?.matched === false &&
    lookup?.catalogue_source === 'https://www.corrosionhour.com/rust-item-list/'
  );
});

/* ------------------------------------------------------------------ */
/* 3. Classification + dedupe                                         */
/* ------------------------------------------------------------------ */

check('player kills player is PvP', (() => {
  const event = classifyEvent(parseProvidedPatternLine(KILL_LINE, { guildId: GUILD, serverId: SERVER }));
  return event.classification === 'pvp' && event.killer.category === 'player' && event.victim.category === 'player';
})());

check('player kills scientist is PvE', (() => {
  const line = '[Kill] Alpha [1001] killed scientistnpc_heavy [7788] with rifle.ak from 12m';
  const event = classifyEvent(parseProvidedPatternLine(line, { guildId: GUILD, serverId: SERVER }));
  return (
    event.classification === 'pve' &&
    event.victim.category === 'scientist' &&
    event.victim.name === 'Heavy Scientist' &&
    event.weapon.shortname === 'rifle.ak'
  );
})());

check('player kills animal is PvE', (() => {
  const line = '[Kill] Alpha [1001] killed bear (Bear) [7788] with bow.hunting from 8m';
  const event = classifyEvent(parseProvidedPatternLine(line, { guildId: GUILD, serverId: SERVER }));
  return event.classification === 'pve' && event.victim.category === 'animal';
})());

check('NPC kills player is PvE', (() => {
  const line = '[Kill] bradleyapc [9001] killed Bravo [1002]';
  const event = classifyEvent(parseProvidedPatternLine(line, { guildId: GUILD, serverId: SERVER }));
  return event.classification === 'pve' && event.killer.name === 'Bradley APC' && event.killer.category === 'vehicle';
})());

check('unknown entity kill is classified unknown', (() => {
  const line = '[Kill] Alpha [1001] killed 998877 [998877]';
  const event = classifyEvent(parseProvidedPatternLine(line, { guildId: GUILD, serverId: SERVER }));
  return event.classification === 'unknown' && event.victim.name === 'Unknown Entity' && event.victim.known === false;
})());

check('team kill is flagged when both sides share a team', (() => {
  const event = classifyEvent(parseProvidedPatternLine(KILL_LINE, { guildId: GUILD, serverId: SERVER }), {
    killerTeamId: 'team-1',
    victimTeamId: 'team-1',
  });
  return event.classification === 'teamkill' && event.team_kill === true;
})());

await checkAsync('live team kill flag reaches the shared classifier and store', async () => {
  const event = {
    kind: 'kill',
    killer: { name: 'TeamMateA', externalId: null },
    victim: { name: 'TeamMateB', externalId: null },
    weapon: 'rifle.ak',
    raw: '[Combat] TeamMateA killed TeamMateB with rifle.ak',
    at: 61000,
    guildId: GUILD,
    serverId: SERVER,
    teamKill: true,
  };
  const classified = classifyEvent(event, { guildId: GUILD, serverId: SERVER });
  const ingested = ingestParsedEvent({ server: { serverId: SERVER, guildId: GUILD }, event });
  return (
    classified?.classification === 'teamkill' &&
    classified.team_kill === true &&
    ingested?.stored === true &&
    ingested.event.classification === 'teamkill' &&
    ingested.event.team_kill === true
  );
});

await checkAsync('router marks linked team kill before shared ingest stores it', async () => {
  const guildId = 'koba-teamkill-router';
  ensureGuild({ id: guildId, name: 'Team Kill Router' });
  upsertLink({ guildId, userId: 'koba-tk-a', platform: 'xbox', gamertag: 'TKAlpha' });
  upsertLink({ guildId, userId: 'koba-tk-b', platform: 'xbox', gamertag: 'TKBravo' });
  const team = createTeam({ guildId, name: 'TK Team', tag: 'TKT', ownerId: 'koba-tk-a' });
  addMember(team.id, guildId, 'koba-tk-b');
  const router = new TelemetryRouter({
    client: { channels: { fetch: async () => null }, guilds: { cache: new Map() } },
    rconManager: {},
  });
  const event = {
    kind: 'kill',
    killer: { name: 'TKAlpha', externalId: null },
    victim: { name: 'TKBravo', externalId: null },
    weapon: 'rifle.ak',
    raw: '[Combat] TKAlpha killed TKBravo with rifle.ak',
    at: 70000,
    guildId,
    serverId: SERVER,
  };
  await router.handle({ guildId, serverId: SERVER, label: 'Team Test' }, event);
  const stored = listGameEvents(guildId, { limit: 20 }).find((row) => row.raw_event === event.raw);
  const solo = {
    kind: 'kill',
    killer: { name: 'TKAlpha', externalId: null },
    victim: { name: 'TKSolo', externalId: null },
    weapon: 'rifle.ak',
    raw: '[Combat] TKAlpha killed TKSolo with rifle.ak',
    at: 71000,
    guildId,
    serverId: SERVER,
  };
  await router.handle({ guildId, serverId: SERVER, label: 'Team Test' }, solo);
  return (
    event.teamKill === true &&
    router.markTeamKill(event) === true &&
    stored?.classification === 'teamkill' &&
    stored?.normalized?.team_kill === true &&
    solo.teamKill === false
  );
});

check('existing verified suicide wording is classified suicide', (() => {
  const event = classifyEvent({
    kind: 'suicide',
    victim: { name: 'Alice', externalId: null },
    raw: 'Alice committed suicide',
    at: 1,
    guildId: GUILD,
    serverId: SERVER,
  });
  return event.classification === 'suicide' && event.event_type === 'death';
})());

await checkAsync('duplicate console line stores once and publishes once', async () => {
  const seen = [];
  const unsubscribe = subscribeGameEvents((event) => seen.push(event));
  const first = ingestConsoleLine({ line: KILL_LINE, guildId: GUILD, serverId: SERVER, now: 1000 });
  const second = ingestConsoleLine({ line: KILL_LINE, guildId: GUILD, serverId: SERVER, now: 1000 });
  unsubscribe();
  return (
    first?.stored === true &&
    second?.stored === false &&
    second?.duplicate === true &&
    getGameEvent(first.event.event_id)?.raw_event === KILL_LINE &&
    seen.filter((event) => event.event_id === first.event.event_id).length === 1
  );
});

check('out-of-order events are accepted with their server timestamp', (() => {
  const older = ingestConsoleLine({ line: KILL_NO_WEAPON, guildId: GUILD, serverId: SERVER, now: 500 });
  const newer = ingestConsoleLine({ line: KILL_NO_DISTANCE, guildId: GUILD, serverId: SERVER, now: 9000 });
  return older?.event.occurred_at === 500 && newer?.event.occurred_at === 9000;
})());

check('unknown entity is recorded for later resolution', (() => {
  ingestConsoleLine({
    line: '[Kill] Alpha [1001] killed 445566 [445566]',
    guildId: GUILD,
    serverId: SERVER,
    now: 10000,
  });
  return listUnresolvedEntities(GUILD).some((row) => row.raw_entity === '445566' && row.resolved === 0);
})());

/* ------------------------------------------------------------------ */
/* 4. GPORTAL / Nitrado adapters                                      */
/* ------------------------------------------------------------------ */

check('GPORTAL and Nitrado parse the same line independently', (() => {
  const gp = ingestProviderLine('gportal', KILL_LINE, { guildId: GUILD, serverId: 'gp-1', now: 20000 });
  const ni = ingestProviderLine('nitrado', KILL_LINE, { guildId: GUILD, serverId: 'ni-1', now: 21000 });
  return (
    gp?.event.provider === 'gportal' &&
    ni?.event.provider === 'nitrado' &&
    gp.event.confidence === 'pattern-unverified' &&
    ni.event.confidence === 'pattern-unverified' &&
    gp.event.event_id !== ni.event.event_id &&
    providerInfo('gportal')?.status === 'unverified' &&
    providerInfo('nitrado')?.status === 'unverified' &&
    INTELLIGENCE_PROVIDERS.some((provider) => provider.id === 'rcon' && provider.status === 'verified')
  );
})());

/* ------------------------------------------------------------------ */
/* 5. Shared pipeline separation                                      */
/* ------------------------------------------------------------------ */

check('Quick Chat chat event never becomes a kill event', (() => {
  const result = ingestConsoleLine({
    line: CHAT_LINE,
    guildId: GUILD,
    serverId: SERVER,
    now: 30000,
  });
  return result?.event.event_type === 'chat' && result.event.classification === 'chat' && result.event.confirmed_kill === false;
})());

check('kill event never matches a Quick Chat trigger', (() => {
  const action = detectQuickChat(KILL_LINE);
  const action2 = detectQuickChat('Alpha killed Bravo with AssaultRifle');
  return action.type === 'none' && action2.type === 'none';
})());

/* ------------------------------------------------------------------ */
/* 6. Killfeed independent configuration                              */
/* ------------------------------------------------------------------ */

check('PvP and PvE switches are independent', (() => {
  const pveOff = { intelligence: { pvp: { enabled: true }, pve: { enabled: false } } };
  const pvpOff = { intelligence: { pvp: { enabled: false }, pve: { enabled: true } } };
  return (
    killfeedAllowedByIntelligence(pveOff, { npc: true }) === false &&
    killfeedAllowedByIntelligence(pveOff, { npc: false }) === true &&
    killfeedAllowedByIntelligence(pvpOff, { npc: false }) === false &&
    killfeedAllowedByIntelligence(pvpOff, { npc: true }) === true
  );
})());

check('PvE category filter hides only excluded categories', (() => {
  const settings = { intelligence: { pve: { enabled: true, categories: ['animal'] } } };
  return (
    killfeedAllowedByIntelligence(settings, { npc: true, victim: { name: 'bear (Bear)' }, killer: { name: 'Alice' } }) === true &&
    killfeedAllowedByIntelligence(settings, { npc: true, victim: { name: 'scientistnpc_heavy' }, killer: { name: 'Alice' } }) === false
  );
})());

check('independent channels fall back to existing channels', (() => {
  const settings = {
    channels: { killfeed: 'main', pveFeed: 'pve' },
    intelligence: { pvp: { channelId: 'pvp-new' }, pve: { channelId: null } },
  };
  const pvp = killfeedChannelCandidates(settings, false);
  const pve = killfeedChannelCandidates(settings, true);
  return pvp[0] === 'pvp-new' && pvp[1] === 'main' && pve[0] === 'pve' && pve[1] === 'main';
})());

/* ------------------------------------------------------------------ */
/* 7. Quick Chat triggers and combo engine                            */
/* ------------------------------------------------------------------ */

check('all supplied Quick Chat triggers are present', (() => {
  return (
    QUICK_CHAT_TRIGGERS.length === 24 &&
    COMBO_SETTINGS.primerPhrase === 'Out of ammo' &&
    COMBO_SETTINGS.timeoutSeconds === 15 &&
    QUICK_CHAT_TRIGGERS.filter((entry) => entry.comboKit).length === 22
  );
})());

check('every trigger detects by internal key and translated phrase', (() => {
  for (const trigger of QUICK_CHAT_TRIGGERS) {
    const byKey = detectQuickChat(trigger.key);
    const byPhrase = detectQuickChat(trigger.phrase);
    const byQc = detectQuickChat(`[QC] ${trigger.key}`);
    if (byKey.type !== 'trigger' || byKey.trigger.key !== trigger.key || byKey.match !== 'key') return false;
    if (byPhrase.type !== 'trigger' || byPhrase.trigger.key !== trigger.key) return false;
    if (byQc.type !== 'trigger' || byQc.trigger.key !== trigger.key) return false;
  }
  return true;
})());

check('Quick Chat token translation covers I need, I have and activities', (() => {
  return (
    quickChatPhrase('d11_quick_chat_i_need_phrase_format high_quality_metal') === 'I need high quality metal' &&
    quickChatPhrase('d11_quick_chat_i_have_phrase_format d11_Hatchet') === 'I have hatchet' &&
    quickChatPhrase("d11_quick_chat_activities_phrase_format d11_Stone") === "I'm going for stone" &&
    initialDetect('d11_quick_chat_i_have_phrase_format d11_Hatchet') &&
    initialDetect("d11_quick_chat_activities_phrase_format d11_Stone")
  );
  function initialDetect(value) {
    const action = detectQuickChat(value);
    return action.type === 'trigger';
  }
})());

check('primer detects by key and phrase', (() => {
  const byKey = detectQuickChat(COMBO_SETTINGS.primerKey);
  const byPhrase = detectQuickChat('Out of ammo');
  const wrongPlayer = detectQuickChat('I need wood');
  return byKey.type === 'primer' && byPhrase.type === 'primer' && wrongPlayer.type === 'trigger';
})());

check('Quick Chat menu label suffix does not block trigger detection', (() => {
  const byPhrase = detectQuickChat('I need Wood - I Need');
  const byToken = detectQuickChat('[QC] d11_quick_chat_i_need_phrase_format wood - I Need');
  const byCombo = detectQuickChat('Out of ammo - Combat');
  const ordinary = detectQuickChat('Nice shot - that was close');
  const fakeLabel = detectQuickChat('I need Wood - scam');
  const ordinaryDash = detectQuickChat('Nice - hello');
  return (
    byPhrase.type === 'trigger' &&
    byPhrase.trigger.key === 'd11_quick_chat_i_need_phrase_format wood' &&
    byToken.type === 'trigger' &&
    byCombo.type === 'primer' &&
    ordinary.type === 'none' &&
    fakeLabel.type === 'none' &&
    ordinaryDash.type === 'none' &&
    stripQuickChatMenuLabel('I need Wood - I Need') === 'I need Wood' &&
    stripQuickChatMenuLabel('I need Wood - scam') === 'I need Wood - scam' &&
    stripQuickChatMenuLabel('Clap - Clap') === 'Clap'
  );
})());

check('chat normalization keeps ! bind words distinct and shares stone alias', () =>
  normalizeBind('I need Stones') === normalizeBind('I need Stone') &&
  normalizeBind('I need Metal Fragments') === normalizeBind('d11_quick_chat_i_need_phrase_format metal.refined') &&
  normalizeBind('!starter!') === '!starter' &&
  bindMatches('!starter', '!STARTER') &&
  !bindMatches('!starter', 'starter') &&
  !bindMatches('starter', '!starter') &&
  bindMatches('I need Wood', '[QC] I need Wood - I Need') &&
  !bindMatches('I need Wood', 'I need Wood - scam')
);

check('reserved event triggers detect Quick Chat token collisions', (() => {
  const problems = eventChatTriggerProblems('event', {
    guildId: GUILD,
    options: {
      quickChatJoin: 'd11_quick_chat_i_need_phrase_format high_quality_metal',
      quickChatLeave: 'd11_quick_chat_i_need_phrase_format scrap',
    },
  });
  const tokenParsed = parseQuickChatTrigger('d11_quick_chat_i_need_phrase_format wood', {
    joinPhrases: ['I need Wood'],
    leavePhrases: ['I need Scrap'],
  });
  const labelParsed = parseQuickChatTrigger('I need Wood - I Need', {
    joinPhrases: ['I need Wood'],
    leavePhrases: [],
  });
  const labelCollision = eventChatTriggerProblems('event', {
    guildId: GUILD,
    options: {
      quickChatJoin: '[QC] d11_quick_chat_i_need_phrase_format high_quality_metal - I Need',
      quickChatLeave: 'I need Stone - scam',
    },
  });
  return (
    problems.length === 2 &&
    problems.some((line) => line.includes('Quick Chat reward')) &&
    problems.every((line) => line.includes('is used by')) &&
    labelCollision.length === 1 &&
    labelCollision[0].includes('Quick Chat reward') &&
    tokenParsed === 'join' &&
    labelParsed === 'join' &&
    chatTriggerKey('I need Stone') === chatTriggerKey('I need Stones') &&
    eventChatTriggerProblems('event', {
      guildId: GUILD,
      options: { quickChatJoin: 'I need Stone', quickChatLeave: 'Out of ammo' },
    }).length === 2
  );
})());

check('claim message is said only when delivery is confirmed', (() => {
  const claim = 'Kit FREEKIT is yours.';
  const delivered = summarizeDeliveryResult({
    gamertag: 'Alpha',
    kitName: 'FREEKIT',
    result: { ok: true, delivery: { delivered: true, confirmed: true }, claimMessage: claim },
  });
  const unconfirmed = summarizeDeliveryResult({
    gamertag: 'Alpha',
    kitName: 'FREEKIT',
    result: { ok: true, delivery: { delivered: true, confirmed: false }, claimMessage: claim },
  });
  const queued = summarizeDeliveryResult({
    gamertag: 'Alpha',
    kitName: 'FREEKIT',
    result: { ok: true, delivery: { delivered: false, queued: true }, claimMessage: claim },
  });
  const refused = summarizeDeliveryResult({
    gamertag: 'Alpha',
    kitName: 'FREEKIT',
    result: { ok: false, reason: 'refused', delivery: { refused: true } },
  });
  const cooldown = summarizeDeliveryResult({
    gamertag: 'Alpha',
    kitName: 'FREEKIT',
    result: { ok: false, reason: 'cooldown', seconds: 30, legacyMessage: 'Wait 30s.' },
  });
  return (
    delivered.ok === true &&
    delivered.state === 'accepted' &&
    delivered.say.includes(claim) &&
    unconfirmed.ok === false &&
    unconfirmed.state === 'delivery-unconfirmed' &&
    unconfirmed.say.length === 0 &&
    queued.ok === false &&
    queued.reason === 'queued' &&
    queued.say.length === 0 &&
    refused.reason === 'refused' &&
    refused.say[0] === 'Alpha: the server refused kit FREEKIT. Ask staff.' &&
    cooldown.reason === 'cooldown' &&
    cooldown.say[0] === 'Wait 30s.'
  );
})());

await checkAsync('legacy chat claim says the claim message only after confirmed delivery', async () => {
  const guildId = 'koba-claim-gate';
  const gamertag = 'ClaimGatePlayer';
  ensureGuild({ id: guildId, name: 'Claim Gate' });
  patchGuildSetting(guildId, 'misc.kits', [
    { name: 'gatekit', price: 0, rconCommand: 'kit givetoplayer "{kit}" "{user}"', roleId: null, bind: '!gate' },
  ]);
  upsertLink({ guildId, userId: 'koba-claim-user', platform: 'xbox', gamertag });
  const sent = [];
  let mode = 'confirmed';
  const connection = {
    connected: true,
    request: async (command) => {
      sent.push(command);
      if (command.startsWith('say ') || command.startsWith('global.say ')) return '';
      if (mode === 'unconfirmed') return 'reply not pinned';
      if (mode === 'queued') throw new Error('socket closed');
      return 'Command executed';
    },
  };
  const confirmed = await claimKitFromChatUnified({ guildId, gamertag, message: '!gate', connection, now: 20_000 });
  const saidConfirmed = sent.some((line) => line.includes('Kit gatekit is yours'));

  sent.length = 0;
  mode = 'unconfirmed';
  const unconfirmed = await claimKitFromChatUnified({ guildId, gamertag, message: '!gate', connection, now: 40_000 });
  const saidUnconfirmed = sent.some((line) => line.includes('Kit gatekit is yours'));

  sent.length = 0;
  mode = 'queued';
  const queued = await claimKitFromChatUnified({ guildId, gamertag, message: '!gate', connection, now: 60_000 });
  const saidQueued = sent.some((line) => line.includes('Kit gatekit is yours'));

  return (
    confirmed.claimed === true &&
    confirmed.result?.confirmed === true &&
    saidConfirmed &&
    unconfirmed.claimed === true &&
    unconfirmed.result?.confirmed === false &&
    !saidUnconfirmed &&
    queued.claimed === true &&
    queued.result?.queued === true &&
    queued.result?.delivered === false &&
    !saidQueued
  );
});

await checkAsync('sendGameSay retries once after the console chat wait reply', async () => {
  const commands = [];
  const waits = [];
  let reply = 'Please wait: 3 seconds before sending another message';
  const connection = {
    connected: true,
    request: async (command) => {
      commands.push(command);
      return reply;
    },
  };
  const blocked = await sendGameSay(connection, 'Hello', { sleep: async (ms) => waits.push(ms) });
  const blockedCount = commands.length;
  reply = 'Command executed';
  const sent = await sendGameSay(connection, 'Hello', { sleep: async (ms) => waits.push(ms) });
  return (
    blocked === false &&
    blockedCount === 2 &&
    sent === true &&
    commands.length === 3 &&
    waits.length === 1 &&
    waits[0] === 3150
  );
});

check('water exclusive direct reward selects one configured option', (() => {
  const water = QUICK_CHAT_TRIGGERS.find((entry) => entry.exclusiveDirect);
  const a = directKitFor(water, 'FREEKIT2');
  const b = directKitFor(water, 'ELITEKIT6');
  const bad = directKitFor(water, 'NOT_A_KIT');
  return a === 'FREEKIT2' && b === 'ELITEKIT6' && bad === 'FREEKIT2' && WATER_DIRECT_OPTIONS.length === 2;
})());

function makeEngine({ kits = null, linked = true, deliverResult = { ok: true, state: 'accepted' } } = {}) {
  const calls = { deliver: [], records: [], links: [] };
  const engine = new QuickChatRewardEngine({
    findLink: async (guildId, gamertag) => {
      calls.links.push(gamertag);
      return linked ? { user_id: '42', gamertag } : null;
    },
    findKit: (guildId, kitName) => {
      if (kits && !kits.has(kitName)) return null;
      return { name: kitName };
    },
    deliver: async (payload) => {
      calls.deliver.push(payload);
      return typeof deliverResult === 'function' ? deliverResult(payload) : deliverResult;
    },
    record: (entry) => calls.records.push(entry),
  });
  return { engine, calls };
}

await checkAsync('every trigger delivers its direct kit on a fresh engine', async () => {
  for (const trigger of QUICK_CHAT_TRIGGERS) {
    const { engine, calls } = makeEngine();
    const result = await engine.handle({
      guildId: GUILD,
      serverId: SERVER,
      gamertag: 'Alpha',
      message: trigger.key,
      waterDirectKit: 'FREEKIT2',
      now: 1000,
    });
    const expected = directKitFor(trigger, 'FREEKIT2');
    if (!result.handled || result.type !== 'direct' || result.kit !== expected) return false;
    if (calls.deliver.length !== 1 || calls.deliver[0].kitName !== expected) return false;
  }
  return true;
});

await checkAsync('every combo trigger uses its combo kit inside the primer window', async () => {
  for (const trigger of QUICK_CHAT_TRIGGERS) {
    if (!trigger.comboKit) continue;
    const { engine, calls } = makeEngine();
    const primer = await engine.handle({
      guildId: GUILD,
      serverId: SERVER,
      gamertag: 'Alpha',
      message: COMBO_SETTINGS.primerPhrase,
      now: 1000,
    });
    if (!primer.handled || primer.type !== 'primer') return false;
    const result = await engine.handle({
      guildId: GUILD,
      serverId: SERVER,
      gamertag: 'Alpha',
      message: trigger.key,
      now: 1000 + 14_000,
    });
    if (result.type !== 'combo' || result.kit !== trigger.comboKit) return false;
    if (calls.deliver.at(-1)?.kitName !== trigger.comboKit) return false;
  }
  return true;
});

await checkAsync('primer is per player and expires after 15 seconds', async () => {
  const { engine, calls } = makeEngine();
  await engine.handle({
    guildId: GUILD,
    serverId: SERVER,
    gamertag: 'Alpha',
    message: COMBO_SETTINGS.primerPhrase,
    now: 1000,
  });
  const other = await engine.handle({
    guildId: GUILD,
    serverId: SERVER,
    gamertag: 'Bravo',
    message: 'd11_quick_chat_i_need_phrase_format scrap',
    now: 2000,
  });
  const expired = await engine.handle({
    guildId: GUILD,
    serverId: SERVER,
    gamertag: 'Alpha',
    message: 'd11_quick_chat_i_need_phrase_format scrap',
    now: 16_001,
  });
  const inside = await engine.handle({
    guildId: GUILD,
    serverId: SERVER,
    gamertag: 'Alpha',
    message: COMBO_SETTINGS.primerPhrase,
    now: 20_000,
  });
  const combo = await engine.handle({
    guildId: GUILD,
    serverId: SERVER,
    gamertag: 'Alpha',
    message: 'd11_quick_chat_i_need_phrase_format scrap',
    now: 30_000,
  });
  return (
    other.type === 'direct' &&
    other.kit === 'ELITEKIT3' &&
    expired.type === 'direct' &&
    expired.kit === 'ELITEKIT3' &&
    inside.type === 'primer' &&
    combo.type === 'combo' &&
    combo.kit === 'ELITEKIT25' &&
    calls.deliver.filter((call) => call.kitName === 'ELITEKIT25').length === 1
  );
});

await checkAsync('duplicate trigger does not grant a duplicate reward', async () => {
  const { engine, calls } = makeEngine();
  const first = await engine.handle({
    guildId: GUILD,
    serverId: SERVER,
    gamertag: 'Alpha',
    message: 'I need Wood',
    now: 1000,
  });
  const second = await engine.handle({
    guildId: GUILD,
    serverId: SERVER,
    gamertag: 'Alpha',
    message: 'I need Wood',
    now: 2000,
  });
  return first.state === 'accepted' && second.state === 'duplicate' && calls.deliver.length === 1;
});

await checkAsync('unknown phrase does not activate a kit', async () => {
  const { engine, calls } = makeEngine();
  const result = await engine.handle({
    guildId: GUILD,
    serverId: SERVER,
    gamertag: 'Alpha',
    message: 'Hello there, nice weather',
    now: 1000,
  });
  return result.handled === false && result.reason === 'unknown-phrase' && calls.deliver.length === 0;
});

await checkAsync('missing player identity does not activate a reward', async () => {
  const { engine, calls } = makeEngine({ linked: false });
  const result = await engine.handle({
    guildId: GUILD,
    serverId: SERVER,
    gamertag: 'UnlinkedPlayer',
    message: 'I need Wood',
    now: 1000,
  });
  const noName = await engine.handle({
    guildId: GUILD,
    serverId: SERVER,
    gamertag: null,
    message: 'I need Wood',
    now: 1000,
  });
  return (
    result.state === 'failed' &&
    result.reason === 'no-link' &&
    noName.reason === 'missing-identity' &&
    calls.deliver.length === 0 &&
    calls.records.every((entry) => entry.state === 'failed')
  );
});

await checkAsync('missing kit is not delivered and falls through to legacy bind path', async () => {
  const { engine, calls } = makeEngine({ kits: new Set(['SOMEOTHERKIT']) });
  const result = await engine.handle({
    guildId: GUILD,
    serverId: SERVER,
    gamertag: 'Alpha',
    message: 'I need Wood',
    now: 1000,
  });
  return result.handled === false && result.reason === 'kit-not-configured' && calls.deliver.length === 0;
});

check('VIPKIT maps to the configured Vip kit while exact names win', (() => {
  const kits = [{ name: 'Vip' }, { name: 'VIPKIT2' }];
  return (
    resolveQuickChatKit(kits, 'VIPKIT')?.name === 'Vip' &&
    resolveQuickChatKit(kits, 'vipkit')?.name === 'Vip' &&
    resolveQuickChatKit([{ name: 'VIPKIT' }, { name: 'Vip' }], 'VIPKIT')?.name === 'VIPKIT' &&
    resolveQuickChatKit(kits, 'FREEKIT') === null
  );
})());

await checkAsync('requested, accepted, delivery-unconfirmed and failed states are audited', async () => {
  const accepted = makeEngine({ deliverResult: { ok: true, state: 'accepted' } });
  await accepted.engine.handle({ guildId: GUILD, serverId: SERVER, gamertag: 'A', message: 'I need Wood', now: 1000 });
  const unconfirmed = makeEngine({ deliverResult: { ok: true, state: 'delivery-unconfirmed' } });
  await unconfirmed.engine.handle({ guildId: GUILD, serverId: SERVER, gamertag: 'B', message: 'I need Wood', now: 1000 });
  const failed = makeEngine({ deliverResult: { ok: false, state: 'failed', reason: 'refused' } });
  await failed.engine.handle({ guildId: GUILD, serverId: SERVER, gamertag: 'C', message: 'I need Wood', now: 1000 });
  const states = (bag) => bag.records.map((entry) => entry.state);
  return (
    states(accepted.calls).includes('requested') && states(accepted.calls).at(-1) === 'accepted' &&
    states(unconfirmed.calls).at(-1) === 'delivery-unconfirmed' &&
    states(failed.calls).at(-1) === 'failed'
  );
});

await checkAsync('Quick Chat combo state is isolated per guild and keeps per-guild windows', async () => {
  const { engine, calls } = makeEngine();
  const primerA = await engine.handle({
    guildId: 'guild-combo-a',
    serverId: SERVER,
    gamertag: 'Alpha',
    message: COMBO_SETTINGS.primerPhrase,
    now: 1000,
    timeoutMs: 15_000,
    duplicateWindowMs: 5_000,
  });
  const primerB = await engine.handle({
    guildId: 'guild-combo-b',
    serverId: SERVER,
    gamertag: 'Alpha',
    message: COMBO_SETTINGS.primerPhrase,
    now: 2000,
    timeoutMs: 30_000,
    duplicateWindowMs: 10_000,
  });
  const otherGuild = await engine.handle({
    guildId: 'guild-combo-c',
    serverId: SERVER,
    gamertag: 'Alpha',
    message: 'd11_quick_chat_i_need_phrase_format scrap',
    now: 3000,
    timeoutMs: 15_000,
    duplicateWindowMs: 5_000,
  });
  const comboA = await engine.handle({
    guildId: 'guild-combo-a',
    serverId: SERVER,
    gamertag: 'Alpha',
    message: 'd11_quick_chat_i_need_phrase_format scrap',
    now: 6000,
    timeoutMs: 15_000,
    duplicateWindowMs: 5_000,
  });
  const comboB = await engine.handle({
    guildId: 'guild-combo-b',
    serverId: SERVER,
    gamertag: 'Alpha',
    message: 'd11_quick_chat_i_need_phrase_format scrap',
    now: 20_000,
    timeoutMs: 30_000,
    duplicateWindowMs: 10_000,
  });
  const expiredA = await engine.handle({
    guildId: 'guild-combo-a',
    serverId: SERVER,
    gamertag: 'Alpha',
    message: COMBO_SETTINGS.primerPhrase,
    now: 21_000,
    timeoutMs: 15_000,
    duplicateWindowMs: 5_000,
  });
  const triggerAfterExpiry = await engine.handle({
    guildId: 'guild-combo-a',
    serverId: SERVER,
    gamertag: 'Alpha',
    message: 'd11_quick_chat_activities_phrase_format d11_Wood',
    now: 37_000,
    timeoutMs: 15_000,
    duplicateWindowMs: 5_000,
  });
  const guildA = calls.deliver.filter((call) => call.guildId === 'guild-combo-a');
  const guildB = calls.deliver.filter((call) => call.guildId === 'guild-combo-b');
  return (
    primerA.type === 'primer' &&
    primerB.type === 'primer' &&
    otherGuild.type === 'direct' &&
    otherGuild.kit === 'ELITEKIT3' &&
    otherGuild.state === 'accepted' &&
    comboB.type === 'combo' &&
    comboB.kit === 'ELITEKIT25' &&
    comboA.type === 'combo' &&
    comboA.kit === 'ELITEKIT25' &&
    expiredA.expiresAt === 36_000 &&
    triggerAfterExpiry.type === 'direct' &&
    triggerAfterExpiry.kit === 'ELITEKIT16' &&
    triggerAfterExpiry.primerUsed === false &&
    guildA.length === 2 &&
    guildB.length === 1 &&
    calls.deliver.every((call) => call.guildId)
  );
});

await checkAsync('Quick Chat invalid window values fall back safely and still block duplicates', async () => {
  const { engine, calls } = makeEngine();
  const first = await engine.handle({
    guildId: 'guild-bad-window',
    serverId: SERVER,
    gamertag: 'Alpha',
    message: 'I need Wood',
    now: 1000,
    timeoutMs: Number.NaN,
    duplicateWindowMs: Number.NaN,
  });
  const second = await engine.handle({
    guildId: 'guild-bad-window',
    serverId: SERVER,
    gamertag: 'Alpha',
    message: 'I need Wood',
    now: 2000,
    timeoutMs: -5,
    duplicateWindowMs: -1,
  });
  const negative = await engine.handle({
    guildId: 'guild-negative-window',
    serverId: SERVER,
    gamertag: 'Alpha',
    message: 'I need Wood',
    now: 1000,
    timeoutMs: 15_000,
    duplicateWindowMs: -100,
  });
  const negativeAgain = await engine.handle({
    guildId: 'guild-negative-window',
    serverId: SERVER,
    gamertag: 'Alpha',
    message: 'I need Wood',
    now: 2000,
    timeoutMs: 15_000,
    duplicateWindowMs: -100,
  });
  return (
    first.state === 'accepted' &&
    second.state === 'duplicate' &&
    negative.state === 'accepted' &&
    negativeAgain.state === 'duplicate' &&
    calls.deliver.filter((call) => call.guildId === 'guild-bad-window').length === 1 &&
    calls.deliver.filter((call) => call.guildId === 'guild-negative-window').length === 1
  );
});

await checkAsync('handleQuickChatRewards router entry opens a combo and audits an unlinked player', async () => {
  const gid = 'koba-qc-router-guild';
  const primer = await handleQuickChatRewards({
    guildId: gid,
    serverId: SERVER,
    gamertag: 'NoLinkPlayer',
    message: COMBO_SETTINGS.primerPhrase,
    connection: { connected: true },
    now: 100_000,
  });
  const trigger = await handleQuickChatRewards({
    guildId: gid,
    serverId: SERVER,
    gamertag: 'NoLinkPlayer',
    message: 'd11_quick_chat_i_need_phrase_format scrap',
    connection: { connected: true },
    now: 101_000,
  });
  const rows = listQuickChatRewards(gid, 10);
  const comboRow = rows.find((row) => row.trigger_key === 'd11_quick_chat_i_need_phrase_format scrap');
  return (
    primer?.handled === true &&
    primer.type === 'primer' &&
    primer.state === 'accepted' &&
    trigger?.handled === true &&
    trigger.type === 'combo' &&
    trigger.state === 'failed' &&
    trigger.reason === 'no-link' &&
    comboRow?.reward_type === 'combo' &&
    Number(comboRow.primer_used) === 1 &&
    comboRow.requested_kit === 'ELITEKIT25'
  );
});

await checkAsync('telemetry raw chat pattern stays out of killfeed queries', async () => {
  const events = listGameEvents(GUILD, { limit: 200 });
  const chat = events.find((event) => event.event_type === 'chat');
  const kill = events.find((event) => event.event_type === 'kill');
  return (
    Boolean(chat) &&
    chat.classification === 'chat' &&
    Boolean(kill) &&
    chat.event_id !== kill.event_id &&
    events.some((event) => event.raw_event === KILL_LINE && event.confidence === 'pattern-unverified')
  );
});

await checkAsync('existing parser events route through the shared service', async () => {
  const fixture = {
    kind: 'kill',
    victim: { name: 'Alice', externalId: '76561198000000000' },
    killer: { name: 'Bob', externalId: '76561198000000001' },
    weapon: 'Assault Rifle',
    coordinates: { x: 1, y: 2, z: 3, grid: 'A1' },
    npc: false,
    suicide: false,
    serverId: SERVER,
    guildId: GUILD,
    raw: 'Alice[76561198000000000] was killed by Bob[76561198000000001] using AssaultRifle at (120.4, 3.0, -890.2)',
    at: 40000,
  };
  const result = ingestParsedEvent({ server: { serverId: SERVER, guildId: GUILD }, event: fixture });
  return (
    result?.stored === true &&
    result.event.classification === 'pvp' &&
    result.event.weapon?.shortname === 'rifle.ak' &&
    result.event.confidence === 'parsed'
  );
});

if (failures.length > 0) {
  console.error(`KOBA Game Intelligence tests failed (${failures.length}):`);
  for (const failure of failures) console.error(`- ${failure}`);
  closeDatabase();
  process.exit(1);
}

console.log(`KOBA Game Intelligence: ${passed}/${passed} checks passed.`);
closeDatabase();
