import { Routes } from 'discord.js';
import { deleteChallenge, listChallenges, startChallenge } from '../db/repositories/link-challenges.js';
import { upsertLink } from '../db/repositories/links.js';
import { applyLinkRolesFromClient } from './platform-role-service.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('link');

/**
 * Quick-chat phrases a player can send from the in-game wheel. The list is
 * multi-word on purpose: a short "Yes" can arrive by accident.
 */
// Only lines from the "I need..." page of the Console quick-chat wheel. That
// page is the same for every player, so the phrase is always findable.
export const LINK_PHRASES = [
  'I need Scrap',
  'I need Metal Fragments',
  'I need Food',
  'I need Wood',
  'I need Stones',
  'I need Water',
];

export const CHALLENGE_TTL_MS = 5 * 60_000;

/** Lowercase, collapse spaces, drop punctuation and zero-width characters. */
export function normalizeChat(value) {
  return String(value ?? '')
    .replaceAll('\u200b', '')
    .replaceAll('\u00a0', ' ')
    .toLowerCase()
    .replace(/[.!?,;:"'`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Rust Console sends quick chat as a locale token, not English text:
 * `d11_quick_chat_i_need_phrase_format scrap`. This maps the item tokens we
 * have seen in the live feed to the English line on the wheel. Both the plain
 * token and the item shortname are accepted (food / d11_Food, metal.refined /
 * d11_metal_fragments).
 */
const QUICK_CHAT_ITEMS = new Map([
  ['scrap', 'scrap'],
  ['stones', 'stones'],
  ['wood', 'wood'],
  ['water', 'water'],
  ['food', 'food'],
  ['d11_food', 'food'],
  ['lowgradefuel', 'low grade fuel'],
  ['metal.refined', 'metal fragments'],
  ['metal_fragments', 'metal fragments'],
  ['d11_metal_fragments', 'metal fragments'],
  ['hatchet', 'hatchet'],
  ['pickaxe', 'pickaxe'],
  ['bow.hunting', 'hunting bow'],
]);

export function canonicalChatText(value) {
  const raw = String(value ?? '').replace(/\u0000/g, '').trim();
  const token = raw.match(/^d11_quick_chat_(i_need|i_have)_phrase_format\s+(.+)$/i);
  if (!token) return normalizeChat(raw);
  const item = QUICK_CHAT_ITEMS.get(token[2].trim().toLowerCase()) ?? token[2].trim();
  return normalizeChat(`${token[1].toLowerCase() === 'i_need' ? 'I need' : 'I have'} ${item}`);
}

export function pickPhrase(random = Math.random) {
  return LINK_PHRASES[Math.floor(random() * LINK_PHRASES.length)];
}

/** Creates the request and returns the phrase the player must send in game. */
export function beginLinkChallenge({ guildId, userId, platform, gamertag, interaction = null }) {
  const phrase = pickPhrase();
  startChallenge({
    guildId,
    userId,
    platform,
    gamertag,
    phrase,
    applicationId: interaction?.applicationId ?? null,
    interactionToken: interaction?.token ?? null,
    channelId: interaction?.channelId ?? null,
    ttlMs: CHALLENGE_TTL_MS,
  });
  return { phrase, expiresAt: Date.now() + CHALLENGE_TTL_MS };
}

/** Tells the player the result through the deferred `/link` reply, or a DM. */
async function notify(client, challenge, content) {
  const { application_id: applicationId, interaction_token: token, user_id: userId } = challenge;

  if (client && applicationId && token) {
    try {
      // A followup to the deferred ephemeral reply. Only that player can see it.
      await client.rest.post(Routes.webhook(applicationId, token), { body: { content, flags: 64 } });
      return true;
    } catch (error) {
      log.warn(`link followup failed: ${error.message}`);
    }
  }

  if (client?.users?.fetch && userId) {
    const user = await client.users.fetch(userId).catch(() => null);
    await user?.send?.({ content }).catch(() => null);
  }
  return false;
}

/**
 * Completes a link when the server reports the phrase from the right gamertag.
 * Returns true when a challenge was completed.
 */
export async function completeLinkFromChat({ guildId, gamertag, message, client = null, connection = null }) {
  const name = normalizeChat(gamertag);
  const text = canonicalChatText(message);
  if (!name || !text) return false;

  const challenge = listChallenges(guildId).find(
    (row) => normalizeChat(row.gamertag) === name && normalizeChat(row.phrase) === text,
  );
  if (!challenge) return false;

  try {
    upsertLink({
      guildId,
      userId: challenge.user_id,
      platform: challenge.platform,
      gamertag: challenge.gamertag,
    });
  } catch (error) {
    log.warn(`chat link failed for ${challenge.gamertag}: ${error.message}`);
    deleteChallenge(guildId, challenge.user_id);
    await notify(client, challenge, `That gamertag could not be linked: ${error.message}`);
    return false;
  }

  deleteChallenge(guildId, challenge.user_id);
  log.info(`Chat link complete: ${challenge.gamertag} -> ${challenge.user_id} in ${guildId}.`);

  // Linked + the console role. A missing role or a low bot role must not
  // undo a link that already worked.
  const rolesApplied = await applyLinkRolesFromClient({
    client,
    guildId,
    userId: challenge.user_id,
    platform: challenge.platform,
    linked: true,
  });
  const roleFixLine = rolesApplied
    ? ''
    : '\nStaff can run `/link-roles` to fix the bot role permissions for the Linked and platform roles.';

  // In-game confirmation, so the player sees the link worked without Discord.
  if (connection?.connected) {
    const safeName = String(challenge.gamertag).replace(/"/g, '');
    connection
      .request(`say ${safeName} linked to Discord.`, 5000)
      .catch((error) => log.warn(`link say failed: ${error.message}`));
  }
  await notify(
    client,
    challenge,
    `Account linked: **${challenge.gamertag}** (${challenge.platform}). Playtime coins, killfeed credit and shop delivery now work on every AstroBot server.${roleFixLine}`,
  );
  return true;
}
