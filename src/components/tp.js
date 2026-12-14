import { MessageFlags } from 'discord.js';
import { ACCESS, hasAccess } from '../core/permissions.js';
import { PermissionError, ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { getHome } from '../db/repositories/homes.js';
import { boothMessages, findBooth, setBoothMessages } from '../services/zones/box-booths.js';
import { domeMessages, findDome, setDomeMessages } from '../services/zones/portal-domes.js';
import { customId, modal } from '../ui/components.js';
import {
  saveBoothDestinationHere,
  saveBoothOriginHere,
  saveDomeDestinationHere,
  saveHomeHere,
  teleportHome,
  teleportToBooth,
} from '../services/tp-service.js';
import { boothView, domeView, homeView } from '../ui/tp-views.js';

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

    if (action === 'booth-move') {
      if (!hasAccess(ctx.grants, ACCESS.RESTRICTED)) throw new PermissionError('Restricted', { message: 'Only staff can move a booth.' });
      if (!boothName) throw new ValidationError('That button has no booth name. Run `/booth` again.');
      const { booth, position, gamertag, source } = await saveBoothOriginHere({
        guildId: ctx.guildId,
        userId: ctx.userId,
        connection,
        boothName,
      });
      return ctx.update(
        boothView({
          booth,
          notice: `Booth **${booth.name}** moved to where **${gamertag}** stands: (${position.x}, ${position.y}, ${position.z}) · position from **${source}**.`,
        }),
      );
    }

    if (action === 'booth-messages') {
      if (!hasAccess(ctx.grants, ACCESS.RESTRICTED)) throw new PermissionError('Restricted', { message: 'Only staff can change booth messages.' });
      if (!boothName) throw new ValidationError('That button has no booth name. Run `/booth` again.');
      const booth = await findBooth({ guildId: ctx.guildId, boothName });
      if (!booth) throw new ValidationError(`There is no booth named **${boothName}**.`);

      if (!ctx.isModal) {
        const current = boothMessages(booth);
        return ctx.modal(
          modal({
            id: customId('tp', 'booth-messages', booth.name),
            title: `Messages for ${booth.name}`.slice(0, 45),
            fields: [
              { id: 'enter', label: 'When a player enters', value: current.enter, maxLength: 80 },
              { id: 'leave', label: 'When a player leaves', value: current.leave, maxLength: 80 },
            ],
          }),
        );
      }

      const updated = await setBoothMessages({
        guildId: ctx.guildId,
        connection,
        boothName: booth.name,
        enterText: ctx.option('enter'),
        leaveText: ctx.option('leave'),
      });
      return ctx.reply({
        ...boothView({ booth: updated, notice: 'Messages saved. Players see the new text in chat. Use `{name}` for the booth name.' }),
        flags: MessageFlags.Ephemeral,
      });
    }

    if (action === 'dome-messages') {
      if (!hasAccess(ctx.grants, ACCESS.RESTRICTED)) throw new PermissionError('Restricted', { message: 'Only staff can change dome messages.' });
      if (!boothName) throw new ValidationError('That button has no dome name. Run `/dome` again.');
      const dome = await findDome({ guildId: ctx.guildId, domeName: boothName });
      if (!dome) throw new ValidationError(`There is no dome named **${boothName}**.`);

      if (!ctx.isModal) {
        const current = domeMessages(dome);
        return ctx.modal(
          modal({
            id: customId('tp', 'dome-messages', dome.name),
            title: `Messages for ${dome.name}`.slice(0, 45),
            fields: [
              { id: 'enter', label: 'When a player enters', value: current.enter, maxLength: 80 },
              { id: 'leave', label: 'When a player leaves', value: current.leave, maxLength: 80 },
            ],
          }),
        );
      }

      const updated = await setDomeMessages({
        guildId: ctx.guildId,
        connection,
        domeName: dome.name,
        enterText: ctx.option('enter'),
        leaveText: ctx.option('leave'),
      });
      return ctx.reply({
        ...domeView({ dome: updated, notice: 'Messages saved. Players see the new text in chat. Use `{name}` for the dome name.' }),
        flags: MessageFlags.Ephemeral,
      });
    }

    if (action === 'dome-save') {
      if (!hasAccess(ctx.grants, ACCESS.RESTRICTED)) throw new PermissionError('Restricted', { message: 'Only staff can change a dome portal.' });
      if (!boothName) throw new ValidationError('That button has no dome name. Run `/dome create` again.');
      const { dome, position, gamertag, source } = await saveDomeDestinationHere({
        guildId: ctx.guildId,
        userId: ctx.userId,
        connection,
        domeName: boothName,
      });
      return ctx.update(
        domeView({
          dome,
          notice: `**${gamertag}** at (${position.x}, ${position.y}, ${position.z}) is the new portal destination for **${dome.name}** · position from **${source}**.`,
        }),
      );
    }

    throw new ValidationError('That button is not available. Run `/tp home` or `/tp booth` again.');
  },
};
