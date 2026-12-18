import { ensureGuild } from '../src/db/repositories/guilds.js';
import { addServer, removeServer } from '../src/db/repositories/servers.js';
import { updateZoneHudTemplateRow } from '../src/db/repositories/zone-huds.js';
import { ValidationError } from '../src/core/errors.js';
import { runtime } from '../src/core/runtime.js';
import { customId } from '../src/ui/components.js';
import {
  ZONE_HUD_COLOR_FIELDS,
  ZONE_HUD_MESSAGE_MAX,
  ZONE_HUD_NOTE_SIZE,
  ZONE_HUD_NOTE_ALIGN,
  ZONE_HUD_PALETTE,
  applyZoneHudAssignment,
  backfillZoneHudGeneratedMessages,
  buildZoneHudCommands,
  buildZoneHudMessage,
  createZoneHudTemplate,
  decodeZoneName,
  deleteZoneHudTemplate,
  duplicateZoneHudTemplate,
  encodeZoneName,
  formatSectionsText,
  getZoneHudTemplateById,
  listZoneHudAssignments,
  listZoneHudEvents,
  listZoneHudServers,
  listZoneHudTemplates,
  parseZoneHudInfo,
  parseSectionsInput,
  removeZoneHudAssignment,
  resolveZoneHudServerId,
  syncZoneHudAssignments,
  updateZoneHudTemplate,
  validateZoneHudMessage,
  zoneHudConnectionFor,
  zoneHudMessageCheck,
  zoneHudServerIdFromToken,
  zoneHudServerToken,
} from '../src/services/zone-hud-service.js';
import { ZONE_HUD_PREVIEW_FILE, renderZoneHudPreview } from '../src/services/zone-hud-preview.js';

class FakeHudServer {
  constructor(zoneNames = [], initial = {}) {
    this.zones = new Map();
    this.sent = [];
    this.forbidden = [];
    this.connected = true;
    this.allowDelete = false;
    this.failNext = null;
    this.failSettingOnce = null;
    this.ignoreSettingOnce = null;
    this.truncateEnterChars = null;
    this.infoCalls = 0;
    for (const name of zoneNames) this.addZone(name, initial[name] ?? {});
  }

  addZone(name, state = {}) {
    this.zones.set(name, {
      enterMessage: state.enterMessage ?? '',
      showChatMessage: state.showChatMessage ?? false,
    });
  }

  find(name) {
    if (this.zones.has(name)) return this.zones.get(name);
    const key = [...this.zones.keys()].find((entry) => entry.toLowerCase() === String(name).toLowerCase());
    return key ? this.zones.get(key) : null;
  }

  async request(command) {
    this.sent.push(command);
    if (command === 'zones.listcustomzones') {
      if (this.zones.size === 0) return 'No custom zones found';
      return [...this.zones.keys()].map((name) => `Name [${name}] Position [(0,0,0)]`).join('\n');
    }
    if (command.startsWith('zones.createcustomzone')) {
      this.forbidden.push(command);
      throw new Error('The HUD builder must never create a zone.');
    }
    if (command.startsWith('zones.deletecustomzone')) {
      if (!this.allowDelete) {
        this.forbidden.push(command);
        throw new Error('The HUD builder must never delete a zone.');
      }
      const match = command.match(/^zones\.deletecustomzone "([^"]+)"$/);
      if (!match || !this.find(match[1])) return 'Could not find zone';
      const key = [...this.zones.keys()].find((entry) => entry.toLowerCase() === match[1].toLowerCase());
      this.zones.delete(key);
      return 'Command executed';
    }
    const info = command.match(/^zones\.customzoneinfo "([^"]+)"$/);
    if (info) {
      this.infoCalls += 1;
      const state = this.find(info[1]);
      if (!state) return `[CustomZoneInfo] Could not find zone [${info[1]}]`;
      return `Name [${info[1]}] Enabled [True] Show Chat Message [${state.showChatMessage ? 'True' : 'False'}] Enter Message [${state.enterMessage}] Leave Message []`;
    }
    const edit = command.match(/^zones\.editcustomzone "([^"]+)" "([^"]+)" "([^"]*)"$/);
    if (edit) {
      const state = this.find(edit[1]);
      if (!state) return `Could not find zone ${edit[1]}`;
      if (this.failNext !== null) {
        const next = this.failNext;
        this.failNext = null;
        if (next === 'throw') throw new Error('WebRCON socket closed');
        return next;
      }
      const key = edit[2].toLowerCase();
      if (this.failSettingOnce && this.failSettingOnce.setting === key) {
        const fail = this.failSettingOnce;
        this.failSettingOnce = null;
        if (fail.throw) throw new Error(fail.throw);
        return fail.reply ?? 'Command failed: refused';
      }
      if (
        this.ignoreSettingOnce &&
        this.ignoreSettingOnce.setting === key &&
        this.ignoreSettingOnce.value === edit[3]
      ) {
        this.ignoreSettingOnce = null;
        return 'Command executed';
      }
      if (key === 'showchatmessage') state.showChatMessage = edit[3] === '1';
      else if (key === 'entermessage') {
        state.enterMessage = this.truncateEnterChars == null ? edit[3] : edit[3].slice(0, this.truncateEnterChars);
      } else return 'Invalid setting';
      return 'Command executed';
    }
    return 'Unknown command';
  }
}

function modalCtx(makeCtx, args, { text = {}, selects = {}, guildId = null } = {}) {
  const ctx = makeCtx();
  if (guildId) ctx.guildId = guildId;
  ctx.args = args;
  ctx.isModal = true;
  ctx.interaction.isModalSubmit = () => true;
  ctx.fields = {
    getTextInputValue: (name) => (name in text ? text[name] : selects[name]?.[0] ?? null),
    getStringSelectValues: (name) => selects[name] ?? (name in text ? [text[name]] : []),
  };
  ctx.option = (name) => ctx.fields.getStringSelectValues(name)[0] ?? ctx.fields.getTextInputValue(name) ?? null;
  return ctx;
}

function componentCtx(makeCtx, guildId, args, values = []) {
  const ctx = makeCtx();
  ctx.guildId = guildId;
  ctx.args = args;
  ctx.values = values;
  ctx.replies = [];
  ctx.reply = async (payload) => {
    ctx.replies.push(payload);
    return payload;
  };
  return ctx;
}

async function renderPanel({ registry, runtime, makeCtx, guildId, connection, params = {} }) {
  const previous = runtime.rconManager;
  runtime.rconManager = { connectionFor: (id) => (id === guildId ? connection : null) };
  try {
    const ctx = makeCtx();
    ctx.guildId = guildId;
    return await registry.panels.get('zonehud').render({ ctx, params });
  } finally {
    runtime.rconManager = previous;
  }
}

function componentRows(payload) {
  return (payload.components ?? []).map((component) => component.toJSON?.() ?? component);
}

function allComponents(payload) {
  return componentRows(payload).flatMap((row) => row.components ?? []);
}

/** Discord rejects a message when two components share one custom_id. */
function assertUniqueCustomIds(payload, label) {
  const ids = allComponents(payload)
    .map((component) => component.custom_id)
    .filter(Boolean);
  const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);
  if (duplicate) throw new Error(`${label} has duplicate custom_id ${duplicate}`);
}

function embedText(embed) {
  const data = embed?.data ?? embed?.toJSON?.() ?? {};
  return [data.title, data.description, ...(data.fields ?? []).map((field) => `${field.name}\n${field.value}`), data.footer?.text]
    .filter(Boolean)
    .join('\n');
}

export async function testZoneHud({ ok, okAsync, makeCtx, registry, GUILD, pngPixels }) {
  const guildId = `${GUILD}zh`;
  ensureGuild({ id: guildId, name: 'Zone HUD Smoke' });
  const handler = registry.components.get('zonehud');

  // --- templates, formatting, validation and commands --------------------
  ok('zone HUD palette includes the seven named colours and custom HEX is supported', () => {
    const required = ['#ffffff', '#000000', '#22c55e', '#facc15', '#ef4444', '#3b82f6', '#a855f7'];
    return required.every((hex) => ZONE_HUD_PALETTE.some((entry) => entry.hex === hex));
  });

  ok('zone HUD name encoding round-trips spaces, punctuation and unicode', () => {
    const name = 'Targets (North) / Aim';
    return decodeZoneName(encodeZoneName(name)) === name && encodeZoneName(name).length <= 64;
  });

  ok('zone HUD section parser reads labels and plain lines', () => {
    const sections = parseSectionsInput('Overview: Dynamic targets.\nPlain line');
    return (
      sections.length === 2 &&
      sections[0].label === 'Overview' &&
      sections[0].text === 'Dynamic targets.' &&
      sections[1].label === '' &&
      formatSectionsText(sections) === 'Overview: Dynamic targets.\nPlain line'
    );
  });

  await okAsync('zone HUD template CRUD, duplicate, delete guard and independent storage', async () => {
    const created = createZoneHudTemplate({
      guildId,
      input: {
        name: 'Targets HUD',
        header_text: 'TARGETS',
        header_bg_enabled: true,
        header_bg_color: '#22c55e',
        header_text_color: '#ffffff',
        badge_enabled: true,
        badge_text: '2/3',
        badge_bg_color: '#22c55e',
        badge_text_color: '#ffffff',
        description: 'Welcome',
        description_text_color: '#facc15',
        sections: [{ label: 'Overview', text: 'Short range' }],
      },
      actorId: 'staff-1',
      now: 1000,
    });
    const loaded = getZoneHudTemplateById(guildId, created.id);
    if (!loaded || loaded.name !== 'Targets HUD' || loaded.header_text !== 'TARGETS' || loaded.sections[0].label !== 'Overview') {
      throw new Error('created HUD did not load its saved fields');
    }
    if (loaded.generated_message !== buildZoneHudMessage(loaded) || !loaded.generated_message.includes('TARGETS')) {
      throw new Error('created HUD did not store its generated message');
    }
    updateZoneHudTemplateRow(guildId, '', created.id, { generated_message: '' }, 1500);
    if (backfillZoneHudGeneratedMessages() !== 1) throw new Error('old HUD generated message backfill missed a row');
    if (getZoneHudTemplateById(guildId, created.id)?.generated_message !== buildZoneHudMessage(loaded)) {
      throw new Error('old HUD generated message was not backfilled and stored');
    }
    if (listZoneHudTemplates(guildId).length !== 1) throw new Error('template list is wrong');
    let duplicateNameError = null;
    try {
      createZoneHudTemplate({ guildId, name: 'targets hud' });
    } catch (error) {
      duplicateNameError = error;
    }
    if (!(duplicateNameError instanceof ValidationError)) throw new Error('case-insensitive duplicate name was accepted');

    const updated = updateZoneHudTemplate({
      guildId,
      id: created.id,
      patch: { header_text: 'AIM', description_text_color: '#ef4444', sections: [] },
      actorId: 'staff-1',
      now: 2000,
    });
    if (updated.header_text !== 'AIM' || updated.description_text_color !== '#ef4444' || !updated.updated_at) {
      throw new Error('template update failed');
    }
    if (updated.generated_message !== buildZoneHudMessage(updated) || !updated.generated_message.includes('AIM')) {
      throw new Error('edited HUD did not update its stored generated message');
    }
    const copy = duplicateZoneHudTemplate({ guildId, id: created.id, name: 'Aim Copy', now: 3000 });
    if (!copy || copy.id === created.id || copy.header_text !== 'AIM' || copy.table !== undefined) {
      throw new Error('duplicate did not save a new template');
    }
    if (copy.generated_message !== buildZoneHudMessage(copy)) throw new Error('duplicate did not store its generated message');
    updateZoneHudTemplate({ guildId, id: copy.id, patch: { header_text: 'COPY ONLY' }, now: 3500 });
    if (getZoneHudTemplateById(guildId, created.id).header_text !== 'AIM') throw new Error('duplicate shares state with source');
    updateZoneHudTemplate({ guildId, id: created.id, patch: { badge_enabled: false, description: 'Welcome', sections: [] }, now: 3600 });

    // Deleting a template with an assignment is refused.
    const fake = new FakeHudServer(['Zone A']);
    const assigned = await applyZoneHudAssignment({
      guildId,
      templateId: created.id,
      zoneName: 'Zone A',
      connection: fake,
      now: 4000,
    });
    if (!assigned.ok) throw new Error('setup assignment failed');
    let guard = null;
    try {
      deleteZoneHudTemplate({ guildId, id: created.id });
    } catch (error) {
      guard = error;
    }
    if (!(guard instanceof ValidationError) || !/assigned to 1 zone/.test(guard.message)) {
      throw new Error(`assigned template delete was not blocked: ${guard?.message}`);
    }
    removeZoneHudAssignment({ guildId, zoneName: 'Zone A' });
    deleteZoneHudTemplate({ guildId, id: created.id });
    deleteZoneHudTemplate({ guildId, id: copy.id });
    if (listZoneHudTemplates(guildId).length !== 0) throw new Error('templates were not deleted');
    const actions = listZoneHudEvents(guildId, 100).map((entry) => entry.action);
    for (const action of ['create', 'update', 'duplicate', 'delete', 'assign', 'unassign']) {
      if (!actions.includes(action)) throw new Error(`missing HUD event log: ${action}`);
    }
    return true;
  });

  await okAsync('zone HUD message uses only native tags and each colour changes independently', async () => {
    const template = createZoneHudTemplate({
      guildId,
      name: 'Tag HUD',
      input: {
        header_enabled: true,
        header_text: 'TARGETS',
        header_text_color: '#ff0000',
        header_bg_enabled: true,
        header_bg_color: '#00ff00',
        header_bold: true,
        badge_enabled: true,
        badge_text: '2/3',
        badge_text_color: '#0000ff',
        badge_bg_color: '#ffff00',
        badge_bold: true,
        description: 'Welcome',
        description_text_color: '#00ffff',
        description_bold: false,
        label_color: '#ff00ff',
        accent_enabled: true,
        accent_color: '#ff8800',
        sections: 'Overview: Dynamic targets.',
      },
    });
    const message = buildZoneHudMessage(template);
    if (
      !message.startsWith('<mark=#00ff00><color=#ff0000><b>TARGETS</b></color></mark>') ||
      !message.includes('<mark=#ffff00><color=#0000ff><b> 2/3 </b></color></mark>') ||
      !message.includes('<color=#00ffff>Welcome</color>') ||
      !message.includes('<color=#ff00ff><b>Overview:</b></color>') ||
      !message.includes('<color=#ff8800>|</color>') ||
      /<size=|<align=|<mark=/i.test(message.replace(/<\/?mark(=[^>]+)?>/gi, ''))
    ) {
      throw new Error(`native message tags are wrong: ${message}`);
    }
    const allowed = /^(<b>|<\/b>|<color=#[0-9a-f]{6}>|<\/color>|<mark=#[0-9a-f]{6}>|<\/mark>|[ -~])+$/;
    if (!allowed.test(message)) throw new Error(`message has an unverified tag or character: ${message}`);

    let before = { ...template };
    for (const [field, info] of Object.entries(ZONE_HUD_COLOR_FIELDS)) {
      const hex = field === 'header_text' ? '#123456' : field === 'accent' ? '#654321' : '#abcdef';
      const updated = updateZoneHudTemplate({
        guildId,
        id: template.id,
        patch: { [info.column]: hex, accent_enabled: true },
      });
      if (updated[info.column] !== hex) throw new Error(`${field} colour did not save`);
      for (const [otherField, other] of Object.entries(ZONE_HUD_COLOR_FIELDS)) {
        if (otherField === field) continue;
        if (updated[other.column] !== before[other.column]) {
          throw new Error(`${field} changed ${otherField} too`);
        }
      }
      before = updated;
    }
    const hexUpdated = updateZoneHudTemplate({ guildId, id: template.id, patch: { badge_text_color: '#1a2b3c' } });
    if (hexUpdated.badge_text_color !== '#1a2b3c' || !buildZoneHudMessage(hexUpdated).includes('<color=#1a2b3c>')) {
      throw new Error('custom HEX colour did not reach the message');
    }
    deleteZoneHudTemplate({ guildId, id: template.id });
    return true;
  });

  await okAsync('zone HUD validation rejects long, empty, unsafe and unverified messages', async () => {
    const longTemplate = {
      header_enabled: true,
      header_text: 'HEADER',
      header_text_color: '#ffffff',
      header_bold: false,
      badge_enabled: false,
      description: 'D'.repeat(80),
      description_text_color: '#ffffff',
      description_bold: false,
      sections: [],
      accent_enabled: false,
      show_chat_message: true,
    };
    const check = zoneHudMessageCheck(longTemplate);
    if (check.valid || !check.error.includes(`cuts zone enter messages at ${ZONE_HUD_MESSAGE_MAX}`) || check.length <= ZONE_HUD_MESSAGE_MAX) {
      throw new Error(`over-limit HUD was not refused with the exact limit: ${check.error}`);
    }
    let commandError = null;
    try {
      buildZoneHudCommands(longTemplate, 'Targets');
    } catch (error) {
      commandError = error;
    }
    if (!(commandError instanceof ValidationError)) throw new Error('over-limit HUD still built commands');

    const cases = [
      ['', /empty/],
      ['<b>oops', /unclosed|unclosed < or >/],
      ['<size=20>big</size>', /unsupported tag/],
      ['<color=#fff>short</color>', /unsupported tag/],
      ['<b>bad</i>', /unsupported tag/],
      ['Hi [x]', /unsupported character/],
      ['Hi "x"', /unsupported character/],
      ['Hi \\ x', /unsupported character/],
      ['Héllo', /unsupported character/],
      ['<b>a < b</b>', /unsupported|unclosed/],
    ];
    for (const [message, pattern] of cases) {
      let error = null;
      try {
        validateZoneHudMessage(message);
      } catch (caught) {
        error = caught;
      }
      if (!(error instanceof ValidationError) || !pattern.test(error.message)) {
        throw new Error(`validation did not reject ${JSON.stringify(message)}: ${error?.message ?? 'accepted'}`);
      }
    }
    for (const input of [{ header_text: 'bad <tag>' }, { description: 'bad [bracket]' }, { badge_text: 'Héllo' }]) {
      let textError = null;
      try {
        createZoneHudTemplate({ guildId, name: `Bad ${Math.random()}`, input });
      } catch (error) {
        textError = error;
      }
      if (!(textError instanceof ValidationError)) throw new Error(`unsafe HUD text was accepted: ${JSON.stringify(input)}`);
    }
    return true;
  });

  ok('zone HUD commands quote the exact zone name, never create and keep showchatmessage optional', () => {
    const template = {
      header_enabled: true,
      header_text: 'TARGETS',
      header_text_color: '#ffffff',
      header_bold: true,
      badge_enabled: false,
      description: '',
      description_text_color: '#ffffff',
      description_bold: false,
      sections: [],
      accent_enabled: false,
      show_chat_message: false,
    };
    const { commands, message } = buildZoneHudCommands(template, 'Targets');
    return (
      message === '<color=#ffffff><b>TARGETS</b></color>' &&
      commands.length === 2 &&
      commands[0] === 'zones.editcustomzone "Targets" "showchatmessage" "0"' &&
      commands[1] === 'zones.editcustomzone "Targets" "entermessage" "<color=#ffffff><b>TARGETS</b></color>"' &&
      !commands.some((command) => /createcustomzone|deletecustomzone|createcustom/i.test(command))
    );
  });

  ok('zone HUD info parser reads the live console format', () => {
    const parsed = parseZoneHudInfo(
      'Name [Targets] Enabled [True] Show Chat Message [True] Enter Message [<b>TARGETS</b>] Leave Message []',
    );
    const missing = parseZoneHudInfo('[CustomZoneInfo] Could not find zone [Gone]');
    return parsed.found && parsed.showChatMessage === true && parsed.enterMessage === '<b>TARGETS</b>' && missing.found === false;
  });

  // --- preview pixels -----------------------------------------------------
  await okAsync('zone HUD preview PNG renders each element in its own colour', async () => {
    const template = createZoneHudTemplate({
      guildId,
      name: 'Preview HUD',
      input: {
        header_enabled: true,
        header_text: 'TARGETS',
        header_text_color: '#ff0000',
        header_bg_enabled: true,
        header_bg_color: '#00ff00',
        header_bold: true,
        header_font_size: 150,
        badge_enabled: true,
        badge_text: '2/3',
        badge_text_color: '#0000ff',
        badge_bg_color: '#ffff00',
        badge_bold: true,
        description: 'Welcome to the zone.',
        description_text_color: '#00ffff',
        description_bold: false,
        label_color: '#ff00ff',
        accent_enabled: true,
        accent_color: '#ff8800',
        sections: [{ label: 'Overview', text: 'Dynamic targets.' }],
      },
    });
    const png = renderZoneHudPreview(template);
    if (!Buffer.isBuffer(png) || png.subarray(1, 4).toString() !== 'PNG') throw new Error('preview is not a PNG');
    const pixels = await pngPixels(png);
    const colours = {
      headerText: [255, 0, 0],
      headerBackground: [0, 255, 0],
      badgeText: [0, 0, 255],
      badgeBackground: [255, 255, 0],
      descriptionText: [0, 255, 255],
      label: [255, 0, 255],
      accent: [255, 136, 0],
    };
    for (const [name, [r, g, b]] of Object.entries(colours)) {
      const count = pixels.countColor(r, g, b);
      if (count < 20) throw new Error(`preview colour ${name} (${r},${g},${b}) has only ${count} exact pixels`);
    }
    const green = pixels.colorBox(0, 255, 0);
    const yellow = pixels.colorBox(255, 255, 0);
    if (!green || !yellow || !(yellow.y > green.y) || pixels.height <= green.height) {
      throw new Error('preview did not stack header, badge and body');
    }

    const recoloured = updateZoneHudTemplate({ guildId, id: template.id, patch: { description_text_color: '#123456' } });
    const changed = await pngPixels(renderZoneHudPreview(recoloured));
    if (changed.countColor(0, 255, 255) !== 0 || changed.countColor(0x12, 0x34, 0x56) < 20) {
      throw new Error('preview did not update a changed description colour');
    }
    deleteZoneHudTemplate({ guildId, id: template.id });
    return true;
  });

  // --- apply, read-back, retry, confirmation, sync, removal --------------
  await okAsync('zone HUD applies to existing zones only after server read-back and logs every change', async () => {
    const zoneGuild = `${GUILD}zhapply`;
    ensureGuild({ id: zoneGuild, name: 'Zone HUD Apply Smoke' });
    const template = createZoneHudTemplate({
      guildId: zoneGuild,
      name: 'Targets HUD',
      input: {
        header_enabled: true,
        header_text: 'ZONE',
        header_bold: true,
        description: 'Welcome.',
        description_bold: false,
      },
    });
    const other = createZoneHudTemplate({
      guildId: zoneGuild,
      name: 'Arena HUD',
      input: { header_enabled: true, header_text: 'ARENA', header_bold: true, description: 'Fight.', badge_enabled: false },
    });
    const fake = new FakeHudServer(['Targets', 'Aim Training', 'PVP Arena', 'Safe Zone', 'Building Zone', 'Custom Zone 6']);
    const check = zoneHudMessageCheck(template);
    if (!check.valid) throw new Error(`test HUD is not valid: ${check.error}`);

    let offlineError = null;
    try {
      await applyZoneHudAssignment({ guildId: zoneGuild, templateId: template.id, zoneName: 'Targets', connection: { connected: false } });
    } catch (error) {
      offlineError = error;
    }
    if (!(offlineError instanceof ValidationError) || !/not connected/.test(offlineError.message)) {
      throw new Error('offline apply was not refused');
    }

    let missingError = null;
    try {
      await applyZoneHudAssignment({ guildId: zoneGuild, templateId: template.id, zoneName: 'No Such Zone', connection: fake });
    } catch (error) {
      missingError = error;
    }
    if (!(missingError instanceof ValidationError) || !/not on the server anymore/.test(missingError.message) || fake.forbidden.length > 0) {
      throw new Error('missing zone was not refused safely');
    }

    const applied = await applyZoneHudAssignment({
      guildId: zoneGuild,
      templateId: template.id,
      zoneName: 'Targets',
      connection: fake,
      actorId: 'owner-1',
      now: 5000,
    });
    if (!applied.ok || applied.needsConfirmation || applied.assignment.status !== 'active') {
      throw new Error('apply did not become active');
    }
    if (fake.zones.get('Targets').enterMessage !== check.message || fake.zones.get('Targets').showChatMessage !== true) {
      throw new Error('server state does not match the applied HUD');
    }
    const editCommands = fake.sent.filter((command) => command.startsWith('zones.editcustomzone'));
    if (
      editCommands.length !== 2 ||
      editCommands[0] !== 'zones.editcustomzone "Targets" "showchatmessage" "1"' ||
      editCommands[1] !== `zones.editcustomzone "Targets" "entermessage" "${check.message}"` ||
      fake.forbidden.length > 0
    ) {
      throw new Error(`wrong native commands: ${editCommands.join(' | ')}`);
    }

    // One HUD on another zone; a different HUD on a third zone.
    const appliedAim = await applyZoneHudAssignment({
      guildId: zoneGuild,
      templateId: template.id,
      zoneName: 'Aim Training',
      connection: fake,
      now: 6000,
    });
    const appliedArena = await applyZoneHudAssignment({
      guildId: zoneGuild,
      templateId: other.id,
      zoneName: 'PVP Arena',
      connection: fake,
      now: 7000,
    });
    if (!appliedAim.ok || !appliedArena.ok) throw new Error('multi-zone assignments failed');
    const assignments = listZoneHudAssignments(zoneGuild);
    if (
      assignments.length !== 3 ||
      assignments.filter((entry) => entry.template_id === template.id).length !== 2 ||
      fake.zones.get('Aim Training').enterMessage !== check.message ||
      fake.zones.get('PVP Arena').enterMessage !== zoneHudMessageCheck(other).message ||
      fake.zones.get('Aim Training').enterMessage === fake.zones.get('PVP Arena').enterMessage
    ) {
      throw new Error('different zones did not keep their assigned HUDs');
    }

    // Edit + reapply updates the server and stays active.
    updateZoneHudTemplate({ guildId: zoneGuild, id: template.id, patch: { description: 'Welcome back.' }, now: 8000 });
    const editedMessage = zoneHudMessageCheck(getZoneHudTemplateById(zoneGuild, template.id)).message;
    const staleSync = await syncZoneHudAssignments({ guildId: zoneGuild, connection: fake, now: 8100 });
    if (staleSync.assignments.find((entry) => entry.zone_name === 'Targets').status !== 'stale') {
      throw new Error('changed HUD was not marked stale before reapply');
    }
    const reapplied = await applyZoneHudAssignment({
      guildId: zoneGuild,
      templateId: template.id,
      zoneName: 'Targets',
      connection: fake,
      now: 9000,
    });
    if (!reapplied.ok || reapplied.assignment.status !== 'active' || fake.zones.get('Targets').enterMessage !== editedMessage) {
      throw new Error('edited HUD was not reapplied');
    }

    // Retry a transient connection failure.
    updateZoneHudTemplate({ guildId: zoneGuild, id: template.id, patch: { description: 'Retry.' }, now: 9500 });
    fake.failNext = 'throw';
    const retried = await applyZoneHudAssignment({
      guildId: zoneGuild,
      templateId: template.id,
      zoneName: 'Aim Training',
      connection: fake,
      retryAttempts: 3,
      retryDelayMs: 0,
      now: 10000,
    });
    if (!retried.ok || fake.failNext !== null || retried.assignment.status !== 'active') {
      throw new Error('transient connection failure did not retry');
    }

    // Confirmation before overwriting a conflicting assignment or a foreign message.
    const conflicting = await applyZoneHudAssignment({
      guildId: zoneGuild,
      templateId: other.id,
      zoneName: 'Targets',
      connection: fake,
      now: 11000,
    });
    if (!conflicting.needsConfirmation || conflicting.ok || fake.zones.get('Targets').enterMessage !== editedMessage) {
      throw new Error('conflicting assignment was overwritten without confirmation');
    }
    const confirmedReplace = await applyZoneHudAssignment({
      guildId: zoneGuild,
      templateId: other.id,
      zoneName: 'Targets',
      connection: fake,
      confirmOverwrite: true,
      now: 12000,
    });
    if (!confirmedReplace.ok || confirmedReplace.assignment.template_id !== other.id) {
      throw new Error('confirmed replacement failed');
    }

    fake.zones.get('Building Zone').enterMessage = 'Hand written message';
    const foreign = await applyZoneHudAssignment({
      guildId: zoneGuild,
      templateId: template.id,
      zoneName: 'Building Zone',
      connection: fake,
      now: 13000,
    });
    if (!foreign.needsConfirmation || foreign.currentMessage !== 'Hand written message' || fake.zones.get('Building Zone').showChatMessage) {
      throw new Error('foreign zone message was overwritten without confirmation');
    }
    const confirmedForeign = await applyZoneHudAssignment({
      guildId: zoneGuild,
      templateId: template.id,
      zoneName: 'Building Zone',
      connection: fake,
      confirmOverwrite: true,
      now: 14000,
    });
    if (!confirmedForeign.ok) throw new Error('confirmed foreign overwrite failed');

    // Server refusal is reported exactly and never marked active.
    fake.failNext = 'Command failed: invalid formatting tag <size=20>';
    let rejected = null;
    try {
      await applyZoneHudAssignment({
        guildId: zoneGuild,
        templateId: template.id,
        zoneName: 'Safe Zone',
        connection: fake,
        now: 15000,
      });
    } catch (error) {
      rejected = error;
    }
    if (!(rejected instanceof ValidationError) || !rejected.message.includes('invalid formatting tag <size=20>')) {
      throw new Error(`server refusal was not reported exactly: ${rejected?.message}`);
    }
    if (listZoneHudAssignments(zoneGuild).some((entry) => entry.zone_name === 'Safe Zone')) {
      throw new Error('failed new assignment was saved as active');
    }

    // Read-back mismatch (server stores something else) is an error, not active.
    fake.truncateEnterChars = zoneHudMessageCheck(getZoneHudTemplateById(zoneGuild, template.id)).message.length - 1;
    let mismatch = null;
    try {
      await applyZoneHudAssignment({
        guildId: zoneGuild,
        templateId: template.id,
        zoneName: 'Targets',
        connection: fake,
        confirmOverwrite: true,
        now: 16000,
      });
    } catch (error) {
      mismatch = error;
    }
    fake.truncateEnterChars = null;
    if (!(mismatch instanceof ValidationError) || !/did not store the HUD message as sent/.test(mismatch.message)) {
      throw new Error(`read-back mismatch was not refused: ${mismatch?.message}`);
    }
    const targetsAfterMismatch = listZoneHudAssignments(zoneGuild).find((entry) => entry.zone_name === 'Targets');
    if (targetsAfterMismatch?.status !== 'stale' || targetsAfterMismatch?.template_id !== other.id) {
      throw new Error('failed replacement did not keep the old assignment as stale');
    }

    // Externally deleted zone becomes invalid and is never recreated.
    fake.zones.delete('Aim Training');
    let goneError = null;
    try {
      await applyZoneHudAssignment({
        guildId: zoneGuild,
        templateId: template.id,
        zoneName: 'Aim Training',
        connection: fake,
        now: 17000,
      });
    } catch (error) {
      goneError = error;
    }
    const goneRow = listZoneHudAssignments(zoneGuild).find((entry) => entry.zone_name === 'Aim Training');
    if (
      !(goneError instanceof ValidationError) ||
      !/did not recreate it/.test(goneError.message) ||
      goneRow?.status !== 'invalid' ||
      fake.forbidden.length > 0
    ) {
      throw new Error('deleted zone was not marked invalid without recreation');
    }

    // Remove only the assignment; the zone and its message stay in game.
    const beforeRemove = fake.zones.get('Targets').enterMessage;
    removeZoneHudAssignment({ guildId: zoneGuild, zoneName: 'Targets', now: 18000 });
    if (
      listZoneHudAssignments(zoneGuild).some((entry) => entry.zone_name === 'Targets') ||
      fake.zones.get('Targets').enterMessage !== beforeRemove ||
      !fake.zones.has('Targets') ||
      fake.forbidden.length > 0
    ) {
      throw new Error('removing an assignment changed the zone or left the row');
    }

    // Assignments survive a disconnect, and a fresh connection syncs them again.
    const savedBefore = listZoneHudAssignments(zoneGuild);
    const offlineSync = await syncZoneHudAssignments({ guildId: zoneGuild, connection: { connected: false }, now: 19000 });
    if (offlineSync.synced || offlineSync.assignments.length !== savedBefore.length || offlineSync.zones !== null) {
      throw new Error('assignments did not persist while disconnected');
    }
    const fresh = new FakeHudServer(['Targets', 'Aim Training', 'PVP Arena', 'Safe Zone', 'Building Zone', 'Custom Zone 6']);
    for (const [name, state] of fake.zones.entries()) fresh.zones.set(name, { ...state });
    fresh.zones.delete('Aim Training');
    fresh.zones.delete('Targets');
    const reconnectSync = await syncZoneHudAssignments({ guildId: zoneGuild, connection: fresh, now: 20000 });
    const rowArena = reconnectSync.assignments.find((entry) => entry.zone_name === 'PVP Arena');
    const rowBuilding = reconnectSync.assignments.find((entry) => entry.zone_name === 'Building Zone');
    const rowAim = reconnectSync.assignments.find((entry) => entry.zone_name === 'Aim Training');
    if (!reconnectSync.synced || rowArena?.status !== 'active' || rowBuilding?.status !== 'active' || rowAim?.status !== 'invalid') {
      throw new Error(
        `reconnect sync wrong: arena=${rowArena?.status} building=${rowBuilding?.status} aim=${rowAim?.status}`,
      );
    }
    const actions = listZoneHudEvents(zoneGuild, 200).map((entry) => entry.action);
    for (const action of ['assign', 'reapply', 'replace', 'apply_failed', 'invalid', 'unassign']) {
      if (!actions.includes(action)) throw new Error(`missing apply event log: ${action}`);
    }
    if (fake.forbidden.length > 0 || fresh.forbidden.length > 0) {
      throw new Error(`forbidden zone change was attempted: ${[...fake.forbidden, ...fresh.forbidden].join(' | ')}`);
    }
    return true;
  });

  // --- component editor and panel ----------------------------------------
  await okAsync('zone HUD component creates, edits, colours, duplicates, previews and assigns through the panel', async () => {
    const panelGuild = `${GUILD}zhpanel`;
    ensureGuild({ id: panelGuild, name: 'Zone HUD Panel Smoke' });
    const fake = new FakeHudServer(['Targets', 'Aim Training', 'PVP Arena', 'Safe Zone', 'Building Zone', 'Custom Zone 6'], {
      'Safe Zone': { enterMessage: 'Hand written message' },
    });
    const previous = runtime.rconManager;
    runtime.rconManager = { connectionFor: (id) => (id === panelGuild ? fake : null) };
    try {
      // New via modal.
      const newCtx = modalCtx(makeCtx, ['new'], { text: { name: 'Targets HUD' }, guildId: panelGuild });
      await handler.execute(newCtx);
      const createdPanel = newCtx.panelCalls[0];
      if (createdPanel?.id !== 'zonehud' || !createdPanel.params.templateId) throw new Error('new modal did not open the template');
      const template = getZoneHudTemplateById(panelGuild, createdPanel.params.templateId);
      if (!template || template.name !== 'Targets HUD') throw new Error('new modal did not save the HUD');

      // Edit header, badge and body via modal selects/text.
      const headerCtx = modalCtx(makeCtx, ['edit-header', String(template.id)], {
        text: { header_text: 'TARGETS', header_font_size: '140' },
        selects: { header_enabled: ['1'], header_bold: ['1'], header_bg_enabled: ['0'] },
        guildId: panelGuild,
      });
      await handler.execute(headerCtx);
      let current = getZoneHudTemplateById(panelGuild, template.id);
      if (
        current.header_text !== 'TARGETS' ||
        current.header_font_size !== 140 ||
        current.header_enabled !== true ||
        current.header_bold !== true ||
        current.header_bg_enabled !== false ||
        !buildZoneHudMessage(current).includes('<color=#ffffff><b>TARGETS</b></color>')
      ) {
        throw new Error('header modal did not save its settings');
      }

      const badgeCtx = modalCtx(makeCtx, ['edit-badge', String(template.id)], {
        text: { badge_text: '2/3' },
        selects: { badge_enabled: ['1'], badge_bold: ['1'] },
        guildId: panelGuild,
      });
      await handler.execute(badgeCtx);
      current = getZoneHudTemplateById(panelGuild, template.id);
      if (!current.badge_enabled || !buildZoneHudMessage(current).includes('<b> 2/3 </b>')) {
        throw new Error('badge modal did not save its settings');
      }

      const bodyCtx = modalCtx(makeCtx, ['edit-body', String(template.id)], {
        text: {
          description: 'Short range shooting.',
          description_font_size: '80',
          sections: 'Overview: Dynamic targets.\nRewards: 5 coins per target.',
        },
        selects: { description_bold: ['0'], show_chat_message: ['0'] },
        guildId: panelGuild,
      });
      await handler.execute(bodyCtx);
      current = getZoneHudTemplateById(panelGuild, template.id);
      if (
        current.description !== 'Short range shooting.' ||
        current.description_font_size !== 80 ||
        current.sections.length !== 2 ||
        current.sections[1].label !== 'Rewards' ||
        current.show_chat_message !== false ||
        !buildZoneHudMessage(current).includes('<color=#ffffff>Short range shooting.</color>')
      ) {
        throw new Error('body modal did not save its settings');
      }
      const bodyMessage = buildZoneHudMessage(current);

      // Colours through the element picker, palette, custom HEX and accent toggle.
      let before = { ...current };
      for (const [field, info] of Object.entries(ZONE_HUD_COLOR_FIELDS)) {
        const hex = ZONE_HUD_PALETTE.find((entry) => entry.hex !== before[info.column])?.hex ?? '#123456';
        const colorCtx = componentCtx(makeCtx, panelGuild, ['colorpick', String(template.id), field], [hex]);
        ctxConnectionSetup(colorCtx, fake, panelGuild);
        await handler.execute(colorCtx);
        const updated = getZoneHudTemplateById(panelGuild, template.id);
        if (updated[info.column] !== hex || colorCtx.panelCalls[0]?.params?.view !== 'colors') {
          throw new Error(`colour picker did not save ${field}`);
        }
        for (const [otherField, other] of Object.entries(ZONE_HUD_COLOR_FIELDS)) {
          if (otherField === field) continue;
          if (updated[other.column] !== before[other.column]) throw new Error(`colour picker for ${field} changed ${otherField}`);
        }
        before = updated;
      }
      const hexCtx = modalCtx(makeCtx, ['customhex', String(template.id), 'badge_text'], { text: { hex: '#1a2b3c' }, guildId: panelGuild });
      await handler.execute(hexCtx);
      current = getZoneHudTemplateById(panelGuild, template.id);
      if (current.badge_text_color !== '#1a2b3c') throw new Error('custom HEX modal did not save the badge text colour');

      const accentCtx = componentCtx(makeCtx, panelGuild, ['accent', String(template.id)]);
      await handler.execute(accentCtx);
      const toggled = getZoneHudTemplateById(panelGuild, template.id);
      if (toggled.accent_enabled === current.accent_enabled) throw new Error('accent toggle did not change');
      const accentBefore = current.accent_color;
      if (toggled.accent_color !== accentBefore || !buildZoneHudMessage(toggled).includes(`<color=${toggled.accent_color}>|</color>`)) {
        throw new Error('accent toggle did not change only accent_enabled');
      }

      // Preview button sends a PNG and marks it as an approximation.
      const previewCtx = componentCtx(makeCtx, panelGuild, ['preview', String(template.id)]);
      await handler.execute(previewCtx);
      const previewPayload = previewCtx.replies[0];
      const previewDescription = embedText(previewPayload?.embeds?.[0]);
      const previewFile = previewPayload?.files?.[0];
      if (
        !previewFile ||
        previewFile.name !== ZONE_HUD_PREVIEW_FILE ||
        !Buffer.isBuffer(previewFile.attachment) ||
        previewFile.attachment.subarray(1, 4).toString() !== 'PNG' ||
        !previewDescription.includes('dashboard approximation') ||
        previewPayload?.embeds?.[0]?.data?.image?.url !== `attachment://${ZONE_HUD_PREVIEW_FILE}`
      ) {
        throw new Error('preview button did not send the marked PNG');
      }

      // Duplicate via modal and delete through the confirmation buttons.
      const dupCtx = modalCtx(makeCtx, ['duplicate', String(template.id)], { text: { name: 'Copy HUD' }, guildId: panelGuild });
      await handler.execute(dupCtx);
      const copyId = dupCtx.panelCalls[0]?.params?.templateId;
      const copy = getZoneHudTemplateById(panelGuild, copyId);
      if (!copy || copy.name !== 'Copy HUD' || copy.id === template.id) throw new Error('duplicate modal failed');
      const openDuplicate = componentCtx(makeCtx, panelGuild, ['open', String(copyId)]);
      await handler.execute(openDuplicate);
      if (String(openDuplicate.panelCalls[0]?.params?.templateId) !== String(copyId)) throw new Error('template select/open failed');

      const deleteAskCtx = componentCtx(makeCtx, panelGuild, ['delete', String(copyId)]);
      await handler.execute(deleteAskCtx);
      const confirmButton = allComponents(deleteAskCtx.replies[0]).find((entry) =>
        String(entry.custom_id).endsWith(`deleteconfirm:${copyId}`),
      );
      if (!confirmButton) throw new Error('delete did not ask for confirmation');
      const deleteDoCtx = componentCtx(makeCtx, panelGuild, ['deleteconfirm', String(copyId)]);
      await handler.execute(deleteDoCtx);
      if (getZoneHudTemplateById(panelGuild, copyId)) throw new Error('confirmed delete did not remove the HUD');

      // Panel editor and assignment view render live zone names and preview PNG.
      const editor = await renderPanel({ registry, runtime, makeCtx, guildId: panelGuild, connection: fake, params: { templateId: template.id } });
      const editorText = embedText(editor.embeds[0]);
      if (
        !editorText.includes('HUD designs (1)') ||
        !editorText.includes('Native message') ||
        !editorText.includes('Zone assignments (0)') ||
        !editorText.includes('font size change the dashboard preview only') ||
        !editorText.includes('Header alignment is not supported') ||
        editor.files?.[0]?.attachment?.subarray(1, 4).toString() !== 'PNG' ||
        editor.components.length > 5
      ) {
        throw new Error('editor panel is missing a section, note or preview');
      }
      for (const rowData of componentRows(editor)) {
        if (rowData.components.filter((entry) => entry.type === 3).length > 1) throw new Error('two selects share one action row');
      }
      assertUniqueCustomIds(editor, 'editor panel');
      const noZoneAssign = await renderPanel({
        registry,
        runtime,
        makeCtx,
        guildId: panelGuild,
        connection: fake,
        params: { view: 'assign', templateId: String(template.id), zonePage: 1 },
      });
      assertUniqueCustomIds(noZoneAssign, 'assign panel without a selected zone');

      // Apply through the button, then reapply after an edit, then confirm overwrite and remove.
      const small = createZoneHudTemplate({
        guildId: panelGuild,
        name: 'Small HUD',
        input: { header_enabled: true, header_text: 'ZONE', header_bold: true, description: 'Welcome.' },
      });
      const targetCode = encodeZoneName('Targets');

      const assignView = await renderPanel({
        registry,
        runtime,
        makeCtx,
        guildId: panelGuild,
        connection: fake,
        params: { view: 'assign', templateId: String(small.id), zonePage: 1, selectedZone: targetCode },
      });
      const zoneSelect = allComponents(assignView).find((entry) => String(entry.custom_id).includes(':zone:'));
      const zoneLabels = (zoneSelect?.options ?? []).map((option) => option.label);
      const assignButton = allComponents(assignView).find((entry) => String(entry.custom_id).includes(':assign:'));
      const removeButton = allComponents(assignView).find((entry) => String(entry.custom_id).includes(':remove:'));
      assertUniqueCustomIds(assignView, 'assign panel with a selected zone');
      if (
        !zoneSelect ||
        !['Targets', 'Aim Training', 'PVP Arena', 'Safe Zone', 'Building Zone', 'Custom Zone 6'].every((name) => zoneLabels.includes(name)) ||
        !assignButton ||
        assignButton.disabled ||
        !removeButton ||
        !removeButton.disabled ||
        !embedText(assignView.embeds[0]).includes('**Selected zone:** Targets') ||
        assignView.components.length > 5
      ) {
        throw new Error(`assignment view is wrong: zones=${zoneLabels.join(',')}`);
      }
      const assignCtx = componentCtx(makeCtx, panelGuild, ['assign', String(small.id), targetCode]);
      ctxConnectionSetup(assignCtx, fake, panelGuild);
      await handler.execute(assignCtx);
      const assignedNotice = assignCtx.panelCalls[0]?.params?.notice ?? '';
      if (
        assignCtx.panelCalls[0]?.params?.view !== 'assign' ||
        !assignedNotice.includes('server confirmed') ||
        !assignedNotice.includes('Active') ||
        listZoneHudAssignments(panelGuild)[0]?.status !== 'active' ||
        fake.zones.get('Targets').enterMessage !== zoneHudMessageCheck(small).message
      ) {
        throw new Error(`assign button failed: ${assignedNotice}`);
      }
      const assignViewAfter = await renderPanel({
        registry,
        runtime,
        makeCtx,
        guildId: panelGuild,
        connection: fake,
        params: { view: 'assign', templateId: String(small.id), zonePage: 1, selectedZone: targetCode },
      });
      const afterText = embedText(assignViewAfter.embeds[0]);
      if (!afterText.includes('Targets | Small HUD | Active | Edit / Remove')) {
        throw new Error('assignment table does not show the active row');
      }
      const reapplyButton = allComponents(assignViewAfter).find((entry) => String(entry.custom_id).includes(':assign:'));
      const removeActive = allComponents(assignViewAfter).find((entry) => String(entry.custom_id).includes(':remove:'));
      if (reapplyButton?.label !== 'Reapply HUD' || removeActive?.disabled) {
        throw new Error('selected active zone does not show reapply/remove actions');
      }
      const assignedEditor = await renderPanel({
        registry,
        runtime,
        makeCtx,
        guildId: panelGuild,
        connection: fake,
        params: { templateId: String(small.id) },
      });
      const deleteButton = allComponents(assignedEditor).find((entry) => String(entry.custom_id).includes(':delete:'));
      if (!deleteButton?.disabled) throw new Error('delete button is enabled for an assigned HUD');
      let deleteBlocked = null;
      try {
        await handler.execute(componentCtx(makeCtx, panelGuild, ['deleteconfirm', String(small.id)]));
      } catch (error) {
        deleteBlocked = error;
      }
      if (!(deleteBlocked instanceof ValidationError)) throw new Error('component deleted an assigned HUD');

      updateZoneHudTemplate({ guildId: panelGuild, id: small.id, patch: { description: 'Welcome back.' } });
      const smallMessage = zoneHudMessageCheck(getZoneHudTemplateById(panelGuild, small.id)).message;
      const reapplyCtx = componentCtx(makeCtx, panelGuild, ['assign', String(small.id), targetCode]);
      ctxConnectionSetup(reapplyCtx, fake, panelGuild);
      await handler.execute(reapplyCtx);
      if (
        !reapplyCtx.panelCalls[0]?.params?.notice?.includes('Applied') ||
        fake.zones.get('Targets').enterMessage !== smallMessage
      ) {
        throw new Error('reapply button did not update the server');
      }

      // Foreign message needs confirmation in the UI.
      const safeCode = encodeZoneName('Safe Zone');
      const confirmFirst = componentCtx(makeCtx, panelGuild, ['assign', String(small.id), safeCode]);
      ctxConnectionSetup(confirmFirst, fake, panelGuild);
      await handler.execute(confirmFirst);
      const confirmPayload = confirmFirst.replies[0];
      const confirmText = embedText(confirmPayload?.embeds?.[0]);
      const confirmApply = allComponents(confirmPayload).find((entry) =>
        String(entry.custom_id).startsWith(customId('zonehud', 'confirmapply', small.id, safeCode)),
      );
      if (
        !confirmText.includes('Hand written message') ||
        !confirmApply ||
        fake.zones.get('Safe Zone').enterMessage !== 'Hand written message' ||
        listZoneHudAssignments(panelGuild).some((entry) => entry.zone_name === 'Safe Zone')
      ) {
        throw new Error('confirmation UI was skipped or changed the zone early');
      }
      const confirmCtx = componentCtx(makeCtx, panelGuild, ['confirmapply', String(small.id), safeCode]);
      ctxConnectionSetup(confirmCtx, fake, panelGuild);
      await handler.execute(confirmCtx);
      if (
        !confirmCtx.panelCalls[0]?.params?.notice?.includes('Applied') ||
        fake.zones.get('Safe Zone').enterMessage !== smallMessage ||
        listZoneHudAssignments(panelGuild).find((entry) => entry.zone_name === 'Safe Zone')?.status !== 'active'
      ) {
        throw new Error('confirm overwrite UI did not apply');
      }

      const removeCtx = componentCtx(makeCtx, panelGuild, ['remove', String(small.id), safeCode]);
      ctxConnectionSetup(removeCtx, fake, panelGuild);
      await handler.execute(removeCtx);
      if (
        !removeCtx.panelCalls[0]?.params?.notice?.includes('Removed') ||
        listZoneHudAssignments(panelGuild).some((entry) => entry.zone_name === 'Safe Zone') ||
        !fake.zones.has('Safe Zone') ||
        fake.zones.get('Safe Zone').enterMessage !== smallMessage
      ) {
        throw new Error('remove button did not only remove the assignment');
      }
      if (fake.forbidden.length > 0) throw new Error('panel attempted a forbidden zone change');
    } finally {
      runtime.rconManager = previous;
    }
    return true;
  });

  await okAsync('zone HUD assignment dropdown pages through more than 25 real zones', async () => {
    const pageGuild = `${GUILD}zhpage`;
    ensureGuild({ id: pageGuild, name: 'Zone HUD Page Smoke' });
    const names = Array.from({ length: 30 }, (_, index) => `Zone ${String(index + 1).padStart(2, '0')}`);
    const fake = new FakeHudServer(names);
    const template = createZoneHudTemplate({
      guildId: pageGuild,
      name: 'Page HUD',
      input: { header_enabled: true, header_text: 'ZONE', description: '' },
    });
    const page1 = await renderPanel({ registry, runtime, makeCtx, guildId: pageGuild, connection: fake, params: { view: 'assign', templateId: String(template.id), zonePage: 1 } });
    const page2 = await renderPanel({ registry, runtime, makeCtx, guildId: pageGuild, connection: fake, params: { view: 'assign', templateId: String(template.id), zonePage: 2 } });
    const options1 = allComponents(page1).find((entry) => String(entry.custom_id).includes(':zone:'))?.options ?? [];
    const options2 = allComponents(page2).find((entry) => String(entry.custom_id).includes(':zone:'))?.options ?? [];
    if (options1.length !== 25 || options2.length !== 5 || options2[0]?.label !== 'Zone 26' || !embedText(page2.embeds[0]).includes('Page 2/2')) {
      throw new Error(`zone pagination is wrong: page1=${options1.length} page2=${options2.length} first=${options2[0]?.label}`);
    }
    await handler.execute(componentCtx(makeCtx, pageGuild, ['zone', String(template.id), '2'], [encodeZoneName('Zone 30')]));
    return true;
  });

  // --- /clearzones protection --------------------------------------------
  await okAsync('/clearzones refuses protected HUD zones and skips them in bulk deletes', async () => {
    const clearGuild = `${GUILD}zhclear`;
    ensureGuild({ id: clearGuild, name: 'Zone HUD Clear Smoke' });
    const fake = new FakeHudServer(['Zone Protected', 'Zone Open', 'Other Zone']);
    fake.allowDelete = true;
    const template = createZoneHudTemplate({
      guildId: clearGuild,
      name: 'Protected HUD',
      input: { header_enabled: true, header_text: 'SAFE', description: 'Stay.' },
    });
    await applyZoneHudAssignment({ guildId: clearGuild, templateId: template.id, zoneName: 'Zone Protected', connection: fake });
    fake.sent.length = 0;

    const makeClearCtx = (options) => {
      const ctx = makeCtx();
      ctx.guildId = clearGuild;
      ctx.grants = new Set(['admin']);
      ctx.option = (name) => options[name] ?? null;
      ctx.defer = async () => {};
      ctx.replies = [];
      ctx.reply = async (payload) => {
        ctx.replies.push(payload);
        return payload;
      };
      return ctx;
    };
    const previous = runtime.rconManager;
    runtime.rconManager = { connectionFor: (id) => (id === clearGuild ? fake : null) };
    try {
      const command = registry.commands.get('clearzones');
      let blocked = null;
      try {
        await command.execute(makeClearCtx({ name: 'Zone Protected' }));
      } catch (error) {
        blocked = error;
      }
      if (
        !(blocked instanceof ValidationError) ||
        !/protected/.test(blocked.message) ||
        !fake.zones.has('Zone Protected') ||
        fake.sent.some((entry) => entry.startsWith('zones.deletecustomzone'))
      ) {
        throw new Error('named protected zone was not refused');
      }

      const prefixCtx = makeClearCtx({ prefix: 'Zone' });
      await command.execute(prefixCtx);
      const prefixText = embedText(prefixCtx.replies[0]?.embeds?.[0]);
      const deletedByPrefix = fake.sent.filter((entry) => entry.startsWith('zones.deletecustomzone'));
      if (
        !fake.zones.has('Zone Protected') ||
        fake.zones.has('Zone Open') ||
        deletedByPrefix.length !== 1 ||
        deletedByPrefix[0] !== 'zones.deletecustomzone "Zone Open"' ||
        !prefixText.includes('Protected HUD-assigned zones kept')
      ) {
        throw new Error(`prefix delete protection failed: ${deletedByPrefix.join(' | ')}`);
      }

      fake.sent.length = 0;
      const wipeCtx = makeClearCtx({ confirm: true });
      await command.execute(wipeCtx);
      const wipeText = embedText(wipeCtx.replies[0]?.embeds?.[0]);
      const deletedByWipe = fake.sent.filter((entry) => entry.startsWith('zones.deletecustomzone'));
      if (
        !fake.zones.has('Zone Protected') ||
        fake.zones.has('Other Zone') ||
        deletedByWipe.length !== 1 ||
        deletedByWipe[0] !== 'zones.deletecustomzone "Other Zone"' ||
        !wipeText.includes('Protected HUD-assigned zones kept')
      ) {
        throw new Error(`full wipe protection failed: ${deletedByWipe.join(' | ')}`);
      }
    } finally {
      runtime.rconManager = previous;
    }
    return true;
  });

  await okAsync('failed HUD replace keeps the old assignment and restores the chat flag', async () => {
    const g = `${GUILD}zhfail`;
    ensureGuild({ id: g, name: 'Zone HUD Failed Replace Smoke' });
    const fake = new FakeHudServer(['Targets']);
    const first = createZoneHudTemplate({
      guildId: g,
      name: 'HUD A',
      input: { header_text: 'AAA', description: 'Old.' },
    });
    const second = createZoneHudTemplate({
      guildId: g,
      name: 'HUD B',
      input: { header_text: 'BBB', description: 'New.' },
    });
    await applyZoneHudAssignment({ guildId: g, templateId: first.id, zoneName: 'Targets', connection: fake, now: 100 });
    const firstMessage = zoneHudMessageCheck(first).message;

    // Fail on the first command: nothing changes on the server or the assignment.
    fake.failSettingOnce = { setting: 'showchatmessage', reply: 'Command failed: show chat refused' };
    let firstError = null;
    try {
      await applyZoneHudAssignment({
        guildId: g,
        templateId: second.id,
        zoneName: 'Targets',
        connection: fake,
        confirmOverwrite: true,
        now: 200,
      });
    } catch (error) {
      firstError = error;
    }
    let row = listZoneHudAssignments(g).find((entry) => entry.zone_name === 'Targets');
    if (
      !(firstError instanceof ValidationError) ||
      !firstError.message.includes('show chat refused') ||
      row?.template_id !== first.id ||
      row?.status !== 'active' ||
      fake.zones.get('Targets').enterMessage !== firstMessage ||
      fake.zones.get('Targets').showChatMessage !== true
    ) {
      throw new Error(`failed replace changed the old assignment or server: ${firstError?.message}`);
    }

    // Fail on the second command after showchatmessage changed: restore the flag.
    fake.zones.get('Targets').showChatMessage = false;
    fake.sent.length = 0;
    fake.failSettingOnce = { setting: 'entermessage', reply: 'Command failed: enter refused' };
    let secondError = null;
    try {
      await applyZoneHudAssignment({
        guildId: g,
        templateId: second.id,
        zoneName: 'Targets',
        connection: fake,
        confirmOverwrite: true,
        retryAttempts: 1,
        now: 300,
      });
    } catch (error) {
      secondError = error;
    }
    row = listZoneHudAssignments(g).find((entry) => entry.zone_name === 'Targets');
    const restoreCommands = fake.sent.filter(
      (command) => command === 'zones.editcustomzone "Targets" "showchatmessage" "0"',
    );
    if (
      !(secondError instanceof ValidationError) ||
      !secondError.message.includes('enter refused') ||
      !secondError.message.includes('Restored showchatmessage to 0') ||
      row?.template_id !== first.id ||
      row?.status !== 'active' ||
      fake.zones.get('Targets').enterMessage !== firstMessage ||
      fake.zones.get('Targets').showChatMessage !== false ||
      restoreCommands.length !== 1
    ) {
      throw new Error(`partial failed replace was not restored: ${secondError?.message}`);
    }
    // Server ignores the restore command: the error must not claim a restore,
    // and the old assignment becomes stale (not error).
    fake.zones.get('Targets').showChatMessage = true;
    fake.sent.length = 0;
    const third = createZoneHudTemplate({
      guildId: g,
      name: 'HUD C',
      input: { header_text: 'CCC', description: 'New C.', show_chat_message: false },
    });
    fake.failSettingOnce = { setting: 'entermessage', reply: 'Command failed: enter refused again' };
    fake.ignoreSettingOnce = { setting: 'showchatmessage', value: '1' };
    let thirdError = null;
    try {
      await applyZoneHudAssignment({
        guildId: g,
        templateId: third.id,
        zoneName: 'Targets',
        connection: fake,
        confirmOverwrite: true,
        retryAttempts: 1,
        now: 400,
      });
    } catch (error) {
      thirdError = error;
    }
    row = listZoneHudAssignments(g).find((entry) => entry.zone_name === 'Targets');
    if (
      !(thirdError instanceof ValidationError) ||
      !thirdError.message.includes('Could not confirm restoring showchatmessage to 1') ||
      thirdError.message.includes('Restored showchatmessage to 1') ||
      row?.template_id !== first.id ||
      row?.status !== 'stale' ||
      fake.zones.get('Targets').showChatMessage !== false ||
      fake.zones.get('Targets').enterMessage !== firstMessage
    ) {
      throw new Error(`ignored chat restore was reported wrongly: ${thirdError?.message}`);
    }
    const failedEvents = listZoneHudEvents(g, 100).filter((event) => event.action === 'apply_failed');
    if (
      failedEvents.length < 3 ||
      !failedEvents.some((event) => String(event.detail).includes('old assignment kept')) ||
      !failedEvents.some((event) => String(event.detail).includes('old assignment kept as stale'))
    ) {
      throw new Error('failed replace was not logged with the old assignment state');
    }
    return true;
  });

  await okAsync('zone HUD sync checks every assignment beyond 25 and never fakes a sync time', async () => {
    const g = `${GUILD}zhsync`;
    ensureGuild({ id: g, name: 'Zone HUD Sync Limit Smoke' });
    const names = Array.from({ length: 27 }, (_, index) => `Zone ${String(index + 1).padStart(2, '0')}`);
    const fake = new FakeHudServer(names);
    const template = createZoneHudTemplate({
      guildId: g,
      name: 'Sync HUD',
      input: { header_text: 'ZONE', description: 'Sync.' },
    });
    for (const name of names) {
      const applied = await applyZoneHudAssignment({
        guildId: g,
        templateId: template.id,
        zoneName: name,
        connection: fake,
        now: 1000,
      });
      if (!applied.ok) throw new Error(`setup assign failed for ${name}`);
    }
    fake.zones.get('Zone 27').enterMessage = 'Changed outside KOBA';
    const infoBefore = fake.infoCalls;
    const sync = await syncZoneHudAssignments({ guildId: g, connection: fake, now: 5000 });
    const byName = Object.fromEntries((sync.assignments ?? []).map((entry) => [entry.zone_name, entry]));
    if (!sync.synced || sync.assignments.length !== 27) throw new Error('sync did not return all 27 assignments');
    if (fake.infoCalls - infoBefore !== 27) {
      throw new Error(`sync checked ${fake.infoCalls - infoBefore} of 27 assignments`);
    }
    if (byName['Zone 27']?.status !== 'stale' || byName['Zone 01']?.status !== 'active' || byName['Zone 26']?.status !== 'active') {
      throw new Error(
        `sync limit left wrong statuses: 27=${byName['Zone 27']?.status} 01=${byName['Zone 01']?.status} 26=${byName['Zone 26']?.status}`,
      );
    }
    if (byName['Zone 01']?.last_synced_at !== 5000 || byName['Zone 27']?.last_synced_at !== 5000) {
      throw new Error('sync did not record sync times for all assignments');
    }
    return true;
  });

  await okAsync('zone HUD templates, assignments and clearzones protection are scoped to one Rust server', async () => {
    const g = `${GUILD}zhsrv`;
    ensureGuild({ id: g, name: 'Zone HUD Server Scope Smoke' });
    const serverA = addServer({ guildId: g, label: 'Server A', host: '127.0.0.1', port: 28101, password: 'secret' });
    const serverB = addServer({ guildId: g, label: 'Server B', host: '127.0.0.1', port: 28102, password: 'secret' });
    const fakeA = new FakeHudServer(['Targets']);
    fakeA.serverId = serverA.id;
    const fakeB = new FakeHudServer(['Targets']);
    fakeB.serverId = serverB.id;
    const previous = runtime.rconManager;
    const manager = {
      connectionsFor: (id) => (id === g ? [fakeA, fakeB] : []),
      connectionFor: (id) => (id === g ? fakeA : null),
    };
    try {
      const tokenA = zoneHudServerToken(g, serverA.id);
      const tokenB = zoneHudServerToken(g, serverB.id);
      if (
        listZoneHudServers(g).length !== 2 ||
        !tokenA ||
        !tokenB ||
        tokenA === tokenB ||
        tokenA.length > 5 ||
        tokenB.length > 5 ||
        zoneHudServerIdFromToken(g, tokenA) !== serverA.id ||
        zoneHudServerIdFromToken(g, tokenB) !== serverB.id ||
        zoneHudServerIdFromToken(g, 'nnnnn') !== '' ||
        resolveZoneHudServerId({ guildId: g, requestedServerId: serverB.id, manager }) !== serverB.id ||
        zoneHudConnectionFor({ guildId: g, serverId: serverB.id, manager }) !== fakeB ||
        zoneHudConnectionFor({ guildId: g, serverId: serverA.id, manager }) !== fakeA
      ) {
        throw new Error('server token or connection resolution is wrong');
      }

      // Same HUD name on both servers stays independent.
      const a = createZoneHudTemplate({
        guildId: g,
        serverId: serverA.id,
        name: 'Shared HUD',
        input: { header_text: 'AAA', description: 'A only.' },
      });
      const b = createZoneHudTemplate({
        guildId: g,
        serverId: serverB.id,
        name: 'Shared HUD',
        input: { header_text: 'BBB', description: 'B only.' },
      });
      if (a.id === b.id || a.server_id !== serverA.id || b.server_id !== serverB.id) {
        throw new Error('same HUD name was not stored independently per server');
      }
      updateZoneHudTemplate({ guildId: g, serverId: serverA.id, id: a.id, patch: { description: 'A changed.' }, now: 100 });
      if (
        getZoneHudTemplateById(g, b.id, serverB.id)?.description !== 'B only.' ||
        getZoneHudTemplateById(g, b.id, serverA.id) ||
        listZoneHudTemplates(g, serverA.id)[0]?.description !== 'A changed.' ||
        listZoneHudTemplates(g, serverB.id)[0]?.description !== 'B only.'
      ) {
        throw new Error('template scope leaked between servers');
      }

      // Same zone name on two servers gets its own assignment and message.
      const appliedA = await applyZoneHudAssignment({
        guildId: g,
        serverId: serverA.id,
        templateId: a.id,
        zoneName: 'Targets',
        connection: fakeA,
        now: 200,
      });
      // A mismatched connection is refused at the service boundary.
      let crossApply = null;
      try {
        await applyZoneHudAssignment({
          guildId: g,
          serverId: serverA.id,
          templateId: a.id,
          zoneName: 'Targets',
          connection: fakeB,
          confirmOverwrite: true,
        });
      } catch (error) {
        crossApply = error;
      }
      let crossSync = null;
      try {
        await syncZoneHudAssignments({ guildId: g, serverId: serverA.id, connection: fakeB });
      } catch (error) {
        crossSync = error;
      }
      if (
        !(crossApply instanceof ValidationError) ||
        !/not connected/.test(crossApply.message) ||
        !(crossSync instanceof ValidationError) ||
        !/not connected/.test(crossSync.message) ||
        fakeB.zones.get('Targets').enterMessage !== ''
      ) {
        throw new Error('mismatched server connection was accepted');
      }
      const appliedB = await applyZoneHudAssignment({
        guildId: g,
        serverId: serverB.id,
        templateId: b.id,
        zoneName: 'Targets',
        connection: fakeB,
        now: 300,
      });
      if (!appliedA.ok || !appliedB.ok) throw new Error('per-server apply failed');
      const listA = listZoneHudAssignments(g, serverA.id);
      const listB = listZoneHudAssignments(g, serverB.id);
      if (
        listA.length !== 1 ||
        listB.length !== 1 ||
        listA[0].server_id !== serverA.id ||
        listB[0].server_id !== serverB.id ||
        fakeA.zones.get('Targets').enterMessage === fakeB.zones.get('Targets').enterMessage ||
        fakeB.zones.get('Targets').enterMessage !== zoneHudMessageCheck(b).message
      ) {
        throw new Error('assignments were not kept per server');
      }
      let deleteBlocked = null;
      try {
        deleteZoneHudTemplate({ guildId: g, serverId: serverB.id, id: b.id });
      } catch (error) {
        deleteBlocked = error;
      }
      if (!(deleteBlocked instanceof ValidationError)) throw new Error('assigned server B HUD was not protected');

      // Removing server A's assignment does not touch server B.
      removeZoneHudAssignment({ guildId: g, serverId: serverA.id, zoneName: 'Targets', now: 400 });
      if (
        listZoneHudAssignments(g, serverA.id).length !== 0 ||
        listZoneHudAssignments(g, serverB.id).length !== 1 ||
        fakeA.zones.get('Targets').enterMessage !== zoneHudMessageCheck(getZoneHudTemplateById(g, a.id, serverA.id)).message ||
        listZoneHudAssignments(g, serverB.id)[0]?.status !== 'active'
      ) {
        throw new Error('removing one server assignment changed the other server');
      }
      const syncB = await syncZoneHudAssignments({ guildId: g, serverId: serverB.id, connection: fakeB, now: 500 });
      if (!syncB.synced || syncB.assignments.length !== 1 || syncB.assignments[0]?.status !== 'active') {
        throw new Error('server B sync did not stay scoped');
      }

      // Panel shows the selected server, its own HUD list and a server picker.
      runtime.rconManager = manager;
      const panelCtx = makeCtx();
      panelCtx.guildId = g;
      const panel = await registry.panels.get('zonehud').render({
        ctx: panelCtx,
        params: { serverId: serverB.id, templateId: String(b.id) },
      });
      const panelText = embedText(panel.embeds[0]);
      const picker = allComponents(panel).find(
        (component) => String(component.custom_id) === customId('zonehud', 'server', 'editor'),
      );
      if (
        !panelText.includes('**Server:** Server B') ||
        !panelText.includes('Shared HUD') ||
        panelText.includes('A changed.') ||
        (picker?.options ?? []).length !== 2 ||
        panel.components.length > 5
      ) {
        throw new Error(`server-scoped panel is wrong: ${panelText.slice(0, 200)}`);
      }
      const assignPanel = await registry.panels.get('zonehud').render({
        ctx: panelCtx,
        params: { view: 'assign', serverId: serverB.id, templateId: String(b.id) },
      });
      assertUniqueCustomIds(assignPanel, 'server assign panel');
      if (
        !embedText(assignPanel.embeds[0]).includes('**Server:** Server B') ||
        assignPanel.components.length > 5 ||
        !allComponents(assignPanel).some((component) => String(component.custom_id).includes(':zone:'))
      ) {
        throw new Error('server B assignment panel is wrong');
      }

      // Component token keeps edits on the selected server and the picker switches.
      const colorCtx = componentCtx(makeCtx, g, ['colorpick', String(b.id), 'header_text', tokenB], ['#123456']);
      await handler.execute(colorCtx);
      if (
        getZoneHudTemplateById(g, b.id, serverB.id)?.header_text_color !== '#123456' ||
        getZoneHudTemplateById(g, a.id, serverA.id)?.header_text_color !== '#ffffff' ||
        colorCtx.panelCalls[0]?.params?.serverId !== serverB.id
      ) {
        throw new Error('component edit leaked across servers');
      }
      const staleTokenCtx = componentCtx(makeCtx, g, ['colorpick', String(b.id), 'header_text', 'nnnnn'], ['#abcdef']);
      let staleTokenError = null;
      try {
        await handler.execute(staleTokenCtx);
      } catch (error) {
        staleTokenError = error;
      }
      if (
        !(staleTokenError instanceof ValidationError) ||
        !/no longer available/.test(staleTokenError.message) ||
        getZoneHudTemplateById(g, b.id, serverB.id)?.header_text_color !== '#123456' ||
        staleTokenCtx.panelCalls.length !== 0
      ) {
        throw new Error('stale server token edited a server');
      }
      const switchCtx = componentCtx(makeCtx, g, ['server', 'assign'], [serverA.id]);
      await handler.execute(switchCtx);
      if (switchCtx.panelCalls[0]?.params?.serverId !== serverA.id || switchCtx.panelCalls[0]?.params?.view !== 'assign') {
        throw new Error('server picker did not switch the panel');
      }

      // /clearzones protects only a zone assigned on the connection's server.
      fakeA.allowDelete = true;
      fakeB.allowDelete = true;
      const clear = registry.commands.get('clearzones');
      const clearCtx = (options) => {
        const ctx = makeCtx();
        ctx.guildId = g;
        ctx.grants = new Set(['admin']);
        ctx.option = (name) => options[name] ?? null;
        ctx.defer = async () => {};
        ctx.reply = async () => {};
        return ctx;
      };
      runtime.rconManager = { connectionFor: (id) => (id === g ? fakeA : null) };
      await clear.execute(clearCtx({ name: 'Targets' }));
      if (fakeA.zones.has('Targets')) throw new Error('unprotected server A zone was not deleted');
      runtime.rconManager = { connectionFor: (id) => (id === g ? fakeB : null) };
      let blocked = null;
      try {
        await clear.execute(clearCtx({ name: 'Targets' }));
      } catch (error) {
        blocked = error;
      }
      if (!(blocked instanceof ValidationError) || !/protected/.test(blocked.message) || !fakeB.zones.has('Targets')) {
        throw new Error('server B protected zone was not protected');
      }
      // A server token stays stable when another server row is removed.
      removeServer(serverA.id);
      if (zoneHudServerToken(g, serverB.id) !== tokenB || zoneHudServerIdFromToken(g, tokenB) !== serverB.id) {
        throw new Error('server token shifted after removing another server');
      }
    } finally {
      runtime.rconManager = previous;
      removeServer(serverA.id);
      removeServer(serverB.id);
    }
    return true;
  });

  ok('zone HUD notes call font size preview-only and alignment unsupported', () => {
    return /font size change the dashboard preview only/.test(ZONE_HUD_NOTE_SIZE) && /alignment is not supported/.test(ZONE_HUD_NOTE_ALIGN);
  });
}

function ctxConnectionSetup(ctx, connection, guildId) {
  const previous = runtime.rconManager;
  // The caller sets runtime.rconManager around the whole block. This helper
  // keeps the per-call guard explicit for clarity, and restores after the
  // shared block is done by the outer test.
  runtime.rconManager = { connectionFor: (id) => (id === guildId ? connection : previous?.connectionFor?.(id) ?? null) };
}
