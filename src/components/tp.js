import { ACCESS, hasAccess } from '../core/permissions.js';
import { PermissionError, ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { getHome } from '../db/repositories/homes.js';
import { findBooth } from '../services/zones/box-booths.js';
import { saveBoothDestinationHere, saveHomeHere, teleportHome, teleportToBooth } from '../services/tp-service.js';
import { boothView, homeView } from '../ui/tp-views.js';

/** Gather POS and teleport buttons for /tp home and /tp booth. */
export default {
  id: 'tp',
  access: 'player',
  async execute(ctx) {
    const [action, boothName] = ctx.args;
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;

    if (action === 'home-save') {
      const { position, gamertag, source } = await saveHomeHere({ guildId: ctx.guildId, userId: ctx.userId, connection });
      return ctx.update(
        homeView({
          home: getHome(ctx.guildId, ctx.userId),
          notice: `Home saved for **${gamertag}** at (${position.x}, ${position.y}, ${position.z}) · position from **${source}**.`,
        }),
      );
    }

    if (action === 'home-go') {
      const result = await teleportHome({ guildId: ctx.guildId, userId: ctx.userId, connection });
      return ctx.update(homeView({ home: getHome(ctx.guildId, ctx.userId), notice: `Teleported **${result.gamertag}** home.` }));
    }

    if (action === 'booth-save' || action === 'booth-go') {
      if (!hasAccess(ctx.grants, ACCESS.RESTRICTED)) throw new PermissionError('Restricted', { message: 'Only staff can change a booth teleport.' });
      if (!boothName) throw new ValidationError('That button has no booth name. Run `/tp booth` again.');

      if (action === 'booth-save') {
        const { booth, position, gamertag, source } = await saveBoothDestinationHere({
          guildId: ctx.guildId,
          userId: ctx.userId,
          connection,
          boothName,
        });
        return ctx.update(
          boothView({
            booth,
            notice: `**${gamertag}** at (${position.x}, ${position.y}, ${position.z}) is the new destination for **${booth.name}** · position from **${source}**.`,
          }),
        );
      }

      await teleportToBooth({ guildId: ctx.guildId, userId: ctx.userId, connection, boothName });
      const booth = await findBooth({ guildId: ctx.guildId, boothName });
      return ctx.update(boothView({ booth, notice: `Teleported you to **${boothName}**.` }));
    }

    throw new ValidationError('That button is not available. Run `/tp home` or `/tp booth` again.');
  },
};
