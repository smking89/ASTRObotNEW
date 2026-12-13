import { GAME_PRESETS, SERVER_PRESETS, applyGamePreset, applyPreset } from '../services/quick-config-service.js';

/** Quick configure buttons. */
export default {
  id: 'quickset',
  access: 'restricted',
  async execute(ctx) {
    const [action, preset] = ctx.args;

    if (action === 'server' || action === 'games') {
      const known = action === 'server' ? SERVER_PRESETS[preset] : GAME_PRESETS[preset];
      if (!known) throw new Error('Unknown preset.');
      // Preview first: one press writes a dozen settings.
      return ctx.panel('quick-config', { preview: preset, kind: action });
    }

    if (action === 'apply') {
      const kind = ctx.args[2] === 'games' ? 'games' : 'server';
      const result = kind === 'games'
        ? applyGamePreset({ guildId: ctx.guildId, preset, actorId: ctx.userId })
        : applyPreset({ guildId: ctx.guildId, preset, actorId: ctx.userId });
      return ctx.panel('quick-config', { notice: `Applied **${result.label}** game preset: ${result.written} settings written.` });
    }

    if (action === 'cancel') {
      return ctx.panel('quick-config');
    }

    return ctx.panel('quick-config');
  },
};
