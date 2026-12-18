import { createLogger } from '../core/logger.js';
import { ValidationError } from '../core/errors.js';
import { resolveColor } from '../config/colour-words.js';
import { listServerZones } from './zones/zone-cleanup.js';
import { queueZoneCommand, zoneReplyText } from './zones/zone-queue.js';
import { ZONE_FAILURE_PATTERN } from './zones/zone-store.js';
import { listServers } from '../db/repositories/servers.js';
import {
  countZoneHudAssignmentsForTemplate,
  deleteZoneHudAssignmentRow,
  deleteZoneHudTemplateRow,
  getZoneHudAssignment,
  getZoneHudTemplate,
  getZoneHudTemplateRowByName,
  insertZoneHudAssignmentRow,
  insertZoneHudTemplateRow,
  listZoneHudAssignments as readZoneHudAssignments,
  listZoneHudEvents as readZoneHudEvents,
  listZoneHudTemplatesMissingGeneratedMessage,
  listZoneHudTemplates as readZoneHudTemplates,
  recordZoneHudEvent,
  updateZoneHudAssignmentRow,
  updateZoneHudTemplateRow,
} from '../db/repositories/zone-huds.js';

const log = createLogger('zone-hud');

/** Rust Console cuts a zone enter message at 100 characters, tags included. */
export const ZONE_HUD_MESSAGE_MAX = 100;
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

export function encodeZoneName(name) {
  return Buffer.from(String(name ?? ''), 'utf8').toString('base64url');
}

export function decodeZoneName(value) {
  try {
    return Buffer.from(String(value ?? ''), 'base64url').toString('utf8');
  } catch {
    return '';
  }
}

/** Server rows available for HUD storage in one guild. */
export function listZoneHudServers(guildId) {
  return listServers(guildId).map((row) => ({
    id: row.id,
    label: row.label || row.id,
    enabled: Boolean(row.enabled),
  }));
}

const SERVER_TOKEN_SPACE = 36 ** 5;

function serverTokenForId(serverId) {
  const text = String(serverId ?? '');
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return (hash % SERVER_TOKEN_SPACE).toString(36).padStart(5, '0');
}

/** Stable short custom-id token for a server row (does not shift when other servers change). */
export function zoneHudServerToken(guildId, serverId) {
  const wanted = String(serverId ?? '');
  if (!wanted) return '';
  return listZoneHudServers(guildId).some((entry) => entry.id === wanted) ? serverTokenForId(wanted) : '';
}

export function zoneHudServerIdFromToken(guildId, token) {
  const wanted = String(token ?? '');
  if (!wanted) return '';
  return listZoneHudServers(guildId).find((entry) => serverTokenForId(entry.id) === wanted)?.id ?? '';
}

function assertConnectionScope(serverId, connection) {
  const scope = String(serverId ?? '');
  const connectionServerId = connection?.serverId;
  if (scope && connectionServerId != null && String(connectionServerId) !== scope) {
    throw new ValidationError('The selected Rust server is not connected. Open /zonehud and pick the server again.');
  }
}

/** Picks the selected Rust server, or one connected server when none is given. */
export function resolveZoneHudServerId({ guildId, requestedServerId = null, manager = null }) {
  const servers = listZoneHudServers(guildId);
  let serverId = String(requestedServerId ?? '').trim();
  if (serverId && servers.length > 0 && !servers.some((entry) => entry.id === serverId)) serverId = '';
  if (!serverId && manager) {
    let connections = [];
    if (typeof manager.connectionsFor === 'function') connections = manager.connectionsFor(guildId) ?? [];
    else if (typeof manager.connectionFor === 'function') {
      const one = manager.connectionFor(guildId);
      if (one) connections = [one];
    }
    if (connections.length === 1) serverId = String(connections[0]?.serverId ?? '');
    else if (connections.length > 1) {
      const chosen = connections.find((entry) => entry.connected) ?? connections[0];
      serverId = String(chosen?.serverId ?? '');
    }
  }
  if (!serverId && servers.length > 0) serverId = servers[0].id;
  return serverId;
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

function readTemplate(guildId, id, serverId = '') {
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

/** Returns the RCON connection for one server scope, never another server's link. */
export function zoneHudConnectionFor({ guildId, serverId = '', manager = null }) {
  if (!manager) return null;
  const wanted = String(serverId ?? '');
  if (typeof manager.connectionsFor === 'function') {
    const connections = manager.connectionsFor(guildId) ?? [];
    if (connections.length === 0) return null;
    const match = connections.find((entry) => String(entry.serverId ?? '') === wanted);
    if (match) return match;
    if (!wanted && connections.length === 1) return connections[0];
    return null;
  }
  if (typeof manager.connectionFor !== 'function') return null;
  const single = manager.connectionFor(guildId) ?? null;
  if (!single) return null;
  if (wanted && single.serverId != null && String(single.serverId) !== wanted) return null;
  if (wanted && single.serverId == null) return null;
  return single;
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

function logEvent({ guildId, serverId = '', templateId = null, zoneName = null, actorId = null, action, detail = null }) {
  recordZoneHudEvent({ guildId, serverId, templateId, zoneName, actorId, action, detail });
  log.info(`${action}${templateId ? ` hud=${templateId}` : ''}${zoneName ? ` zone="${zoneName}"` : ''} guild=${guildId}${serverId ? ` server=${serverId}` : ''}${detail ? ` (${detail})` : ''}`);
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
  logEvent({ guildId, serverId: scopeServerId, templateId: template.id, actorId, action: 'create', detail: template.name });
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
  logEvent({ guildId, serverId: scopeServerId, templateId: current.id, actorId, action: 'update', detail: changed || 'update' });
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
  logEvent({ guildId, serverId: scopeServerId, templateId: copy.id, actorId, action: 'duplicate', detail: `from=${source.id} name=${copy.name}` });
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
  logEvent({ guildId, serverId: scopeServerId, templateId: id, actorId, action: 'delete', detail: template.name });
  return template;
}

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

function quoteZoneArg(value) {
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

export async function readZoneHudState({ guildId, connection, zoneName }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const zone = quoteZoneArg(zoneName);
  let result;
  try {
    result = await queueZoneCommand(guildId, connection, `zones.customzoneinfo "${zone}"`);
  } catch (error) {
    throw new ValidationError(`Could not read the zone settings: ${error.message}`);
  }
  const reply = zoneReplyText(result);
  const parsed = parseZoneHudInfo(reply);
  if (!parsed.found) {
    return { ...parsed, error: ZONE_FAILURE_PATTERN.test(reply) ? reply : reply ? `Unexpected zone info reply: ${reply.slice(0, 160)}` : 'The console sent no zone info.' };
  }
  return parsed;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendHudCommandWithRetry({ guildId, connection, command, attempts = 3, retryDelayMs = 250 }) {
  let lastError = null;
  const tries = Math.max(1, Number(attempts) || 1);
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      if (!connection?.connected) throw new Error('The Rust server is not connected right now.');
      const result = await queueZoneCommand(guildId, connection, command);
      const reply = zoneReplyText(result);
      if (ZONE_FAILURE_PATTERN.test(reply)) {
        const error = new Error(reply || 'The console refused the command.');
        error.permanent = true;
        throw error;
      }
      return { reply, attempts: attempt };
    } catch (error) {
      lastError = error;
      const transient =
        !error.permanent &&
        /not connected|ended before|timed out|timeout|socket|closed|econn|epipe|reconnect/i.test(String(error.message ?? ''));
      if (!transient || attempt >= tries) break;
      await sleep(Math.max(0, Number(retryDelayMs) || 0) * attempt);
    }
  }
  throw lastError ?? new Error('The console did not answer.');
}

function markAssignmentError(assignment, error, now) {
  if (!assignment) return;
  updateZoneHudAssignmentRow(
    assignment.id,
    {
      status: 'error',
      last_error: String(error.message ?? error).slice(0, 300),
      last_synced_at: now,
    },
    now,
  );
}

function markAssignmentStale(assignment, error, now) {
  if (!assignment) return;
  updateZoneHudAssignmentRow(
    assignment.id,
    {
      status: 'stale',
      last_error: String(error.message ?? error).slice(0, 300),
      last_synced_at: now,
    },
    now,
  );
}

export function listZoneHudAssignments(guildId, serverId = '') {
  return readZoneHudAssignments(guildId, serverId);
}

export function assignedZoneNames(guildId, serverId = '') {
  return readZoneHudAssignments(guildId, serverId).map((row) => row.zone_name);
}

/**
 * Applies one HUD design to an existing Custom Zone.
 * It never creates a zone. It marks the assignment active only after
 * `zones.customzoneinfo` shows the saved message and chat setting.
 */
export async function applyZoneHudAssignment({
  guildId,
  serverId = '',
  templateId,
  zoneName,
  connection,
  actorId = null,
  confirmOverwrite = false,
  retryAttempts = 3,
  retryDelayMs = 250,
  now = Date.now(),
}) {
  const scopeServerId = String(serverId || connection?.serverId || '');
  assertConnectionScope(scopeServerId, connection);
  const template = readTemplate(guildId, templateId, scopeServerId);
  if (!template) throw new ValidationError('That HUD design no longer exists. Open /zonehud to pick a saved design.');
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const wanted = String(zoneName ?? '').trim();
  if (!wanted) throw new ValidationError('Pick a Custom Zone first.');

  let names;
  try {
    ({ names } = await listServerZones({ guildId, connection }));
  } catch (error) {
    throw new ValidationError(`Could not read the Custom Zone list: ${error.message}`);
  }
  const actual = names.find((name) => String(name).toLowerCase() === wanted.toLowerCase()) ?? null;
  if (!actual) {
    const stale = getZoneHudAssignment(guildId, wanted, scopeServerId);
    if (stale) {
      updateZoneHudAssignmentRow(
        stale.id,
        { status: 'invalid', last_error: 'Zone no longer exists on the server.', last_synced_at: now },
        now,
      );
      logEvent({ guildId, serverId: scopeServerId, templateId: stale.template_id, zoneName: wanted, actorId, action: 'invalid', detail: 'zone missing' });
    }
    throw new ValidationError(
      `Custom Zone **${wanted}** is not on the server anymore. KOBA did not recreate it; nothing was applied.`,
    );
  }

  const { message, commands } = buildZoneHudCommands(template, actual);
  const existing = getZoneHudAssignment(guildId, actual, scopeServerId);
  let info;
  try {
    info = await readZoneHudState({ guildId, connection, zoneName: actual });
  } catch (error) {
    throw new ValidationError(`Could not check the zone before applying: ${error.message}`);
  }
  if (!info.found) {
    throw new ValidationError(`Could not read **${actual}** from the server: ${info.error ?? 'zone info failed'}`);
  }
  const sameTemplate = Boolean(existing && Number(existing.template_id) === Number(template.id));
  const currentMessage = String(info.enterMessage ?? '');
  const foreignMessage = !sameTemplate && currentMessage.length > 0 && currentMessage !== message;
  const conflictingAssignment = Boolean(existing && !sameTemplate);
  const needsConfirmation = !confirmOverwrite && (conflictingAssignment || foreignMessage);
  if (needsConfirmation) {
    return {
      ok: false,
      needsConfirmation: true,
      zoneName: actual,
      template,
      message,
      existing,
      currentMessage,
      currentShowMessage: info.showChatMessage,
    };
  }

  let confirmed;
  let chatSent = false;
  let enterSent = false;
  const [chatCommand, enterCommand] = commands;
  try {
    await sendHudCommandWithRetry({
      guildId,
      connection,
      command: chatCommand,
      attempts: retryAttempts,
      retryDelayMs,
    });
    chatSent = true;
    await sendHudCommandWithRetry({
      guildId,
      connection,
      command: enterCommand,
      attempts: retryAttempts,
      retryDelayMs,
    });
    enterSent = true;
    confirmed = await readZoneHudState({ guildId, connection, zoneName: actual });
    if (!confirmed.found) {
      throw new Error(`The server did not confirm the zone settings: ${confirmed.error ?? 'no zone info'}`);
    }
    if (confirmed.enterMessage !== message) {
      throw new Error(
        `The server did not store the HUD message as sent. Sent ${message.length} character(s); server showed ${String(confirmed.enterMessage ?? '').length} character(s): ${String(confirmed.enterMessage ?? '').slice(0, 120) || '(empty)'}`,
      );
    }
    if (confirmed.showChatMessage !== Boolean(template.show_chat_message)) {
      throw new Error(
        `The server did not keep showchatmessage at ${template.show_chat_message ? 1 : 0}; it shows ${confirmed.showChatMessage ? 1 : 0}.`,
      );
    }
  } catch (error) {
    let partialNote = '';
    let restoreFailed = false;
    if (chatSent && !enterSent) {
      // Command 1 changed the chat flag but command 2 failed. Put the old flag
      // back and read the zone again before saying that it was restored.
      const restoreValue = info.showChatMessage ? 1 : 0;
      try {
        await sendHudCommandWithRetry({
          guildId,
          connection,
          command: `zones.editcustomzone "${quoteZoneArg(actual)}" "showchatmessage" "${restoreValue}"`,
          attempts: retryAttempts,
          retryDelayMs,
        });
        let restoreInfo;
        try {
          restoreInfo = await readZoneHudState({ guildId, connection, zoneName: actual });
        } catch (readError) {
          restoreInfo = { found: false, error: readError.message };
        }
        if (!restoreInfo.found) {
          restoreFailed = true;
          partialNote = ` Could not confirm restoring showchatmessage to ${restoreValue}: ${restoreInfo.error ?? 'no zone info'}.`;
        } else if (restoreInfo.showChatMessage !== Boolean(info.showChatMessage)) {
          restoreFailed = true;
          partialNote = ` Could not confirm restoring showchatmessage to ${restoreValue}; server shows ${restoreInfo.showChatMessage ? 1 : 0}.`;
        } else {
          partialNote = ` Restored showchatmessage to ${restoreValue}.`;
        }
      } catch (restoreError) {
        restoreFailed = true;
        partialNote = ` Could not restore showchatmessage to ${restoreValue}: ${restoreError.message}`;
      }
    }
    const messageText = `${error.message ?? error}${partialNote}`;
    const failure =
      error instanceof ValidationError
        ? new ValidationError(messageText)
        : new ValidationError(`The HUD was not applied: ${messageText}`);
    // A failed replacement must not mark the old, different HUD as broken.
    // If the server zone changed anyway (or the restore was not confirmed),
    // mark the old assignment stale instead of leaving it Active or Error.
    let oldKeptNote = '';
    if (existing && sameTemplate) {
      markAssignmentError(existing, failure, now);
    } else if (existing && !sameTemplate) {
      if (enterSent || restoreFailed) {
        markAssignmentStale(existing, failure, now);
        oldKeptNote = '; old assignment kept as stale';
      } else {
        oldKeptNote = '; old assignment kept';
      }
    }
    logEvent({
      guildId,
      serverId: scopeServerId,
      templateId: template.id,
      zoneName: actual,
      actorId,
      action: 'apply_failed',
      detail: `${String(failure.message ?? failure).slice(0, 170)}${oldKeptNote}`,
    });
    throw failure;
  }

  let assignment;
  if (existing) {
    updateZoneHudAssignmentRow(
      existing.id,
      {
        template_id: template.id,
        last_applied_message: message,
        last_command: commands.join('\n'),
        status: 'active',
        last_error: null,
        last_synced_at: now,
        last_applied_at: now,
      },
      now,
    );
    assignment = getZoneHudAssignment(guildId, actual, scopeServerId);
  } else {
    insertZoneHudAssignmentRow({
      guildId,
      serverId: scopeServerId,
      zoneName: actual,
      templateId: template.id,
      lastAppliedMessage: message,
      lastCommand: commands.join('\n'),
      status: 'active',
      lastError: null,
      lastSyncedAt: now,
      lastAppliedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    assignment = getZoneHudAssignment(guildId, actual, scopeServerId);
  }
  logEvent({
    guildId,
    serverId: scopeServerId,
    templateId: template.id,
    zoneName: actual,
    actorId,
    action: existing ? (sameTemplate ? 'reapply' : 'replace') : 'assign',
    detail: `${template.name}; ${message.length}/${ZONE_HUD_MESSAGE_MAX} chars`,
  });
  return {
    ok: true,
    needsConfirmation: false,
    zoneName: actual,
    template,
    message,
    commands,
    assignment,
    serverState: confirmed,
  };
}

/** Removes KOBA's assignment only. The zone and its current message stay in game. */
export function removeZoneHudAssignment({ guildId, serverId = '', zoneName, actorId = null, now = Date.now() }) {
  const assignment = getZoneHudAssignment(guildId, zoneName, serverId);
  if (!assignment) throw new ValidationError(`No HUD assignment exists for **${String(zoneName ?? '').trim() || 'that zone'}**.`);
  deleteZoneHudAssignmentRow(assignment.id);
  logEvent({
    guildId,
    serverId: assignment.server_id ?? serverId,
    templateId: assignment.template_id,
    zoneName: assignment.zone_name,
    actorId,
    action: 'unassign',
    detail: 'KOBA stopped managing this zone HUD; zone message left in game',
  });
  return assignment;
}

/**
 * Compares saved assignments with the live server. Missing zones become
 * `invalid` and are never recreated. Zones with a different message become
 * `stale` so the owner can reapply the saved HUD. Every assignment is checked.
 */
export async function syncZoneHudAssignments({
  guildId,
  serverId = '',
  connection,
  now = Date.now(),
}) {
  const scopeServerId = String(serverId || connection?.serverId || '');
  assertConnectionScope(scopeServerId, connection);
  const before = readZoneHudAssignments(guildId, scopeServerId);
  if (!connection?.connected) {
    return { synced: false, assignments: before, zones: null, note: 'Rust server is not connected. Showing saved statuses.' };
  }
  let names;
  try {
    ({ names } = await listServerZones({ guildId, connection }));
  } catch (error) {
    return { synced: false, assignments: before, zones: null, note: `Could not read Custom Zones: ${error.message}` };
  }
  const live = new Map(names.map((name) => [String(name).toLowerCase(), name]));
  for (const assignment of before) {
    const actual = live.get(String(assignment.zone_name).toLowerCase());
    let status = assignment.status;
    let lastError = assignment.last_error ?? null;
    let lastApplied = assignment.last_applied_message;
    let syncedAt = now;
    if (!actual) {
      status = 'invalid';
      lastError = 'Zone no longer exists on the server.';
    } else {
      const template = readTemplate(guildId, assignment.template_id, scopeServerId);
      const check = template ? zoneHudMessageCheck(template) : null;
      if (!template) {
        status = 'invalid';
        lastError = 'HUD design no longer exists.';
      } else if (!check.valid) {
        status = 'error';
        lastError = check.error;
      } else {
        try {
          const info = await readZoneHudState({ guildId, connection, zoneName: actual });
          if (!info.found) {
            status = 'invalid';
            lastError = info.error ?? 'Zone no longer exists on the server.';
          } else if (
            info.enterMessage === check.message &&
            info.showChatMessage === Boolean(template.show_chat_message)
          ) {
            status = 'active';
            lastError = null;
            lastApplied = check.message;
          } else {
            status = 'stale';
            lastError = 'Server zone message differs from the saved HUD. Reapply to sync.';
          }
        } catch (error) {
          // A dropped connection must not mark a real zone invalid or claim a
          // fresh sync time for a row that was not checked.
          lastError = assignment.last_error ?? null;
          syncedAt = assignment.last_synced_at ?? now;
        }
      }
    }
    if (
      assignment.status !== status ||
      (assignment.last_error ?? null) !== lastError ||
      (assignment.last_applied_message ?? null) !== (lastApplied ?? null) ||
      (assignment.last_synced_at ?? null) !== (syncedAt ?? null)
    ) {
      if (assignment.status !== status) {
        logEvent({
          guildId,
          serverId: scopeServerId,
          templateId: assignment.template_id,
          zoneName: assignment.zone_name,
          action: 'sync',
          detail: `${assignment.status} -> ${status}`,
        });
      }
      updateZoneHudAssignmentRow(
        assignment.id,
        {
          status,
          last_error: lastError,
          last_applied_message: lastApplied,
          last_synced_at: syncedAt,
        },
        now,
      );
    }
  }
  return {
    synced: true,
    assignments: readZoneHudAssignments(guildId, scopeServerId),
    zones: names,
    note: null,
  };
}

export function listZoneHudEvents(guildId, serverId = '', limit = 50) {
  return readZoneHudEvents(guildId, serverId, limit);
}
