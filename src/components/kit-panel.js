import { TextInputStyle } from 'discord.js';
import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import { customId, modal } from '../ui/components.js';
import { parseIntStrict } from '../utils/parse.js';
import { ValidationError } from '../core/errors.js';
import { assertOwnerAdmin } from '../core/permissions.js';
import { runtime } from '../core/runtime.js';
import { renameKitClaim } from '../db/repositories/kit-claims.js';
import { renameBoothKit } from '../services/zones/box-booths.js';
import { zoneReplyText } from '../services/zones/zone-queue.js';
import {
  bindMatches,
  DEFAULT_KIT_COMMAND,
  kitEditFailed,
  parseKitList,
  renameKitInList,
  renameKitReferences,
  renameServerClaim,
  syncKitsFromServer,
} from '../services/kit-service.js';

const findIndex = (kits, name) =>
  kits.findIndex((kit) => String(kit.name).toLowerCase() === String(name ?? '').toLowerCase());

/** /kit-panel admin buttons. Buttons reference a kit by name, never by id. */
export default {
  id: 'kit',
  access: 'admin',
  async execute(ctx) {
    assertOwnerAdmin(ctx, 'Only the server owner and admins can use Kit Card Studio.');
    const [action] = ctx.args;
    const kits = getGuildSettings(ctx.guildId).misc.kits ?? [];
    // A button carries the kit name in its custom id. A select menu carries the
    // chosen value in `values`, so the id comes first: `bindpick` and `role`
    // send a trigger or a role id, not the kit name.
    const kitName = String(ctx.args?.[1] ?? ctx.values?.[0] ?? '').trim();

    const requireIndex = () => {
      const index = findIndex(kits, kitName);
      if (index === -1) throw new ValidationError('That kit is no longer registered. Pick it again from the list.');
      return index;
    };

    if (action === 'add') {
      return ctx.panel('kit-panel', { pick: 1 });
    }

    if (action === 'list') {
      return ctx.panel('kit-panel');
    }

    if (action === 'manage') {
      return ctx.panel('kit-panel', { kit: kitName });
    }

    if (action === 'pick') {
      const name = kitName;
      if (!name) throw new ValidationError('Pick a kit from the list.');
      if (findIndex(kits, name) !== -1) throw new ValidationError(`Kit **${name}** is already registered.`);
      const kit = { name, price: 0, rconCommand: DEFAULT_KIT_COMMAND, roleId: null };
      const { settings } = patchGuildSetting(ctx.guildId, 'misc.kits', [...kits, kit], { actorId: ctx.userId });
      ctx.guildConfig = settings;
      return ctx.panel('kit-panel', {
        kit: name,
        notice: `Kit **${name}** added. Set a price, or leave it free.`,
      });
    }

    if (action === 'sync') {
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
      const { added, updated, names, total } = await syncKitsFromServer({ guildId: ctx.guildId, connection, actorId: ctx.userId });
      const parts = [];
      if (added.length) parts.push(`Added ${added.length} kit(s): ${added.join(', ')}.`);
      if (updated.length) parts.push(`Updated contents for ${updated.length} kit(s): ${updated.join(', ')}.`);
      return ctx.panel('kit-panel', {
        notice: parts.length
          ? `${parts.join(' ')} Total: ${total}.`
          : `No changes. The server lists ${names.length} kit(s).`,
      });
    }

    if (action === 'price') {
      const index = requireIndex();
      const kit = kits[index];
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('kit', 'price', kit.name),
            title: `Price for ${kit.name}`.slice(0, 45),
            fields: [
              {
                id: 'price',
                label: 'Price in coins (0 = free)',
                value: String(Number(kit.price) || 0),
                required: true,
                maxLength: 9,
              },
            ],
          }),
        );
      }
      const price = parseIntStrict(ctx.option('price'), { min: 0, max: 10_000_000, label: 'price' });
      const next = kits.map((entry, position) => (position === index ? { ...entry, price } : entry));
      patchGuildSetting(ctx.guildId, 'misc.kits', next, { actorId: ctx.userId });
      return ctx.panel('kit-panel', {
        kit: kit.name,
        notice: `**${kit.name}** now costs ${price ? `${price.toLocaleString('en-US')} coins` : 'nothing'}.`,
      });
    }

    if (action === 'bindpick') {
      const index = requireIndex();
      const kit = kits[index];
      const value = String(ctx.values?.[0] ?? '');
      if (!value.startsWith('kit-trigger:')) throw new ValidationError('Pick a trigger from the menu.');
      const [, mode, ...rest] = value.split(':');
      const bind = mode === 'none' ? '' : rest.join(':').trim().slice(0, 48);
      const clash = kits.find((entry, position) => position !== index && bind && bindMatches(entry.bind, bind));
      if (clash) throw new ValidationError(`**${clash.name}** already uses \`${bind}\`.`);
      const next = kits.map((entry, position) => (position === index ? { ...entry, bind: bind || null } : entry));
      patchGuildSetting(ctx.guildId, 'misc.kits', next, { actorId: ctx.userId });
      return ctx.panel('kit-panel', {
        kit: kit.name,
        notice: bind ? `Players may use the quick chat \`${bind}\` to claim **${kit.name}**.` : 'Trigger removed.',
      });
    }

    if (action === 'bind') {
      const index = requireIndex();
      const kit = kits[index];
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('kit', 'bind', kit.name),
            title: `Bind for ${kit.name}`.slice(0, 45),
            fields: [
              {
                id: 'bind',
                label: 'Quick-chat phrase (blank removes it)',
                placeholder: 'I need Wood',
                value: kit.bind ?? '',
                required: false,
                maxLength: 48,
              },
            ],
          }),
        );
      }

      // A bind is a quick-chat phrase (`I need Wood - I Need`). Case and
      // spacing do not matter. Rust Console has no chat commands, so a typed
      // `!word` is refused.
      const bind = String(ctx.option('bind') ?? '')
        .replaceAll(/\s+/g, ' ')
        .trim()
        .slice(0, 48);
      if (bind.startsWith('!')) {
        throw new ValidationError('Rust Console has no chat commands. Use a quick chat instead, for example `I need Wood`.');
      }
      if (bind && bind.length < 4) {
        throw new ValidationError('A quick-chat bind needs at least 4 characters. Example: `I need Wood`.');
      }
      const clash = kits.find((entry, position) => position !== index && bindMatches(entry.bind, bind));
      if (bind && clash) throw new ValidationError(`**${clash.name}** already uses \`${bind}\`.`);

      const next = kits.map((entry, position) => (position === index ? { ...entry, bind: bind || null } : entry));
      patchGuildSetting(ctx.guildId, 'misc.kits', next, { actorId: ctx.userId });
      return ctx.panel('kit-panel', {
        kit: kit.name,
        notice: bind ? `Players may use the quick chat \`${bind}\` to claim **${kit.name}**.` : 'Bind removed.',
      });
    }

    if (action === 'limits') {
      const index = requireIndex();
      const kit = kits[index];
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('kit', 'limits', kit.name),
            title: 'Cooldown & messages',
            fields: [
              {
                id: 'cooldown',
                label: 'Player cooldown in minutes (0 = none)',
                value: String(Number(kit.cooldownMinutes) || 0),
                required: true,
                maxLength: 5,
              },
              {
                id: 'servercooldown',
                label: 'Server cooldown in minutes (0 = none)',
                value: String(Number(kit.serverCooldownMinutes) || 0),
                required: true,
                maxLength: 5,
              },
              {
                id: 'claim',
                label: 'Claim message (blank = purple default)',
                placeholder: 'Kit {kit} is yours. Have fun!',
                value: kit.claimMessage ?? '',
                required: false,
                maxLength: 200,
                style: TextInputStyle.Paragraph,
              },
              {
                id: 'cooldownmsg',
                label: 'Cooldown message (blank = green, time red)',
                placeholder: 'Kit {kit} is on cooldown. Try again in {time}.',
                value: kit.cooldownMessage ?? '',
                required: false,
                maxLength: 200,
                style: TextInputStyle.Paragraph,
              },
            ],
          }),
        );
      }

      const cooldownMinutes = parseIntStrict(ctx.option('cooldown') ?? '0', { min: 0, max: 10_080, label: 'cooldown' });
      const serverCooldownMinutes = parseIntStrict(ctx.option('servercooldown') ?? '0', { min: 0, max: 10_080, label: 'server cooldown' });
      const claimMessage = String(ctx.option('claim') ?? '').trim().slice(0, 200) || null;
      const cooldownMessage = String(ctx.option('cooldownmsg') ?? '').trim().slice(0, 200) || null;
      const next = kits.map((entry, position) =>
        position === index ? { ...entry, cooldownMinutes, serverCooldownMinutes, claimMessage, cooldownMessage } : entry,
      );
      patchGuildSetting(ctx.guildId, 'misc.kits', next, { actorId: ctx.userId });
      return ctx.panel('kit-panel', {
        kit: kit.name,
        notice: [
          cooldownMinutes ? `Player cooldown **${cooldownMinutes} min**.` : 'Player cooldown off.',
          serverCooldownMinutes ? `Server cooldown **${serverCooldownMinutes} min**.` : 'Server cooldown off.',
          'Use {kit}, {time}, {user} and {price} in the messages.',
        ].join(' '),
      });
    }

    if (action === 'role') {
      const index = requireIndex();
      const roleId = String(ctx.values?.[0] ?? '').trim() || null;
      const next = kits.map((entry, position) => (position === index ? { ...entry, roleId } : entry));
      patchGuildSetting(ctx.guildId, 'misc.kits', next, { actorId: ctx.userId });
      return ctx.panel('kit-panel', {
        kit: kits[index].name,
        notice: roleId ? `Only members with <@&${roleId}> may claim **${kits[index].name}**.` : `**${kits[index].name}** is open to everyone.`,
      });
    }

    if (action === 'roleclear') {
      const index = requireIndex();
      const next = kits.map((entry, position) => (position === index ? { ...entry, roleId: null } : entry));
      patchGuildSetting(ctx.guildId, 'misc.kits', next, { actorId: ctx.userId });
      return ctx.panel('kit-panel', { kit: kits[index].name, notice: 'Role cleared. Everyone may claim this kit.' });
    }

    if (action === 'rename') {
      const index = requireIndex();
      const kit = kits[index];
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('kit', 'rename', kit.name),
            title: `Rename ${kit.name}`.slice(0, 45),
            fields: [
              {
                id: 'name',
                label: 'New kit name (changes the game kit too)',
                value: kit.name,
                required: true,
                maxLength: 40,
              },
            ],
          }),
        );
      }

      const result = renameKitInList(kits, kit.name, ctx.option('name'));
      if (!result.changed) {
        return ctx.panel('kit-panel', { kit: kit.name, notice: 'The name did not change.' });
      }
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now. The name must change in the game too.');

      // The game keeps the kit contents. Only the name changes, on both sides.
      const reply = await connection.request(`kit edit "${kit.name}" changename "${result.name}"`, 8000).catch((error) => {
        throw new ValidationError(`The server did not rename the kit: ${error.message}`);
      });
      const text = zoneReplyText(reply);
      // "already exist" and "does not exist" both mean the game did not change.
      if (kitEditFailed(text)) {
        throw new ValidationError(`The server did not rename the kit: ${text.slice(0, 200)}`);
      }

      // An empty reply proves nothing, so read the kit list back.
      const listed = parseKitList(await connection.request('kit list', 8000).catch(() => null));
      if (!listed.some((name) => name.toLowerCase() === result.name.toLowerCase())) {
        throw new ValidationError(
          `The game does not list **${result.name}** after the change, so AstroBot kept the old name.${text ? ` Console: ${text.slice(0, 200)}` : ''}`,
        );
      }

      try {
        patchGuildSetting(ctx.guildId, 'misc.kits', result.kits, { actorId: ctx.userId });
        renameKitClaim({ guildId: ctx.guildId, from: kit.name, to: result.name });
        renameServerClaim(ctx.guildId, kit.name, result.name);
        const references = renameKitReferences({ guildId: ctx.guildId, from: kit.name, to: result.name });
        const booths = await renameBoothKit({ guildId: ctx.guildId, from: kit.name, to: result.name });
        return ctx.panel('kit-panel', {
          kit: result.name,
          notice: `Kit **${kit.name}** is now **${result.name}** in the game and here.${
            booths ? ` ${booths} booth(s) now give the new name.` : ''
          } Claim times and cooldowns are kept.${
            references ? ' Shop products and login rewards now use the new name.' : ''
          }`,
        });
      } catch (error) {
        // Put the game name and every local copy back, so both sides match.
        const attempts = [
          () => connection.request(`kit edit "${result.name}" changename "${kit.name}"`, 8000),
          () => patchGuildSetting(ctx.guildId, 'misc.kits', kits, { actorId: ctx.userId }),
          () => renameKitReferences({ guildId: ctx.guildId, from: result.name, to: kit.name }),
          () => renameKitClaim({ guildId: ctx.guildId, from: result.name, to: kit.name }),
          () => renameServerClaim(ctx.guildId, result.name, kit.name),
          () => renameBoothKit({ guildId: ctx.guildId, from: result.name, to: kit.name }),
        ];
        let restored = true;
        for (const attempt of attempts) {
          try {
            await attempt();
          } catch {
            restored = false;
          }
        }
        throw new ValidationError(
          restored
            ? `The name change failed and was rolled back: ${error.message}`
            : `The name change failed. Put the old name back by hand: ${error.message}`,
        );
      }
    }

    if (action === 'remove') {
      requireIndex();
      return ctx.panel('kit-panel', { kit: kitName, confirm: 1 });
    }

    if (action === 'confirmremove') {
      const index = requireIndex();
      const removed = kits[index];
      patchGuildSetting(
        ctx.guildId,
        'misc.kits',
        kits.filter((_, position) => position !== index),
        { actorId: ctx.userId },
      );
      return ctx.panel('kit-panel', { notice: `Kit **${removed.name}** removed. The kit stays in the game.` });
    }

    return ctx.panel('kit-panel');
  },
};
