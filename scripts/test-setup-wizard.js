import assert from 'node:assert/strict';
import { getGuildSettings, saveGuildSettings } from '../src/db/repositories/guilds.js';
import { resolveGrants } from '../src/core/permissions.js';
import { detectGuildPeople } from '../src/services/guild-owner.js';
import { WIZARD_ROLE_TIERS, WIZARD_STEPS, WIZARD_TOTAL } from '../src/config/wizard-steps.js';
import setupPanel from '../src/panels/setup-wizard.js';
import setupComponent from '../src/components/setup-wizard.js';
import { payloadLimitIssues } from '../src/ui/limits.js';

/**
 * Offline checks for the setup wizard.
 *
 * The panel renders every step and the component saves each kind of pick. The
 * staff ladder is checked through resolveGrants, the same code the router uses.
 */

const GUILD = 'wizard-guild';
const ACTOR = 'wizard-actor';
const OWNER = 'wizard-owner';
const INVITER = 'wizard-inviter';
const BOT = 'wizard-bot';

function makeCtx(overrides = {}) {
  const panelCalls = [];
  return {
    guildId: GUILD,
    userId: ACTOR,
    guild: {
      id: GUILD,
      ownerId: OWNER,
      members: { cache: new Map(), fetch: async () => null },
    },
    client: { user: { id: BOT } },
    args: [],
    values: [],
    isModal: false,
    panelCalls,
    async panel(id, params) {
      panelCalls.push({ id, params });
    },
    ...overrides,
  };
}

function member(id, roleIds = []) {
  return {
    id,
    roles: { cache: new Map(roleIds.map((roleId) => [roleId, {}])) },
    permissions: { has: () => false },
  };
}

function labelsOf(payload, rowIndex) {
  const row = payload.components[rowIndex];
  return row.components
    .filter((component) => typeof component.data?.label === 'string')
    .map((component) => component.data.label);
}

export async function testSetupWizard() {
  let checks = 0;
  const ok = (value, message) => {
    assert.ok(value, message);
    checks += 1;
  };
  const is = (actual, expected, message) => {
    assert.deepEqual(actual, expected, message);
    checks += 1;
  };

  saveGuildSettings(
    GUILD,
    {
      access: {
        ...getGuildSettings(GUILD).access,
        inviterId: null,
        staffRoleIds: [],
        adminRoleIds: [],
        headAdminRoleIds: [],
        modRoleIds: [],
        supportRoleIds: [],
      },
      staff: { ...getGuildSettings(GUILD).staff, coOwnerRoleIds: [] },
      tickets: { ...getGuildSettings(GUILD).tickets, supportRoleIds: [] },
    },
    { actorId: ACTOR },
  );

  is(WIZARD_STEPS.length, WIZARD_TOTAL, 'the step table and the total agree');
  is(WIZARD_STEPS[0].step, 1, 'the first step is step 1');
  is(WIZARD_STEPS[WIZARD_TOTAL - 1].step, WIZARD_TOTAL, 'the last step is the total');

  // Every step renders inside the Discord limits.
  for (const entry of WIZARD_STEPS) {
    const payload = await setupPanel.render({ ctx: makeCtx(), params: { step: String(entry.step) } });
    is(payloadLimitIssues(payload, `step ${entry.step}`).length, 0, `step ${entry.step} fits the limits`);
    ok(payload.embeds[0].toJSON().title.includes(`Step ${entry.step} of ${WIZARD_TOTAL}`), `step ${entry.step} shows its place`);
  }

  // Every step below the last has Skip and Next; every step after the first has Back.
  for (const entry of WIZARD_STEPS) {
    const payload = await setupPanel.render({ ctx: makeCtx(), params: { step: String(entry.step) } });
    const labels = labelsOf(payload, payload.components.length - 1);
    if (entry.step > 1) ok(labels.includes('Back'), `step ${entry.step} has Back`);
    else ok(!labels.includes('Back'), 'step 1 has no Back');
    if (entry.step < WIZARD_TOTAL) {
      ok(labels.includes('Skip'), `step ${entry.step} has Skip`);
      ok(labels.includes('Next'), `step ${entry.step} has Next`);
    }
    ok(labels.includes('Staff hub'), `step ${entry.step} returns to the staff hub`);
    ok(labels.includes('Close'), `step ${entry.step} can be closed`);
  }

  // Step 1 names the guild owner, so the owner is never a role the staff set.
  const step1 = await setupPanel.render({ ctx: makeCtx(), params: { step: '1' } });
  ok(step1.embeds[0].toJSON().fields.some((field) => field.name === 'Server owner'), 'step 1 shows the server owner');

  // Step 3 has one select for the rank and one for the role.
  const step3 = await setupPanel.render({ ctx: makeCtx(), params: { step: '3', tier: 'mod' } });
  const selectRows = step3.components.filter((actionRow) => actionRow.components.some((component) => component.data?.type === 3 || component.data?.type === 6));
  is(selectRows.length, 2, 'step 3 has a rank menu and a role picker');
  ok(
    step3.components.some((actionRow) => actionRow.components.some((component) => component.data?.label === 'Clear Moderator')),
    'step 3 can clear the picked rank',
  );

  // Owner detection reads the audit log and keeps the guild owner.
  const auditGuild = {
    id: GUILD,
    ownerId: OWNER,
    fetchAuditLogs: async () => ({
      entries: new Map([['1', { targetId: BOT, executorId: INVITER }]]),
    }),
  };
  is(
    await detectGuildPeople({ guild: auditGuild, client: { user: { id: BOT } } }),
    { ownerId: OWNER, inviterId: INVITER },
    'the audit log names who added the bot',
  );
  is(
    await detectGuildPeople({
      guild: { id: GUILD, ownerId: OWNER, fetchAuditLogs: async () => { throw new Error('no permission'); } },
      client: { user: { id: BOT } },
    }),
    { ownerId: OWNER, inviterId: null },
    'a blocked audit log still finds the guild owner',
  );

  // Opening step 3 saves the member who added the bot, not an access grant.
  const ctx = makeCtx({ guild: { ...auditGuild, members: { cache: new Map(), fetch: async () => null } } });
  ctx.args = ['step', '3'];
  await setupComponent.execute(ctx);
  is(getGuildSettings(GUILD).access.inviterId, INVITER, 'step 3 saves who added the bot');
  is(ctx.panelCalls.at(-1).params.step, 3, 'step 3 opens after detection');

  // The guild owner gets owner access from Discord; the inviter does not.
  const config = getGuildSettings(GUILD);
  ok(resolveGrants({ member: member(OWNER), guild: { id: GUILD, ownerId: OWNER }, guildConfig: config }).has('admin'), 'the guild owner has admin');
  ok(
    !resolveGrants({ member: member(INVITER), guild: { id: GUILD, ownerId: OWNER }, guildConfig: config }).has('admin'),
    'the member who added the bot does not get admin by that alone',
  );

  // Each rank saves its role and never drops another one.
  for (const tier of WIZARD_ROLE_TIERS) {
    const pick = makeCtx();
    pick.args = ['role', tier.key];
    pick.values = [`${tier.key}-role-a`];
    await setupComponent.execute(pick);
    is(pick.panelCalls.at(-1).params, { step: 3, tier: tier.key }, `${tier.label} saves and returns to its rank`);

    pick.args = ['role', tier.key];
    pick.values = [`${tier.key}-role-b`];
    await setupComponent.execute(pick);
    is(getGuildSettings(GUILD)[tier.group][tier.path], [`${tier.key}-role-a`, `${tier.key}-role-b`], `${tier.label} keeps both picked roles`);

    pick.args = ['role', tier.key];
    pick.values = [`${tier.key}-role-a`];
    await setupComponent.execute(pick);
    is(getGuildSettings(GUILD)[tier.group][tier.path].length, 2, `${tier.label} does not add a role twice`);

    // One role leaves the list without touching the other one.
    pick.args = ['roleremove', tier.key];
    pick.values = [`${tier.key}-role-a`];
    await setupComponent.execute(pick);
    is(getGuildSettings(GUILD)[tier.group][tier.path], [`${tier.key}-role-b`], `${tier.label} removes one role`);
    pick.args = ['role', tier.key];
    pick.values = [`${tier.key}-role-a`];
    await setupComponent.execute(pick);

    pick.args = ['roleclear', tier.key];
    pick.values = [];
    await setupComponent.execute(pick);
    is(getGuildSettings(GUILD)[tier.group][tier.path], [], `${tier.label} clear removes the list`);
  }

  // A rank with roles gets a remove menu, and the screen still fits five rows.
  saveGuildSettings(GUILD, { access: { ...getGuildSettings(GUILD).access, modRoleIds: ['mod-a', 'mod-b'] } }, { actorId: ACTOR });
  const step3Full = await setupPanel.render({ ctx: makeCtx(), params: { step: '3', tier: 'mod' } });
  is(payloadLimitIssues(step3Full, 'step 3 with roles').length, 0, 'step 3 with roles fits the limits');
  ok(
    step3Full.components.some((actionRow) => actionRow.components.some((component) => component.data?.placeholder === 'Remove one role from Moderator')),
    'step 3 can remove one role',
  );

  // The ranks grant the right tiers.
  saveGuildSettings(
    GUILD,
    {
      access: { ...getGuildSettings(GUILD).access, headAdminRoleIds: ['head'], adminRoleIds: ['admin'], modRoleIds: ['mod'], supportRoleIds: ['support'] },
      staff: { ...getGuildSettings(GUILD).staff, coOwnerRoleIds: ['coowner'] },
    },
    { actorId: ACTOR },
  );
  const ladder = getGuildSettings(GUILD);
  const grantsFor = (roleId) => resolveGrants({ member: member('rank-user', [roleId]), guild: { id: GUILD, ownerId: OWNER }, guildConfig: ladder });
  ok(grantsFor('coowner').has('admin'), 'Co-Owner gets admin');
  ok(grantsFor('head').has('admin'), 'Head admin gets admin');
  ok(grantsFor('admin').has('admin'), 'Admin gets admin');
  ok(grantsFor('mod').has('staff'), 'Moderator gets staff');
  ok(!grantsFor('mod').has('admin'), 'Moderator does not get admin');
  ok(grantsFor('support').has('staff'), 'Support gets staff');
  ok(!grantsFor('support').has('admin'), 'Support does not get admin');

  // Head admin keeps restricted tools when a server asks for a separate role.
  saveGuildSettings(GUILD, { access: { ...getGuildSettings(GUILD).access, strictRestricted: true } }, { actorId: ACTOR });
  const strict = getGuildSettings(GUILD);
  const strictGrants = (roleId) => resolveGrants({ member: member('rank-user', [roleId]), guild: { id: GUILD, ownerId: OWNER }, guildConfig: strict });
  ok(strictGrants('head').has('restricted'), 'Head admin keeps restricted under a strict rule');
  ok(!strictGrants('admin').has('restricted'), 'Admin loses restricted under a strict rule');
  saveGuildSettings(GUILD, { access: { ...getGuildSettings(GUILD).access, strictRestricted: false } }, { actorId: ACTOR });

  // Support fills the ticket list as well, and clear empties both.
  saveGuildSettings(
    GUILD,
    {
      access: { ...getGuildSettings(GUILD).access, supportRoleIds: [] },
      tickets: { ...getGuildSettings(GUILD).tickets, supportRoleIds: [] },
    },
    { actorId: ACTOR },
  );
  const supportCtx = makeCtx();
  supportCtx.args = ['role', 'support'];
  supportCtx.values = ['support-mirror'];
  await setupComponent.execute(supportCtx);
  is(getGuildSettings(GUILD).tickets.supportRoleIds, ['support-mirror'], 'Support fills the ticket support list');
  supportCtx.args = ['roleclear', 'support'];
  supportCtx.values = [];
  await setupComponent.execute(supportCtx);
  is(getGuildSettings(GUILD).tickets.supportRoleIds, [], 'clearing Support empties the ticket support list');

  // A feature step toggles its own function and returns to the same step.
  const toggle = makeCtx();
  const shopStep = WIZARD_STEPS.find((entry) => entry.feature === 'shop').step;
  const before = getGuildSettings(GUILD).shop.enabled !== false;
  toggle.args = ['feature', 'shop'];
  await setupComponent.execute(toggle);
  is(getGuildSettings(GUILD).shop.enabled, !before, 'the shop step flips the setting');
  is(toggle.panelCalls.at(-1).params.step, shopStep, 'the shop step returns to the shop');
  toggle.args = ['feature', 'shop'];
  await setupComponent.execute(toggle);
  is(getGuildSettings(GUILD).shop.enabled, before, 'the shop step flips back');

  // A channel pick saves and stays on step 2.
  const channelCtx = makeCtx();
  channelCtx.args = ['channel', 'killfeed'];
  channelCtx.values = ['channel-1'];
  await setupComponent.execute(channelCtx);
  is(getGuildSettings(GUILD).channels.killfeed, 'channel-1', 'the channel step saves its pick');
  is(channelCtx.panelCalls.at(-1).params.step, 2, 'the channel step stays on step 2');

  return checks;
}
