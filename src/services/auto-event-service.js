import { ButtonStyle } from 'discord.js';
import { getDb } from '../db/index.js';
import { getGuildSettings, listGuilds, patchGuildSetting } from '../db/repositories/guilds.js';
import { addPlayerStat } from '../db/repositories/players.js';
import { credit } from './economy-service.js';
import { recordEventWin } from './history-service.js';
import { planHasFeature } from './plan-service.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, row } from '../ui/components.js';
import { COLORS } from '../config/constants.js';
import { uniqueId } from '../utils/random.js';
import { formatCoins, relativeTimestamp } from '../utils/format.js';
import { ValidationError } from '../core/errors.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('auto-events');

export const AUTO_EVENT_JOIN_MS = 10 * 60_000;
export const AUTO_EVENT_LENGTH_MS = 60 * 60_000;
const WEEK_MS = 7 * 86_400_000;

function hydrate(row) {
  if (!row) return null;
  return { ...row, prize: Number(row.prize) || 0 };
}

export function getAutoEvent(eventId) {
  return hydrate(getDb().prepare('SELECT * FROM auto_events WHERE id = ?').get(String(eventId)));
}

export function latestAutoEvent(guildId) {
  return hydrate(
    getDb().prepare('SELECT * FROM auto_events WHERE guild_id = ? ORDER BY created_at DESC LIMIT 1').get(String(guildId)),
  );
}

export function autoEventEntries(eventId) {
  return getDb()
    .prepare('SELECT * FROM auto_event_entries WHERE event_id = ? ORDER BY kills DESC, joined_at ASC')
    .all(String(eventId));
}

/** Creates an open event. `now` is also the moment the join window opens. */
export function createAutoEvent({
  guildId,
  channelId = null,
  prize = 0,
  now = Date.now(),
  joinMinutes = AUTO_EVENT_JOIN_MS / 60_000,
  minutes = AUTO_EVENT_LENGTH_MS / 60_000,
}) {
  const id = uniqueId('event');
  const joinUntil = now + Math.max(1, Number(joinMinutes) || 10) * 60_000;
  const endsAt = joinUntil + Math.max(1, Number(minutes) || 60) * 60_000;
  getDb()
    .prepare(
      `INSERT INTO auto_events (id, guild_id, status, channel_id, prize, started_at, join_until, ends_at, created_at)
       VALUES (?, ?, 'open', ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, String(guildId), channelId ? String(channelId) : null, Math.max(0, Math.trunc(Number(prize) || 0)), now, joinUntil, endsAt, now);
  return getAutoEvent(id);
}

export function joinAutoEvent({ eventId, userId, now = Date.now() }) {
  const event = getAutoEvent(eventId);
  if (!event) throw new ValidationError('That event does not exist.');
  if (event.status !== 'open') throw new ValidationError('That event has ended.');
  if (now > Number(event.join_until)) throw new ValidationError('The join window has closed.');

  getDb()
    .prepare('INSERT OR IGNORE INTO auto_event_entries (event_id, user_id, kills, joined_at) VALUES (?, ?, 0, ?)')
    .run(event.id, String(userId), now);
  return event;
}

/** Counts one kill for a joined player while an event runs. */
export function recordAutoEventKill(guildId, userId, now = Date.now()) {
  if (!userId) return null;
  const event = getDb()
    .prepare("SELECT * FROM auto_events WHERE guild_id = ? AND status = 'open' AND ends_at > ? ORDER BY created_at DESC LIMIT 1")
    .get(String(guildId), now);
  if (!event) return null;
  const info = getDb()
    .prepare('UPDATE auto_event_entries SET kills = kills + 1 WHERE event_id = ? AND user_id = ?')
    .run(event.id, String(userId));
  return Number(info.changes ?? 0) > 0 ? event : null;
}

function channelFor(client, event) {
  if (!client?.channels?.fetch) return null;
  return client.channels.fetch(event.channel_id).catch(() => null);
}

async function postJoinCard(client, event) {
  const channel = await channelFor(client, event);
  if (!channel?.isTextBased?.()) return;
  try {
    const message = await channel.send({
      embeds: [
        buildEmbed({
          title: '⚔️ Kill race is open',
          color: COLORS.warning,
          description: [
            `Joins close ${relativeTimestamp(event.join_until, 'R')}. Kills count until ${relativeTimestamp(event.ends_at, 'R')}.`,
            `Winner takes **${formatCoins(event.prize)}** and one competition win.`,
          ].join('\n'),
          footer: 'AstroBot · auto event',
        }),
      ],
      components: [row(button({ id: customId('autoevent', 'join', event.id), label: 'Join event', style: ButtonStyle.Success }))],
      allowedMentions: { parse: [] },
    });
    getDb().prepare('UPDATE auto_events SET message_id = ? WHERE id = ?').run(message.id, event.id);
  } catch (error) {
    log.warn(`event card failed for ${event.guild_id}: ${error.message}`);
  }
}

/**
 * Pays the top killer, closes the event and records the win. The row is claimed
 * first, so a second call, a racing tick or a restart cannot pay twice. A
 * payment that fails leaves the event `unpaid` for the retry pass.
 */
export async function closeAutoEvent(event, { client = null, now = Date.now() } = {}) {
  const claimed = getDb()
    .prepare("UPDATE auto_events SET status = 'closing' WHERE id = ? AND status = 'open'")
    .run(event.id);
  if (Number(claimed.changes ?? 0) === 0) return null;

  const rows = autoEventEntries(event.id);
  const winner = rows.find((entry) => Number(entry.kills) > 0) ?? null;
  getDb().prepare('UPDATE auto_events SET winner_id = ? WHERE id = ?').run(winner?.user_id ?? null, event.id);

  let paid = true;
  if (winner) {
    try {
      addPlayerStat(event.guild_id, winner.user_id, 'competition_wins', 1);
    } catch (error) {
      log.warn(`competition win failed for ${winner.user_id}: ${error.message}`);
    }
    if (event.prize > 0) {
      try {
        credit({ guildId: event.guild_id, userId: winner.user_id, amount: event.prize, kind: 'event_prize', respectCap: false });
      } catch (error) {
        paid = false;
        log.warn(`event prize failed for ${winner.user_id}: ${error.message}`);
      }
    }
    recordEventWin({
      guildId: event.guild_id,
      type: 'event',
      title: `Kill race won · ${Number(winner.kills)} kills`,
      summary: `Won by <@${winner.user_id}> in the automatic kill race.`,
      userId: winner.user_id,
      prize: event.prize,
      occurredAt: now,
    });
  }

  getDb().prepare('UPDATE auto_events SET status = ? WHERE id = ?').run(paid ? 'done' : 'unpaid', event.id);

  const channel = await channelFor(client, event);
  if (channel?.isTextBased?.()) {
    await channel
      .send({
        embeds: [
          buildEmbed({
            title: winner ? '🏆 Kill race result' : '🏁 Kill race ended',
            color: winner ? COLORS.success : COLORS.neutral,
            description: winner
              ? `<@${winner.user_id}> won with **${Number(winner.kills)}** kill(s) and takes ${formatCoins(event.prize)}.`
              : 'No joined player scored a kill, so no prize was paid.',
            footer: 'AstroBot · auto event',
          }),
        ],
        allowedMentions: { parse: [] },
      })
      .catch(() => null);
  }
  return winner;
}

/** Closes every event whose time is up, then retries a failed prize. */
export async function tickAutoEvents({ client = null, now = Date.now() } = {}) {
  const due = getDb().prepare("SELECT * FROM auto_events WHERE status = 'open' AND ends_at <= ?").all(now).map(hydrate);
  for (const event of due) await closeAutoEvent(event, { client, now });

  const unpaid = getDb().prepare("SELECT * FROM auto_events WHERE status = 'unpaid'").all().map(hydrate);
  for (const event of unpaid) {
    if (!event.winner_id || event.prize <= 0) {
      getDb().prepare("UPDATE auto_events SET status = 'done' WHERE id = ?").run(event.id);
      continue;
    }
    try {
      credit({ guildId: event.guild_id, userId: event.winner_id, amount: event.prize, kind: 'event_prize', respectCap: false });
      getDb().prepare("UPDATE auto_events SET status = 'done' WHERE id = ? AND status = 'unpaid'").run(event.id);
    } catch (error) {
      log.warn(`event prize retry failed for ${event.winner_id}: ${error.message}`);
    }
  }
  return due.length;
}

/** The last due weekly slot, so a restart cannot start two events. */
function lastDueSlot(config, now) {
  const weekday = Math.min(6, Math.max(0, Math.trunc(Number(config.autoWeekday ?? 5))));
  const hour = Math.min(23, Math.max(0, Math.trunc(Number(config.autoHourUtc ?? 20))));
  const date = new Date(now);
  date.setUTCHours(hour, 0, 0, 0);
  const diff = (weekday - date.getUTCDay() + 7) % 7;
  date.setUTCDate(date.getUTCDate() + diff);
  const at = date.getTime();
  return at > now ? at - WEEK_MS : at;
}

/**
 * Starts one kill race on demand, for staff who want an event now instead of
 * waiting for the weekly slot. The same one-open-event rule applies.
 */
export async function startManualAutoEvent({
  guildId,
  channelId = null,
  prize = 0,
  minutes = 60,
  client = null,
  now = Date.now(),
} = {}) {
  if (!planHasFeature(guildId, 'autoEvents')) {
    throw new ValidationError('Kill races are a Pro or Max feature. This server is on Basic.');
  }

  const config = getGuildSettings(guildId).events ?? {};
  const targetId = channelId ?? config.autoChannelId ?? config.eventChannelId ?? null;
  if (!targetId) {
    throw new ValidationError('Choose a channel, or set the kill race channel in the server configuration.');
  }

  const open = getDb()
    .prepare("SELECT 1 AS found FROM auto_events WHERE guild_id = ? AND status IN ('open', 'closing') LIMIT 1")
    .get(String(guildId));
  if (open) throw new ValidationError('A kill race is already open in this server. Wait for it to end.');

  const event = createAutoEvent({
    guildId,
    channelId: targetId,
    prize,
    now,
    joinMinutes: 10,
    minutes: Math.min(720, Math.max(5, Number(minutes) || 60)),
  });
  await postJoinCard(client, event);
  return event;
}

/** Starts the weekly event for every guild that is due. */
export async function createDueAutoEvents({ client = null, now = Date.now() } = {}) {
  let created = 0;
  for (const guild of listGuilds({ limit: 1000 })) {
    const settings = getGuildSettings(guild.id);
    const config = settings.events ?? {};
    if (config.autoEnabled !== true || !config.autoChannelId) continue;
    if (!planHasFeature(guild.id, 'autoEvents')) continue;

    const slot = lastDueSlot(config, now);
    if (Number(config.lastAutoEventAt) >= slot) continue;
    // One open event per guild, whatever the settings say.
    const open = getDb()
      .prepare("SELECT 1 AS found FROM auto_events WHERE guild_id = ? AND status IN ('open', 'closing') LIMIT 1")
      .get(guild.id);
    if (open) continue;

    const event = createAutoEvent({
      guildId: guild.id,
      channelId: config.autoChannelId,
      prize: Number(config.autoPrize) || 0,
      now,
      joinMinutes: 10,
      minutes: Math.min(720, Math.max(5, Number(config.autoMinutes) || 60)),
    });
    patchGuildSetting(guild.id, 'events.lastAutoEventAt', now);
    await postJoinCard(client, event);
    created += 1;
  }
  if (created > 0) log.info(`Started ${created} automatic event(s).`);
  return created;
}
