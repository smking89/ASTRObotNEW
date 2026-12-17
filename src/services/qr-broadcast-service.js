import { createLogger } from '../core/logger.js';
import { ValidationError } from '../core/errors.js';
import { resolveColor } from '../config/colour-words.js';
import {
  buildQrBroadcastCommand,
  buildQrBroadcastLayout,
  buildQrZoneText,
  clampQrFontSize,
  sendQrBroadcast as sendQrBroadcastCommand,
  splitQrText,
  QR_FONT_DEFAULT,
  QR_POSITIONS,
} from './qr-code.js';
import { runZoneCommands } from './zones/zone-store.js';
import { queueZoneCommand, zoneReplyText } from './zones/zone-queue.js';
import { listServerZones, parseZoneList } from './zones/zone-cleanup.js';
import { listArenas } from './zones/arena-zones.js';
import {
  createQrBroadcastRow,
  dueQrBroadcasts,
  deleteQrBroadcastRow,
  getQrBroadcast as readQrBroadcast,
  getQrBroadcastRowByName,
  listQrBroadcasts as readQrBroadcasts,
  markQrBroadcastRun,
  setQrBroadcastEnabled,
} from '../db/repositories/qr-broadcasts.js';

const log = createLogger('qr-broadcast');

export const QR_BROADCAST_DEFAULT_INTERVAL = 15;
export const QR_BROADCAST_LIMITS = Object.freeze({
  minInterval: 1,
  maxInterval: 1440,
  zoneMessageMax: 100,
});
export const QR_BROADCAST_DEFAULT_COLOR = '#FFD700';

const BOT_ZONE_PREFIXES = /^(protect_|sign[-_]|booth_|dome_|arena_|orp_)/i;
const ZONE_LIST_ERROR = /^(error|unknown|invalid|cannot|usage|please|could not|not found)\b/i;

function cleanZoneName(value) {
  return String(value ?? '')
    .replaceAll('"', "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);
}

function zoneListError(reply) {
  return ZONE_LIST_ERROR.test(String(reply ?? '').trim());
}

function refuseZone(name, reason) {
  throw new ValidationError(
    `**${name}** is ${reason}. Use a dedicated Custom Zone, because this changes the zone entry message.`,
  );
}

/** A preset name that is short and safe to show in replies and menus. */
export function cleanQrBroadcastName(value) {
  const name = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  if (!name) throw new ValidationError('Give this QR broadcast a name.');
  return name;
}

/** A link that is safe inside a quoted console command and rich-text chat. */
export function cleanQrBroadcastUrl(value) {
  return String(value ?? '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, '')
    .replaceAll('"', "'");
}

export function qrBroadcastIntervalMinutes(value) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return QR_BROADCAST_DEFAULT_INTERVAL;
  return Math.min(QR_BROADCAST_LIMITS.maxInterval, Math.max(QR_BROADCAST_LIMITS.minInterval, number));
}

export function normaliseQrPosition(value) {
  const position = String(value ?? 'left').trim().toLowerCase();
  if (!QR_POSITIONS.includes(position)) {
    throw new ValidationError('QR position must be left, right, top or bottom.');
  }
  return position;
}

export function normaliseHudMode(value) {
  const raw = String(value ?? 'top-right').trim().toLowerCase().replace(/_/g, '-');
  if (raw === 'topright' || raw === 'top-right' || raw === 'broadcast') return 'top-right';
  if (raw === 'zone' || raw === 'zone-banner' || raw === 'banner') return 'zone';
  throw new ValidationError('HUD mode must be Top-Right (serverbroadcastmessage) or Zone Banner (zones.editcustomzone).');
}

/**
 * Zone Banner mode sends short text, not a QR code. A Custom Zone entry
 * message holds 100 characters total, and the smallest QR needs more.
 * The URL goes last so the banner still carries the link.
 */
export function buildQrZoneBanner({ url, topText = '', sideText = '', bottomText = '' } = {}) {
  const lines = [...splitQrText(topText), ...splitQrText(sideText), ...splitQrText(bottomText)];
  const link = cleanQrBroadcastUrl(url);
  if (link) lines.push(link);
  return { lines, text: buildQrZoneText(lines) };
}

function zoneBannerTooLong(length) {
  return new ValidationError(
    `A Zone Banner holds ${QR_BROADCAST_LIMITS.zoneMessageMax} characters. ` +
      `This banner text needs ${length} characters, so shorten the text or use hud_mode Top-Right (QR in serverbroadcastmessage).`,
  );
}

export function buildQrBroadcastPreset(input = {}) {
  const name = cleanQrBroadcastName(input.name ?? input.title);
  const url = cleanQrBroadcastUrl(input.url);
  if (!url) throw new ValidationError('Give the link to encode.');
  const qrPosition = normaliseQrPosition(input.qr_position ?? input.qrPosition);
  const hudMode = normaliseHudMode(input.hud_mode ?? input.hudMode);
  const zoneName = cleanZoneName(input.zone_name ?? input.zoneName ?? input.zone);
  if (hudMode === 'zone' && !zoneName) {
    throw new ValidationError('Zone Banner mode needs a Custom Zone title in `zone`.');
  }

  const color = resolveColor(input.color ?? QR_BROADCAST_DEFAULT_COLOR).hex;
  const size = input.size == null ? QR_FONT_DEFAULT : Number(input.size);
  const topText = splitQrText(input.top_text ?? input.topText).join(' | ') || null;
  const sideText = splitQrText(input.side_text ?? input.sideText).join(' | ') || null;
  const bottomText = splitQrText(input.bottom_text ?? input.bottomText).join(' | ') || null;
  const bold = Boolean(input.bold);
  const intervalMinutes = qrBroadcastIntervalMinutes(input.interval_minutes ?? input.intervalMinutes);

  if (hudMode === 'zone') {
    const banner = buildQrZoneBanner({ url, topText, sideText, bottomText });
    if (banner.text.length > QR_BROADCAST_LIMITS.zoneMessageMax) throw zoneBannerTooLong(banner.text.length);
  }

  const layout =
    hudMode === 'zone'
      ? null
      : buildQrBroadcastLayout({ url, topText, sideText, bottomText, qrPosition, color, size, bold });
  if (layout) buildQrBroadcastCommand(layout.lines);

  return {
    name,
    url,
    qr_position: qrPosition,
    top_text: topText,
    side_text: sideText,
    bottom_text: bottomText,
    color,
    size: layout ? layout.size : clampQrFontSize(size),
    bold,
    hud_mode: hudMode,
    zone_name: hudMode === 'zone' ? zoneName || null : null,
    interval_minutes: intervalMinutes,
  };
}

export function qrBroadcastLayout(row) {
  if (row.hud_mode === 'zone') {
    const banner = buildQrZoneBanner({
      url: row.url,
      topText: row.top_text ?? '',
      sideText: row.side_text ?? '',
      bottomText: row.bottom_text ?? '',
    });
    return {
      lines: banner.lines,
      preview: banner.lines,
      compactPreview: banner.lines,
      text: banner.text,
      hud_mode: 'zone',
    };
  }
  return buildQrBroadcastLayout({
    url: cleanQrBroadcastUrl(row.url),
    topText: row.top_text ?? '',
    sideText: row.side_text ?? '',
    bottomText: row.bottom_text ?? '',
    qrPosition: row.qr_position,
    color: row.color,
    size: row.size,
    bold: Boolean(row.bold),
  });
}

export function buildQrZoneCommand({ zoneName, layout }) {
  const zone = cleanZoneName(zoneName);
  if (!zone) throw new ValidationError('Zone Banner mode needs a Custom Zone title.');
  const text = buildQrZoneText(layout.lines).replaceAll('"', "'");
  return `zones.editcustomzone "${zone}" entermessage "${text}"`;
}

export function qrBroadcastSummary(row) {
  if (row.hud_mode === 'zone') {
    return [
      `Zone banner text: ${row.zone_name} (no QR)`,
      `every ${row.interval_minutes} min`,
      row.enabled ? 'enabled' : 'paused',
    ].join(' · ');
  }
  return [
    'Top-right SERVER BROADCAST (QR in serverbroadcastmessage)',
    `QR ${row.qr_position}`,
    `every ${row.interval_minutes} min`,
    `colour ${row.color}`,
    `size ${row.size}%`,
    row.bold ? 'bold' : 'normal',
    row.enabled ? 'enabled' : 'paused',
  ].join(' · ');
}

/**
 * Checks a Zone Banner target before a preset is saved. The zone must exist,
 * and it must not be a game monument, arena, or another bot zone.
 */
export async function checkQrBroadcastZone({ guildId, connection, zoneName }) {
  const wanted = cleanZoneName(zoneName);
  if (!wanted) throw new ValidationError('Zone Banner mode needs a Custom Zone title in `zone`.');
  if (!connection?.connected) {
    throw new ValidationError('The Rust server is not connected right now. Connect it before saving a Zone Banner preset.');
  }

  const { raw, names } = await listServerZones({ guildId, connection });
  if (zoneListError(raw)) {
    throw new ValidationError('The console did not list Custom Zones. Try again when the server is ready.');
  }
  const actual = names.find((name) => String(name).toLowerCase() === wanted.toLowerCase());
  if (!actual) {
    throw new ValidationError(
      `No Custom Zone named **${wanted}** on this server. Create the zone first, then save the preset.`,
    );
  }

  const monumentReply = zoneReplyText(await queueZoneCommand(guildId, connection, 'zones.listmonumentkillzones'));
  const monuments = parseZoneList(monumentReply);
  if (zoneListError(monumentReply) || monuments.length === 0) {
    throw new ValidationError('The console did not list the game monument zones. Try again when the server is ready.');
  }
  if (monuments.some((name) => String(name).toLowerCase() === actual.toLowerCase())) {
    refuseZone(actual, 'a game monument zone');
  }

  if (BOT_ZONE_PREFIXES.test(actual)) refuseZone(actual, 'used by AstroBot');

  const arenas = await listArenas({ guildId });
  if (
    arenas.some((arena) =>
      [arena.zoneName, arena.name]
        .filter(Boolean)
        .some((name) => String(name).toLowerCase() === actual.toLowerCase()),
    )
  ) {
    refuseZone(actual, 'an arena zone');
  }

  return actual;
}

export async function createQrBroadcast({ guildId, input, connection = null, now = Date.now() }) {
  const clean = buildQrBroadcastPreset(input);
  if (findQrBroadcastByName(guildId, clean.name)) {
    throw new ValidationError(`A QR broadcast named **${clean.name}** already exists. Pick another name.`);
  }
  const zoneName =
    clean.hud_mode === 'zone'
      ? await checkQrBroadcastZone({ guildId, connection, zoneName: clean.zone_name })
      : null;
  return createQrBroadcastRow({
    guildId,
    name: clean.name,
    url: clean.url,
    qrPosition: clean.qr_position,
    topText: clean.top_text,
    sideText: clean.side_text,
    bottomText: clean.bottom_text,
    color: clean.color,
    size: clean.size,
    bold: clean.bold,
    hudMode: clean.hud_mode,
    zoneName,
    intervalMinutes: clean.interval_minutes,
    enabled: true,
    nextRunAt: now + clean.interval_minutes * 60_000,
    createdAt: now,
  });
}

export function listQrBroadcasts(guildId) {
  return readQrBroadcasts(guildId);
}

export function getQrBroadcast(guildId, id) {
  const row = readQrBroadcast(guildId, id);
  if (!row) throw new ValidationError('That QR broadcast no longer exists. Open the QR Broadcast panel to pick a saved preset.');
  return row;
}

/** Finds a saved preset by its visible name, ignoring case. */
export function findQrBroadcastByName(guildId, name) {
  const wanted = String(name ?? '').trim();
  if (!wanted) return null;
  return getQrBroadcastRowByName(guildId, wanted);
}

export function getQrBroadcastByName(guildId, name) {
  const wanted = String(name ?? '').trim();
  const row = findQrBroadcastByName(guildId, wanted);
  if (!row) {
    throw new ValidationError(`There is no QR broadcast named **${wanted || '?'}**. Open the QR Broadcast panel to see saved presets.`);
  }
  return row;
}

export function toggleQrBroadcast({ guildId, id, now = Date.now() }) {
  const row = getQrBroadcast(guildId, id);
  const enabled = !row.enabled;
  const nextRunAt = enabled ? now + row.interval_minutes * 60_000 : null;
  return setQrBroadcastEnabled(guildId, id, enabled, nextRunAt, now);
}

export function deleteQrBroadcast({ guildId, id }) {
  const row = getQrBroadcast(guildId, id);
  deleteQrBroadcastRow(guildId, id);
  return row;
}

export async function sendQrBroadcast({ guildId, connection, broadcast, layout = null }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const built = layout ?? qrBroadcastLayout(broadcast);

  if (broadcast.hud_mode === 'zone') {
    const text = buildQrZoneText(built.lines);
    if (text.length > QR_BROADCAST_LIMITS.zoneMessageMax) throw zoneBannerTooLong(text.length);
    const command = buildQrZoneCommand({ zoneName: broadcast.zone_name, layout: built });
    const failures = await runZoneCommands({ guildId, connection, commands: [command], stopAfter: 1 });
    if (failures.length > 0) {
      throw new ValidationError(`The console refused the zone banner: ${String(failures[0]).slice(0, 200)}`);
    }
    return { layout: built, reply: 'zone banner updated', hud_mode: 'zone' };
  }

  const reply = await sendQrBroadcastCommand({ connection, lines: built.lines });
  return { layout: built, reply, hud_mode: 'top-right' };
}

export async function testQrBroadcast({ guildId, connection, id }) {
  const broadcast = getQrBroadcast(guildId, id);
  const sent = await sendQrBroadcast({ guildId, connection, broadcast });
  return { broadcast, ...sent };
}

/** Sends every enabled preset whose timer is due. */
export async function sweepQrBroadcasts({ rconManager = null, now = Date.now() } = {}) {
  let sent = 0;
  for (const broadcast of dueQrBroadcasts(now)) {
    const connection = rconManager?.connectionFor?.(broadcast.guild_id) ?? null;
    if (!connection?.connected) continue;

    try {
      const result = await sendQrBroadcast({ guildId: broadcast.guild_id, connection, broadcast });
      const nextRunAt = now + broadcast.interval_minutes * 60_000;
      markQrBroadcastRun(broadcast.id, {
        sentAt: now,
        nextRunAt,
        reply: String(result.reply ?? '').slice(0, 200),
        updatedAt: now,
      });
      sent += 1;
      log.info(`QR broadcast "${broadcast.name}" sent for guild ${broadcast.guild_id}.`);
    } catch (error) {
      const nextRunAt = now + broadcast.interval_minutes * 60_000;
      markQrBroadcastRun(broadcast.id, {
        nextRunAt,
        reply: `failed: ${error.message}`.slice(0, 200),
        updatedAt: now,
      });
      log.warn(`QR broadcast "${broadcast.name}" failed: ${error.message}`);
    }
  }
  return sent;
}

export function startQrBroadcastLoop({ rconManager = null, intervalMs = 30_000 } = {}) {
  if (!rconManager) return () => {};
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await sweepQrBroadcasts({ rconManager });
    } catch (error) {
      log.warn(`QR broadcast sweep failed: ${error.message}`);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  log.info(`QR broadcast loop every ${Math.round(intervalMs / 1000)}s.`);
  return () => clearInterval(timer);
}
