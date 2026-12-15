/**
 * Shared chat phrase normalization and exact matching.
 *
 * Rust Console Quick Chat lines can arrive as `[QC] Good Job`. Matching is
 * exact so ordinary chat such as "Nice shot" never fires a trigger.
 */
export function normalizeChatText(value) {
  return String(value ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .toLowerCase()
    .replace(/[^a-z0-9']+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normalize a chat line or trigger phrase, dropping an optional `[QC]` tag. */
export function chatTriggerKey(value) {
  return normalizeChatText(String(value ?? '').replace(/^\s*\[qc\]\s*/i, ''));
}

/** True when the whole message equals one phrase after normalization. */
export function matchesChatPhrase(message, phrase) {
  const key = chatTriggerKey(message);
  return Boolean(key) && key === chatTriggerKey(phrase);
}

/** True when the whole message equals any phrase in the list. */
export function matchesAnyChatPhrase(message, phrases = []) {
  const key = chatTriggerKey(message);
  if (!key) return false;
  return (phrases ?? []).some((phrase) => chatTriggerKey(phrase) === key);
}
