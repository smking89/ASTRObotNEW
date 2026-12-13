import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { initDatabase, closeDatabase, getDb } from '../src/db/index.js';
import { deletePostedPanel, getPostedPanel, savePostedPanel } from '../src/db/repositories/posted-panels.js';
import { saveTemplateRollback, markTemplateRollbackUsed } from '../src/db/repositories/template-rollbacks.js';
import { deployTemplatePanels, inspectPanelMessage } from '../src/services/panel-deploy.js';
import templatesPanel from '../src/panels/templates.js';
import templatesComponent from '../src/components/templates.js';

/**
 * Offline checks for stored panel message ids and the old-copy restore point.
 * No Discord connection is used.
 */

let checks = 0;
const ok = (value, message) => {
  assert.ok(value, message);
  checks += 1;
};
const is = (actual, expected, message) => {
  assert.deepEqual(actual, expected, message);
  checks += 1;
};

const card = (id, marker = 'AstroBot panel · shop', buttons = 1) => ({
  id,
  author: { id: 'bot' },
  embeds: [{ footer: { text: marker } }],
  components: { size: buttons },
  edit: async () => null,
});

function makeChannel({ id = 'c1', guildId = 'g1', messages = [], missing = [] } = {}) {
  const sent = [];
  const channel = {
    id,
    guildId,
    name: 'shop',
    type: 0,
    client: { user: { id: 'bot' } },
    sent,
    messages: {
      fetch: async (arg) => {
        if (typeof arg === 'string') {
          if (missing.includes(arg)) throw new Error('Unknown Message');
          const found = messages.find((message) => message.id === arg);
          if (!found) throw new Error('Unknown Message');
          return found;
        }
        return messages;
      },
    },
    send: async () => {
      const message = card(`new-${sent.length + 1}`);
      sent.push(message);
      messages.unshift(message);
      return message;
    },
  };
  return channel;
}

export async function testUndoPanels() {
  initDatabase({ path: ':memory:' });

  // Repository round trip.
  savePostedPanel({ guildId: 'g1', marker: 'm-one', channelId: 'c1', messageId: 'msg-1' });
  is(getPostedPanel('g1', 'm-one').message_id, 'msg-1', 'posted panel was not saved');
  ok(deletePostedPanel('g1', 'm-one'), 'posted panel was not deleted');
  is(getPostedPanel('g1', 'm-one'), null, 'a deleted panel is still stored');

  // A stored id is used before the history scan.
  const storedChannel = makeChannel({ messages: [card('msg-9')] });
  savePostedPanel({ guildId: 'g1', marker: 'AstroBot panel · shop', channelId: 'c1', messageId: 'msg-9' });
  const storedState = await inspectPanelMessage(storedChannel, { marker: 'AstroBot panel · shop' });
  ok(storedState.found && storedState.message?.id === 'msg-9', 'the stored card was not used');

  // A gone card clears the stored id and falls back to history.
  const fallbackChannel = makeChannel({ messages: [card('msg-2')], missing: ['msg-dead'] });
  savePostedPanel({ guildId: 'g1', marker: 'AstroBot panel · shop', channelId: 'c1', messageId: 'msg-dead' });
  const fallbackState = await inspectPanelMessage(fallbackChannel, { marker: 'AstroBot panel · shop' });
  ok(fallbackState.found && fallbackState.message?.id === 'msg-2', 'the history fallback failed');
  is(getPostedPanel('g1', 'AstroBot panel · shop'), null, 'a dead stored id was not cleared');

  // A stored id that points at another card is not trusted.
  const wrongChannel = makeChannel({ messages: [card('msg-wrong', 'other panel'), card('msg-3')] });
  savePostedPanel({ guildId: 'g1', marker: 'AstroBot panel · shop', channelId: 'c1', messageId: 'msg-wrong' });
  const wrongState = await inspectPanelMessage(wrongChannel, { marker: 'AstroBot panel · shop' });
  ok(wrongState.message?.id === 'msg-3', 'a wrong stored card was trusted');
  is(getPostedPanel('g1', 'AstroBot panel · shop'), null, 'a wrong stored id was not cleared');

  // A fresh post saves its id, and a second deploy edits instead of posting.
  const deployChannel = makeChannel();
  const guild = {
    id: 'g1',
    channels: { cache: new Map([['c1', deployChannel]]), fetch: async () => deployChannel },
  };
  const first = await deployTemplatePanels({ guild, template: { channels: [{ name: 'shop' }] } });
  is(first.posted, 1, 'the first deploy did not post');
  is(first.repaired, 0, 'the first deploy repaired something');
  is(getPostedPanel('g1', 'AstroBot panel · shop')?.message_id, 'new-1', 'the posted id was not stored');

  const second = await deployTemplatePanels({ guild, template: { channels: [{ name: 'shop' }] } });
  is(second.posted, 0, 'a second deploy posted a duplicate');
  ok(deployChannel.sent.length === 1, 'a duplicate card was sent');

  // Expired copy: the panel offers a two-step restore, not an undo.
  const rollback = saveTemplateRollback({ guildId: 'g2', name: 'Old layout', payload: { channels: [{}], categories: [], roles: [{}] } });
  getDb().prepare('UPDATE template_rollbacks SET expires_at = ? WHERE id = ?').run(Date.now() - 1, rollback.id);

  const ctx = { guildId: 'g2', guild: { id: 'g2' }, user: { id: 'admin' }, client: null };
  const expiredPage = await templatesPanel.render({ ctx, params: { undo: rollback.id } });
  const expiredText = JSON.stringify(expiredPage);
  ok(expiredText.includes('Restore this old copy'), 'the expired page has no restore button');
  ok(!expiredText.includes('"Confirm undo"'), 'the expired page still offers an undo');
  ok(expiredText.includes('24-hour undo window has passed'), 'the expired page hides the reason');

  const confirmPage = await templatesPanel.render({ ctx, params: { restore: rollback.id } });
  const confirmText = JSON.stringify(confirmPage);
  ok(confirmText.includes('Restore old copy'), 'the restore confirmation is missing');
  ok(confirmText.includes('templates:restore-confirm'), 'the restore confirm button id is missing');

  // The component only opens the restore page for an expired copy.
  const opened = await templatesComponent.execute({
    ...ctx,
    args: ['restore', rollback.id],
    panel: async (_name, params) => params,
  });
  is(opened, { restore: rollback.id }, 'the restore action did not open the confirm page');

  markTemplateRollbackUsed('g2', rollback.id);
  const usedPage = await templatesPanel.render({ ctx, params: { undo: rollback.id } });
  ok(!JSON.stringify(usedPage).includes('Restore'), 'a used copy still offers a restore');

  let usedError = null;
  try {
    await templatesComponent.execute({
      ...ctx,
      args: ['restore', rollback.id],
      panel: async (_name, params) => params,
    });
  } catch (error) {
    usedError = error.message;
  }
  ok(/expired undo copy/.test(usedError ?? ''), `used copy was accepted: ${usedError ?? 'no error'}`);

  const missingPage = await templatesPanel.render({ ctx, params: { undo: 'rbk-missing' } });
  ok(JSON.stringify(missingPage).includes('undo copy is gone'), 'a missing copy has no notice');

  // `npm run check` owns the connection and other tests still need it. A
  // direct run closes its own database.
  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const count = await testUndoPanels();
  closeDatabase();
  console.log(`Undo panel test OK (${count} checks).`);
}
