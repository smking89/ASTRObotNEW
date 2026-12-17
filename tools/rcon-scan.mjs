#!/usr/bin/env node
// Scan which items the Console server really accepts.
//
// Put your details in the CONFIG block below, or set RCON_HOST, RCON_PORT,
// RCON_PASSWORD and RCON_GAMERTAG in the environment. The environment wins.
//
// Run:
//   node tools/rcon-scan.mjs --dry-run          show the commands, connect nothing
//   node tools/rcon-scan.mjs --limit 20         test 20 items first
//   node tools/rcon-scan.mjs                    full scan, resumes at once
//
// WARNING: this gives items to your character, then runs
// inventory.clearitemfromplayers on each test item to remove it again. That
// command removes the item from ALL players on the server, not only you. Wear
// nothing and carry nothing you want to keep. Use an empty character and keep
// other players off the server during the scan.

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import WebSocket from 'ws';

// ---------------------------------------------------------------- CONFIG
const CONFIG = {
  host: '45.137.246.107',
  port: 28316,
  password: 'x1HpUrmp',
  gamertag: '', // <-- PUT YOUR IN-GAME GAMERTAG HERE, exactly as the server shows it
  ratePerSecond: 5,
  clearItemCommand: 'inventory.clearitemfromplayers "{shortname}"',
  replyTimeoutMs: 4000,
  pauseAfterClearMs: 300,
  // A known item that every Rust build accepts. The preflight gives one, then clears it.
  preflightItem: 'rifle.ak',
};
// ----------------------------------------------------------------------

const MASTER_FILE = 'tools/out/master_items.json';
const RESULT_FILE = 'tools/out/console_catalog.json';

const args = process.argv.slice(2);
const has = (name) => args.includes(`--${name}`);
const value = (name, fallback = '') => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? (args[index + 1] ?? fallback) : fallback;
};

const host = process.env.RCON_HOST || CONFIG.host;
const port = Number(process.env.RCON_PORT || CONFIG.port);
const password = process.env.RCON_PASSWORD || CONFIG.password;
const gamertag = process.env.RCON_GAMERTAG || CONFIG.gamertag || value('gamertag', '');
const ratePerSecond = Number(value('rate', CONFIG.ratePerSecond)) || 5;
const spacingMs = Math.ceil(1000 / Math.max(1, ratePerSecond));
const limit = Number(value('limit', '0')) || 0;
const retryRefused = has('retry-refused');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const CONFIRMED = /\b(gave|giving|granted|added|item given|success|inventory)\b/i;
const REFUSED =
  /\b(invalid|unknown|not\s*found|no such|does not exist|couldn't|could not|failed|error|not an item|item not)\b/i;
const CLEAR_FAILED = /\b(failed|does not exist|no players|invalid|unknown|not\s*found|no such|error)\b/i;

/** Turns one console reply into a scan status. */
export function classifyReply(reply) {
  const text = String(reply ?? '').trim();
  if (!text) return { status: 'unknown', reason: 'empty reply' };
  if (REFUSED.test(text)) return { status: 'refused', reason: text };
  if (CONFIRMED.test(text)) return { status: 'confirmed', reason: text };
  return { status: 'unknown', reason: text };
}

async function loadJson(file, fallback) {
  if (!existsSync(file)) return fallback;
  return JSON.parse(await readFile(file, 'utf8'));
}

async function saveResults(results) {
  const rows = Object.values(results.byShortname);
  const counts = { confirmed: 0, refused: 0, unknown: 0 };
  for (const row of rows) counts[row.status] = (counts[row.status] ?? 0) + 1;
  const payload = {
    updatedAt: new Date().toISOString(),
    gamertag: results.gamertag,
    checked: rows.length,
    counts,
    items: results.byShortname,
  };
  await writeFile(RESULT_FILE, JSON.stringify(payload, null, 2) + '\n');
  return counts;
}

class Scanner {
  constructor() {
    this.socket = null;
    this.identifier = 0;
    this.pending = new Map();
    this.timeouts = 0;
  }

  get url() {
    return `ws://${host}:${port}/${encodeURIComponent(password)}`;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(this.url, { handshakeTimeout: 10_000, perMessageDeflate: false });
      this.socket = socket;
      const timer = setTimeout(() => reject(new Error('connect timeout')), 15_000);

      socket.on('open', () => {
        this.timeouts = 0;
        clearTimeout(timer);
        resolve(true);
      });
      socket.on('close', () => {
        for (const [, entry] of this.pending) entry.reject(new Error('RCON closed'));
        this.pending.clear();
      });
      socket.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      socket.on('message', (raw) => {
        let frame;
        try {
          frame = JSON.parse(raw.toString());
        } catch {
          return;
        }
        const id = frame.Identifier ?? frame.identifier;
        const entry = id != null ? this.pending.get(id) : null;
        if (!entry) return;
        this.pending.delete(id);
        entry.resolve(String(frame.Message ?? ''));
      });
    });
  }

  request(command, timeoutMs) {
    if (this.socket?.readyState !== WebSocket.OPEN) return Promise.reject(new Error('RCON is not connected'));
    const identifier = (this.identifier += 1);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(identifier);
        reject(new Error(`no reply to ${command}`));
      }, timeoutMs);
      this.pending.set(identifier, {
        resolve: (message) => {
          clearTimeout(timer);
          resolve(message);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.socket.send(
        JSON.stringify({ Identifier: identifier, Message: String(command), Name: 'WebRcon' }),
        (error) => {
          if (!error) return;
          clearTimeout(timer);
          this.pending.delete(identifier);
          reject(error);
        },
      );
    });
  }

  close() {
    this.socket?.close();
    this.socket = null;
  }
}

/** Names from a `playerlist` reply (JSON array, or a plain list as a fallback). */
export function parsePlayerList(reply) {
  const text = String(reply ?? '').trim();
  try {
    const parsed = JSON.parse(text);
    const rows = Array.isArray(parsed) ? parsed : (parsed?.players ?? parsed?.Players ?? []);
    return rows
      .map((row) => String(row?.name ?? row?.Name ?? row?.DisplayName ?? row?.username ?? '').trim())
      .filter(Boolean);
  } catch {
    return text
      .split(/[\n,;]+/)
      .map((part) => part.replace(/^\[.*?\]\s*/, '').replace(/:\s*.*$/, '').trim())
      .filter(Boolean);
  }
}

/**
 * Reads a reply to inventory.clearitemfromplayers. An empty reply is not
 * treated as success, because a silent no-op is the bug this protects from.
 */
export function parseConsoleItemName(reply) {
  const match = /\bgiving\b[^\n]*?\b\d+\s*x\s+(.+?)(?:\u0000|$)/i.exec(String(reply ?? ''));
  return match ? match[1].trim() || null : null;
}

export function classifyClearReply(reply) {
  const text = String(reply ?? '').trim();
  if (!text) return { ok: false, reason: 'empty reply' };
  if (CLEAR_FAILED.test(text)) return { ok: false, reason: text };
  return { ok: true, reason: text };
}

/**
 * Checks the four things a scan depends on, before any item is given:
 * a live socket, the gamertag online, one accepted give, and a clear that works.
 * Returns true only when all four pass.
 */
async function preflight(scanner, gamertag) {
  const checks = [];
  const add = (name, ok, detail) => {
    checks.push({ name, ok, detail });
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  };

  add('RCON connected', scanner.socket?.readyState === WebSocket.OPEN);

  let players = [];
  try {
    players = parsePlayerList(await scanner.request('playerlist', CONFIG.replyTimeoutMs));
  } catch (error) {
    add('playerlist answers', false, error.message);
  }
  const online = players.some((name) => name.toLowerCase() === gamertag.toLowerCase());
  add('gamertag is online', online, online ? gamertag : `${players.length} player(s) online, none named ${gamertag}`);

  // Never give an item when the gamertag is not on the server: every reply
  // would be a false refusal.
  if (!online) return false;

  const testItem = CONFIG.preflightItem;
  let giveStatus = 'unknown';
  try {
    const reply = await scanner.request(`inventory.giveto "${gamertag}" ${testItem} 1`, CONFIG.replyTimeoutMs);
    const result = classifyReply(reply);
    giveStatus = result.status;
    add(`give ${testItem}`, result.status === 'confirmed', result.reason.slice(0, 100));
  } catch (error) {
    add(`give ${testItem}`, false, error.message);
  }

  let clearStatus = 'unknown';
  try {
    const command = CONFIG.clearItemCommand.replace('{shortname}', testItem);
    const reply = await scanner.request(command, CONFIG.replyTimeoutMs);
    const result = classifyClearReply(reply);
    clearStatus = result.ok ? 'cleared' : 'failed';
    add(`clear ${testItem}`, result.ok, result.reason.slice(0, 100));
  } catch (error) {
    add(`clear ${testItem}`, false, error.message);
  }

  return giveStatus === 'confirmed' && clearStatus === 'cleared' && checks.every((check) => check.ok);
}

/** Removes one test item from all players and reports whether the console accepted it. */
async function clearTestItem(scanner, shortname) {
  const command = CONFIG.clearItemCommand.replace('{shortname}', shortname);
  try {
    const reply = await scanner.request(command, CONFIG.replyTimeoutMs);
    return classifyClearReply(reply);
  } catch (error) {
    return { ok: false, reason: error.message };
  }
}

async function main() {
  if (has('probe')) {
    const scanner = new Scanner();
    await scanner.connect();
    const reply = await scanner.request('serverinfo', CONFIG.replyTimeoutMs);
    console.log('RCON probe OK:', reply.slice(0, 300));
    scanner.close();
    return;
  }

  if (!gamertag) {
    console.error('No gamertag. Set CONFIG.gamertag at the top of tools/rcon-scan.mjs, or pass --gamertag "Name".');
    process.exitCode = 1;
    return;
  }
  if (!existsSync(MASTER_FILE)) {
    console.error(`Missing ${MASTER_FILE}. Run: node tools/scrape-items.mjs --from-catalog`);
    process.exitCode = 1;
    return;
  }

  const master = await loadJson(MASTER_FILE, { items: [] });
  const saved = await loadJson(RESULT_FILE, null);
  const results = {
    gamertag,
    byShortname: { ...(saved?.byShortname ?? saved?.items ?? {}) },
  };

  const queue = master.items
    .filter((item) => item.shortname)
    .filter((item) => retryRefused || !results.byShortname[item.shortname])
    .slice(0, limit > 0 ? limit : undefined);

  console.log(`Items in master: ${master.items.length} | to scan: ${queue.length} | already saved: ${Object.keys(results.byShortname).length}`);
  console.log(`Target ${host}:${port} as "${gamertag}", ${ratePerSecond}/s, clear each item after its give.`);
  if (queue.length === 0) {
    console.log('Nothing left to scan.');
    return;
  }

  if (has('dry-run')) {
    for (const item of queue.slice(0, 8)) {
      console.log(`  inventory.giveto "${gamertag}" ${item.shortname} 1`);
      console.log(`  ${CONFIG.clearItemCommand.replace('{shortname}', item.shortname)}`);
    }
    console.log(`  ... and ${Math.max(0, queue.length - 8)} more, each followed by its clear.`);
    return;
  }

  const scanner = new Scanner();
  await scanner.connect();
  console.log('RCON connected.\n');

  if (!has('skip-preflight')) {
    console.log(`Preflight (${CONFIG.preflightItem} is given once, then cleared):`);
    const ready = await preflight(scanner, gamertag);
    if (!ready) {
      scanner.close();
      console.error('\nPreflight failed. Nothing was scanned. Fix the line above and run again.');
      process.exitCode = 1;
      return;
    }
    console.log('\nPreflight passed.');
    if (!has('yes')) {
      scanner.close();
      console.log(`The scan is safe to start: ${queue.length} items, ${ratePerSecond}/s, clear each item after its give.`);
      console.log('Run it again with --yes to start the scan.');
      return;
    }
  }

  console.log('Keep the character online and empty.\n');

  let sent = 0;
  let cleared = 0;
  const counts = { confirmed: 0, refused: 0, unknown: 0 };

  for (const item of queue) {
    const command = `inventory.giveto "${gamertag}" ${item.shortname} 1`;
    try {
      const reply = await scanner.request(command, CONFIG.replyTimeoutMs);
      const { status, reason } = classifyReply(reply);
      results.byShortname[item.shortname] = {
        name: item.name,
        consoleName: parseConsoleItemName(reason),
        status,
        reply: reason.slice(0, 300),
        at: new Date().toISOString(),
      };
      counts[status] += 1;
      scanner.timeouts = 0;
      console.log(`${status.padEnd(9)} ${item.shortname}  ${reason.slice(0, 60)}`);
    } catch (error) {
      results.byShortname[item.shortname] = {
        name: item.name,
        status: 'unknown',
        reply: error.message,
        at: new Date().toISOString(),
      };
      counts.unknown += 1;
      scanner.timeouts += 1;
      console.warn(`unknown   ${item.shortname}  ${error.message}`);
      if (scanner.timeouts >= 6) {
        console.error('Six failures in a row. Saving and stopping. Check the connection, then run again.');
        await saveResults(results);
        scanner.close();
        process.exitCode = 2;
        return;
      }
    }

    sent += 1;
    if (results.byShortname[item.shortname]?.status === 'confirmed') {
      const clean = await clearTestItem(scanner, item.shortname);
      if (!clean.ok) {
        console.error(`Clear failed for ${item.shortname}: ${clean.reason}`);
        console.error('Saving and stopping, because the item may stay in the inventory. Check the console, then run again.');
        await saveResults(results);
        scanner.close();
        process.exitCode = 2;
        return;
      }
      cleared += 1;
      await sleep(CONFIG.pauseAfterClearMs);
    }
    if (sent % 24 === 0) await saveResults(results);
    await sleep(spacingMs);
  }

  const final = await saveResults(results);
  scanner.close();
  console.log(`\nDone. sent ${sent}. confirmed ${final.confirmed}, refused ${final.refused}, unknown ${final.unknown}. Cleared ${cleared} confirmed item(s).`);
  console.log(`Saved ${RESULT_FILE}. Next: node tools/build-catalog.mjs`);
}

main().catch((error) => {
  console.error(`Scan failed: ${error.message}`);
  process.exitCode = 1;
});
