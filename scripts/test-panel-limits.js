import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { buildEmbed } from '../src/ui/embeds.js';
import { payloadLimitIssues } from '../src/ui/limits.js';
import { button, customId, row, stringSelect } from '../src/ui/components.js';
import { trimRaw, trimRcon } from '../src/utils/format.js';
import { profileEmbed } from '../src/components/player-profile.js';
import { DISCORD_LIMITS } from '../src/config/constants.js';

/**
 * Offline check of the Discord panel limits.
 *
 * buildEmbed must cut oversized input instead of letting the API reject the
 * message, and the payload checker must notice a hand-built payload that does
 * not fit. The smoke test also runs the checker on every rendered panel.
 */
export async function testPanelLimits() {
  let checks = 0;
  const is = (actual, expected) => {
    assert.deepEqual(actual, expected);
    checks += 1;
  };
  const ok = (value, message) => {
    assert.ok(value, message);
    checks += 1;
  };

  // 30 long fields must fit both the 25-field and the 6000-character limit.
  const longFields = Array.from({ length: 30 }, (_, index) => ({
    name: `Field ${index + 1}`,
    value: 'x'.repeat(2000),
  }));
  const fitted = buildEmbed({ title: 'Long panel', fields: longFields }).toJSON();
  is(fitted.fields.length, DISCORD_LIMITS.embedFieldsMax);
  ok(
    fitted.fields.every((field) => field.name.length > 0 && field.value.length > 0),
    'a field lost its name or value',
  );
  is(payloadLimitIssues({ embeds: [fitted] }, 'long panel'), []);

  // Title, description, footer, button label and select options are capped.
  const caps = buildEmbed({
    title: 't'.repeat(400),
    description: 'd'.repeat(5000),
    footer: 'f'.repeat(3000),
  }).toJSON();
  ok(caps.title.length <= DISCORD_LIMITS.embedTitleMax, 'title not cut');
  ok(caps.description.length <= DISCORD_LIMITS.embedDescriptionMax, 'description not cut');
  ok(caps.footer.text.length <= DISCORD_LIMITS.embedFooterMax, 'footer not cut');

  const longButton = button({ id: 'ab:test:button', label: 'b'.repeat(200) }).toJSON();
  ok(longButton.label.length <= DISCORD_LIMITS.buttonLabelMax, 'button label not cut');

  const bigSelect = stringSelect({
    id: 'ab:test:select',
    placeholder: 'Pick one',
    options: Array.from({ length: 30 }, (_, index) => ({ label: `Option ${index}`, value: `value-${index}` })),
  }).toJSON();
  is(bigSelect.options.length, DISCORD_LIMITS.selectOptionsMax);

  // A custom id over 100 characters is refused before the API sees it.
  ok((() => {
    try {
      button({ id: 'x'.repeat(DISCORD_LIMITS.customIdMax + 1), label: 'Too long' });
      return false;
    } catch {
      return true;
    }
  })(), 'long custom id was accepted');
  ok((() => {
    try {
      customId('test', 'x'.repeat(DISCORD_LIMITS.customIdMax));
      return false;
    } catch {
      return true;
    }
  })(), 'customId helper accepted a long id');

  // A hand-built payload that skips buildEmbed is reported.
  const tooManyFields = {
    embeds: [{ title: 'x', fields: Array.from({ length: 26 }, () => ({ name: 'n', value: 'v' })) }],
  };
  ok(
    payloadLimitIssues(tooManyFields).some((issue) => issue.includes('26 fields')),
    'field count was not reported',
  );

  const tooManyRows = {
    components: Array.from({ length: 6 }, () => ({ components: [{ type: 2, label: 'ok', custom_id: 'x' }] })),
  };
  ok(
    payloadLimitIssues(tooManyRows).some((issue) => issue.includes('component rows')),
    'row count was not reported',
  );

  // A select menu must be alone in its row, even when the row has room.
  const mixedRow = {
    components: [
      {
        components: [
          { type: 3, custom_id: 'ab:test:select', options: [{ label: 'A', value: 'a' }] },
          { type: 2, label: 'Go', custom_id: 'ab:test:go' },
        ],
      },
    ],
  };
  ok(
    payloadLimitIssues(mixedRow).some((issue) => issue.includes('alone in its row')),
    'a select mixed with a button was not reported',
  );

  const tooMuchText = {
    embeds: [{ description: 'd'.repeat(4096), fields: Array.from({ length: 6 }, () => ({ name: 'n', value: 'v'.repeat(1024) })) }],
  };
  ok(
    payloadLimitIssues(tooMuchText).some((issue) => issue.includes('characters')),
    'total character count was not reported',
  );

  // Rows and selects made by the helpers fit their limits.
  ok(payloadLimitIssues({ components: [row(button({ id: 'ab:test:a', label: 'A' }))] }).length === 0, 'one row failed');

  // Raw console text is cleaned and cut.
  is(trimRaw('a\u0000b\r\n\r\n\r\n\r\nc', 10), 'ab\n\nc');
  is(trimRaw('x'.repeat(700), 600).length, 600);
  is(trimRaw('', 600), '(no reply)');

  // Console replies lose colour codes, timestamps and extra lines.
  is(trimRcon('\u001B[31m[2026-12-13T10:00:00] hello\u001B[0m', 100, 6), 'hello');
  is(trimRcon('[10:00:00] joined', 100, 6), 'joined');
  is(trimRcon('a\nb\nc\nd', 200, 2), 'a\nb\n… +2 more lines');
  is(trimRcon('   ', 100, 6), '(no reply)');
  ok(trimRcon('x'.repeat(500), 100, 6).length <= 100, 'console text not cut');

  // The player profile is built from live data, so guard its shape here.
  const now = Date.now();
  const profile = {
    userId: '1477153831178473544',
    linked: true,
    gamertag: 'Carter322ALT',
    platform: 'xbox',
    level: 12,
    xp: 340,
    prestige: 0,
    wallet: 1200,
    bank: 50,
    inventory: 3,
    playtimeWeekSeconds: 3600,
    playtimeTotalSeconds: 7200,
    lastSeen: now,
    activity: { kills: 2, deaths: 1, joins: 3, lastAt: now, windowMs: 7 * 86_400_000 },
  };
  const card = profileEmbed(profile, { guild: { name: 'Test server' } }).toJSON();
  is(card.fields.length, 8);
  is(payloadLimitIssues({ embeds: [card] }, 'player profile'), []);
  // Custom emoji carry a numeric id too; a real user or channel mention does not.
  const cardText = JSON.stringify(card).replace(/<a?:\w+:\d{17,20}>/g, '');
  ok(!/\b\d{17,20}\b/.test(cardText), 'player profile shows a raw Discord id');
  ok(card.title.includes('Carter322ALT'), 'profile title lost the gamertag');

  const unlinkedCard = profileEmbed({ ...profile, linked: false, gamertag: null, activity: null }).toJSON();
  ok(String(unlinkedCard.description).includes('No linked account'), 'unlinked profile has no hint');
  ok(!unlinkedCard.fields.some((field) => field.name === 'Server activity (7 days)'), 'unlinked profile has activity');

  const staleCard = profileEmbed(
    { ...profile, activity: { ...profile.activity, lastAt: now - 8 * 86_400_000 } },
  ).toJSON();
  ok(JSON.stringify(staleCard).includes('no event this week'), 'stale activity is not marked');

  const staffCard = profileEmbed(
    { ...profile, cases: 2, activeCases: 1, openTickets: 0, sessions: 5, lastSession: now, lastCase: { action: 'warn', reason: 'x'.repeat(5000) } },
    { staff: true },
  ).toJSON();
  ok(staffCard.fields.some((field) => field.name === 'Moderation'), 'staff profile lost moderation');
  is(payloadLimitIssues({ embeds: [staffCard] }, 'staff profile'), []);

  const longCard = profileEmbed(
    { ...profile, gamertag: 'g'.repeat(200), lastCase: { action: 'a', reason: 'r'.repeat(4000) } },
    { staff: true },
  ).toJSON();
  is(payloadLimitIssues({ embeds: [longCard] }, 'long profile'), []);

  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const count = await testPanelLimits();
  console.log(`Panel limit test OK (${count} checks).`);
}
