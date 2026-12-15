import { MessageFlags } from 'discord.js';
import { ACCESS, hasAccess } from '../core/permissions.js';
import { PermissionError, ValidationError } from '../core/errors.js';
import { colourWordFor } from '../config/colour-words.js';
import { runtime } from '../core/runtime.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { getHome, listHomes } from '../db/repositories/homes.js';
import {
  boothMessages,
  findBooth,
  nudgeBoxBooth,
  setBoothGridHere,
  setBoothMessages,
  setBoothRules,
  setBoothStyle,
  snapBoxBooth,
} from '../services/zones/box-booths.js';
import { domeMessages, findDome, setDomeMessages } from '../services/zones/portal-domes.js';
import { customId, modal } from '../ui/components.js';
import {
  homeSlotLimit,
  saveBoothDestinationHere,
  saveBoothOriginHere,
  saveBoothReturnBoxHere,
  saveDomeDestinationHere,
  saveHomeHere,
  teleportHome,
  teleportToBooth,
} from '../services/tp-service.js';
import { boothRulesView, boothView, domeView, homeView } from '../ui/tp-views.js';

/** Gather POS and teleport buttons for /tp home and /tp booth. */
export default {
  id: 'tp',
  access: 'player',
  async execute(ctx) {
    const [action, boothName] = ctx.args;
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;

    if (action === 'home-save' || action === 'home-go' || action === 'home-slot') {
      const settings = getGuildSettings(ctx.guildId);
      const limit = homeSlotLimit(settings, ctx.member);
      const requested = Math.max(1, Math.trunc(Number(boothName) || 1));
      const current = requested > limit ? 1 : requested;
      const view = (selected, notice = null) => {
        const slot = Math.max(1, Math.trunc(Number(selected) || 1));
        const homes = listHomes(ctx.guildId, ctx.userId).filter((entry) => Number(entry.slot) <= limit);
        return homeView({
          home: getHome(ctx.guildId, ctx.userId, slot),
          homes,
          slot,
          slotLimit: limit,
          ...(notice ? { notice } : {}),
        });
      };

      if (action === 'home-slot') {
        const next = current >= limit ? 1 : current + 1;
        return ctx.update(view(next));
      }

      await ctx.deferUpdate();
      try {
        if (action === 'home-save') {
          const { position, gamertag, source } = await saveHomeHere({
            guildId: ctx.guildId,
            userId: ctx.userId,
            connection,
            slot: current,
            member: ctx.member,
            client: ctx.client,
          });
          return ctx.edit(
            view(
              current,
              `Home slot ${current} saved for **${gamertag}** at (${position.x}, ${position.y}, ${position.z}) · position from **${source}** · +0.75 Y offset.`,
            ),
          );
        }

        const result = await teleportHome({
          guildId: ctx.guildId,
          userId: ctx.userId,
          connection,
          slot: current,
          member: ctx.member,
          client: ctx.client,
        });
        return ctx.edit(view(current, `Teleported **${result.gamertag}** to home slot ${current}.`));
      } catch (error) {
        return ctx.edit(view(current, `⚠️ ${error.message}`));
      }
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

    if (action === 'booth-snap') {
      if (!hasAccess(ctx.grants, ACCESS.RESTRICTED)) throw new PermissionError('Restricted', { message: 'Only staff can snap a booth.' });
      if (!boothName) throw new ValidationError('That button has no booth name. Run `/tp booth` again.');
      const force = ctx.args[2] === 'force';
      const result = await snapBoxBooth({ guildId: ctx.guildId, connection, boothName, confirm: force });
      const { booth } = result;
      const jump = Math.hypot(Number(result.dx) || 0, Number(result.dz) || 0);
      const notice = result.savedGrid
        ? `Grid saved from **${boothName}**: X offset ${result.savedGrid.x}, Z offset ${result.savedGrid.z}. The box did not move. Later snaps follow this line.`
        : result.needsConfirm
          ? `This box is **${jump.toFixed(1)} m** off the saved line. Press **Snap anyway** to move it that far, **Center box on me** to put it at your feet, or **Use this booth as grid** if the box is already correct for this room.`
          : result.moved
            ? `Snapped to the 3 m grid: **(${booth.x}, ${booth.y}, ${booth.z})**. The box moved **${jump.toFixed(1)} m**.`
            : `**${booth.name}** is already on the 3 m grid.`;
      return ctx.update(boothView({ booth, notice }));
    }

    if (action === 'booth-grid') {
      if (!hasAccess(ctx.grants, ACCESS.RESTRICTED)) throw new PermissionError('Restricted', { message: 'Only staff can set the booth grid.' });
      if (!boothName) throw new ValidationError('That button has no booth name. Run `/tp booth` again.');
      const offset = await setBoothGridHere({ guildId: ctx.guildId, boothName });
      return ctx.update(
        boothView({
          booth: await findBooth({ guildId: ctx.guildId, boothName }),
          notice: `Grid saved from **${boothName}**: X offset ${offset.x}, Z offset ${offset.z}. This box did not move. To centre this box, stand in the middle of the room and press **Center box on me**. **Snap to 3 m grid** follows this line for every booth.`,
        }),
      );
    }

    if (action === 'booth-nudge') {
      if (!hasAccess(ctx.grants, ACCESS.RESTRICTED)) throw new PermissionError('Restricted', { message: 'Only staff can line up a booth.' });
      const [, name, axis, step] = ctx.args;
      const amount = Number(step);
      const axes = ['x', 'y', 'z', 'yaw', 'forward', 'back', 'left', 'right'];
      if (!name || !axes.includes(axis) || !Number.isFinite(amount)) {
        throw new ValidationError('That button is out of date. Run `/tp booth` again.');
      }
      const booth = await nudgeBoxBooth({
        guildId: ctx.guildId,
        connection,
        boothName: name,
        dx: axis === 'x' ? amount : 0,
        dy: axis === 'y' ? amount : 0,
        dz: axis === 'z' ? amount : 0,
        dyaw: axis === 'yaw' ? amount : 0,
        forward: axis === 'forward' ? amount : axis === 'back' ? -amount : 0,
        right: axis === 'right' ? amount : axis === 'left' ? -amount : 0,
      });
      return ctx.update(
        boothView({ booth, notice: `**${booth.name}** at (${booth.x}, ${booth.y}, ${booth.z}) · yaw ${booth.yaw}°.` }),
      );
    }

    if (action === 'booth-back') {
      if (!hasAccess(ctx.grants, ACCESS.RESTRICTED)) throw new PermissionError('Restricted', { message: 'Only staff can place a return box.' });
      if (!boothName) throw new ValidationError('That button has no booth name. Run `/booth` again.');
      const { booth, position, gamertag, source } = await saveBoothReturnBoxHere({
        guildId: ctx.guildId,
        userId: ctx.userId,
        connection,
        boothName,
      });
      return ctx.update(
        boothView({
          booth,
          notice: `Return box for **${booth.name}** at (${position.x}, ${position.y}, ${position.z}) · position from **${source}**. Players who step in go back to the booth.`,
        }),
      );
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

    if (action === 'booth-rules') {
      if (!hasAccess(ctx.grants, ACCESS.RESTRICTED)) throw new PermissionError('Restricted', { message: 'Only staff can change booth rules.' });
      const [, name, setting] = ctx.args;
      if (!name) throw new ValidationError('That button has no booth name. Run `/booth` again.');
      if (!setting || setting === 'open') {
        const booth = await findBooth({ guildId: ctx.guildId, boothName: name });
        if (!booth) throw new ValidationError(`There is no booth named **${name}**.`);
        return ctx.update(boothRulesView({ booth }));
      }
      if (setting === 'back') {
        return ctx.update(boothView({ booth: await findBooth({ guildId: ctx.guildId, boothName: name }) }));
      }

      const booth = await findBooth({ guildId: ctx.guildId, boothName: name });
      if (!booth) throw new ValidationError(`There is no booth named **${name}**.`);
      const current = booth.rules ?? {};
      let patch = null;
      if (setting === 'pvp') patch = { pvp: !current.pvp };
      else if (setting === 'npc') patch = { npc: !current.npc };
      else if (setting === 'building') patch = { building: !current.building };
      else if (setting === 'buildingDamage') patch = { buildingDamage: !current.buildingDamage };
      else if (setting === 'radiation') patch = { radiation: Number(current.radiation) > 0 ? 0 : 25 };
      if (!patch) throw new ValidationError('That button is out of date. Run `/booth` again.');

      const updated = await setBoothRules({ guildId: ctx.guildId, connection, boothName: name, rules: patch });
      const label = setting === 'buildingDamage' ? 'Building damage' : setting === 'npc' ? 'NPC damage' : setting[0].toUpperCase() + setting.slice(1);
      const value =
        setting === 'radiation' ? (updated.rules.radiation ? `${updated.rules.radiation} per tick` : 'off') : updated.rules[setting] ? 'on' : 'off';
      return ctx.update(boothRulesView({ booth: updated, notice: `${label}: **${value}**.` }));
    }

    if (action === 'booth-rad') {
      if (!hasAccess(ctx.grants, ACCESS.RESTRICTED)) throw new PermissionError('Restricted', { message: 'Only staff can change booth rules.' });
      if (!boothName) throw new ValidationError('That picker has no booth name. Run `/booth` again.');
      const raw = String(ctx.values?.[0] ?? '').split(':').pop();
      const amount = Math.max(0, Math.min(1000, Math.round(Number(raw) || 0)));
      const updated = await setBoothRules({ guildId: ctx.guildId, connection, boothName, rules: { radiation: amount } });
      return ctx.update(boothRulesView({ booth: updated, notice: `Radiation: **${amount} per tick** inside this booth only.` }));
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
              {
                id: 'color',
                label: 'Glow colour: red orange, sky blue, blurple…',
                value: colourWordFor(booth.color) ?? booth.color ?? 'cyan',
                maxLength: 40,
              },
              {
                id: 'size',
                label: 'Size in metres: width x depth x height',
                value: `${booth.sizeX}x${booth.sizeZ}x${booth.sizeY}`,
                maxLength: 20,
              },
            ],
          }),
        );
      }

      let updated = await setBoothMessages({
        guildId: ctx.guildId,
        connection,
        boothName: booth.name,
        enterText: ctx.option('enter'),
        leaveText: ctx.option('leave'),
      });

      const color = String(ctx.option('color') ?? '').trim();
      const sizeMetres = String(ctx.option('size') ?? '').trim();
      if (color || sizeMetres) {
        updated = await setBoothStyle({
          guildId: ctx.guildId,
          connection,
          boothName: booth.name,
          color: color || null,
          sizeMetres: sizeMetres || null,
        });
      }

      return ctx.reply({
        ...boothView({
          booth: updated,
          notice: 'Saved. Players read the new text in chat, and the glow now has the colour and size you set. Use `{name}` for the booth name.',
        }),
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
