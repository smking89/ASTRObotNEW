import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { initDatabase } from '../src/db/index.js';
import { UCORD_PROVIDERS, capabilityLines, providerGapLine } from '../src/config/ucord.js';
import {
  normalizeUcordEvent,
  playerActivity,
  recordTelemetryEvent,
  recordUcordEvent,
  ucordSummary,
} from '../src/services/ucord-service.js';

/** Offline test for UCORD validation, dedupe, isolation and capability truth. */
export async function testUcord() {
  initDatabase({ path: ':memory:' });

  let checks = 0;
  const is = (actual, expected) => {
    assert.deepEqual(actual, expected);
    checks += 1;
  };
  const reason = (input, pattern) => {
    const result = normalizeUcordEvent(input, { now: Date.now() });
    assert.equal(result.ok, false);
    assert.match(result.reason, pattern);
    checks += 1;
  };

  const now = Date.now();
  const base = {
    guildId: 'guild-a',
    serverId: 'server-1',
    provider: 'rcon',
    type: 'player_kill',
    source: 'rcon_line',
    occurredAt: now - 1000,
    playerName: 'Alice',
    targetPlayerName: 'Bob',
    payload: { weapon: 'AK', raw: 'Alice killed Bob' },
  };

  const first = normalizeUcordEvent(base, { now });
  is(first.ok, true);
  is(first.event.verification, 'confirmed');
  is(first.event.confidence, 1);

  // The same console line always gets the same id, so a replay is deduped.
  const again = normalizeUcordEvent(base, { now });
  is(first.event.eventId, again.event.eventId);

  // An inferred signal is stored as inferred, with lower confidence.
  const inferred = normalizeUcordEvent({ ...base, source: 'inferred' }, { now });
  is(inferred.event.verification, 'inferred');
  is(inferred.event.confidence, 0.5);

  // Bad input is refused with a reason. It is never stored as a guess.
  reason('not an object', /not an object/);
  reason({ ...base, guildId: '' }, /missing guild id/);
  reason({ ...base, type: 'raid_win' }, /unknown event type/);
  reason({ ...base, source: 'guess' }, /unknown event source/);
  reason({ ...base, occurredAt: now + 10 * 60_000 }, /future/);
  reason({ ...base, payload: [] }, /payload is not an object/);

  // Storage: first copy wins, a replay is ignored, and another guild is separate.
  is(recordUcordEvent(first.event), true);
  is(recordUcordEvent(again.event), false);
  const other = normalizeUcordEvent({ ...base, guildId: 'guild-b' }, { now });
  is(recordUcordEvent(other.event), true);

  const summary = ucordSummary('guild-a', { now });
  is(summary.total, 1);
  is(summary.lastDay, 1);
  is(summary.lastType, 'player_kill');
  is(ucordSummary('guild-b', { now }).total, 1);
  is(ucordSummary('guild-c', { now }).total, 0);

  // A parsed console kill is stored with its server and source.
  const kill = recordTelemetryEvent(
    { id: 'server-1' },
    { kind: 'kill', guildId: 'guild-a', at: now, killer: { name: 'K' }, victim: { name: 'V' }, weapon: 'Bow', raw: 'K killed V' },
  );
  is(kill.stored, true);
  is(kill.event.type, 'player_kill');
  is(kill.event.serverId, 'server-1');
  is(kill.event.payload.weapon, 'Bow');
  is(recordUcordEvent(kill.event), false);

  // Chat is private and is not an intelligence event.
  const chat = recordTelemetryEvent(
    { id: 'server-1' },
    { kind: 'chat', guildId: 'guild-a', at: now, player: { name: 'K' }, message: 'hello' },
  );
  is(chat.stored, false);
  is(chat.reason, 'event type is not mapped');

  // A console event from the future is refused by the same checks.
  const future = recordTelemetryEvent(
    { id: 'server-1' },
    { kind: 'kill', guildId: 'guild-a', at: now + 10 * 60_000, killer: { name: 'K' }, victim: { name: 'V' } },
  );
  is(future.stored, false);
  assert.match(future.reason, /future/);
  checks += 1;

  // Player activity links verified events to one gamertag inside one guild.
  const join = recordTelemetryEvent(
    { id: 'server-1' },
    { kind: 'join', guildId: 'guild-a', at: now, player: { name: 'Carol' } },
  );
  is(join.stored, true);
  is(join.event.type, 'player_connected');

  const alice = playerActivity('guild-a', 'ALICE', { now });
  is(alice.kills, 1);
  is(alice.deaths, 0);
  is(alice.events, 1);
  is(alice.lastType, 'player_kill');
  is(playerActivity('guild-a', 'Carol', { now }).joins, 1);

  // Another guild keeps its own copy, and an unknown name has no activity.
  is(playerActivity('guild-b', 'Alice', { now }).kills, 1);
  is(playerActivity('guild-a', 'Nobody', { now }), null);

  // A short window hides the counts, but the last event time stays.
  const old = playerActivity('guild-a', 'Alice', { now, windowMs: 1 });
  is(old.events, 0);
  is(old.lastAt > 0, true);

  // A kill where this gamertag is the victim is a PvP death.
  recordTelemetryEvent(
    { id: 'server-1' },
    { kind: 'kill', guildId: 'guild-a', at: now - 100, killer: { name: 'Dana' }, victim: { name: 'Alice' } },
  );
  // An NPC kill does not add a PvP kill.
  recordTelemetryEvent(
    { id: 'server-1' },
    {
      kind: 'kill',
      guildId: 'guild-a',
      at: now - 200,
      npc: true,
      killer: { name: 'Alice' },
      victim: { name: 'Scientist' },
    },
  );

  const pvp = playerActivity('guild-a', 'Alice', { now });
  is(pvp.kills, 1);
  is(pvp.deaths, 1);
  is(pvp.lastType, 'player_death');
  is(playerActivity('guild-b', 'Alice', { now }).deaths, 0);

  // Capabilities tell the truth: no GPORTAL or NITRADO adapter, no events.
  const gportal = UCORD_PROVIDERS.find((provider) => provider.id === 'gportal');
  const nitrado = UCORD_PROVIDERS.find((provider) => provider.id === 'nitrado');
  is(gportal.status, 'unavailable');
  is(gportal.events, []);
  is(nitrado.status, 'unavailable');
  is(UCORD_PROVIDERS.find((provider) => provider.id === 'rcon').status, 'verified');

  // Staff panels show only the source that works, plus one short gap line.
  is(capabilityLines().length, 1);
  assert.match(providerGapLine(), /GPORTAL and NITRADO/);
  checks += 1;

  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const count = await testUcord();
  console.log(`UCORD test OK (${count} checks).`);
}
