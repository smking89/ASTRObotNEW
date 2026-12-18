import { ValidationError } from '../src/core/errors.js';
import { ensureGuild } from '../src/db/repositories/guilds.js';
import {
  applyZoneHudAssignment,
  listZoneHudAssignments,
  listZoneHudEvents,
  syncZoneHudAssignments,
} from '../src/services/zone-hud-apply.js';
import { zoneHudMessageCheck } from '../src/services/zone-hud-message.js';
import { createZoneHudTemplate } from '../src/services/zone-hud-templates.js';

class FocusedHudServer {
  constructor(zoneNames = []) {
    this.zones = new Map(zoneNames.map((name) => [name, { enterMessage: '', showChatMessage: false }]));
    this.sent = [];
    this.connected = true;
    this.failSettingOnce = null;
    this.ignoreSettingOnce = null;
    this.truncateEnterChars = null;
    this.infoCalls = 0;
  }

  find(name) {
    return this.zones.get(name) ?? null;
  }

  async request(command) {
    this.sent.push(command);
    if (command === 'zones.listcustomzones') {
      return [...this.zones.keys()].map((name) => `Name [${name}] Position [(0,0,0)]`).join('\n');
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

function replacementGuild(GUILD, suffix) {
  const guildId = `${GUILD}${suffix}`;
  ensureGuild({ id: guildId, name: `Zone HUD Apply Focused ${suffix}` });
  const oldHud = createZoneHudTemplate({
    guildId,
    name: 'Old HUD',
    input: { header_text: 'OLD', description: 'Old message.' },
  });
  const newHud = createZoneHudTemplate({
    guildId,
    name: 'New HUD',
    input: { header_text: 'NEW', description: 'New message.', show_chat_message: false },
  });
  return { guildId, oldHud, newHud };
}

export async function testZoneHudApply({ okAsync, GUILD }) {
  await okAsync('zone-hud-apply direct: failed replace keeps old Active after verified chat restore', async () => {
    const { guildId, oldHud, newHud } = replacementGuild(GUILD, 'zhapply1');
    const fake = new FocusedHudServer(['Targets']);
    const oldMessage = zoneHudMessageCheck(oldHud).message;
    await applyZoneHudAssignment({
      guildId,
      templateId: oldHud.id,
      zoneName: 'Targets',
      connection: fake,
      now: 100,
    });
    fake.failSettingOnce = { setting: 'entermessage', reply: 'Command failed: enter refused' };
    let failure = null;
    try {
      await applyZoneHudAssignment({
        guildId,
        templateId: newHud.id,
        zoneName: 'Targets',
        connection: fake,
        confirmOverwrite: true,
        retryAttempts: 1,
        now: 200,
      });
    } catch (error) {
      failure = error;
    }
    const row = listZoneHudAssignments(guildId).find((entry) => entry.zone_name === 'Targets');
    if (
      !(failure instanceof ValidationError) ||
      !failure.message.includes('enter refused') ||
      !failure.message.includes('Restored showchatmessage to 1.') ||
      row?.template_id !== oldHud.id ||
      row?.status !== 'active' ||
      fake.find('Targets').enterMessage !== oldMessage ||
      fake.find('Targets').showChatMessage !== true
    ) {
      throw new Error(`verified failed replace was wrong: ${failure?.message}`);
    }
    const failed = listZoneHudEvents(guildId, 100).find((event) => event.action === 'apply_failed');
    if (!failed || !String(failed.detail).includes('old assignment kept')) {
      throw new Error('failed replace did not keep and log the old assignment');
    }
    return true;
  });

  await okAsync('zone-hud-apply direct: unconfirmed chat restore makes failed replace stale, never Error', async () => {
    const { guildId, oldHud, newHud } = replacementGuild(GUILD, 'zhapply2');
    const fake = new FocusedHudServer(['Targets']);
    const oldMessage = zoneHudMessageCheck(oldHud).message;
    await applyZoneHudAssignment({
      guildId,
      templateId: oldHud.id,
      zoneName: 'Targets',
      connection: fake,
      now: 100,
    });
    fake.failSettingOnce = { setting: 'entermessage', reply: 'Command failed: enter refused' };
    fake.ignoreSettingOnce = { setting: 'showchatmessage', value: '1' };
    let failure = null;
    try {
      await applyZoneHudAssignment({
        guildId,
        templateId: newHud.id,
        zoneName: 'Targets',
        connection: fake,
        confirmOverwrite: true,
        retryAttempts: 1,
        now: 200,
      });
    } catch (error) {
      failure = error;
    }
    const row = listZoneHudAssignments(guildId).find((entry) => entry.zone_name === 'Targets');
    if (
      !(failure instanceof ValidationError) ||
      !failure.message.includes('Could not confirm restoring showchatmessage to 1') ||
      failure.message.includes('Restored showchatmessage to 1') ||
      row?.template_id !== oldHud.id ||
      row?.status !== 'stale' ||
      row?.status === 'error' ||
      fake.find('Targets').enterMessage !== oldMessage ||
      fake.find('Targets').showChatMessage !== false
    ) {
      throw new Error(`unconfirmed restore state was wrong: ${failure?.message}`);
    }
    const failed = listZoneHudEvents(guildId, 100).find((event) => event.action === 'apply_failed');
    if (!failed || !String(failed.detail).includes('old assignment kept as stale')) {
      throw new Error('unconfirmed restore was not logged as stale old assignment');
    }
    return true;
  });

  await okAsync('zone-hud-apply direct: failed replace read-back mismatch marks old stale, never Error', async () => {
    const { guildId, oldHud, newHud } = replacementGuild(GUILD, 'zhapply3');
    const fake = new FocusedHudServer(['Targets']);
    await applyZoneHudAssignment({
      guildId,
      templateId: oldHud.id,
      zoneName: 'Targets',
      connection: fake,
      now: 100,
    });
    const newMessage = zoneHudMessageCheck(newHud).message;
    fake.truncateEnterChars = newMessage.length - 1;
    let failure = null;
    try {
      await applyZoneHudAssignment({
        guildId,
        templateId: newHud.id,
        zoneName: 'Targets',
        connection: fake,
        confirmOverwrite: true,
        retryAttempts: 1,
        now: 200,
      });
    } catch (error) {
      failure = error;
    }
    const row = listZoneHudAssignments(guildId).find((entry) => entry.zone_name === 'Targets');
    if (
      !(failure instanceof ValidationError) ||
      !failure.message.includes('did not store the HUD message as sent') ||
      row?.template_id !== oldHud.id ||
      row?.status !== 'stale' ||
      row?.status === 'error' ||
      fake.find('Targets').enterMessage !== newMessage.slice(0, newMessage.length - 1)
    ) {
      throw new Error(`read-back mismatch replacement state was wrong: ${failure?.message}`);
    }
    return true;
  });

  await okAsync('zone-hud-apply direct: sync checks all 27 assignments and marks only the changed one stale', async () => {
    const guildId = `${GUILD}zhapplysync`;
    ensureGuild({ id: guildId, name: 'Zone HUD Apply Sync Focused' });
    const names = Array.from({ length: 27 }, (_, index) => `Focused Zone ${String(index + 1).padStart(2, '0')}`);
    const fake = new FocusedHudServer(names);
    const hud = createZoneHudTemplate({
      guildId,
      name: 'Sync Focused HUD',
      input: { header_text: 'SYNC', description: 'Focused sync.' },
    });
    for (const name of names) {
      const applied = await applyZoneHudAssignment({
        guildId,
        templateId: hud.id,
        zoneName: name,
        connection: fake,
        now: 1000,
      });
      if (!applied.ok) throw new Error(`setup assign failed for ${name}`);
    }
    fake.find('Focused Zone 27').enterMessage = 'Changed outside KOBA';
    const infoBefore = fake.infoCalls;
    const sync = await syncZoneHudAssignments({ guildId, connection: fake, now: 9000 });
    const byName = Object.fromEntries((sync.assignments ?? []).map((entry) => [entry.zone_name, entry]));
    if (
      !sync.synced ||
      sync.assignments.length !== 27 ||
      fake.infoCalls - infoBefore !== 27 ||
      byName['Focused Zone 27']?.status !== 'stale' ||
      byName['Focused Zone 01']?.status !== 'active' ||
      byName['Focused Zone 26']?.status !== 'active' ||
      sync.assignments.some((entry) => entry.last_synced_at !== 9000)
    ) {
      throw new Error(`direct sync result was wrong: checked=${fake.infoCalls - infoBefore}`);
    }
    return true;
  });

  await okAsync('zone-hud-apply direct: sync refuses a connection for another server', async () => {
    const guildId = `${GUILD}zhapply5`;
    ensureGuild({ id: guildId, name: 'Zone HUD Apply Scope Focused' });
    const fake = new FocusedHudServer(['Targets']);
    fake.serverId = 'srv_focused_a';
    let failure = null;
    try {
      await syncZoneHudAssignments({ guildId, serverId: 'srv_focused_b', connection: fake });
    } catch (error) {
      failure = error;
    }
    if (!(failure instanceof ValidationError) || !/not connected/.test(failure.message) || fake.infoCalls !== 0) {
      throw new Error(`direct sync accepted a mismatched connection: ${failure?.message}`);
    }
    return true;
  });
}
