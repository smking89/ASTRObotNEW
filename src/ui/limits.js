import { DISCORD_LIMITS } from '../config/constants.js';

/**
 * Discord message limits, in one place.
 *
 * Panels render through buildEmbed, so the embed rules are normally enforced
 * already. This checker is the guard for the rest: a hand-built payload, a
 * component row or a panel that adds fields after buildEmbed. It never fixes
 * anything; it returns a list of problems so a test or smoke run can fail.
 */

const json = (value) => (typeof value?.toJSON === 'function' ? value.toJSON() : value);

/** String, user, role, mentionable and channel select components. */
const SELECT_TYPE_IDS = new Set([3, 5, 6, 7, 8]);

export function embedCharacterCount(embed) {
  return [
    embed.title,
    embed.description,
    embed.footer?.text,
    embed.author?.name,
    ...(embed.fields ?? []).flatMap((field) => [field.name, field.value]),
  ].reduce((sum, value) => sum + String(value ?? '').length, 0);
}

export function payloadLimitIssues(payload, label = 'payload') {
  const issues = [];
  const embeds = (payload?.embeds ?? []).map(json);
  const rows = (payload?.components ?? []).map(json);

  if (embeds.length > DISCORD_LIMITS.embedsPerMessage) {
    issues.push(`${label}: ${embeds.length} embeds (max ${DISCORD_LIMITS.embedsPerMessage}).`);
  }
  if (rows.length > DISCORD_LIMITS.actionRowsMax) {
    issues.push(`${label}: ${rows.length} component rows (max ${DISCORD_LIMITS.actionRowsMax}).`);
  }

  let total = 0;
  embeds.forEach((embed, index) => {
    const at = `${label} embed ${index + 1}`;
    if (String(embed.title ?? '').length > DISCORD_LIMITS.embedTitleMax) {
      issues.push(`${at}: title is ${embed.title.length} characters (max ${DISCORD_LIMITS.embedTitleMax}).`);
    }
    if (String(embed.description ?? '').length > DISCORD_LIMITS.embedDescriptionMax) {
      issues.push(`${at}: description is ${embed.description.length} characters (max ${DISCORD_LIMITS.embedDescriptionMax}).`);
    }
    if (String(embed.footer?.text ?? '').length > DISCORD_LIMITS.embedFooterMax) {
      issues.push(`${at}: footer is ${embed.footer.text.length} characters (max ${DISCORD_LIMITS.embedFooterMax}).`);
    }
    const embedText = [embed.author?.name, embed.title, embed.description, embed.footer?.text, ...(embed.fields ?? []).flatMap((field) => [field.name, field.value])].join('\n');
    if (/<a?:[A-Za-z0-9_]+:\d+>/.test(embedText)) {
      issues.push(`${at}: embed text contains custom emoji ids; notifications show them as raw text.`);
    }
    if ((embed.fields ?? []).length > DISCORD_LIMITS.embedFieldsMax) {
      issues.push(`${at}: ${embed.fields.length} fields (max ${DISCORD_LIMITS.embedFieldsMax}).`);
    }
    for (const [fieldIndex, field] of (embed.fields ?? []).entries()) {
      if (String(field.name ?? '').length > DISCORD_LIMITS.embedTitleMax) {
        issues.push(`${at} field ${fieldIndex + 1}: name is too long.`);
      }
      if (String(field.value ?? '').length > DISCORD_LIMITS.embedFieldValueMax) {
        issues.push(`${at} field ${fieldIndex + 1}: value is too long.`);
      }
    }
    total += embedCharacterCount(embed);
  });
  if (total > DISCORD_LIMITS.embedTotalMax) {
    issues.push(`${label}: embeds use ${total} characters (max ${DISCORD_LIMITS.embedTotalMax}).`);
  }

  const customIds = new Set();
  rows.forEach((actionRow, index) => {
    const components = actionRow.components ?? [];
    if (components.length === 0) {
      issues.push(`${label} row ${index + 1}: action row is empty.`);
    }
    if (components.length > DISCORD_LIMITS.buttonsPerRowMax) {
      issues.push(`${label} row ${index + 1}: ${components.length} components (max ${DISCORD_LIMITS.buttonsPerRowMax}).`);
    }
    // A row holds up to 5 buttons, or exactly one select menu. A select with
    // any other control in the same row is refused by Discord.
    const selects = components.filter((component) => SELECT_TYPE_IDS.has(component.type));
    if (selects.length > 0 && components.length > 1) {
      issues.push(`${label} row ${index + 1}: a select menu must be alone in its row.`);
    }
    for (const component of components) {
      if (String(component.custom_id ?? '').length > DISCORD_LIMITS.customIdMax) {
        issues.push(`${label} row ${index + 1}: custom id is too long.`);
      }
      if (component.custom_id) {
        if (customIds.has(component.custom_id)) {
          issues.push(`${label} row ${index + 1}: duplicate custom id ${component.custom_id}.`);
        }
        customIds.add(component.custom_id);
      }
      if (component.type === 2 && String(component.label ?? '').length > DISCORD_LIMITS.buttonLabelMax) {
        issues.push(`${label} row ${index + 1}: button label is too long.`);
      }
      if (component.type === 3) {
        const options = component.options ?? [];
        if (options.length === 0) {
          issues.push(`${label} row ${index + 1}: select has no options.`);
        }
        if (options.length > DISCORD_LIMITS.selectOptionsMax) {
          issues.push(`${label} row ${index + 1}: select has ${options.length} options (max ${DISCORD_LIMITS.selectOptionsMax}).`);
        }
        const minValues = Number(component.min_values ?? 1);
        const maxValues = Number(component.max_values ?? 1);
        if (minValues > maxValues) {
          issues.push(`${label} row ${index + 1}: select min_values ${minValues} is larger than max_values ${maxValues}.`);
        }
        if (maxValues > options.length) {
          issues.push(`${label} row ${index + 1}: select max_values ${maxValues} is larger than ${options.length} options.`);
        }
      }
    }
  });

  return issues;
}
