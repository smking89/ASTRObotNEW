import { ValidationError } from '../core/errors.js';
import { modal, customId } from '../ui/components.js';
import {
  addBuilderToken,
  getBuilderDoc,
  getBuilderState,
  loadBuilderPreset,
  saveBuilderTemplate,
  setBuilderBrush,
  setBuilderHexColor,
  setBuilderMode,
  undoBuilder,
} from '../services/template-builder-service.js';
import { sanitizeInGameText } from '../utils/text.js';

/** Interactive builder selects, buttons and modals. */
export default {
  id: 'builder',
  access: 'restricted',
  async execute(ctx) {
    const [action] = ctx.args;
    const guildId = ctx.guildId;
    const userId = ctx.userId;
    const doc = getBuilderDoc(guildId, userId);

    if (action === 'hex') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('builder', 'hex'),
            title: 'Custom hex color',
            fields: [
              {
                id: 'hex',
                label: 'Hex color (e.g. #FFD700)',
                value: doc.state.baseColor,
                placeholder: '#FFD700',
                required: true,
                maxLength: 20,
              },
            ],
          }),
        );
      }
      const result = setBuilderHexColor(guildId, userId, ctx.option('hex'));
      return ctx.panel('builder', {
        notice: `Color ${result.color} applied to ${result.target === 'base' ? 'the message base color' : 'the last token'}.`,
      });
    }

    if (action === 'word') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('builder', 'word'),
            title: 'Custom word or text',
            fields: [
              {
                id: 'word',
                label: doc.state.mode === 'in-game' ? 'Custom word (emojis are stripped)' : 'Custom word or text',
                placeholder: doc.state.mode === 'in-game' ? 'eliminated' : 'eliminated 🔥',
                required: true,
                maxLength: 200,
              },
            ],
          }),
        );
      }
      let word = String(ctx.option('word') ?? '').trim();
      if (doc.state.mode === 'in-game') word = sanitizeInGameText(word).trim();
      if (!word) throw new ValidationError('That word is empty after removing emojis for In-Game mode.');
      addBuilderToken(guildId, userId, word);
      return ctx.panel('builder');
    }

    if (action === 'row1') {
      const value = String(ctx.values?.[0] ?? '');
      if (value.startsWith('mode:')) {
        setBuilderMode(guildId, userId, value.slice(5));
        return ctx.panel('builder', {
          notice: `Target switched to ${getBuilderState(guildId, userId).mode === 'in-game' ? 'In-Game' : 'Discord'}.`,
        });
      }
      if (value.startsWith('preset:')) {
        loadBuilderPreset(guildId, userId, doc.state.mode, value.slice(7));
        return ctx.panel('builder', { notice: 'Starter preset loaded.' });
      }
      return ctx.panel('builder');
    }

    if (action === 'row2' || action === 'row3') {
      const value = String(ctx.values?.[0] ?? '');
      if (value) addBuilderToken(guildId, userId, value);
      return ctx.panel('builder');
    }

    if (action === 'row4') {
      const value = String(ctx.values?.[0] ?? '');
      if (doc.state.mode === 'in-game') {
        if (value === 'custom') {
          return ctx.modal(
            modal({
              id: customId('builder', 'hex'),
              title: 'Custom hex color',
              fields: [
                {
                  id: 'hex',
                  label: 'Hex color (e.g. #FFD700)',
                  value: doc.state.baseColor,
                  placeholder: '#FFD700',
                  required: true,
                  maxLength: 20,
                },
              ],
            }),
          );
        }
        const result = setBuilderHexColor(guildId, userId, value);
        return ctx.panel('builder', {
          notice: `Color ${result.color} applied to ${result.target === 'base' ? 'the message base color' : 'the last token'}.`,
        });
      }
      if (value) addBuilderToken(guildId, userId, value);
      return ctx.panel('builder');
    }

    if (action === 'undo') {
      const changed = undoBuilder(guildId, userId);
      return ctx.panel('builder', { notice: changed ? 'Undid the last change.' : 'Nothing to undo.' });
    }

    if (action === 'brush') {
      const next = doc.brush === 'base' ? 'token' : 'base';
      setBuilderBrush(guildId, userId, next);
      return ctx.panel('builder', {
        notice: `Color brush now paints ${next === 'base' ? 'the message base color' : 'the last added token'}.`,
      });
    }

    if (action === 'newline') {
      addBuilderToken(guildId, userId, '\n');
      return ctx.panel('builder');
    }

    if (action === 'save') {
      const saved = saveBuilderTemplate(guildId, userId, { actorId: userId });
      const warning =
        saved.state.mode === 'in-game' && saved.compiled.length > 200
          ? ' It is longer than 200 characters, so the game chat will cut the end.'
          : '';
      return ctx.panel('builder', {
        notice: `Saved to **${saved.label}** (${saved.path}).${warning}`,
        copied: saved.compiled,
      });
    }

    return ctx.panel('builder');
  },
};
