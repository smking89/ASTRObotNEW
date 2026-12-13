#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { initDatabase, closeDatabase } from '../src/db/index.js';
import { listEnabledServers } from '../src/db/repositories/servers.js';
import { decryptSecret } from '../src/utils/crypto.js';
import { RconConnection } from '../src/services/rcon/client.js';
import {
  isPlayerListReply,
  parseChatFrame,
  parseLine,
  parsePlayerList,
  parseServerInfo,
} from '../src/services/rcon/parser.js';

/**
 * Live WebRCON listener for one Rust server.
 *
 * It prints every frame the server pushes and the parsed event for it, so each
 * feature (chat and quickchat, kit delivery, spawned items, ORP/ZORP damage,
 * `say` announcements, killfeed lines) can be checked against real output.
 *
 *   npm run rcon:listen                         # first enabled server
 *   npm run rcon:listen -- --guild 123456789    # first server of one guild
 *   npm run rcon:listen -- --server srv_ab12    # one server row
 *   npm run rcon:listen -- --host 1.2.3.4 --port 28016 --password secret
 *   npm run rcon:listen -- --send serverinfo    # also run one command
 *   npm run rcon:listen -- --json               # machine-readable frames only
 */

const argv = process.argv.slice(2);

function flag(name, fallback = null) {
  const index = argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = argv[index + 1];
  return value === undefined || value.startsWith('--') ? '' : value;
}

const has = (name) => argv.includes(`--${name}`);

if (has('help') || has('h')) {
  console.log(
    [
      'Usage: npm run rcon:listen -- [options]',
      '',
      '  --guild <id>      pick the first enabled server of this guild',
      '  --server <id>     pick one server row by id',
      '  --host <host>     connect without the database',
      '  --port <port>     default 28016',
      '  --password <pw>   required with --host',
      '  --send <command>  run one console command after the handshake',
      '  --json            print raw frames as JSON lines only',
      '  --hide-raw        print parsed events only',
      '  --save <file>     append every raw frame to a file for replay',
      '  --replay <file>   re-parse a saved file and exit (no server needed)',
      '',
      'Press Ctrl+C to stop.',
    ].join('\n'),
  );
  process.exit(0);
}

const guildId = flag('guild');
const serverId = flag('server');
const host = flag('host');
const port = flag('port');
const password = flag('password');
const sendCommand = flag('send');
const jsonOnly = has('json');
const hideRaw = has('hide-raw');
const saveFile = flag('save');
const replayFile = flag('replay');

function stamp() {
  return new Date().toISOString().slice(11, 19);
}

function clip(value, length = 3000) {
  const text = String(value ?? '');
  return text.length > length ? `${text.slice(0, length)}… (${text.length} chars)` : text;
}

function resolveTarget() {
  if (host) {
    if (!password) throw new Error('--host needs --password (the RCON password is part of the URL).');
    return {
      label: `direct ${host}:${port ?? 28016}`,
      host: String(host).replace(/^wss?:\/\//, ''),
      port: Number(port ?? 28016),
      password: String(password),
      guildId: null,
      serverId: null,
    };
  }

  initDatabase();
  const rows = listEnabledServers().filter(
    (row) => (!guildId || String(row.guild_id) === String(guildId)) && (!serverId || String(row.id) === String(serverId)),
  );

  if (rows.length === 0) {
    const known = listEnabledServers()
      .map((row) => `${row.id} "${row.label}" guild ${row.guild_id}`)
      .join('\n  ');
    throw new Error(`No enabled server matched. Known servers:\n  ${known || '(none — add one with /server manage)'}`);
  }

  if (rows.length > 1) {
    console.log(`[${stamp()}] ${rows.length} servers matched; using the first. Pass --server to choose:`);
    for (const row of rows) console.log(`  ${row.id} "${row.label}" guild ${row.guild_id}`);
  }

  const row = rows[0];
  return {
    id: row.id,
    label: row.label,
    host: row.host,
    port: row.port,
    password: decryptSecret(row.password),
    guildId: row.guild_id,
    serverId: row.id,
  };
}

// Replay mode reads a saved capture, so it needs no database and no server.
let target = null;
if (!replayFile) {
  try {
    target = resolveTarget();
  } catch (error) {
    console.error(`[rcon:listen] ${error.message}`);
    process.exit(1);
  }
}

const context = { guildId: target?.guildId ?? guildId ?? null, serverId: target?.serverId ?? serverId ?? null };
const stats = { frames: 0, parsed: 0, unparsed: 0, events: new Map() };

function record(event) {
  if (!event) return;
  stats.parsed += 1;
  stats.events.set(event.kind, (stats.events.get(event.kind) ?? 0) + 1);
}

function printEvent(event) {
  if (!event) {
    stats.unparsed += 1;
    return;
  }
  record(event);
  if (jsonOnly) {
    console.log(JSON.stringify({ at: Date.now(), event }));
    return;
  }
  const summary =
    event.kind === 'kill'
      ? `${event.killer?.name ?? '?'} killed ${event.victim?.name ?? '?'}${event.npc ? ' (NPC)' : ''}`
      : event.kind === 'damage'
        ? `${event.attacker?.name ?? '?'} hit ${event.structure} for ${event.damage}${event.owner ? ` owned by ${event.owner.name}` : ''}`
        : event.kind === 'chat' || event.kind === 'announcement'
          ? `${event.player?.name ?? 'SERVER'}: ${event.message}`
          : event.kind === 'join' || event.kind === 'leave'
            ? `${event.player?.name ?? '?'} ${event.kind === 'join' ? 'joined' : 'left'}`
            : event.kind;
  console.log(`[${stamp()}] PARSED ${String(event.kind).toUpperCase().padEnd(12)} ${clip(summary, 300)}`);
  if (event.kind === 'damage' || event.kind === 'kill') {
    console.log(`[${stamp()}]        ${JSON.stringify({ coordinates: event.coordinates, weapon: event.weapon, raw: event.raw })}`);
  }
}

// Replay a saved capture, then exit. Runs before any socket is opened.
if (replayFile) {
  if (!existsSync(replayFile)) {
    console.error(`[rcon:listen] replay file not found: ${replayFile}`);
    process.exit(1);
  }
  const capture = readFileSync(replayFile, 'utf8').split('\n').filter(Boolean);
  console.log(`[${stamp()}] REPLAY ${capture.length} frame(s) from ${replayFile}`);
  for (const line of capture) {
    try {
      const entry = JSON.parse(line);
      decodeFrame(entry.frame ?? entry, { quiet: true });
    } catch {
      stats.unparsed += 1;
      console.log(`[${stamp()}] UNPARSED-FILE ${clip(line, 300)}`);
    }
  }
  console.log(`[${stamp()}] REPLAY DONE parsed=${stats.parsed} unparsed=${stats.unparsed}`);
  process.exit(0);
}

const connection = new RconConnection({
  guildId: target.guildId ?? 'diagnostic',
  serverId: target.serverId ?? 'diagnostic',
  label: target.label,
  host: target.host,
  port: target.port,
  password: target.password,
  reconnectMs: 15_000,
});

connection.on('connected', () => {
  console.log(`[${stamp()}] CONNECTED to "${target.label}" (${target.host}:${target.port})`);
  console.log(`[${stamp()}] Listening. Trigger one feature now, for example: a chat or quickchat message,`);
  console.log(`[${stamp()}] a kit redeem, a spawned item, an ORP hit, or a \`say\` announcement.`);
  if (sendCommand) {
    connection
      .request(String(sendCommand), 8000)
      .then((reply) => {
        stats.frames += 1;
        console.log(`[${stamp()}] REPLY to "${sendCommand}"\n${clip(reply, 4000)}`);
        // Show a playerlist reply as the bot reads it: name, id and ping.
        if (!isPlayerListReply(reply)) return;
        const players = parsePlayerList(reply);
        console.log(`[${stamp()}] PLAYERS ${players.length} row(s) as the bot reads them:`);
        for (const [index, player] of players.entries()) {
          const id = player.externalId == null ? 'no id' : `id=${player.externalId}`;
          const ping = player.ping == null ? 'no ping' : `${player.ping}ms`;
          console.log(`  ${index + 1}. name="${player.name}" ${id} ${ping}`);
        }
      })
      .catch((error) => console.log(`[${stamp()}] COMMAND FAILED: ${error.message}`));
  }
});

connection.on('disconnected', (info) => {
  console.log(`[${stamp()}] DISCONNECTED code=${info?.code ?? '?'} reason=${info?.reason || 'none'}`);
});

connection.on('error', (error) => {
  console.log(`[${stamp()}] ERROR ${error?.message ?? error}`);
});

connection.on('raw', (text) => {
  stats.frames += 1;
  if (hideRaw) return;
  console.log(`[${stamp()}] RAW-FRAME ${clip(text)}`);
});

/** Decodes one frame. Shared by the live socket and the replay reader. */
function decodeFrame(frame, { quiet = false } = {}) {
  stats.frames += 1;
  if (!quiet && !hideRaw && !jsonOnly) console.log(`[${stamp()}] FRAME ${clip(JSON.stringify(frame.raw ?? frame))}`);

  if (frame.type === 'chat') {
    printEvent(parseChatFrame(frame, context));
    return;
  }

  const message = String(frame.message ?? '');
  const trimmed = message.trim();

  if (trimmed.startsWith('{')) {
    const info = parseServerInfo(trimmed);
    if (info) {
      console.log(`[${stamp()}] SERVERINFO players=${info.players} max=${info.maxPlayers ?? '?'} queue=${info.queue ?? '?'}`);
      return;
    }
  }

  if (isPlayerListReply(trimmed)) {
    const players = parsePlayerList(trimmed);
    console.log(`[${stamp()}] PLAYERLIST ${players.length} online: ${players.map((player) => player.name).join(', ')}`);
    return;
  }

  const lines = message.split(/\r?\n/).filter(Boolean);

  for (const line of lines) {
    const event = parseLine(line, context);
    if (event) {
      printEvent(event);
      continue;
    }
    stats.unparsed += 1;
    // Unparsed lines are never hidden: they are the gap list this tool exists for.
    if (jsonOnly) console.log(JSON.stringify({ at: Date.now(), unparsed: line }));
    else if (!hideRaw) console.log(`[${stamp()}] UNPARSED ${clip(line, 500)}`);
  }
}

connection.on('message', (frame) => {
  if (saveFile) appendFileSync(saveFile, `${JSON.stringify({ at: Date.now(), frame: frame.raw ?? frame })}\n`);
  decodeFrame(frame);
});

const statusTimer = setInterval(() => {
  console.log(
    `[${stamp()}] STATUS ${connection.connected ? 'connected' : 'waiting'} · frames=${stats.frames} parsed=${stats.parsed} unparsed=${stats.unparsed}`,
  );
}, 60_000);
statusTimer.unref?.();

function shutdown(signal) {
  console.log(`\n[${stamp()}] ${signal} — closing.`);
  console.log(`Frames seen: ${stats.frames}`);
  console.log(`Parsed events: ${stats.parsed}`);
  for (const [kind, count] of [...stats.events].sort((a, b) => b[1] - a[1])) console.log(`  ${kind}: ${count}`);
  console.log(`Unparsed lines: ${stats.unparsed}`);
  connection.destroy();
  try {
    closeDatabase();
  } catch {
    // The database may never have been opened with --host.
  }
  process.exit(0);
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

connection.connect();
