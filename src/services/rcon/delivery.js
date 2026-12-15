import { createLogger } from '../../core/logger.js';

const log = createLogger('rcon:delivery');

/** How long to wait for the console to answer a delivery command. */
export const DELIVERY_TIMEOUT_MS = 4000;

/**
 * Pinned console replies. Every pattern is anchored, so a player name inside a
 * reply can never change the outcome.
 *
 * Add a line here only after capturing it from your own server:
 *   npm run rcon:listen -- --send 'inventory.giveto "<player>" "rifle.ak" 1'
 * Text that matches neither list is `unconfirmed`, never an assumed success.
 *
 * Captured from a Rust Console server: a give to an offline name answers
 * `Couldn't find player!`, and a missing kit answers
 * `[KITMANAGER] The Kit with the name [x] does not exist!`.
 */
export const DELIVERY_REPLIES = Object.freeze({
  failed: Object.freeze([
    /^error\b/i,
    /^unknown command\b/i,
    /^(?:item|kit|player|entity|shortname|command)\s+not found\b/i,
    /^could not (?:find|give|spawn|give item)\b/i,
    /^couldn't find player\b/i,
    /^\[kitmanager\].*does not exist\b/i,
    /^invalid (?:arguments?|command|item|shortname|syntax)\b/i,
    /^no such\b/i,
    /^no player\b/i,
    /^permission denied\b/i,
    /^usage:/i,
  ]),
  confirmed: Object.freeze([
    /^command executed\.?$/i,
    /^(?:given|added|granted|gifted)\s+\d+/i,
    /^\d+\s*x?\s+\S+\s+(?:given|added|to\s)/i,
    /^success\b/i,
    // Captured live from Rust Console: kit givetoplayer.
    /^\[servervar\]\s+server\s+giving\s+.+\s+kit\s+.+$/i,
  ]),
});

/** Classifies one console reply: confirmed, failed or unconfirmed. */
export function classifyDeliveryReply(reply) {
  const text = String(reply ?? '').trim();
  if (!text) return 'unconfirmed';
  if (DELIVERY_REPLIES.failed.some((pattern) => pattern.test(text))) return 'failed';
  if (DELIVERY_REPLIES.confirmed.some((pattern) => pattern.test(text))) return 'confirmed';
  return 'unconfirmed';
}

/**
 * Sends a delivery command and reads the console answer.
 *
 * - confirmed: the console answered with a pinned success reply.
 * - failed: the console answered with a pinned error, so the caller must refund.
 * - unconfirmed: no reply arrived, or the text is in neither list. Some builds
 *   do not answer every command, so this is not treated as a failure; it is
 *   logged so an operator can follow up.
 *
 * A dropped connection is re-thrown, because nothing was delivered and the
 * caller's refund path must run.
 */
export async function sendDelivery(connection, command, { label = 'delivery', timeoutMs = DELIVERY_TIMEOUT_MS } = {}) {
  if (typeof connection?.request !== 'function') {
    await connection.send(command);
    log.warn(`${label}: command sent without a reply check (RCON client has no request()).`);
    return { status: 'unconfirmed', reply: '' };
  }

  if (connection.connected === false) {
    throw new Error(`RCON ${connection.label ?? 'server'} is not connected.`);
  }

  try {
    const reply = await connection.request(command, timeoutMs);
    const status = classifyDeliveryReply(reply);
    if (status === 'failed') log.warn(`${label}: console refused "${command}" — ${reply}`);
    else if (status === 'confirmed') log.info(`${label}: console confirmed "${command}" — ${reply}`);
    else log.warn(`${label}: reply not pinned, treated as unconfirmed — ${reply || 'empty reply'}`);
    return { status, reply: String(reply ?? '') };
  } catch (error) {
    // A dead socket must reach the refund path: nothing was delivered.
    if (/not connected|not open|closed|readyState|socket|econn|ehostunreach|etimedout|enotfound/i.test(String(error?.message ?? ''))) {
      throw error;
    }
    log.warn(`${label}: no console reply to "${command}" (${error.message}).`);
    return { status: 'unconfirmed', reply: '' };
  }
}
