import { randomBytes } from 'node:crypto';
import { ValidationError } from '../core/errors.js';

/**
 * Steam linking without a Steam API key.
 *
 * The player puts a short code in the public "Summary" box of the Steam
 * profile, then presses Verify. The bot reads the public XML profile and
 * checks the code. The SteamID64 and persona name are saved in player_links,
 * so the Steam role, /unlink and the profile panel work like the console links.
 */

const CHALLENGE_TTL_MS = 30 * 60_000;
const MAX_CHALLENGES = 500;
const challenges = new Map();

function pruneChallenges(now = Date.now()) {
  for (const [token, challenge] of challenges) {
    if (challenge.expiresAt <= now) challenges.delete(token);
  }
  while (challenges.size >= MAX_CHALLENGES) {
    const oldest = challenges.keys().next().value;
    if (oldest === undefined) break;
    challenges.delete(oldest);
  }
}

/** Accepts a SteamID64, a profile URL, a custom URL or a vanity name. */
export function steamProfileUrl(input) {
  const value = String(input ?? '').trim();
  if (!value) return null;

  const profileMatch = value.match(/steamcommunity\.com\/profiles\/(\d{17})/i);
  if (profileMatch) return `https://steamcommunity.com/profiles/${profileMatch[1]}/?xml=1`;

  const vanityMatch = value.match(/steamcommunity\.com\/id\/([A-Za-z0-9_-]{2,64})/i);
  if (vanityMatch) return `https://steamcommunity.com/id/${vanityMatch[1]}/?xml=1`;

  if (/^\d{17}$/.test(value)) return `https://steamcommunity.com/profiles/${value}/?xml=1`;
  if (/^[A-Za-z0-9_-]{2,64}$/.test(value)) return `https://steamcommunity.com/id/${value}/?xml=1`;
  return null;
}

function tag(xml, name) {
  const match = xml.match(new RegExp(`<${name}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${name}>`, 'i'));
  return match ? match[1].trim() : '';
}

/** Reads the fields the bot needs from the public XML profile. */
export function parseSteamProfile(xml) {
  const steamId = tag(xml, 'steamID64');
  if (!/^\d{17}$/.test(steamId)) return null;
  return {
    steamId,
    persona: tag(xml, 'steamID').slice(0, 32) || `Steam ${steamId.slice(-6)}`,
    summary: tag(xml, 'summary'),
    privacy: tag(xml, 'privacyState').toLowerCase(),
  };
}

export async function fetchSteamProfile(input) {
  const url = steamProfileUrl(input);
  if (!url) {
    throw new ValidationError('Use a SteamID64, a steamcommunity.com profile link, or your custom Steam name.');
  }

  let response;
  try {
    response = await fetch(url, {
      headers: { 'User-Agent': 'AstroBot/1.0 (+https://astrobot.gg)', Accept: 'text/xml, application/xml' },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new ValidationError('Steam did not answer. Try again in a moment.');
  }
  if (!response.ok) throw new ValidationError('I could not open that Steam profile. Check the link and try again.');

  const profile = parseSteamProfile(await response.text());
  if (!profile) throw new ValidationError('That page is not a Steam profile.');
  if (profile.privacy && profile.privacy !== 'public') {
    throw new ValidationError('Set your Steam profile to **Public**, then try again.');
  }
  return { ...profile, url };
}

function newToken() {
  return randomBytes(8).toString('hex');
}

function newCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  const bytes = randomBytes(5);
  for (const byte of bytes) code += alphabet[byte % alphabet.length];
  return `ASTRO-${code}`;
}

/** Stores a pending Steam check for 30 minutes. */
export function beginSteamChallenge({ guildId, userId, steamId, persona, profileUrl }) {
  pruneChallenges();
  const token = newToken();
  const code = newCode();
  challenges.set(token, {
    token,
    code,
    guildId: String(guildId),
    userId: String(userId),
    steamId: String(steamId),
    persona: String(persona).slice(0, 32),
    profileUrl,
    expiresAt: Date.now() + CHALLENGE_TTL_MS,
  });
  return { token, code, expiresAt: Date.now() + CHALLENGE_TTL_MS };
}

/** Returns a live challenge for this player, or null. Does not consume it. */
export function getSteamChallenge(token, { guildId, userId } = {}) {
  const challenge = challenges.get(String(token));
  if (!challenge) return null;
  if (challenge.expiresAt <= Date.now()) {
    challenges.delete(String(token));
    return null;
  }
  if (String(challenge.guildId) !== String(guildId) || String(challenge.userId) !== String(userId)) return null;
  return challenge;
}

export function clearSteamChallenge(token) {
  challenges.delete(String(token));
}

export const STEAM_CHALLENGE_TTL_MS = CHALLENGE_TTL_MS;
