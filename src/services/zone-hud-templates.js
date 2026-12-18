import { ValidationError } from '../core/errors.js';
import { resolveColor } from '../config/colour-words.js';
import {
  countZoneHudAssignmentsForTemplate,
  deleteZoneHudTemplateRow,
  getZoneHudTemplate,
  getZoneHudTemplateRowByName,
  insertZoneHudTemplateRow,
  listZoneHudTemplates as readZoneHudTemplates,
  listZoneHudTemplatesMissingGeneratedMessage,
  updateZoneHudTemplateRow,
} from '../db/repositories/zone-huds.js';
import { buildZoneHudMessage } from './zone-hud-message.js';
import { logZoneHudEvent } from './zone-hud-scope.js';

export const ZONE_HUD_NAME_MAX = 60;
export const ZONE_HUD_SECTIONS_MAX = 4;
export const ZONE_HUD_FONT_MIN = 60;
export const ZONE_HUD_FONT_MAX = 200;
export const ZONE_HUD_FONT_DEFAULT = 100;
export const ZONE_HUD_TEXT_MAX = { header: 32, badge: 16, description: 80, sectionText: 80, sectionLabel: 16 };
/** Header attention and description size are preview-only; the console has no verified size tag. */
export const ZONE_HUD_NOTE_SIZE = 'Header and body font size change the dashboard preview only. Rust Console zone messages only use verified bold, colour and highlight tags.';
export const ZONE_HUD_NOTE_ALIGN = 'Header alignment is not supported by native Custom Zone messages.';

export const ZONE_HUD_PALETTE = Object.freeze([
  { name: 'White', hex: '#ffffff', emoji: '⬜' },
  { name: 'Black', hex: '#000000', emoji: '⬛' },
  { name: 'Green', hex: '#22c55e', emoji: '🟩' },
  { name: 'Yellow', hex: '#facc15', emoji: '🟨' },
  { name: 'Red', hex: '#ef4444', emoji: '🟥' },
  { name: 'Blue', hex: '#3b82f6', emoji: '🟦' },
  { name: 'Purple', hex: '#a855f7', emoji: '🟪' },
  { name: 'Cyan', hex: '#06b6d4', emoji: '🩵' },
  { name: 'Orange', hex: '#f97316', emoji: '🟧' },
  { name: 'Gray', hex: '#9ca3af', emoji: '⬜' },
  { name: 'Pink', hex: '#ec4899', emoji: '🩷' },
]);

/** Dashboard color-picker elements mapped to template fields. */
export const ZONE_HUD_COLOR_FIELDS = Object.freeze({
  header_text: { label: 'Header text', column: 'header_text_color' },
  header_background: { label: 'Header background', column: 'header_bg_color' },
  badge_text: { label: 'Badge text', column: 'badge_text_color' },
  badge_background: { label: 'Badge background', column: 'badge_bg_color' },
  description_text: { label: 'Description text', column: 'description_text_color' },
  section_label: { label: 'Section labels', column: 'label_color' },
  accent: { label: 'Accent separators', column: 'accent_color' },
});

export function zoneHudColorColumn(field) {
  return ZONE_HUD_COLOR_FIELDS[String(field ?? '')]?.column ?? null;
}

function repairTemplateMessage(template) {
  if (!template || template.generated_message) return template;
  const message = buildZoneHudMessage(template);
  if (!message) return template;
  try {
    updateZoneHudTemplateRow(
      template.guild_id,
      template.server_id ?? '',
      template.id,
      { generated_message: message },
      template.updated_at ?? Date.now(),
    );
  } catch {
    // A read must still work if an old row cannot be repaired right now.
  }
  return { ...template, generated_message: message };
}

export function readTemplate(guildId, id, serverId = '') {
  return repairTemplateMessage(getZoneHudTemplate(guildId, id, serverId));
}

function readTemplates(guildId, serverId = '') {
  return readZoneHudTemplates(guildId, serverId).map(repairTemplateMessage);
}

/** Fills stored native messages for templates created before migration 098. */
export function backfillZoneHudGeneratedMessages() {
  let filled = 0;
  for (const template of listZoneHudTemplatesMissingGeneratedMessage()) {
    const message = buildZoneHudMessage(template);
    if (!message) continue;
    updateZoneHudTemplateRow(
      template.guild_id,
      template.server_id ?? '',
      template.id,
      { generated_message: message },
      Date.now(),
    );
    filled += 1;
  }
  return filled;
}

function cleanHudName(value) {
  const name = String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name) throw new ValidationError('Give this HUD design a name.');
  if (name.length > ZONE_HUD_NAME_MAX) {
    throw new ValidationError(`The HUD name is ${name.length} characters. Keep it to ${ZONE_HUD_NAME_MAX} or fewer.`);
  }
  if (/[<>"\\[\]]/.test(name)) {
    throw new ValidationError('The HUD name cannot use < > " \\ [ or ].');
  }
  return name;
}

function cleanHudText(value, { max, label, required = false }) {
  const text = String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) {
    if (required) throw new ValidationError(`Give ${label}.`);
    return '';
  }
  if (!/^[\x20-\x7E]+$/.test(text)) {
    const bad = [...text].find((char) => !/[\x20-\x7E]/.test(char)) ?? '?';
    throw new ValidationError(`${label} has a character Rust Console does not support: "${bad}". Use plain letters, numbers and basic punctuation.`);
  }
  const forbidden = text.match(/[<>"\\[\]]/);
  if (forbidden) {
    throw new ValidationError(`${label} cannot use ${forbidden[0]} because it breaks the native zone command or tags.`);
  }
  if (text.length > max) {
    throw new ValidationError(`${label} is ${text.length} characters. Keep it to ${max} or fewer.`);
  }
  return text;
}

export function cleanHudColor(value, label = 'Colour') {
  try {
    const hex = resolveColor(String(value ?? '').trim()).hex;
    return `#${hex.slice(1).toLowerCase()}`;
  } catch {
    throw new ValidationError(`${label} is not a colour. Use a palette HEX such as #22c55e, a colour name, or #RRGGBB.`);
  }
}

function clampFontSize(value, fallback = ZONE_HUD_FONT_DEFAULT) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return fallback;
  return Math.min(ZONE_HUD_FONT_MAX, Math.max(ZONE_HUD_FONT_MIN, number));
}

function toBool(value, fallback = false) {
  if (value === undefined) return fallback;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const text = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(text)) return true;
  if (['0', 'false', 'no', 'off'].includes(text)) return false;
  return Boolean(value);
}

/** Parses section modal text: one section per line, optional `Label: text`. */
export function parseSectionsInput(value) {
  let parts;
  if (Array.isArray(value)) {
    parts = value;
  } else {
    parts = String(value ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const match = line.match(/^([^:]{1,24}):\s*(.+)$/);
        return match ? { label: match[1], text: match[2] } : { label: '', text: line };
      });
  }
  if (parts.length > ZONE_HUD_SECTIONS_MAX) {
    throw new ValidationError(`A HUD can hold ${ZONE_HUD_SECTIONS_MAX} body sections. This one has ${parts.length}.`);
  }
  const sections = [];
  for (let index = 0; index < parts.length; index += 1) {
    const entry = parts[index] ?? {};
    const label = cleanHudText(entry.label ?? '', {
      max: ZONE_HUD_TEXT_MAX.sectionLabel,
      label: `Section ${index + 1} label`,
    })
      .replace(/:+$/, '')
      .trim();
    const text = cleanHudText(entry.text ?? '', {
      max: ZONE_HUD_TEXT_MAX.sectionText,
      label: `Section ${index + 1} text`,
    });
    if (!text && !label) continue;
    if (!text) throw new ValidationError(`Section ${index + 1} needs text after "${label}:".`);
    sections.push({ label, text });
  }
  return sections;
}

/** Plain text for the section modal. */
export function formatSectionsText(sections) {
  return (Array.isArray(sections) ? sections : [])
    .map((entry) => `${entry.label ? `${entry.label}: ` : ''}${entry.text ?? ''}`.trim())
    .filter(Boolean)
    .join('\n');
}

export function defaultZoneHudFields() {
  return {
    name: 'Zone HUD',
    header_enabled: true,
    header_text: 'ZONE',
    header_text_color: '#ffffff',
    header_bg_enabled: false,
    header_bg_color: '#22c55e',
    header_font_size: 100,
    header_bold: true,
    badge_enabled: false,
    badge_text: '2/3',
    badge_text_color: '#ffffff',
    badge_bg_color: '#22c55e',
    badge_bold: true,
    description: 'Welcome to the zone.',
    description_text_color: '#ffffff',
    description_bold: false,
    description_font_size: 100,
    label_color: '#facc15',
    accent_enabled: false,
    accent_color: '#3b82f6',
    sections: [],
    show_chat_message: true,
  };
}

function normalizeTemplateFields(base, input = {}) {
  const out = { ...base };
  if ('name' in input && input.name !== undefined) out.name = cleanHudName(input.name);
  if ('header_enabled' in input) out.header_enabled = toBool(input.header_enabled, out.header_enabled);
  if ('header_text' in input) {
    out.header_text = cleanHudText(input.header_text, { max: ZONE_HUD_TEXT_MAX.header, label: 'Header text' });
  }
  if ('header_text_color' in input) out.header_text_color = cleanHudColor(input.header_text_color, 'Header text colour');
  if ('header_bg_enabled' in input) out.header_bg_enabled = toBool(input.header_bg_enabled, out.header_bg_enabled);
  if ('header_bg_color' in input) out.header_bg_color = cleanHudColor(input.header_bg_color, 'Header background colour');
  if ('header_font_size' in input) out.header_font_size = clampFontSize(input.header_font_size, out.header_font_size);
  if ('header_bold' in input) out.header_bold = toBool(input.header_bold, out.header_bold);
  if ('badge_enabled' in input) out.badge_enabled = toBool(input.badge_enabled, out.badge_enabled);
  if ('badge_text' in input) out.badge_text = cleanHudText(input.badge_text, { max: ZONE_HUD_TEXT_MAX.badge, label: 'Badge text' });
  if ('badge_text_color' in input) out.badge_text_color = cleanHudColor(input.badge_text_color, 'Badge text colour');
  if ('badge_bg_color' in input) out.badge_bg_color = cleanHudColor(input.badge_bg_color, 'Badge background colour');
  if ('badge_bold' in input) out.badge_bold = toBool(input.badge_bold, out.badge_bold);
  if ('description' in input) {
    out.description = cleanHudText(input.description, { max: ZONE_HUD_TEXT_MAX.description, label: 'Description' });
  }
  if ('description_text_color' in input) {
    out.description_text_color = cleanHudColor(input.description_text_color, 'Description text colour');
  }
  if ('description_bold' in input) out.description_bold = toBool(input.description_bold, out.description_bold);
  if ('description_font_size' in input) {
    out.description_font_size = clampFontSize(input.description_font_size, out.description_font_size);
  }
  if ('label_color' in input) out.label_color = cleanHudColor(input.label_color, 'Label colour');
  if ('accent_enabled' in input) out.accent_enabled = toBool(input.accent_enabled, out.accent_enabled);
  if ('accent_color' in input) out.accent_color = cleanHudColor(input.accent_color, 'Accent colour');
  if ('sections' in input) out.sections = parseSectionsInput(input.sections ?? []);
  if ('show_chat_message' in input) out.show_chat_message = toBool(input.show_chat_message, out.show_chat_message);
  return out;
}

function templateRowFields(template) {
  return {
    name: template.name,
    header_enabled: template.header_enabled,
    header_text: template.header_text,
    header_text_color: template.header_text_color,
    header_bg_enabled: template.header_bg_enabled,
    header_bg_color: template.header_bg_color,
    header_font_size: template.header_font_size,
    header_bold: template.header_bold,
    badge_enabled: template.badge_enabled,
    badge_text: template.badge_text,
    badge_text_color: template.badge_text_color,
    badge_bg_color: template.badge_bg_color,
    badge_bold: template.badge_bold,
    description: template.description,
    description_text_color: template.description_text_color,
    description_bold: template.description_bold,
    description_font_size: template.description_font_size,
    label_color: template.label_color,
    accent_enabled: template.accent_enabled,
    accent_color: template.accent_color,
    sections_json: template.sections,
    show_chat_message: template.show_chat_message,
    generated_message: buildZoneHudMessage(template),
  };
}

export function listZoneHudTemplates(guildId, serverId = '') {
  return readTemplates(guildId, serverId);
}

export function getZoneHudTemplateById(guildId, id, serverId = '') {
  return readTemplate(guildId, id, serverId);
}

export function getZoneHudTemplateByName(guildId, name, serverId = '') {
  const wanted = String(name ?? '').trim();
  if (!wanted) throw new ValidationError('Give the HUD design name.');
  const row = getZoneHudTemplateRowByName(guildId, wanted, serverId);
  if (!row) throw new ValidationError(`There is no HUD design named **${wanted}**. Open /zonehud to see saved HUDs.`);
  return row;
}

export function createZoneHudTemplate({ guildId, serverId = '', input = {}, name = null, actorId = null, now = Date.now() }) {
  const scopeServerId = String(serverId ?? '');
  const base = defaultZoneHudFields();
  const cleaned = normalizeTemplateFields(base, { ...input, ...(name != null ? { name } : {}) });
  if (getZoneHudTemplateRowByName(guildId, cleaned.name, scopeServerId)) {
    throw new ValidationError(`A HUD design named **${cleaned.name}** already exists. Pick another name.`);
  }
  const template = insertZoneHudTemplateRow({
    guildId,
    serverId: scopeServerId,
    name: cleaned.name,
    headerEnabled: cleaned.header_enabled,
    headerText: cleaned.header_text,
    headerTextColor: cleaned.header_text_color,
    headerBgEnabled: cleaned.header_bg_enabled,
    headerBgColor: cleaned.header_bg_color,
    headerFontSize: cleaned.header_font_size,
    headerBold: cleaned.header_bold,
    badgeEnabled: cleaned.badge_enabled,
    badgeText: cleaned.badge_text,
    badgeTextColor: cleaned.badge_text_color,
    badgeBgColor: cleaned.badge_bg_color,
    badgeBold: cleaned.badge_bold,
    description: cleaned.description,
    descriptionTextColor: cleaned.description_text_color,
    descriptionBold: cleaned.description_bold,
    descriptionFontSize: cleaned.description_font_size,
    labelColor: cleaned.label_color,
    accentEnabled: cleaned.accent_enabled,
    accentColor: cleaned.accent_color,
    sections: cleaned.sections,
    showChatMessage: cleaned.show_chat_message,
    generatedMessage: buildZoneHudMessage(cleaned),
    createdBy: actorId,
    createdAt: now,
  });
  logZoneHudEvent({ guildId, serverId: scopeServerId, templateId: template.id, actorId, action: 'create', detail: template.name });
  return template;
}

export function updateZoneHudTemplate({ guildId, serverId = '', id, patch = {}, actorId = null, now = Date.now() }) {
  const scopeServerId = String(serverId ?? '');
  const current = readTemplate(guildId, id, scopeServerId);
  if (!current) throw new ValidationError('That HUD design no longer exists. Open /zonehud to pick a saved design.');
  const cleaned = normalizeTemplateFields({ ...current, sections: current.sections }, patch);
  if (cleaned.name.toLowerCase() !== current.name.toLowerCase()) {
    const sameName = getZoneHudTemplateRowByName(guildId, cleaned.name, scopeServerId);
    if (sameName && sameName.id !== current.id) {
      throw new ValidationError(`A HUD design named **${cleaned.name}** already exists. Pick another name.`);
    }
  }
  const updated = updateZoneHudTemplateRow(guildId, scopeServerId, current.id, templateRowFields(cleaned), now);
  const changed = Object.keys(patch).sort().join(', ');
  logZoneHudEvent({ guildId, serverId: scopeServerId, templateId: current.id, actorId, action: 'update', detail: changed || 'update' });
  return updated;
}

export function duplicateZoneHudTemplate({ guildId, serverId = '', id, name, actorId = null, now = Date.now() }) {
  const scopeServerId = String(serverId ?? '');
  const source = readTemplate(guildId, id, scopeServerId);
  if (!source) throw new ValidationError('That HUD design no longer exists. Open /zonehud to pick a saved design.');
  const nextName = cleanHudName(name || `${source.name} copy`);
  if (getZoneHudTemplateRowByName(guildId, nextName, scopeServerId)) {
    throw new ValidationError(`A HUD design named **${nextName}** already exists. Pick another name.`);
  }
  const copy = createZoneHudTemplate({
    guildId,
    serverId: scopeServerId,
    actorId,
    now,
    input: {
      ...templateRowFields(source),
      name: nextName,
      sections: source.sections,
    },
  });
  logZoneHudEvent({ guildId, serverId: scopeServerId, templateId: copy.id, actorId, action: 'duplicate', detail: `from=${source.id} name=${copy.name}` });
  return copy;
}

export function deleteZoneHudTemplate({ guildId, serverId = '', id, actorId = null, now = Date.now() }) {
  const scopeServerId = String(serverId ?? '');
  const template = readTemplate(guildId, id, scopeServerId);
  if (!template) throw new ValidationError('That HUD design no longer exists.');
  const assigned = countZoneHudAssignmentsForTemplate(guildId, id, scopeServerId);
  if (assigned > 0) {
    throw new ValidationError(
      `**${template.name}** is assigned to ${assigned} zone(s). Remove those assignments first, then delete the HUD.`,
    );
  }
  deleteZoneHudTemplateRow(guildId, scopeServerId, id);
  logZoneHudEvent({ guildId, serverId: scopeServerId, templateId: id, actorId, action: 'delete', detail: template.name });
  return template;
}
