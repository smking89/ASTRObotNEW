import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';

/** Back / refresh / close buttons shared by every panel. */
export default {
  id: 'nav',
  access: 'player',
  async execute(ctx) {
    const [action, ...rest] = ctx.args;

    if (action === 'close') {
      return ctx.update({ embeds: [buildEmbed({ description: 'Panel closed.', color: COLORS.neutral })], components: [] });
    }

    if (action === 'back' || action === 'refresh') {
      const panelId = rest[0];
      if (!panelId) {
        return ctx.update({
          embeds: [buildEmbed({ description: 'This panel has expired. Run the command again.', color: COLORS.warning })],
          components: [],
        });
      }
      // Journey admin refresh carries view and selected state so the page
      // does not jump back to Seasons.
      if (action === 'refresh' && panelId === 'journey-admin') {
        const [view, first, second] = rest.slice(1);
        const params = {};
        if (view) params.view = view;
        if (view === 'corrections') {
          if (first && first !== 'none') params.mission = first;
          if (second && second !== 'none') params.user = second;
        } else {
          if (first && first !== 'none') params.season = first;
          if (second && second !== 'none') {
            if (view === 'rewards') params.reward = second;
            else if (view === 'community') params.milestone = second;
            else if (view === 'missions') params.mission = second;
          }
        }
        return ctx.panel(panelId, params);
      }
      // navRow refresh buttons can carry a section id after the panel id.
      // Keep that section on refresh instead of jumping back to the panel default.
      const section = rest[1];
      return ctx.panel(panelId, section ? { section } : {});
    }

    return null;
  },
};
