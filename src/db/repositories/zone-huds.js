import { getDb } from '../index.js';

/** Saved Custom Zone HUD templates, per-zone assignments and the change log. */

function parseSections(value) {
  if (Array.isArray(value)) return value.filter((entry) => entry && typeof entry === 'object');
  try {
    const parsed = JSON.parse(String(value ?? '[]'));
    return Array.isArray(parsed) ? parsed.filter((entry) => entry && typeof entry === 'object') : [];
  } catch {
    return [];
  }
}

function mapTemplate(row) {
  if (!row) return null;
  const sections = parseSections(row.sections_json).map((entry) => ({
    label: String(entry.label ?? '').trim(),
    text: String(entry.text ?? '').trim(),
  }));
  return {
    ...row,
    id: Number(row.id),
    server_id: String(row.server_id ?? ''),
    generated_message: String(row.generated_message ?? ''),
    header_enabled: Boolean(row.header_enabled),
    header_bg_enabled: Boolean(row.header_bg_enabled),
    header_font_size: Number(row.header_font_size) || 100,
    header_bold: Boolean(row.header_bold),
    badge_enabled: Boolean(row.badge_enabled),
    badge_bold: Boolean(row.badge_bold),
    description_bold: Boolean(row.description_bold),
    description_font_size: Number(row.description_font_size) || 100,
    accent_enabled: Boolean(row.accent_enabled),
    sections,
    show_chat_message: Boolean(row.show_chat_message),
  };
}

function mapAssignment(row) {
  if (!row) return null;
  return {
    ...row,
    id: Number(row.id),
    server_id: String(row.server_id ?? ''),
    template_id: Number(row.template_id),
    template_name: row.template_name ?? null,
    status: String(row.status ?? 'pending'),
  };
}

export function listZoneHudTemplates(guildId, serverId = '') {
  return getDb()
    .prepare(
      'SELECT * FROM zone_hud_templates WHERE guild_id = ? AND server_id = ? ORDER BY name COLLATE NOCASE ASC, id ASC',
    )
    .all(guildId, String(serverId ?? ''))
    .map(mapTemplate);
}

export function listZoneHudTemplatesMissingGeneratedMessage() {
  return getDb()
    .prepare("SELECT * FROM zone_hud_templates WHERE generated_message = '' ORDER BY id ASC")
    .all()
    .map(mapTemplate);
}

export function getZoneHudTemplate(guildId, id, serverId = '') {
  return mapTemplate(
    getDb()
      .prepare('SELECT * FROM zone_hud_templates WHERE guild_id = ? AND server_id = ? AND id = ?')
      .get(guildId, String(serverId ?? ''), Number(id)) ?? null,
  );
}

export function getZoneHudTemplateRowByName(guildId, name, serverId = '') {
  return mapTemplate(
    getDb()
      .prepare(
        'SELECT * FROM zone_hud_templates WHERE guild_id = ? AND server_id = ? AND lower(name) = lower(?) ORDER BY id ASC LIMIT 1',
      )
      .get(guildId, String(serverId ?? ''), String(name ?? '').trim()) ?? null,
  );
}

export function insertZoneHudTemplateRow({
  guildId,
  serverId = '',
  name,
  headerEnabled,
  headerText,
  headerTextColor,
  headerBgEnabled,
  headerBgColor,
  headerFontSize,
  headerBold,
  badgeEnabled,
  badgeText,
  badgeTextColor,
  badgeBgColor,
  badgeBold,
  description,
  descriptionTextColor,
  descriptionBold,
  descriptionFontSize,
  labelColor,
  accentEnabled,
  accentColor,
  sections,
  showChatMessage,
  generatedMessage = '',
  createdBy = null,
  createdAt = Date.now(),
}) {
  const result = getDb()
    .prepare(
      `INSERT INTO zone_hud_templates
         (guild_id, server_id, name, header_enabled, header_text, header_text_color, header_bg_enabled, header_bg_color,
          header_font_size, header_bold, badge_enabled, badge_text, badge_text_color, badge_bg_color, badge_bold,
          description, description_text_color, description_bold, description_font_size, label_color, accent_enabled,
          accent_color, sections_json, show_chat_message, generated_message, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      guildId,
      String(serverId ?? ''),
      name,
      headerEnabled ? 1 : 0,
      headerText,
      headerTextColor,
      headerBgEnabled ? 1 : 0,
      headerBgColor,
      headerFontSize,
      headerBold ? 1 : 0,
      badgeEnabled ? 1 : 0,
      badgeText,
      badgeTextColor,
      badgeBgColor,
      badgeBold ? 1 : 0,
      description,
      descriptionTextColor,
      descriptionBold ? 1 : 0,
      descriptionFontSize,
      labelColor,
      accentEnabled ? 1 : 0,
      accentColor,
      JSON.stringify(sections ?? []),
      showChatMessage ? 1 : 0,
      generatedMessage,
      createdBy,
      createdAt,
      createdAt,
    );
  return getZoneHudTemplate(guildId, Number(result.lastInsertRowid), serverId);
}

export function updateZoneHudTemplateRow(guildId, serverId, id, fields, updatedAt = Date.now()) {
  const columns = {
    name: 'name',
    header_enabled: 'header_enabled',
    header_text: 'header_text',
    header_text_color: 'header_text_color',
    header_bg_enabled: 'header_bg_enabled',
    header_bg_color: 'header_bg_color',
    header_font_size: 'header_font_size',
    header_bold: 'header_bold',
    badge_enabled: 'badge_enabled',
    badge_text: 'badge_text',
    badge_text_color: 'badge_text_color',
    badge_bg_color: 'badge_bg_color',
    badge_bold: 'badge_bold',
    description: 'description',
    description_text_color: 'description_text_color',
    description_bold: 'description_bold',
    description_font_size: 'description_font_size',
    label_color: 'label_color',
    accent_enabled: 'accent_enabled',
    accent_color: 'accent_color',
    sections_json: 'sections_json',
    show_chat_message: 'show_chat_message',
    generated_message: 'generated_message',
  };
  const sets = [];
  const values = [];
  for (const [key, column] of Object.entries(columns)) {
    if (!(key in fields)) continue;
    const value = fields[key];
    sets.push(`${column} = ?`);
    if (typeof value === 'boolean') values.push(value ? 1 : 0);
    else if (key === 'sections_json') values.push(JSON.stringify(value ?? []));
    else values.push(value);
  }
  if (sets.length === 0) return getZoneHudTemplate(guildId, id, serverId);
  sets.push('updated_at = ?');
  values.push(updatedAt, guildId, String(serverId ?? ''), Number(id));
  getDb()
    .prepare(`UPDATE zone_hud_templates SET ${sets.join(', ')} WHERE guild_id = ? AND server_id = ? AND id = ?`)
    .run(...values);
  return getZoneHudTemplate(guildId, id, serverId);
}

export function deleteZoneHudTemplateRow(guildId, serverId, id) {
  return (
    getDb()
      .prepare('DELETE FROM zone_hud_templates WHERE guild_id = ? AND server_id = ? AND id = ?')
      .run(guildId, String(serverId ?? ''), Number(id)).changes > 0
  );
}

export function listZoneHudAssignments(guildId, serverId = '') {
  return getDb()
    .prepare(
      `SELECT a.*, t.name AS template_name
       FROM zone_hud_assignments a
       LEFT JOIN zone_hud_templates t
         ON t.id = a.template_id AND t.guild_id = a.guild_id AND t.server_id = a.server_id
       WHERE a.guild_id = ? AND a.server_id = ?
       ORDER BY a.zone_name COLLATE NOCASE ASC, a.id ASC`,
    )
    .all(guildId, String(serverId ?? ''))
    .map(mapAssignment);
}

export function getZoneHudAssignment(guildId, zoneName, serverId = '') {
  return mapAssignment(
    getDb()
      .prepare(
        `SELECT a.*, t.name AS template_name
         FROM zone_hud_assignments a
         LEFT JOIN zone_hud_templates t
           ON t.id = a.template_id AND t.guild_id = a.guild_id AND t.server_id = a.server_id
         WHERE a.guild_id = ? AND a.server_id = ? AND lower(a.zone_name) = lower(?)
         ORDER BY a.id ASC LIMIT 1`,
      )
      .get(guildId, String(serverId ?? ''), String(zoneName ?? '').trim()) ?? null,
  );
}

export function countZoneHudAssignmentsForTemplate(guildId, templateId, serverId = '') {
  return Number(
    getDb()
      .prepare(
        'SELECT COUNT(*) AS c FROM zone_hud_assignments WHERE guild_id = ? AND server_id = ? AND template_id = ?',
      )
      .get(guildId, String(serverId ?? ''), Number(templateId))?.c ?? 0,
  );
}

export function insertZoneHudAssignmentRow({
  guildId,
  serverId = '',
  zoneName,
  templateId,
  lastAppliedMessage = null,
  lastCommand = null,
  status = 'pending',
  lastError = null,
  lastSyncedAt = null,
  lastAppliedAt = null,
  createdAt = Date.now(),
  updatedAt = createdAt,
}) {
  const result = getDb()
    .prepare(
      `INSERT INTO zone_hud_assignments
         (guild_id, server_id, zone_name, template_id, last_applied_message, last_command, status, last_error,
          last_synced_at, last_applied_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      guildId,
      String(serverId ?? ''),
      zoneName,
      Number(templateId),
      lastAppliedMessage,
      lastCommand,
      status,
      lastError,
      lastSyncedAt,
      lastAppliedAt,
      createdAt,
      updatedAt,
    );
  return getZoneHudAssignment(guildId, zoneName, serverId) ?? { id: Number(result.lastInsertRowid) };
}

export function updateZoneHudAssignmentRow(id, fields, updatedAt = Date.now()) {
  const columns = {
    template_id: 'template_id',
    last_applied_message: 'last_applied_message',
    last_command: 'last_command',
    status: 'status',
    last_error: 'last_error',
    last_synced_at: 'last_synced_at',
    last_applied_at: 'last_applied_at',
  };
  const sets = [];
  const values = [];
  for (const [key, column] of Object.entries(columns)) {
    if (!(key in fields)) continue;
    sets.push(`${column} = ?`);
    values.push(fields[key]);
  }
  if (sets.length === 0) return null;
  sets.push('updated_at = ?');
  values.push(updatedAt, Number(id));
  getDb().prepare(`UPDATE zone_hud_assignments SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  return true;
}

export function deleteZoneHudAssignmentRow(id) {
  return getDb().prepare('DELETE FROM zone_hud_assignments WHERE id = ?').run(Number(id)).changes > 0;
}

export function recordZoneHudEvent({
  guildId,
  serverId = '',
  templateId = null,
  zoneName = null,
  actorId = null,
  action,
  detail = null,
  createdAt = Date.now(),
}) {
  try {
    getDb()
      .prepare(
        `INSERT INTO zone_hud_events (guild_id, server_id, template_id, zone_name, actor_id, action, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        guildId,
        String(serverId ?? ''),
        templateId == null ? null : Number(templateId),
        zoneName,
        actorId,
        action,
        detail,
        createdAt,
      );
  } catch {
    // Logging must never stop a HUD save or apply.
  }
}

export function listZoneHudEvents(guildId, serverId = '', limit = 50) {
  if (typeof serverId === 'number') {
    limit = serverId;
    serverId = '';
  }
  return getDb()
    .prepare('SELECT * FROM zone_hud_events WHERE guild_id = ? AND server_id = ? ORDER BY id DESC LIMIT ?')
    .all(guildId, String(serverId ?? ''), Math.max(1, Number(limit) || 50));
}
