import { ButtonStyle } from 'discord.js';
import { getPresetTemplate } from '../config/server-templates.js';
import { getTemplate } from '../db/repositories/templates.js';
import {
  filterTemplateParts,
  planGuildTemplate,
  planTemplatePrune,
  templatePreflight,
  TEMPLATE_SECTIONS,
  decodeTemplateSections,
  encodeTemplateSections,
} from '../services/template-service.js';
import { planTemplatePanels } from '../services/panel-deploy.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect } from '../ui/components.js';
import { truncate } from '../utils/format.js';

import { icon } from '../ui/icons.js';
/**
 * Confirmation page for a template apply.
 *
 * Admins can update a live server with **Update & prune** (keeps matching
 * channels and messages, removes extra channels and categories), or replace
 * the whole layout with a wipe and rebuild. Admins choose which sections the
 * layout should add before confirming.
 */
export default {
  id: 'template-preview',
  async render({ ctx, params }) {
    const selected = params.selected;
    const preset = selected ? getPresetTemplate(selected) : null;
    const template = preset ?? (selected ? getTemplate(ctx.guildId, selected) : null);
    if (!template) {
      return {
        embeds: [
          buildEmbed({
            title: '👁️ Template preview',
            color: COLORS.brand,
            description: selected
              ? 'That template no longer exists. Pick another layout from the templates panel.'
              : 'Pick a built-in layout or saved template first, then press **Preview selected**.',
            footer: 'Preview only · nothing has been created yet',
          }),
        ],
        components: [navRow({ backPanel: 'templates' })],
      };
    }

    const sections = params.sections ? decodeTemplateSections(params.sections) : TEMPLATE_SECTIONS.map((entry) => entry.id);
    const payload = filterTemplateParts(template.payload ?? {}, sections);
    const plan = planGuildTemplate(ctx.guild, payload);
    const prunePlan = planTemplatePrune(ctx.guild, payload);
    const preflight = templatePreflight(ctx.guild, payload);
    const panels = planTemplatePanels(payload);
    const kits = payload.kits ?? [];

    const groups = new Map();
    for (const channel of plan.channels) {
      const parent = channel.parentName ?? 'No category';
      groups.set(parent, [...(groups.get(parent) ?? []), channel.name]);
    }

    const sectionText = TEMPLATE_SECTIONS.map(
      (entry) => `${sections.includes(entry.id) ? '✅' : '⬜'} **${entry.label}** — ${entry.description}`,
    ).join('\n');

    const roles = plan.roles.map((entry) => entry.name).join(', ') || 'None';
    const categoryNames = plan.categories.map((entry) => entry.name).join(' · ') || 'None';
    const channelText =
      [...groups].map(([parent, names]) => `**${parent}**: ${names.join(', ')}`).join('\n') || 'None';
    const panelText = panels.map((entry) => `**${entry.type}** → ${entry.channelName}`).join('\n') || 'No panels selected';

    const embed = buildEmbed({
      title: `⚠️ Confirm · ${truncate(template.name, 180)}`,
      color: COLORS.danger ?? COLORS.brand,
      description:
        'Press **Update & prune** to update this live server: matching channels keep their messages, missing structure is added, and extra channels and categories are removed. Protected system channels and channels used in settings stay. Press **Confirm & replace server** to rebuild this server from the layout instead: that **deletes every channel, category and role** the bot can remove first. @everyone, bot/integration roles and roles above AstroBot are kept.',
      fields: [
        {
          name: `Update & prune extras · ${prunePlan.channels.length + prunePlan.categories.length}`,
          value: truncate(
            prunePlan.channels.length || prunePlan.categories.length
              ? [
                  prunePlan.channels.length ? `Channels: ${prunePlan.channels.join(', ')}` : null,
                  prunePlan.categories.length ? `Categories: ${prunePlan.categories.join(', ')}` : null,
                  prunePlan.kept.length ? `Kept protected: ${prunePlan.kept.join(', ')}` : null,
                ]
                  .filter(Boolean)
                  .join('\n')
              : 'No extra channels or categories to prune. Matching channels keep their messages.',
            1024,
          ),
        },
        {
          name: 'Replace deletes first',
          value: 'All channels and categories · every role below AstroBot (managed roles are kept)',
        },
        {
          name: `Role settings · ${plan.roleUpdates.length}`,
          value: plan.roleUpdates.length
            ? `Confirm deletes these roles first, then rebuilds them with the template settings. An additive install edits them in place instead:\n${truncate(plan.roleUpdates.join(', '), 1000)}`
            : 'No existing role changes.',
        },
        {
          name: 'Will create',
          value: `${plan.roles.length} role(s) · ${plan.categories.length} category(s) · ${plan.channels.length} channel(s) · ${panels.length} panel(s) · ${kits.length} kit(s)`,
        },
        {
          name: 'Preflight',
          value: truncate(
            [...preflight.blockers.map((line) => `⛔ ${line}`), ...preflight.warnings.map((line) => `⚠️ ${line}`)].join('\n') ||
              '✅ The bot can create this layout.',
            1024,
          ),
        },
        { name: 'Choose sections', value: truncate(sectionText, 1024) },
        { name: `Roles · ${plan.roles.length}`, value: truncate(roles, 1024) },
        { name: `Categories · ${plan.categories.length}`, value: truncate(categoryNames, 1024) },
        { name: `Channels · ${plan.channels.length}`, value: truncate(channelText, 1024) },
        { name: 'Panels', value: truncate(panelText, 1024) },
        {
          name: 'Kits',
          value: kits.length ? truncate(kits.map((kit) => `**${kit.name}** · ${Number(kit.price).toLocaleString()} coins`).join('\n'), 1024) : 'None',
        },
      ],
      footer: 'Nothing happens until you confirm · update & prune keeps matching channels',
    });

    const encoded = encodeTemplateSections(sections);

    return {
      embeds: [embed],
      components: [
        row(
          stringSelect({
            id: customId('templates', 'parts', selected),
            placeholder: 'Choose which sections this layout adds',
            min: 1,
            max: TEMPLATE_SECTIONS.length,
            options: TEMPLATE_SECTIONS.map((entry) => ({
              label: entry.label,
              value: entry.id,
              description: entry.description,
              default: sections.includes(entry.id),
            })),
          }),
        ),
        row(
          ...(preflight.ok
            ? [
                button({
                  id: customId('templates', 'prune', selected, encoded),
                  label: 'Update & prune',
                  emoji: icon('game_recycler'),
                  style: ButtonStyle.Primary,
                }),
                button({
                  id: customId('templates', 'confirm', selected, encoded),
                  label: 'Confirm & replace server',
                  emoji: icon('warning'),
                  style: ButtonStyle.Danger,
                }),
              ]
            : []),
          button({ id: customId('templates', 'open'), label: 'Cancel', emoji: icon('close') }),
        ),
        navRow({ backPanel: 'templates', showClose: false }),
      ],
    };
  },
};
