/**
 * Provider adapters for KOBA Game Intelligence.
 *
 * RCON is the verified source. GPORTAL and Nitrado expose console output; the
 * adapters normalize their lines through the same parser and preserve the
 * provider name. No provider API is called here, and supplied log patterns are
 * marked `pattern-unverified` until real captures confirm them.
 */

import { parseLine } from '../rcon/parser.js';
import { classifyEvent } from './classifier.js';
import { parseProvidedPatternLine } from './patterns.js';
import { insertGameEvent } from '../../db/repositories/game-intelligence.js';
import { publishGameEvent } from './index.js';

export const INTELLIGENCE_PROVIDERS = Object.freeze([
  {
    id: 'rcon',
    label: 'WebRCON',
    platform: 'rust_console',
    status: 'verified',
    note: 'Live console lines from the Rust Console server.',
  },
  {
    id: 'gportal',
    label: 'GPORTAL',
    platform: 'rust_console',
    status: 'unverified',
    note: 'Console adapter ready. No live GPORTAL credentials or captured output are connected in this install.',
  },
  {
    id: 'nitrado',
    label: 'Nitrado',
    platform: 'rust_console',
    status: 'unverified',
    note: 'Console adapter ready. No live Nitrado credentials or captured output are connected in this install.',
  },
]);

export function providerInfo(providerId) {
  return INTELLIGENCE_PROVIDERS.find((provider) => provider.id === providerId) ?? null;
}

/** Normalizes one GPORTAL/Nitrado console line. Keeps provider and raw text. */
export function ingestProviderLine(providerId, line, context = {}) {
  const provider = providerInfo(providerId);
  if (!provider) return null;
  const text = String(line ?? '').replace(/\u0000/g, '').trim();
  if (!text) return null;
  const now = context.now ?? Date.now();
  const base = { guildId: context.guildId ?? null, serverId: context.serverId ?? null, now, at: now };
  const parsed = parseProvidedPatternLine(text, base) ?? parseLine(text, base);
  if (!parsed) return null;
  const event = classifyEvent(parsed, {
    ...base,
    source: provider.id,
    platform: provider.platform,
    verified: provider.status === 'verified' && context.verified === true,
  });
  let stored = false;
  try {
    stored = insertGameEvent(event);
  } catch {
    stored = false;
  }
  if (stored) publishGameEvent(event);
  return { event, stored, duplicate: !stored, provider: provider.id, provider_status: provider.status };
}
