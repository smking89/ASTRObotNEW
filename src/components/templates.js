import { createTemplate, deleteTemplate, findTemplateByName, getTemplate, listTemplates } from '../db/repositories/templates.js';
import { getTemplateRollback } from '../db/repositories/template-rollbacks.js';
import {
  applyGuildTemplate,
  captureGuildTemplate,
  decodeTemplateSections,
  encodeTemplateSections,
  templatePreflight,
  undoState,
  undoTemplateRollback,
} from '../services/template-service.js';
import { getPresetTemplate } from '../config/server-templates.js';
import { sendStaffAlert } from '../services/staff-alerts.js';
import { loadTemplateDraft, resetTemplateDraft } from '../services/template-builder.js';
import { modal, customId } from '../ui/components.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { guildPlan, planHasFeature } from '../services/plan-service.js';

/** The layout is back, but its copy stayed open: a second click would rebuild it again. */
async function alertOpenCopy(ctx, title) {
  await sendStaffAlert(ctx.client, {
    kind: 'templateCopyOpen',
    title,
    description:
      'The layout is back, but its undo copy is still open. A second click would rebuild it again. Restart the bot or ask a developer to close the copy.',
  }).catch(() => null);
}

/**
 * Shows the result on the templates panel. A wipe can delete the channel that
 * holds the panel, so a failed edit falls back to a DM.
 */
async function showTemplateResult(ctx, title, params) {
  try {
    return await ctx.panel('templates', params);
  } catch (error) {
    if (ctx.user?.send) {
      await ctx.user
        .send({
          embeds: [
            buildEmbed({
              title,
              description: `${params.notice}\n\nThe panel channel was replaced, so this result came by DM.`,
              color: COLORS.success,
            }),
          ],
        })
        .catch(() => null);
    }
    return null;
  }
}

/** Admin template actions: save a snapshot, apply it, undo it, or delete it. */
export default {
  id: 'templates',
  access: 'admin',
  async execute(ctx) {
    const [action, templateId] = ctx.args;

    if (action === 'open') return ctx.panel('templates');

    if (action === 'new') {
      if (!planHasFeature(ctx.guildId, 'customTemplates')) {
        throw new ValidationError('Building a custom template is a Max feature. Pro includes every built-in and saved template.');
      }
      resetTemplateDraft(ctx.guildId, ctx.userId);
      return ctx.panel('template-editor');
    }

    if (action === 'select') {
      return ctx.panel('templates', { selected: ctx.values?.[0] ?? templateId });
    }

    if (action === 'preview') {
      const preset = getPresetTemplate(templateId);
      if (!preset && !getTemplate(ctx.guildId, templateId)) throw new ValidationError('That template no longer exists.');
      return ctx.panel('template-preview', { selected: templateId });
    }

    if (action === 'edit') {
      if (!planHasFeature(ctx.guildId, 'customTemplates')) {
        throw new ValidationError('Editing a template from scratch is a Max feature. Pro can apply and save templates.');
      }
      if (getPresetTemplate(templateId)) {
        throw new ValidationError('Built-in layouts cannot be edited. Save the current server as a template to edit your own copy.');
      }
      const template = getTemplate(ctx.guildId, templateId);
      if (!template) throw new ValidationError('That template no longer exists.');
      loadTemplateDraft(ctx.guildId, ctx.userId, template);
      return ctx.panel('template-editor');
    }

    if (action === 'save') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('templates', 'save'),
            title: 'Save server template',
            fields: [{ id: 'name', label: 'Template name', placeholder: 'Main server layout', required: true, maxLength: 60 }],
          }),
        );
      }

      const name = String(ctx.option('name') ?? '').trim();
      if (!name) throw new ValidationError('Give the template a name.');
      const savedLimit = guildPlan(ctx.guildId).limits.savedTemplates;
      if (savedLimit !== null && listTemplates(ctx.guildId).length >= savedLimit) {
        throw new ValidationError(
          `The Basic plan allows ${savedLimit} saved template. Delete it first or upgrade to Pro for every template.`,
        );
      }
      if (findTemplateByName(ctx.guildId, name)) {
        throw new ValidationError('A template with that name already exists. Delete it first or pick another name.');
      }

      const payload = await captureGuildTemplate(ctx.guild);
      const template = createTemplate({ guildId: ctx.guildId, name, payload, createdBy: ctx.userId });
      return ctx.panel('templates', {
        selected: template.id,
        notice: `Saved **${name}** with ${payload.roles.length} roles, ${payload.categories.length} categories and ${payload.channels.length} channels.`,
      });
    }

    if (action === 'apply') {
      // Applying always goes through the confirmation page: it replaces the
      // current layout, so it must never run straight from the templates panel.
      const preset = getPresetTemplate(templateId);
      if (!preset && !getTemplate(ctx.guildId, templateId)) throw new ValidationError('That template no longer exists.');
      return ctx.panel('template-preview', { selected: templateId });
    }

    if (action === 'parts') {
      const preset = getPresetTemplate(templateId);
      if (!preset && !getTemplate(ctx.guildId, templateId)) throw new ValidationError('That template no longer exists.');
      return ctx.panel('template-preview', {
        selected: templateId,
        sections: encodeTemplateSections(ctx.values ?? []),
      });
    }

    if (action === 'confirm' || action === 'prune') {
      const preset = getPresetTemplate(templateId);
      const template = preset ?? getTemplate(ctx.guildId, templateId);
      if (!template) throw new ValidationError('That template no longer exists.');

      const sections = decodeTemplateSections(ctx.args?.[2]);
      const prune = action === 'prune';

      // The preview hides the confirm buttons when this fails, but a stale
      // button must not bypass the same check.
      const preflight = templatePreflight(ctx.guild, template.payload ?? {});
      if (!preflight.ok) throw new ValidationError(preflight.blockers.join(' '));

      // Applying a layout can take longer than Discord's three-second window.
      await ctx.deferUpdate();
      const result = await applyGuildTemplate(ctx.guild, template.payload, {
        actorId: ctx.userId,
        parts: sections,
        wipe: !prune,
        prune,
      });
      const lines = [
        prune
          ? `Updated live server with ${preset ? 'built-in layout ' : ''}**${template.name}** and pruned extras.`
          : `Applied ${preset ? 'built-in layout ' : ''}**${template.name}**.`,
        prune
          ? `Removed ${result.prunedChannels ?? 0} extra channel(s) and ${result.prunedCategories ?? 0} category(s); matching channels kept their messages.`
          : null,
        result.wiped
          ? `Deleted ${result.wiped.channelsDeleted} channel(s) and ${result.wiped.rolesDeleted} role(s) first.`
          : null,
        `Created ${result.rolesCreated} role(s), updated ${result.rolesUpdated ?? 0} role(s), ${result.categoriesCreated} category(s) and ${result.channelsCreated} channel(s).`,
        result.skipped ? `Skipped ${result.skipped} duplicate entries.` : null,
        result.staffMerged ? `Added ${result.staffMerged} role(s) to staff access.` : null,
        result.kitsAdded ? `Registered ${result.kitsAdded} kit(s) in the shop.` : null,
        result.roleBackup
          ? `Role backup \`${result.roleBackup.id}\` saved for ${result.roleBackup.memberCount} member(s).`
          : null,
        result.rollback
          ? 'Undo is open for 24 hours. Open `/templates` in the server and press **Undo last apply**.'
          : null,
        result.roleRestore
          ? `Restored ${result.roleRestore.restoredAssignments} role assignment(s) across ${result.roleRestore.restoredMembers} member(s)${result.roleRestore.rolesRecreated ? ` · recreated ${result.roleRestore.rolesRecreated} role(s)` : ''}.`
          : null,
        result.roleRestore?.missingMembers
          ? `${result.roleRestore.missingMembers} member(s) from the backup are no longer in the server.`
          : null,
        result.panelsPosted ? `Deployed ${result.panelsPosted} panel(s): ${result.panels.join(', ')}.` : null,
        result.errors.length ? `Warnings: ${result.errors.slice(0, 5).join('; ')}` : null,
      ].filter(Boolean);

      const notice = lines.join('\n');
      return showTemplateResult(ctx, prune ? '✅ Live server updated' : '✅ Template applied', {
        selected: preset ? preset.id : template.id,
        notice,
        rollback: result.rollback?.id ?? null,
      });
    }

    if (action === 'undo') {
      // Never undo from the panel button: show the named confirmation page.
      const record = getTemplateRollback(ctx.guildId, templateId);
      const state = undoState(record);
      if (state === 'missing') throw new ValidationError('That undo copy is gone.');
      if (state === 'used') throw new ValidationError('This undo was already used.');
      if (state === 'expired') throw new ValidationError('The 24-hour undo window has passed.');
      if (state === 'running') throw new ValidationError('An undo for this copy is already running. Wait a minute and try again.');
      return ctx.panel('templates', { undo: record.id });
    }

    if (action === 'undo-cancel') {
      return ctx.panel('templates', { notice: 'Undo cancelled. The server was not changed.' });
    }

    if (action === 'restore') {
      // Only an expired copy may be used as a restore point.
      const record = getTemplateRollback(ctx.guildId, templateId);
      if (!record) throw new ValidationError('That undo copy is gone.');
      if (undoState(record) !== 'expired') {
        throw new ValidationError('Only an expired undo copy can be restored this way.');
      }
      return ctx.panel('templates', { restore: record.id });
    }

    if (action === 'restore-confirm') {
      const record = getTemplateRollback(ctx.guildId, templateId);
      if (!record) throw new ValidationError('That undo copy is gone.');
      if (undoState(record) !== 'expired') {
        throw new ValidationError('Only an expired undo copy can be restored this way.');
      }
      await ctx.deferUpdate();

      // One path for undo and restore: the same claim, wipe and rebuild. Only
      // the expiry rule differs, so a stale restore page cannot skip the claim.
      const result = await undoTemplateRollback(ctx.guild, record.id, {
        actorId: ctx.userId,
        allowExpired: true,
      });
      if (result.undoClosed === false) await alertOpenCopy(ctx, 'Restore copy stayed open');

      const notice = [
        'Restored an old undo copy. Its 24-hour undo window had passed, so this used it as a restore point.',
        result.wiped
          ? `Deleted ${result.wiped.channelsDeleted} channel(s) and ${result.wiped.rolesDeleted} role(s) first.`
          : null,
        `Created ${result.rolesCreated} role(s), updated ${result.rolesUpdated ?? 0} role(s), ${result.categoriesCreated} category(s) and ${result.channelsCreated} channel(s).`,
        result.errors.length ? `Warnings: ${result.errors.slice(0, 5).join('; ')}` : null,
      ]
        .filter(Boolean)
        .join('\n');
      return showTemplateResult(ctx, '🕰️ Old layout restored', { notice });
    }

    if (action === 'undo-confirm') {
      // Rebuild can take longer than Discord's three-second window.
      await ctx.deferUpdate();
      const result = await undoTemplateRollback(ctx.guild, templateId, { actorId: ctx.userId });
      if (result.undoClosed === false) await alertOpenCopy(ctx, 'Undo copy stayed open');
      const notice = [
        'Restored the channels and roles from before the last template apply. Shop kits and staff access stay as they are.',
        result.wiped
          ? `Deleted ${result.wiped.channelsDeleted} channel(s) and ${result.wiped.rolesDeleted} role(s) first.`
          : null,
        `Created ${result.rolesCreated} role(s), updated ${result.rolesUpdated ?? 0} role(s), ${result.categoriesCreated} category(s) and ${result.channelsCreated} channel(s).`,
        result.roleRestore
          ? `Restored ${result.roleRestore.restoredAssignments} role assignment(s) across ${result.roleRestore.restoredMembers} member(s).`
          : null,
        result.errors.length ? `Warnings: ${result.errors.slice(0, 5).join('; ')}` : null,
      ]
        .filter(Boolean)
        .join('\n');
      return showTemplateResult(ctx, '↩️ Layout restored', { notice });
    }

    if (action === 'delete') {
      if (getPresetTemplate(templateId)) {
        throw new ValidationError('Built-in layouts cannot be deleted. Apply it, then edit your server freely.');
      }
      const template = getTemplate(ctx.guildId, templateId);
      if (!template) throw new ValidationError('That template no longer exists.');
      deleteTemplate(ctx.guildId, templateId);
      return ctx.panel('templates', { notice: `Deleted **${template.name}**.` });
    }

    return ctx.panel('templates');
  },
};
