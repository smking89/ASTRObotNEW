import { getLink } from '../db/repositories/links.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { runtime } from '../core/runtime.js';
import { ValidationError } from '../core/errors.js';
import { createLogger } from '../core/logger.js';
import { buildItemCommand } from './rust-items.js';
import { sendLogged } from './delivery-log.js';
import { combatLockFor } from './combat-service.js';
import { interceptAstroBotAdminScope } from './admin-scope.js';

const log = createLogger('shop:delivery');

/**
 * In-game item products are delivered through RCON to the player's linked
 * gamertag. Both preconditions (a link and a live server) are checked before a
 * purchase is charged, so buyers never pay for an item that cannot arrive.
 */
export function itemProductTarget(guildId, userId) {
  const link = getLink(guildId, userId);
  if (!link?.gamertag) {
    throw new ValidationError('Link your gamertag with `/link` before buying in-game items.');
  }

  const connection = runtime.rconManager?.connectionFor(guildId);
  if (!connection) {
    throw new ValidationError('The Rust server is not connected right now, so item delivery is paused.');
  }

  return { link, connection };
}

export async function deliverItemProduct({ guildId, userId, product, actor = null }) {
  const settings = getGuildSettings(guildId);
  const lock = combatLockFor({ guildId, userId, feature: 'kits', settings });
  if (lock) throw new ValidationError(lock.message);
  const { link, connection } = itemProductTarget(guildId, userId);
  const quantity = Math.max(1, Math.trunc(Number(product.quantity) || 1));

  // Admin Scope blocks non-owner staff item deliveries before any RCON payload.
  const scope = await interceptAstroBotAdminScope({
    guildId,
    actorId: actor?.id ?? null,
    actorMember: actor?.member ?? null,
    actorGrants: actor?.grants ?? null,
    actorIsOwner: actor?.isOwner ?? null,
    actorIsStaff: actor?.isStaff ?? null,
    guild: actor?.guild ?? null,
    client: actor?.client ?? runtime.client ?? null,
    kind: 'item',
    shortname: product.shortname,
    quantity,
    recipientId: userId,
    recipientGamertag: link.gamertag,
    connection,
    source: 'AstroBot Command',
  });
  if (scope.blocked) {
    throw new ValidationError(
      `Admin Scope blocked **${product.name ?? product.shortname}**: unauthorized restricted item. Case ${scope.caseId}.`,
    );
  }

  const command = buildItemCommand({
    gamertag: link.gamertag,
    shortname: product.shortname,
    name: product.name,
    quantity,
    template: settings.shop.itemCommand,
  });

  const result = await sendLogged(
    {
      guildId,
      userId,
      kind: 'item',
      target: link.gamertag,
      command,
      label: `item ${product.shortname}`,
    },
    connection,
  );

  if (result.status === 'failed') {
    throw new ValidationError(`The server refused that delivery: ${String(result.reply).slice(0, 150)}`);
  }
  if (result.status === 'confirmed') {
    log.info(`Delivered ${quantity}x ${product.shortname} to ${link.gamertag} in guild ${guildId}.`);
  } else {
    log.warn(`Delivery of ${quantity}x ${product.shortname} to ${link.gamertag} is unconfirmed (no console reply).`);
  }

  return { command, gamertag: link.gamertag, quantity, confirmation: result.status };
}
