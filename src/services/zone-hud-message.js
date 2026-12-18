import { ValidationError } from '../core/errors.js';
import { resolveColor } from '../config/colour-words.js';

/** Rust Console cuts a zone enter message at 100 characters, tags included. */
export const ZONE_HUD_MESSAGE_MAX = 100;

function tagHex(value, fallback = '#ffffff') {
  try {
    return `#${resolveColor(String(value ?? '')).hex.slice(1).toLowerCase()}`;
  } catch {
    return fallback;
  }
}

function styledPart(text, color, bold) {
  const safe = String(text ?? '');
  if (!safe.trim()) return '';
  const inner = bold ? `<b>${safe}</b>` : safe;
  return `<color=${tagHex(color)}>${inner}</color>`;
}

/**
 * Builds the native Custom Zone enter message from the saved HUD design.
 * Only the verified Rust Console rich-text tags are emitted:
 * <b>, <color=#rrggbb> and <mark=#rrggbb>.
 */
export function buildZoneHudMessage(template) {
  if (!template) return '';
  const parts = [];
  if (template.header_enabled && String(template.header_text ?? '').trim()) {
    const header = styledPart(template.header_text, template.header_text_color, template.header_bold);
    parts.push(
      template.header_bg_enabled
        ? `<mark=${tagHex(template.header_bg_color, '#22c55e')}>${header}</mark>`
        : header,
    );
  }
  if (template.badge_enabled && String(template.badge_text ?? '').trim()) {
    const badgeText = ` ${String(template.badge_text).trim()} `;
    const badge = styledPart(badgeText, template.badge_text_color, template.badge_bold);
    parts.push(`<mark=${tagHex(template.badge_bg_color, '#22c55e')}>${badge}</mark>`);
  }
  if (String(template.description ?? '').trim()) {
    parts.push(styledPart(template.description, template.description_text_color, template.description_bold));
  }
  for (const section of Array.isArray(template.sections) ? template.sections : []) {
    const text = String(section?.text ?? '').trim();
    if (!text) continue;
    const label = String(section?.label ?? '').replace(/:+$/, '').trim();
    const body = styledPart(text, template.description_text_color, template.description_bold);
    if (label) {
      const labelMarkup = `<color=${tagHex(template.label_color, '#facc15')}><b>${label}:</b></color>`;
      parts.push(`${labelMarkup} ${body}`);
    } else {
      parts.push(body);
    }
  }
  const separator = template.accent_enabled
    ? ` <color=${tagHex(template.accent_color, '#3b82f6')}>|</color> `
    : ' ';
  return parts.filter(Boolean).join(separator).trim();
}

/**
 * Checks the length, characters and tag nesting of one native zone message.
 * Throws a ValidationError with the exact reason when the message is not safe.
 */
export function validateZoneHudMessage(message) {
  const text = String(message ?? '').trim();
  if (!text) throw new ValidationError('The HUD message is empty. Add a header, badge or description.');
  if (text.length > ZONE_HUD_MESSAGE_MAX) {
    throw new ValidationError(
      `This HUD message needs ${text.length} characters. Rust Console cuts zone enter messages at ${ZONE_HUD_MESSAGE_MAX} characters, including formatting tags. Shorten the HUD by ${text.length - ZONE_HUD_MESSAGE_MAX} characters.`,
    );
  }

  const stack = [];
  const checkPlain = (chunk, index) => {
    if (!chunk) return;
    const badChar = [...chunk].find((char) => !/[\x20-\x7E]/.test(char) || /["\\[\]<>]/.test(char));
    if (badChar) {
      throw new ValidationError(
        `The HUD message has an unsupported character "${badChar}" at position ${index + chunk.indexOf(badChar) + 1}. Use plain ASCII letters, numbers and basic punctuation, and close every < and > tag.`,
      );
    }
  };

  const tagPattern = /<[^>]*>/g;
  let last = 0;
  let match;
  while ((match = tagPattern.exec(text))) {
    checkPlain(text.slice(last, match.index), last);
    const tag = match[0];
    if (/^<b>$/i.test(tag)) {
      stack.push('b');
    } else if (/^<\/b>$/i.test(tag)) {
      if (stack.pop() !== 'b') throw new ValidationError('The HUD message has a </b> tag that does not match an open <b> tag.');
    } else if (/^<color=#[0-9a-f]{6}>$/i.test(tag)) {
      stack.push('color');
    } else if (/^<\/color>$/i.test(tag)) {
      if (stack.pop() !== 'color') throw new ValidationError('The HUD message has a </color> tag that does not match an open <color> tag.');
    } else if (/^<mark=#[0-9a-f]{6}>$/i.test(tag)) {
      stack.push('mark');
    } else if (/^<\/mark>$/i.test(tag)) {
      if (stack.pop() !== 'mark') throw new ValidationError('The HUD message has a </mark> tag that does not match an open <mark> tag.');
    } else {
      throw new ValidationError(
        `The HUD message has an unsupported tag ${tag}. Only <b>, <color=#RRGGBB> and <mark=#RRGGBB> are verified for Rust Console Custom Zones.`,
      );
    }
    last = match.index + tag.length;
  }
  checkPlain(text.slice(last), last);
  if (stack.length > 0) {
    throw new ValidationError(`The HUD message has an unclosed <${stack[stack.length - 1]}> tag. Close every formatting tag.`);
  }
  return { valid: true, length: text.length, max: ZONE_HUD_MESSAGE_MAX };
}

export function zoneHudMessageCheck(template) {
  let message = '';
  try {
    message = buildZoneHudMessage(template);
    validateZoneHudMessage(message);
    return { message, length: message.length, max: ZONE_HUD_MESSAGE_MAX, valid: true, error: null };
  } catch (error) {
    return {
      message,
      length: message.length,
      max: ZONE_HUD_MESSAGE_MAX,
      valid: false,
      error: error.message,
    };
  }
}

export function quoteZoneArg(value) {
  return String(value ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replaceAll('"', "'")
    .trim();
}

/** Native commands for one existing zone. Never creates or deletes a zone. */
export function buildZoneHudCommands(template, zoneName) {
  const zone = quoteZoneArg(zoneName);
  if (!zone) throw new ValidationError('Pick a Custom Zone first.');
  const message = buildZoneHudMessage(template);
  validateZoneHudMessage(message);
  const safeMessage = message.replaceAll('"', "'");
  const showChat = template.show_chat_message === false ? 0 : 1;
  const commands = [
    `zones.editcustomzone "${zone}" "showchatmessage" "${showChat}"`,
    `zones.editcustomzone "${zone}" "entermessage" "${safeMessage}"`,
  ];
  // The native zone message limit bounds the command; keep a hard guard too.
  const tooLong = commands.find((command) => command.length > 1000);
  if (tooLong) throw new ValidationError('The generated zone command is too long. Shorten the HUD text.');
  return { commands, message, showChatMessage: showChat === 1 };
}

/** Reads the fields `zones.customzoneinfo` prints for one zone. */
export function parseZoneHudInfo(reply) {
  const raw = String(reply ?? '');
  const showMatch = raw.match(/Show Chat Message\s*\[(True|False)\]/i);
  const enterMatch = raw.match(/Enter Message\s*\[([^\]]*)\]/i);
  if (!showMatch || !enterMatch) return { found: false, raw, showChatMessage: null, enterMessage: null };
  return {
    found: true,
    raw,
    showChatMessage: showMatch[1].toLowerCase() === 'true',
    enterMessage: enterMatch[1],
  };
}
