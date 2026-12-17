/**
 * Shared chat phrase normalization and exact matching.
 *
 * Rust Console Quick Chat lines can arrive as `[QC] Good Job` or as a locale
 * token such as `d11_quick_chat_i_need_phrase_format wood`. Matching is exact
 * so ordinary chat such as "Nice shot" never fires a trigger.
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
  return normalizeChatText(quickChatPhrase(value)).replace(/\bstones\b/g, 'stone');
}

/** Page labels Rust Console adds after " - " on a Quick Chat line. */
const QUICK_CHAT_MENU_LABELS = new Set([
  'i need',
  'i have',
  'activities',
  'combat',
  'building',
  'questions',
  'responses',
  'orders',
  'emotes',
  'emote',
]);

/**
 * Drops the trailing " - <menu label>" that Rust Console adds to Quick Chat
 * lines. Ordinary chat that contains " - " stays intact.
 */
export function stripQuickChatMenuLabel(value) {
  const text = String(value ?? '').trim();
  const index = text.lastIndexOf(' - ');
  if (index <= 0) return text;
  const prefix = text.slice(0, index).trim();
  const suffix = text.slice(index + 3).trim();
  const tokenLine = /^d11_quick_chat_/i.test(text) || /^\[qc\]\s*d11_quick_chat_/i.test(text);
  if (tokenLine) return prefix;
  const suffixKey = normalizeChatText(suffix);
  if (!suffixKey) return text;
  if (suffixKey === normalizeChatText(prefix)) return prefix;
  if (QUICK_CHAT_MENU_LABELS.has(suffixKey)) return prefix;
  return text;
}

/** Item tokens from the Rust Console Quick Chat wheel. */
export const QUICK_CHAT_ITEMS = new Map([
  ['scrap', 'scrap'],
  ['d11_scrap', 'scrap'],
  ['stones', 'stones'],
  ['stone', 'stone'],
  ['d11_stone', 'stone'],
  ['d11_stones', 'stones'],
  ['wood', 'wood'],
  ['d11_wood', 'wood'],
  ['water', 'water'],
  ['d11_water', 'water'],
  ['food', 'food'],
  ['d11_food', 'food'],
  ['lowgradefuel', 'low grade fuel'],
  ['low_grade_fuel', 'low grade fuel'],
  ['d11_low_grade_fuel', 'low grade fuel'],
  ['metal.refined', 'metal fragments'],
  ['metal_fragments', 'metal fragments'],
  ['d11_metal_fragments', 'metal fragments'],
  ['high_quality_metal', 'high quality metal'],
  ['d11_high_quality_metal', 'high quality metal'],
  ['hatchet', 'hatchet'],
  ['d11_hatchet', 'hatchet'],
  ['pickaxe', 'pickaxe'],
  ['d11_pickaxe', 'pickaxe'],
  ['bow.hunting', 'hunting bow'],
  ['hunting_bow', 'hunting bow'],
  ['d11_hunting_bow', 'hunting bow'],
  ['metal', 'metal'],
  ['d11_metal', 'metal'],
  ['medicine', 'medicine'],
  ['d11_medicine', 'medicine'],
]);

/**
 * Turns a Rust Console quick-chat locale token into the English phrase on the
 * wheel. Plain chat lines pass through unchanged, except for the menu label.
 */
export function quickChatPhrase(value) {
  const raw = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200d\ufeff]/g, '')
    .replace(/^\s*\[qc\]\s*/i, '')
    .trim();
  if (!raw) return '';

  const tokenLine = stripQuickChatMenuLabel(raw);
  if (!/^d11_quick_chat_/i.test(tokenLine)) return tokenLine;

  const item = tokenLine.match(/^d11_quick_chat_(i_need|i_have)_phrase_format\s+(.+)$/i);
  if (item) {
    const key = item[2].trim().toLowerCase();
    const label = QUICK_CHAT_ITEMS.get(key) ?? key.replace(/[._]+/g, ' ');
    return `${item[1].toLowerCase() === 'i_need' ? 'I need' : 'I have'} ${label}`;
  }
  const activity = tokenLine.match(/^d11_quick_chat_activities_phrase_format\s+(.+)$/i);
  if (activity) {
    const key = activity[1].trim().toLowerCase();
    const label = QUICK_CHAT_ITEMS.get(key) ?? key.replace(/[._]+/g, ' ');
    return `I'm going for ${label}`;
  }
  const generic = tokenLine.match(/^d11_quick_chat_(.+?)_phrase_format$/i);
  if (generic) return generic[1].replace(/^emote_/i, '').replaceAll('_', ' ');
  return tokenLine;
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
