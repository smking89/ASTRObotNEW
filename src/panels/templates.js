import { ButtonStyle } from 'discord.js';
import { listTemplates } from '../db/repositories/templates.js';
import { getOpenTemplateRollback, getTemplateRollback } from '../db/repositories/template-rollbacks.js';
import { TEMPLATE_PRESETS, getPresetTemplate, presetSummary } from '../config/server-templates.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect } from '../ui/components.js';
import { truncate } from '../utils/format.js';
import { planHasFeature } from '../services/plan-service.js';
import { rollbackIsOpen, undoState } from '../services/template-service.js';

import { icon } from '../ui/icons.js';
/** Admin panel for built-in layouts and saved server templates. */
export default {
  id: 'templates',
  async render({ ctx, params }) {
    const saved = listTemplates(ctx.guildId);
    const customTemplates = planHasFeature(ctx.guildId, 'customTemplates');
    const preset = params.selected ? getPresetTemplate(params.selected) : null;
    const selected = preset ? null : params.selected ? saved.find((entry) => entry.id === params.selected) ?? null : null;
    const chosen = preset ?? selected;
    const chosenPayload = chosen?.payload ?? null;

    // Undo is a wipe and rebuild, so it always shows a named confirmation page
    // first. A stale button on an old panel lands here too.
    const undoId = params.undo ? String(params.undo) : null;
    const restoreId = params.restore ? String(params.restore) : null;
    const pendingUndo = undoId || restoreId ? getTemplateRollback(ctx.guildId, undoId ?? restoreId) : null;
    // A null record still has a state: `missing`.
    const pendingState = undoId || restoreId ? undoState(pendingUndo) : null;
    const confirmRestore = Boolean(restoreId) && pendingState === 'expired';

    // An old copy is still a restore point after the 24-hour window. It needs a
    // second, explicit press. Used and missing copies are never offered.
    if (pendingUndo && pendingState === 'expired') {
      const copy = pendingUndo.payload ?? {};
      const savedAt = Math.floor(Number(pendingUndo.created_at) / 1000);
      return {
        embeds: [
          buildEmbed({
            title: confirmRestore ? '⚠️ Restore this old copy?' : 'Old undo copy',
            color: COLORS.warning,
            description: confirmRestore
              ? [
                  `This restores **${truncate(pendingUndo.name ?? 'the saved layout', 80)}** from <t:${savedAt}:f>.`,
                  '',
                  'It deletes every channel, category and role the bot can remove, then rebuilds that layout. **Channel messages are lost.**',
                  'The 24-hour window has passed. This is a restore, not an undo.',
                  'Nothing has run yet. Press **Restore old copy** to start.',
                ].join('\n')
              : [
                  `This copy is **${truncate(pendingUndo.name ?? 'the saved layout', 80)}**, saved <t:${savedAt}:R>.`,
                  '',
                  'The 24-hour undo window has passed, so it is no longer an undo.',
                  'You can still use it as a restore point, but that wipes the server and **channel messages are lost**.',
                  'Press **Restore this old copy** to see the final step.',
                ].join('\n'),
            fields: [
              { name: 'Copy', value: `\`${pendingUndo.id}\``, inline: true },
              { name: 'Saved', value: `<t:${savedAt}:f>`, inline: true },
              {
                name: 'Layout',
                value: `${copy.channels?.length ?? 0} channels · ${copy.categories?.length ?? 0} categories · ${copy.roles?.length ?? 0} roles`,
                inline: true,
              },
            ],
            footer: 'Old copies are kept for 7 days',
          }),
        ],
        components: [
          row(
            confirmRestore
              ? button({
                  id: customId('templates', 'restore-confirm', pendingUndo.id),
                  label: 'Restore old copy',
                  emoji: icon('warning'),
                  style: ButtonStyle.Danger,
                })
              : button({
                  id: customId('templates', 'restore', pendingUndo.id),
                  label: 'Restore this old copy',
                  style: ButtonStyle.Danger,
                }),
            button({
              id: customId('templates', 'undo-cancel', pendingUndo.id),
              label: 'Keep current layout',
              style: ButtonStyle.Secondary,
            }),
          ),
        ],
        files: [],
      };
    }

    if (pendingState && pendingState !== 'open') {
      // A stale confirm page must say why it cannot run, not show the panel.
      const notice = {
        missing: 'That undo copy is gone. Nothing changed.',
        used: 'That undo was already used. Nothing changed.',
        running: 'An undo is already running for this copy. Wait a minute, then try again.',
      }[pendingState];
      params = { ...params, undo: null, restore: null, notice };
    }
    if (pendingUndo && pendingState === 'open') {
      const copy = pendingUndo.payload ?? {};
      const savedAt = Math.floor(Number(pendingUndo.created_at) / 1000);
      return {
        embeds: [
          buildEmbed({
            title: '↩️ Undo the last template apply?',
            color: COLORS.warning,
            description: [
              `This puts back **${truncate(pendingUndo.name ?? 'the saved layout', 80)}**, saved <t:${savedAt}:R>.`,
              '',
              'Undo deletes every channel, category and role the bot can remove, then rebuilds that layout. **Channel messages are lost.**',
              '@everyone, bot roles and roles above AstroBot are kept.',
              'Nothing has run yet. Press **Confirm undo** to start.',
            ].join('\n'),
            fields: [
              { name: 'Copy', value: `\`${pendingUndo.id}\``, inline: true },
              { name: 'Saved', value: `<t:${savedAt}:f>`, inline: true },
              {
                name: 'Layout',
                value: `${copy.channels?.length ?? 0} channels · ${copy.categories?.length ?? 0} categories · ${copy.roles?.length ?? 0} roles`,
                inline: true,
              },
            ],
            footer: 'Undo expires 24 hours after the apply',
          }),
        ],
        components: [
          row(
            button({
              id: customId('templates', 'undo-confirm', pendingUndo.id),
              label: 'Confirm undo',
              emoji: icon('back'),
              style: ButtonStyle.Danger,
            }),
            button({
              id: customId('templates', 'undo-cancel', pendingUndo.id),
              label: 'Keep current layout',
              style: ButtonStyle.Secondary,
            }),
          ),
        ],
        files: [],
      };
    }

    const presetText =
      TEMPLATE_PRESETS.map((entry) => `**${truncate(entry.name, 60)}** · ${presetSummary(entry)}`).join('\n') ||
      'No built-in layouts.';

    const savedText = saved.length
      ? saved
          .map((template) => {
            const payload = template.payload ?? {};
            const counts = `${payload.roles?.length ?? 0} roles · ${payload.categories?.length ?? 0} categories · ${payload.channels?.length ?? 0} channels`;
            return `**${truncate(template.name, 60)}** · ${counts} · <t:${Math.floor(template.created_at / 1000)}:R>`;
          })
          .join('\n')
      : 'None yet. Save the current server layout to create one.';

    const fields = [
      { name: `Built-in layouts · ${TEMPLATE_PRESETS.length}`, value: truncate(presetText, 1024) },
      { name: `Saved templates · ${saved.length}`, value: truncate(savedText, 1024) },
      {
        name: '⚠️ Applying replaces the server',
        value:
          'Preview and confirm before applying: a confirmed apply deletes every channel, category and role the bot can remove, then rebuilds the server from the layout. @everyone, bot/integration roles and roles above AstroBot are kept. On the confirm page you choose which sections to add.',
      },
    ];
    if (chosenPayload) {
      fields.push(
        { name: 'Selected', value: `**${chosen.name}**${preset ? ' · built-in' : ''}`, inline: true },
        { name: 'Roles', value: String(chosenPayload.roles?.length ?? 0), inline: true },
        { name: 'Categories', value: String(chosenPayload.categories?.length ?? 0), inline: true },
        { name: 'Channels', value: String(chosenPayload.channels?.length ?? 0), inline: true },
      );
    }

    const embed = buildEmbed({
      title: '🧱 Server Templates',
      color: COLORS.brand,
      description:
        params.notice ??
        'Apply a built-in layout to rebuild the server structure, or save the current server as a template and re-apply it later. Applying asks you to confirm first, because it replaces the current layout.',
      fields,
      footer: 'Admin only · built-in layouts can be applied but not deleted',
    });

    const controls = [];
    const options = [
      ...TEMPLATE_PRESETS.map((entry) => ({
        label: truncate(entry.name, 100),
        value: entry.id,
        description: truncate(`Built-in · ${presetSummary(entry)}`, 100),
        default: entry.id === params.selected,
      })),
      ...saved.slice(0, 25).map((template) => {
        const payload = template.payload ?? {};
        return {
          label: truncate(template.name, 100),
          value: template.id,
          description: `${payload.roles?.length ?? 0} roles · ${payload.channels?.length ?? 0} channels`,
          default: template.id === params.selected,
        };
      }),
    ];

    if (options.length > 0) {
      controls.push(
        row(
          stringSelect({
            id: customId('templates', 'select'),
            placeholder: 'Choose a built-in layout or saved template',
            options: options.slice(0, 25),
          }),
        ),
      );
    }

    // Show the newest open undo copy on every render: it must stay reachable
    // after a refresh, and after the apply deletes the panel channel.
    const rollback = getOpenTemplateRollback(ctx.guildId);
    if (rollbackIsOpen(rollback)) {
      const minutes = Math.max(0, Math.floor((Date.now() - Number(rollback.created_at)) / 60_000));
      const age = minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`;
      controls.push(
        row(
          button({
            id: customId('templates', 'undo', rollback.id),
            label: `Undo apply (${age} old)`,
            emoji: icon('back'),
            style: ButtonStyle.Primary,
          }),
        ),
      );
    }

    controls.push(
      row(
        button({ id: customId('templates', 'save'), label: 'Save current server', emoji: icon('item'), style: ButtonStyle.Success }),
        button({ id: customId('templates', 'new'), label: 'Build a template', emoji: icon('templates'), disabled: !customTemplates }),
        button({
          id: customId('templates', 'preview', params.selected ?? 'none'),
          label: 'Preview selected',
          emoji: icon('preview'),
          disabled: !chosen,
        }),
      ),
      row(
        button({
          id: customId('templates', 'apply', params.selected ?? 'none'),
          label: preset ? 'Preview & apply layout' : 'Preview & apply',
          emoji: icon('templates'),
          style: ButtonStyle.Primary,
          disabled: !chosen,
        }),
        button({
          id: customId('templates', 'edit', selected?.id ?? 'none'),
          label: 'Edit selected',
          emoji: icon('config'),
          disabled: !selected,
        }),
        button({
          id: customId('templates', 'delete', selected?.id ?? 'none'),
          label: 'Delete selected',
          emoji: icon('trash'),
          style: ButtonStyle.Danger,
          disabled: !selected,
        }),
      ),
      navRow({ backPanel: 'server', showRefresh: true, showClose: true }),
    );

    return { embeds: [embed], components: controls, files: [] };
  },
};
