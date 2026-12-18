// Public Custom Zone HUD service facade. The code is split by concern:
// message building, template CRUD, server scope helpers, and apply/sync.
export {
  ZONE_HUD_MESSAGE_MAX,
  buildZoneHudCommands,
  buildZoneHudMessage,
  parseZoneHudInfo,
  validateZoneHudMessage,
  zoneHudMessageCheck,
} from './zone-hud-message.js';

export {
  ZONE_HUD_COLOR_FIELDS,
  ZONE_HUD_FONT_DEFAULT,
  ZONE_HUD_FONT_MAX,
  ZONE_HUD_FONT_MIN,
  ZONE_HUD_NAME_MAX,
  ZONE_HUD_NOTE_ALIGN,
  ZONE_HUD_NOTE_SIZE,
  ZONE_HUD_PALETTE,
  ZONE_HUD_SECTIONS_MAX,
  ZONE_HUD_TEXT_MAX,
  backfillZoneHudGeneratedMessages,
  cleanHudColor,
  createZoneHudTemplate,
  defaultZoneHudFields,
  deleteZoneHudTemplate,
  duplicateZoneHudTemplate,
  formatSectionsText,
  getZoneHudTemplateById,
  getZoneHudTemplateByName,
  listZoneHudTemplates,
  parseSectionsInput,
  updateZoneHudTemplate,
  zoneHudColorColumn,
} from './zone-hud-templates.js';

export {
  decodeZoneName,
  encodeZoneName,
  listZoneHudServers,
  resolveZoneHudServerId,
  zoneHudConnectionFor,
  zoneHudServerIdFromToken,
  zoneHudServerToken,
} from './zone-hud-scope.js';

export {
  applyZoneHudAssignment,
  assignedZoneNames,
  listZoneHudAssignments,
  listZoneHudEvents,
  readZoneHudState,
  removeZoneHudAssignment,
  syncZoneHudAssignments,
} from './zone-hud-apply.js';
