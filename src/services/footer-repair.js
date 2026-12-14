import { getBrandName, getCopyright } from '../config/branding.js';
import { decodeFooterNote, encodeFooterNote } from '../ui/embed-markers.js';

/**
 * Old posts carry a visible footer note, such as a panel marker. This service
 * reads that note and moves it into the hidden part of the footer, so old posts
 * match the new style and the bot can still find them.
 */

const HIDDEN_RUN = /\u2063[\u200b\u200c]+\u2063/g;

/** The footer text a person can see, without the hidden note. */
export function visibleFooter(text) {
  return String(text ?? '')
    .replace(HIDDEN_RUN, '')
    .trim();
}

function trimNote(value) {
  return String(value ?? '')
    .replace(/^[\s·|]+/, '')
    .replace(/[\s·|]+$/, '')
    .trim();
}

/**
 * New footer text for a post from an older version, or null when the footer
 * already shows only the copyright. A footer without `©` is owner text, such
 * as the rules footer, and is left alone.
 */
export function repairFooterText(text, { copyright = getCopyright() } = {}) {
  const raw = String(text ?? '');
  if (!raw) return null;

  const hidden = decodeFooterNote(raw);
  const visible = visibleFooter(raw);
  // Only a footer that holds the bot brand plus a copyright line is repaired.
  // Rules text such as "© 2026 KOBA GAMES" belongs to the owner and is skipped.
  if (!visible.includes('©') || !visible.includes(getBrandName())) return null;
  if (visible === copyright) return null;

  // A store card needs only its kit id back, not the whole old note.
  const storeId = visible.match(/vip store · ([A-Za-z0-9_-]+)/)?.[1] ?? null;
  const note = hidden || storeId || trimNote(visible.replace(copyright, ''));
  return note ? `${copyright}${encodeFooterNote(note)}` : copyright;
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * Finds the bot's own posts in every text channel of a guild and, when `apply`
 * is true, moves a visible footer note into the hidden part. Read-only when
 * `apply` is false.
 */
export async function repairGuildFooters({ guild, channel = null, apply = false, limit = 50, maxEdits = 150, delayMs = 300 } = {}) {
  const botId = guild?.members?.me?.id ?? guild?.client?.user?.id ?? null;
  const result = { scanned: 0, found: 0, edited: 0, failed: 0, samples: [] };
  // Without a known bot id, every post looks owned. Stay read-only instead.
  if (!botId) return result;

  const channels = channel ? [channel] : [...(guild?.channels?.cache?.values?.() ?? [])];
  for (const target of channels) {
    if (!target?.isTextBased?.() || typeof target.messages?.fetch !== 'function') continue;
    if (target.isThread?.()) continue;

    const messages = await target.messages.fetch({ limit }).catch(() => null);
    for (const message of messages?.values?.() ?? []) {
      if (!message.author?.id || message.author.id !== botId) continue;
      const embed = message.embeds?.[0];
      if (!embed?.footer?.text) continue;
      result.scanned += 1;

      const next = repairFooterText(embed.footer.text);
      if (!next) continue;
      result.found += 1;
      if (result.samples.length < 10) {
        result.samples.push(`#${target.name ?? target.id}: ${visibleFooter(embed.footer.text).slice(0, 90)}`);
      }
      if (!apply || result.edited >= maxEdits) continue;

      try {
        const json = typeof embed.toJSON === 'function' ? embed.toJSON() : { ...embed };
        await message.edit({ embeds: [{ ...json, footer: { ...(json.footer ?? {}), text: next } }] });
        result.edited += 1;
        if (delayMs > 0) await sleep(delayMs);
      } catch {
        result.failed += 1;
      }
    }
  }

  return result;
}
