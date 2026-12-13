import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { env } from '../src/config/env.js';
import { DEFAULT_GUILD_SETTINGS } from '../src/config/defaults.js';
import { deepMerge } from '../src/utils/object.js';
import { automationChannelState, automationConfig, UCORD_AUTOMATION_RULES } from '../src/services/ucord-automations.js';
import { loginStreakConfig } from '../src/services/login-streak-service.js';

/**
 * Read-only UCORD check for a live bot.
 *
 * The script opens the database with SQLite read-only mode. It never writes a
 * row, never runs a migration and never sends an RCON command, so a production
 * table can not gain a simulated event from this check.
 *
 *   npm run check:ucord-live
 *   npm run check:ucord-live -- --guild <id>
 */

function arg(name, fallback = null) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1] ?? fallback;
}

function fail(message) {
  console.error(`check-ucord-live: ${message}`);
  process.exit(1);
}

function age(at) {
  const ms = Date.now() - Number(at || 0);
  if (!Number.isFinite(ms) || ms < 0) return 'unknown age';
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

const path = resolve(arg('path', env.databasePath));
if (!existsSync(path)) fail(`no database at ${path}`);

const db = new DatabaseSync(path, { readOnly: true });
const count = (table, guildId) =>
  Number(db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE guild_id = ?`).get(guildId)?.c ?? 0);

function mergedSettings(guildId) {
  let merged = deepMerge(DEFAULT_GUILD_SETTINGS, {});
  for (const row of db.prepare('SELECT key, value FROM guild_settings WHERE guild_id = ?').all(guildId)) {
    if (!(row.key in DEFAULT_GUILD_SETTINGS)) continue;
    try {
      merged = { ...merged, [row.key]: deepMerge(DEFAULT_GUILD_SETTINGS[row.key], JSON.parse(row.value)) };
    } catch {
      // A corrupt settings row is reported by the bot, not by this check.
    }
  }
  return merged;
}

const guildId =
  arg('guild') ??
  db.prepare('SELECT guild_id FROM servers ORDER BY created_at ASC LIMIT 1').get()?.guild_id ??
  db.prepare('SELECT id FROM guilds ORDER BY joined_at ASC LIMIT 1').get()?.id;

if (!guildId) fail('no guild found');

const guild = db.prepare('SELECT id, name FROM guilds WHERE id = ?').get(guildId);
const servers = db.prepare('SELECT id, label, host, port, enabled FROM servers WHERE guild_id = ? ORDER BY created_at ASC').all(guildId);

console.log(`UCORD live check · ${guild?.name ?? 'unknown guild'} (${guildId})`);
console.log(`Database: ${path} · opened read-only`);

console.log('\nRCON connections (last stored state)');
if (!servers.length) {
  console.log('  No server is configured yet.');
} else {
  for (const server of servers) {
    const last = db
      .prepare('SELECT status, players, created_at FROM server_status_events WHERE server_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(server.id);
    console.log(
      `  ${server.label}  ${server.host}:${server.port}  ${server.enabled ? 'enabled' : 'disabled'}  ` +
        (last ? `${last.status} · ${age(last.created_at)} · ${last.players} player(s)` : 'no status row yet'),
    );
  }
  console.log('  Note: the bot owns the WebSocket. This reads the stored state row, not the socket.');
}

console.log('\nUCORD storage');
for (const table of ['ucord_events', 'ucord_raid_history', 'ucord_world_events']) {
  console.log(`  ${table.padEnd(20)} ${count(table, guildId)}`);
}
const newest = db
  .prepare('SELECT MAX(occurred_at) AS at FROM ucord_events WHERE guild_id = ?')
  .get(guildId)?.at;
const total = count('ucord_events', guildId);
console.log(
  total === 0
    ? '  No live traffic has arrived yet. This is expected on a quiet or empty server.'
    : `  Newest event: ${age(newest)}.`,
);

console.log('\nAutomation rules (as the /server → Automations panel shows them)');
const settings = mergedSettings(guildId);
const config = automationConfig(settings);
let sentCounts = {};
try {
  for (const row of db.prepare('SELECT rule_id, sent FROM ucord_automation_stats WHERE guild_id = ?').all(guildId)) {
    sentCounts[row.rule_id] = Number(row.sent ?? 0);
  }
} catch {
  // An older database has no stats table yet.
}
for (const rule of UCORD_AUTOMATION_RULES) {
  const state = config[rule.id];
  const channel = state?.channelId
    ? state.channelId
    : state?.channel
      ? `${state.channel} (default)`
      : 'no channel';
  const scope = state?.layer ? `  ${state.layer} streak` : '';
  const milestones = state?.milestones ? `  at ${state.milestones.join('/')}` : '';
  const sent = sentCounts[rule.id] ? `  sent ${sentCounts[rule.id]}` : '';
  console.log(
    `  ${rule.label.padEnd(28)} ${state?.enabled ? 'on ' : 'off'}  ${channel}  cooldown ${Math.round(rule.cooldownMs / 1000)}s${scope}${milestones}${sent}`,
  );
  const problem = automationChannelState(rule, state);
  if (state?.enabled && problem === 'name') {
    console.log(`    ⚠ No channel id. The bot looks for ${rule.channelHints.map((name) => `#${name}`).join(' or ')} by name.`);
  }
  if (state?.enabled && problem === 'silent') {
    console.log('    ⚠ No channel: this rule cannot post. Pick one in /server panel → Automations.');
  }
}

console.log('\nLogin streak (as the staff Login streak panel shows it)');
const streak = loginStreakConfig(settings);
const offsetAbs = Math.abs(streak.utcOffsetMinutes);
const streakZone =
  streak.utcOffsetMinutes === 0
    ? 'UTC'
    : `UTC${streak.utcOffsetMinutes < 0 ? '-' : '+'}${String(Math.floor(offsetAbs / 60)).padStart(2, '0')}:${String(offsetAbs % 60).padStart(2, '0')}`;
console.log(
  `  ${streak.enabled ? 'on ' : 'off'}  a day needs ${streak.minutesPerDay} min · resets at ${String(streak.resetHour).padStart(2, '0')}:00 ${streakZone}`,
);
console.log(
  `  retries ${streak.retryAttempts} × ${streak.retryEveryMinutes} min · reminders ${streak.remindersEnabled ? 'on' : 'off'}`,
);
for (const entry of streak.milestones) {
  const reward =
    [
      entry.amount > 0 ? `${entry.amount} ${entry.currency || 'coins'}` : null,
      entry.kit ? `kit ${entry.kit}` : null,
      entry.roleId ? 'role' : null,
      entry.badgeId ? 'badge' : null,
    ]
      .filter(Boolean)
      .join(' · ') || 'nothing set';
  console.log(`  ${String(entry.days).padStart(3)} days  ${reward}`);
}

const parseList = (value) => {
  try {
    const list = JSON.parse(value ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};
let grants = 0;
let pendingGrants = 0;
let keys = 0;
let stuckGrants = 0;
let newestGrant = null;
let recentGrants = [];
try {
  const row = db
    .prepare('SELECT COUNT(*) AS c, MAX(granted_at) AS at FROM login_streak_rewards WHERE guild_id = ?')
    .get(guildId);
  grants = Number(row?.c ?? 0);
  newestGrant = row?.at ?? null;
  pendingGrants = Number(
    db
      .prepare(
        "SELECT COUNT(*) AS c FROM login_streak_rewards WHERE guild_id = ? AND completed_at IS NULL AND pending != '[]'",
      )
      .get(guildId)?.c ?? 0,
  );
  stuckGrants = Number(
    db
      .prepare(
        "SELECT COUNT(*) AS c FROM login_streak_rewards WHERE guild_id = ? AND completed_at IS NULL AND pending != '[]' AND attempts >= 5",
      )
      .get(guildId)?.c ?? 0,
  );
  keys = Number(
    db
      .prepare('SELECT COUNT(*) AS c FROM reward_delivery_keys WHERE key LIKE ?')
      .get(`login-streak:${guildId}:%`)?.c ?? 0,
  );
  recentGrants = db
    .prepare(
      `SELECT user_id, milestone, granted_at, delivered, pending
         FROM login_streak_rewards WHERE guild_id = ? ORDER BY granted_at DESC LIMIT 5`,
    )
    .all(guildId);
} catch {
  // An older database has no retry columns yet.
}
console.log(`  Grants stored: ${grants}${newestGrant ? ` · newest ${age(newestGrant)}` : ''}`);
console.log(
  `  Payment keys: ${keys} · stuck grants: ${stuckGrants ? `${stuckGrants} (reported to staff)` : 'none'}`,
);
console.log(
  pendingGrants
    ? `  ⚠ ${pendingGrants} grant(s) wait for a retry. The bot retries every 5 minutes.`
    : '  No failed grant is waiting.',
);
for (const row of recentGrants) {
  const paid = parseList(row.delivered).join(', ') || 'none';
  const waiting = parseList(row.pending).join(', ');
  // The console line shows the in-game name, not a raw Discord id.
  const gamertag = db
    .prepare('SELECT gamertag FROM player_sessions WHERE guild_id = ? AND user_id = ? ORDER BY started_at DESC LIMIT 1')
    .get(guildId, row.user_id)?.gamertag;
  const who = gamertag ?? 'unlinked player';
  console.log(
    `  ${String(row.milestone).padStart(3)} days  ${who}  ${age(row.granted_at)}  paid ${paid}${waiting ? `  waiting ${waiting}` : ''}`,
  );
}

console.log('\nLast 5 UCORD events');
const recent = db
  .prepare(
    `SELECT event_type, verification, confidence, player_name, target_player_name, occurred_at
       FROM ucord_events WHERE guild_id = ? ORDER BY occurred_at DESC LIMIT 5`,
  )
  .all(guildId);
if (!recent.length) {
  console.log('  None stored yet.');
} else {
  for (const row of recent) {
    const who = [row.player_name, row.target_player_name].filter(Boolean).join(' → ') || '(no name)';
    console.log(`  ${row.event_type.padEnd(18)} ${row.verification.padEnd(9)} ${Number(row.confidence).toFixed(2)}  ${who}  ${age(row.occurred_at)}`);
  }
}

db.close();
