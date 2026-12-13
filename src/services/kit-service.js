import { runtime } from '../core/runtime.js';
import { transaction } from '../db/index.js';
import { claimRewardDeliveryKey, hasRewardDeliveryKey, releaseRewardDeliveryKey } from '../db/repositories/reward-delivery.js';
import { addItem, consumeItem } from '../db/repositories/inventory.js';
import { balances, credit, debit } from './economy-service.js';
import { createLogger } from '../core/logger.js';
import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import { sendLogged } from './delivery-log.js';
import { partnerKitExpired, partnerKitRemainingMinutes } from './partner-board.js';

const log = createLogger('kits');

/**
 * Delivers a registered kit: charges the price, records inventory and fires the
 * RCON command (queued as inventory when the server is offline).
 */
export async function provideKit({ guildId, userId, kit, gamertag = null, connection = null, dedupeKey = null }) {
  // A retry after a crash finds the key and stops before any new work.
  if (dedupeKey && hasRewardDeliveryKey(dedupeKey)) {
    return { delivered: false, queued: false, duplicate: true };
  }
  if (partnerKitExpired(kit)) throw new Error('The partnership for this kit has ended.');
  const remaining = partnerKitRemainingMinutes(guildId, userId, kit);
  if (remaining > 0) {
    throw new Error(`Play ${remaining} more minute(s) on the partner server to unlock this kit.`);
  }

  const price = Math.max(0, Number(kit.price) || 0);

  if (dedupeKey) {
    // The key and the item commit together, so a crash cannot leave a paid key
    // without the kit, or a second kit behind the same key.
    transaction(() => {
      if (!claimRewardDeliveryKey(dedupeKey)) throw new Error('This reward was already paid.');
      if (price > 0) {
        const account = balances(guildId, userId);
        if (account.wallet < price) throw new Error('Insufficient funds for that kit.');
        debit({ guildId, userId, amount: price, kind: 'kit_purchase' });
      }
      addItem({ guildId, userId, itemKey: `kit:${kit.name}`, quantity: 1, metadata: { price } });
    });
  } else {
    if (price > 0) {
      const account = balances(guildId, userId);
      if (account.wallet < price) throw new Error('Insufficient funds for that kit.');
      debit({ guildId, userId, amount: price, kind: 'kit_purchase' });
    }

    addItem({ guildId, userId, itemKey: `kit:${kit.name}`, quantity: 1, metadata: { price } });
  }

  // Console Edition gifts kits by in-game name, so a player without a link is
  // queued instead of being sent an id the server cannot resolve.
  const target = connection ?? runtime.rconManager?.connectionFor(guildId);
  if (!target || !gamertag) return { delivered: false, queued: true };

  const command = buildKitCommand({ kitName: kit.name, gamertag, template: kit.rconCommand });

  try {
    const result = await sendLogged(
      { guildId, userId, kind: 'kit', target: gamertag, command, label: `kit ${kit.name}` },
      target,
    );
    if (result.status === 'failed') {
      log.warn(`Kit delivery refused for ${userId}: ${result.reply}`);
      // The console rejected the gift, so return the coins and drop the copy.
      if (price > 0) credit({ guildId, userId, amount: price, kind: 'kit_refund', respectCap: false });
      consumeItem({ guildId, userId, itemKey: `kit:${kit.name}`, quantity: 1 });
      // Nothing was delivered, so free the key and let a retry try again.
      if (dedupeKey) releaseRewardDeliveryKey(dedupeKey);
      return { delivered: false, queued: false, refused: true, refunded: price };
    }
    return { delivered: true, queued: false, confirmed: result.status === 'confirmed' };
  } catch (error) {
    log.warn(`Kit delivery failed for ${userId}`, error);
    return { delivered: false, queued: true };
  }
}

/**
 * Console Edition gifts a single kit with `kit givetoplayer "<kit>" "<player>"`
 * (kit name first). {user}, {steamid}, {kit} and {name} are supported so owners
 * can point a kit at a custom command.
 */
export function buildKitCommand({ kitName, gamertag = null, template = null }) {
  const target = String(gamertag ?? '').replaceAll('"', '').trim();
  const name = String(kitName ?? '').replaceAll('"', '').trim();
  const source = String(template ?? '').trim() || 'kit givetoplayer "{kit}" "{user}"';

  return source
    .replaceAll('{user}', target)
    .replaceAll('{steamid}', target)
    .replaceAll('{kit}', name)
    .replaceAll('{name}', name)
    .trim();
}

export function kitsFor(guildId) {
  return getGuildSettings(guildId).misc.kits ?? [];
}

/** Reads the names from a `kit list` reply, dropping the plugin header. */
export function parseKitList(reply) {
  return String(reply ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^\[/.test(line) && !/^kit list$/i.test(line))
    .filter((line) => !/^(error|unknown|cannot|invalid|usage)\b/i.test(line))
    .filter((line) => line.length <= 40)
    .filter((line, index, all) => all.findIndex((name) => name.toLowerCase() === line.toLowerCase()) === index);
}

/**
 * Adds every kit the server reports to `misc.kits`, so the booth dropdown and
 * /kit-panel match the game. Existing kits keep their price and command.
 */
export async function syncKitsFromServer({ guildId, connection, actorId = null }) {
  if (!connection?.connected) throw new Error('The Rust server is not connected right now.');
  const reply = await connection.request('kit list', 8000);
  const names = parseKitList(reply);
  const existing = kitsFor(guildId);
  const known = new Set(existing.map((kit) => String(kit.name).toLowerCase()));
  const added = names
    .filter((name) => !known.has(name.toLowerCase()))
    .map((name) => ({ name, price: 0, rconCommand: 'kit givetoplayer "{kit}" "{user}"', roleId: null }));

  if (added.length > 0) {
    patchGuildSetting(guildId, 'misc.kits', [...existing, ...added], { actorId });
  }
  return { added: added.map((kit) => kit.name), names, total: existing.length + added.length };
}
