import { DEFAULT_GUILD_SETTINGS } from '../config/defaults.js';
import { createLogger } from '../core/logger.js';
import { getGuildSettings } from '../db/repositories/guilds.js';

const log = createLogger('note-chat');

const LEET = Object.freeze({
  0: 'o',
  1: 'i',
  3: 'e',
  4: 'a',
  5: 's',
  7: 't',
  8: 'b',
  9: 'g',
  '@': 'a',
  $: 's',
});

/** Lower-case words used only for the profanity check, never shown in game. */
function filterTokens(value) {
  return (String(value ?? '').match(/[a-z0-9@$]+/gi) ?? [])
    .map((token) =>
      token
        .toLowerCase()
        .replace(/[0-9@$]/g, (char) => LEET[char] ?? char)
        .replace(/[^a-z]/g, ''),
    )
    .filter(Boolean);
}

function blockedPhrases(value) {
  const entries = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[,\n]+/)
      : [];
  const phrases = entries
    .map((entry) => filterTokens(entry))
    .filter((tokens) => tokens.length > 0 && tokens.length <= 4);
  if (phrases.length > 0) return phrases;
  return DEFAULT_GUILD_SETTINGS.noteChat.blockedWords
    .map((entry) => filterTokens(entry))
    .filter((tokens) => tokens.length > 0);
}

/**
 * Checks a note for blocked words. Matching is case-insensitive and treats
 * simple leet substitutions (`sh1t`) as the same word. It returns the clean
 * note unchanged; the caller blocks the whole note from global.say when a
 * match is found, while the Discord note feed still keeps the raw note.
 */
export function filterNoteMessage(message, { blockedWords, profanityFilter = true } = {}) {
  const text = String(message ?? '').trim();
  const matches = [];
  if (!text || profanityFilter === false) return { clean: text, blocked: false, matches };

  const tokens = filterTokens(text);
  for (const phrase of blockedPhrases(blockedWords)) {
    if (phrase.length > tokens.length) continue;
    for (let index = 0; index <= tokens.length - phrase.length; index += 1) {
      if (phrase.every((word, offset) => tokens[index + offset] === word)) {
        matches.push(phrase.join(' '));
        break;
      }
    }
  }
  return { clean: text, blocked: matches.length > 0, matches: [...new Set(matches)] };
}

/** A gamertag safe for one `global.say` line. */
export function sanitizeNotePlayerName(name) {
  const clean = String(name ?? '')
    .replace(/[\u0000-\u001f\u007f<>"`\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 32);
  return clean || 'Player';
}

/** A note safe for one `global.say` line, with no command or quote injection. */
export function sanitizeNoteText(message, maxLength = 180) {
  const limit = Math.max(20, Math.min(240, Math.trunc(Number(maxLength) || 180)));
  const clean = String(message ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/[<>"]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= limit) return clean;
  return `${clean.slice(0, Math.max(1, limit - 3)).trimEnd()}...`;
}

/**
 * One WebRCON `global.say` command for a note. Rust Console shows this in the
 * top-right server broadcast HUD for every player online.
 */
export function buildNoteChatCommand({ playerName, message, layout = null, maxLength = 180 } = {}) {
  const player = sanitizeNotePlayerName(playerName);
  const text = sanitizeNoteText(message, maxLength);
  if (!text) return null;
  let template = String(layout ?? '').trim() || DEFAULT_GUILD_SETTINGS.noteChat.layout;
  if (!/\{message\}/i.test(template)) template = `${template} {message}`;
  if (!/\{player\}/i.test(template)) template = `{player}: ${template}`;
  const line = template
    .replace(/\{player\}/gi, player)
    .replace(/\{message\}/gi, text)
    .replaceAll('"', "'")
    .replace(/\s+/g, ' ')
    .trim();
  return line ? `global.say ${line}` : null;
}

const noteCooldowns = new Map();

/** Clears the same-player cooldown timers. Used by tests. */
export function clearNoteChatCooldowns() {
  noteCooldowns.clear();
}

function pruneCooldowns(now, keepMs = 3_600_000) {
  if (noteCooldowns.size < 1000) return;
  for (const [key, at] of noteCooldowns) {
    if (now - Number(at) > keepMs) noteCooldowns.delete(key);
  }
}

/**
 * Relays one player note to the Rust server through `global.say`.
 *
 * It is opt-in (`noteChat.globalChat`), checks the same-player cooldown and
 * blocks notes with profanity. The Discord note feed is handled separately, so
 * staff still see every note even when the relay is off or blocked.
 */
export async function relayNoteToGameChat({
  guildId,
  playerName,
  message,
  connection = null,
  settings = null,
  now = () => Date.now(),
} = {}) {
  if (!guildId) return { relayed: false, reason: 'no-guild' };
  const currentSettings = settings ?? getGuildSettings(guildId);
  const config = currentSettings?.noteChat ?? DEFAULT_GUILD_SETTINGS.noteChat;
  if (config.globalChat !== true) return { relayed: false, reason: 'disabled' };

  const player = sanitizeNotePlayerName(playerName);
  const original = String(message ?? '').trim();
  if (!original) return { relayed: false, reason: 'empty' };

  const filter = filterNoteMessage(original, {
    blockedWords: config.blockedWords,
    profanityFilter: config.profanityFilter !== false,
  });
  if (filter.blocked) {
    return { relayed: false, reason: 'profanity', matches: filter.matches, player };
  }

  if (!connection?.connected || typeof connection.request !== 'function') {
    return { relayed: false, reason: 'offline', player };
  }

  const maxLength = Math.max(20, Math.min(240, Math.trunc(Number(config.maxLength) || 180)));
  const command = buildNoteChatCommand({ playerName: player, message: original, layout: config.layout, maxLength });
  if (!command) return { relayed: false, reason: 'empty', player };

  const rawCooldown = Number(config.cooldownSeconds);
  const cooldownSeconds = Number.isFinite(rawCooldown)
    ? Math.max(0, Math.min(3600, Math.trunc(rawCooldown)))
    : DEFAULT_GUILD_SETTINGS.noteChat.cooldownSeconds;
  const at = typeof now === 'function' ? Number(now()) : Number(now);
  const key = `${guildId}:${player.toLowerCase()}`;
  const last = noteCooldowns.get(key);
  if (cooldownSeconds > 0 && last != null && at - Number(last) < cooldownSeconds * 1000) {
    return {
      relayed: false,
      reason: 'cooldown',
      remainingMs: cooldownSeconds * 1000 - (at - Number(last)),
      player,
    };
  }

  try {
    await connection.request(command, 5000);
  } catch (error) {
    log.warn(`Note global chat failed for ${player} in ${guildId}: ${error.message}`);
    return { relayed: false, reason: 'send-failed', error: error.message, player, command };
  }

  noteCooldowns.set(key, at);
  pruneCooldowns(at);
  return { relayed: true, command, player, clean: filter.clean, maxLength };
}
