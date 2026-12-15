import { CONFIG_SECTIONS } from '../config/settings-schema.js';
import { patchGuildSetting } from '../db/repositories/guilds.js';
import { getPath } from '../utils/object.js';
import { ValidationError } from '../core/errors.js';

const FIELDS = new Map(CONFIG_SECTIONS.features.fields.map((field) => [field.path, field]));

/** One select choice flips one boolean setting for this guild. */
export default {
  id: 'feature-switches',
  access: 'restricted',
  async execute(ctx) {
    const action = ctx.args?.[0];
    const backPanel = ctx.args?.[1] ?? 'admin-hub';
    if (action === 'refresh') {
      return ctx.panel('feature-switches', { backPanel });
    }
    const path = String(ctx.values?.[0] ?? '').trim();
    const field = FIELDS.get(path);
    if (!field) throw new ValidationError('That feature switch no longer exists.');

    const current = getPath(ctx.guildConfig, field.path) !== false;
    const { settings } = patchGuildSetting(ctx.guildId, field.path, !current, { actorId: ctx.userId });
    ctx.guildConfig = settings;

    return ctx.panel('feature-switches', {
      notice: `**${field.label}** is now ${current ? 'off' : 'on'} in this server.`,
      backPanel,
    });
  },
};
