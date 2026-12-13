import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { buildEmbed } from '../src/ui/embeds.js';
import { payloadLimitIssues } from '../src/ui/limits.js';
import { button, customId, row, stringSelect } from '../src/ui/components.js';
import { trimRaw } from '../src/utils/format.js';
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

  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const count = await testPanelLimits();
  console.log(`Panel limit test OK (${count} checks).`);
}
