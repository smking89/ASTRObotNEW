import { ACCESS, hasAccess } from '../core/permissions.js';
import { PermissionError, ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import { findOrpZone, orpConfig, orpPickOptions, removeOrpZone, setOrpHere } from '../services/orp-zones.js';

/** ORP panel buttons: a player sets or removes a dome; staff change the rules. */
export default {
  id: 'orp',
  access: 'player',
  async execute(ctx) {
    const [action, value] = ctx.args;
    const staff = hasAccess(ctx.grants, ACCESS.RESTRICTED);
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    const config = orpConfig(getGuildSettings(ctx.guildId));

    if (!action || action === 'refresh' || action === 'back') {
      return ctx.panel('orp');
    }

    if (action === 'set') {
      const zone = await setOrpHere({ guildId: ctx.guildId, connection, userId: ctx.userId, config });
      return ctx.panel('orp', { notice: `Dome **${zone.name}** is up at (${zone.x}, ${zone.z}), radius ${zone.radius} m.` });
    }

    if (action === 'remove') {
      const mine = await findOrpZone({ guildId: ctx.guildId, userId: ctx.userId });
      if (!mine) throw new ValidationError('You have no ORP dome.');
      await removeOrpZone({ guildId: ctx.guildId, connection, zoneName: mine.zoneName, userId: ctx.userId, isStaff: staff });
      return ctx.panel('orp', { notice: `Dome **${mine.name}** is gone.` });
    }

    if (!staff) throw new PermissionError('Restricted', { message: 'Only staff can change ORP settings.' });

    if (action === 'section') {
      const section = String(value ?? '');
      if (orpPickOptions(section).length === 0) throw new ValidationError('That setting is not on the list.');
      return ctx.panel('orp', { section });
    }

    if (action === 'pick') {
      const section = String(value ?? '');
      const choice = String(ctx.values?.[0] ?? '').split(':').pop();
      if (!orpPickOptions(section).includes(Number(choice))) throw new ValidationError('Pick one of the listed values.');
      patchGuildSetting(ctx.guildId, `orpZone.${section}`, Number(choice), { actorId: ctx.userId });
      return ctx.panel('orp', { notice: `Saved: ${section} is now **${choice}**.` });
    }

    if (action === 'enabled' || action === 'buildingDamage' || action === 'npcDamage') {
      const next = !config[action];
      patchGuildSetting(ctx.guildId, `orpZone.${action}`, next, { actorId: ctx.userId });
      const label = action === 'enabled' ? 'ORP' : action === 'buildingDamage' ? 'Building damage' : 'NPC damage';
      return ctx.panel('orp', { notice: `${label}: **${next ? 'on' : 'off'}**.` });
    }

    throw new ValidationError('That button is out of date. Run `/orp` again.');
  },
};
