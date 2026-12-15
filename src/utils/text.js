/** Text helpers shared by game-chat templates and QR promos. */

const EMOJI_PATTERN =
  /(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?)*)/gu;

/**
 * Removes Unicode pictographs, variation selectors and joined emoji. Rust
 * Console draws missing-glyph boxes for them in SERVER BROADCAST messages.
 */
export function stripUnicodeEmoji(value) {
  return String(value ?? '')
    .replace(EMOJI_PATTERN, '')
    .replace(/[\uFE0E\uFE0F\u200D\u20E3]/g, '')
    .replace(/[ \t]{2,}/g, ' ');
}

/** Removes simple Discord formatting markers for plain game-chat text. */
export function stripDiscordMarkdown(value) {
  return String(value ?? '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^#{1,3}\s+/gm, '');
}

/** Clean text for SERVER BROADCAST: no Unicode emoji and no Discord markdown. */
export function sanitizeInGameText(value) {
  return stripDiscordMarkdown(stripUnicodeEmoji(value));
}

/** True when the text still has a Unicode emoji or pictograph. */
export function hasUnicodeEmoji(value) {
  return stripUnicodeEmoji(value) !== String(value ?? '');
}
