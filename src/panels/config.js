import { ButtonStyle } from 'discord.js';
import { CONFIG_SECTIONS, sectionById } from '../config/settings-schema.js';
import { settingsPanelPayload, sectionListPayload } from '../ui/settings-view.js';
import { button, customId, row } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import nodeSpawnersPanel from './node-spawners.js';
import featureSwitchesPanel from './feature-switches.js';

/**
 * /config fallback panel. Also the target of `/config panel` and the nav
 * "Back" button from every section panel.
 */
const PAGE_SIZE = 24;

export default {
  id: 'config',
  async render({ ctx, params }) {
    if (params.section === 'node-spawners') {
      return nodeSpawnersPanel.render({ ctx, params });
    }
    if (params.section === 'features') {
      return featureSwitchesPanel.render({ ctx, params: { ...params, backPanel: 'config' } });
    }
    if (params.section) {
      const section = sectionById(params.section);
      if (!section) return rootList(ctx, params.page);
      return settingsPanelPayload({
        ctx,
        panelId: 'config',
        section: { id: params.section, ...section },
        channelField: params.channelField ?? null,
        choiceField: params.choiceField ?? null,
        roleField: params.roleField ?? null,
      });
    }
    return rootList(ctx, params.page);
  },
};

function rootList(ctx, page) {
  return sectionListPayload({
    ...rootPayload(ctx, page),
    extraRows: [
      row(
        button({
          id: customId('cfg', 'quick-config'),
          label: 'Quick Setup',
          emoji: icon('config'),
          style: ButtonStyle.Primary,
        }),
      ),
    ],
  });
}

function rootPayload(ctx, rawPage = 1) {
  const all = Object.entries(CONFIG_SECTIONS).map(([id, section]) => ({ id, ...section }));
  all.unshift({
    id: 'node-spawners',
    label: 'Node Spawners',
    emoji: icon('item'),
    description: 'Manage recurring node spawn zones: toggle, size, interval and node types.',
    fields: [],
  });
  const pages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
  const page = Math.min(Math.max(1, Number(rawPage) || 1), pages);
  const sections = all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  return {
    sections,
    panelId: 'config',
    page,
    pages,
    totalSections: all.length,
    title: '⚙️ Server Configuration',
    description:
      'Everything the bot does in this server is configured here. Pick a category to edit its settings; every change is applied and audited immediately.',
    footer: `${all.length} categories${pages > 1 ? ` · page ${page}/${pages}` : ''} · ${ctx.guild?.name ?? 'this server'}`,
  };
}
