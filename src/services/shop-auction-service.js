import { getDb } from '../db/index.js';
import { uniqueId } from '../utils/random.js';
import { credit, debit } from './economy-service.js';
import { addItem } from '../db/repositories/inventory.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { getLink } from '../db/repositories/links.js';
import { runtime } from '../core/runtime.js';
import { deliverItemProduct } from './shop-delivery.js';
import { provideKit } from './kit-service.js';
import { adjustStock, isSoldOut } from './shop-stock.js';
import { recordPurchase } from '../db/repositories/shop.js';
import { createLogger } from '../core/logger.js';
import { ValidationError } from '../core/errors.js';
import { notifyOutbid, notifyRecovered, notifyRefund, notifyWon } from './shop-auction-notify.js';

const log = createLogger('shop');

/** A settling row older than this was cut off by a restart or a crash. */
export const STALE_SETTLING_MS = 10 * 60_000;

const settlingRow = (guildId, productId) =>
  getDb()
    .prepare("SELECT * FROM shop_auctions WHERE guild_id = ? AND product_id = ? AND status = 'settling' LIMIT 1")
    .get(guildId, productId) ?? null;

const openRow = (guildId, productId) =>
  getDb()
    .prepare("SELECT * FROM shop_auctions WHERE guild_id = ? AND product_id = ? AND status = 'open' ORDER BY created_at DESC LIMIT 1")
    .get(guildId, productId) ?? null;

export function getOpenAuction(guildId, productId) {
  return openRow(guildId, productId);
}

/** Closed auctions, newest first, for the staff panel. */
export function listAuctionHistory(guildId, limit = 8) {
  return getDb()
    .prepare("SELECT * FROM shop_auctions WHERE guild_id = ? AND status != 'open' ORDER BY created_at DESC LIMIT ?")
    .all(guildId, limit);
}

/**
 * Staff cancel: refund the held bid and close an open auction. A row that is
 * already settling is refused, because a delivery may be in flight.
 */
export function cancelAuction({ guildId, id }) {
  const auction = getAuction(guildId, id);
  if (!auction) throw new ValidationError('That auction no longer exists.');
  if (auction.status !== 'open') throw new ValidationError('That auction is not open any more.');

  const claimed = getDb()
    .prepare("UPDATE shop_auctions SET status = 'cancelled' WHERE id = ? AND status = 'open'")
    .run(id).changes;
  if (claimed !== 1) throw new ValidationError('That auction changed while you pressed cancel.');

  if (auction.high_bidder && auction.high_bid > 0) {
    credit({ guildId, userId: auction.high_bidder, amount: auction.high_bid, kind: 'shop_bid_refund', respectCap: false });
  }
  log.info(`Auction ${id} cancelled by staff; ${auction.high_bid} refunded.`);
  return auction;
}

/** Live auctions in a guild, oldest close first. */
export function listOpenAuctions(guildId) {
  return getDb()
    .prepare("SELECT * FROM shop_auctions WHERE guild_id = ? AND status = 'open' ORDER BY closes_at")
    .all(guildId);
}

export function getAuction(guildId, id) {
  return getDb().prepare('SELECT * FROM shop_auctions WHERE guild_id = ? AND id = ?').get(guildId, id) ?? null;
}

/** The next bid must beat the high bid by at least this much. */
export function minimumBid(auction) {
  if (!auction || auction.high_bid <= 0) return Math.max(1, Number(auction?.min_bid) || 1);
  return Math.max(Number(auction.min_bid) || 1, auction.high_bid + Math.max(1, Math.ceil(auction.high_bid * 0.05)));
}

/** The product's own minimum bid when no auction is open yet. */
export function productMinimumBid(product) {
  return Math.max(1, Math.trunc(Number(product?.minBid) || Number(product?.price) || 1));
}

function closeAuction(id, status) {
  getDb().prepare('UPDATE shop_auctions SET status = ? WHERE id = ?').run(status, id);
}

/**
 * Places a bid on a shop product. The first bid opens the auction and starts
 * its clock. Coins are held at once; an outbid player is refunded.
 */
export function bidOnProduct({ guildId, userId, product, amount, settings = null }) {
  const value = Math.max(0, Math.trunc(Number(amount) || 0));
  if (value <= 0) throw new ValidationError('Enter a bid amount.');
  if (product?.mode !== 'auction') throw new ValidationError('That product is not an auction.');
  if (isSoldOut(product)) throw new ValidationError('That product is sold out.');

  const config = settings ?? getGuildSettings(guildId);
  const hours = Math.max(1, Number(config.shop?.auctionHours) || 24);
  let auction = openRow(guildId, product.id);

  // One live auction per product. A row that is settling is still live until
  // its delivery ends, so a new bid must not start a second one.
  if (!auction && settlingRow(guildId, product.id)) {
    throw new ValidationError('That auction is closing. Wait a moment and check again.');
  }

  if (auction && auction.closes_at <= Date.now()) {
    throw new ValidationError('That auction has ended.');
  }

  if (!auction) {
    const id = uniqueId('auction');
    const now = Date.now();
    getDb()
      .prepare(
        `INSERT INTO shop_auctions (id, guild_id, product_id, min_bid, high_bid, high_bidder, closes_at, status, created_at)
         VALUES (?, ?, ?, ?, 0, NULL, ?, 'open', ?)`,
      )
      .run(id, guildId, String(product.id), productMinimumBid(product), now + hours * 3_600_000, now);
    auction = getAuction(guildId, id);
  }

  const minimum = minimumBid(auction);
  if (value < minimum) throw new ValidationError(`The next bid must be at least ${minimum}.`);

  // Raising your own bid only costs the difference; otherwise the whole bid
  // would be held twice.
  const held = auction.high_bidder && String(auction.high_bidder) === String(userId) ? value - auction.high_bid : value;
  debit({ guildId, userId, amount: Math.max(1, held), kind: 'shop_bid' });

  const result = getDb()
    .prepare(
      `UPDATE shop_auctions
          SET high_bid = ?, high_bidder = ?
        WHERE id = ? AND status = 'open' AND high_bid < ?`,
    )
    .run(value, userId, auction.id, value);

  if (result.changes === 0) {
    // Lost a race to another bid: give the coins back.
    credit({ guildId, userId, amount: value, kind: 'shop_bid_refund', respectCap: false });
    throw new ValidationError('Another bid landed first. Try again.');
  }

  // Refund the player who was outbid (the raiser was charged only the difference).
  const outbid =
    auction.high_bidder && auction.high_bid > 0 && String(auction.high_bidder) !== String(userId)
      ? { userId: auction.high_bidder, amount: auction.high_bid }
      : null;
  if (outbid) {
    credit({ guildId, userId: outbid.userId, amount: outbid.amount, kind: 'shop_bid_refund', respectCap: false });
  }

  // The caller sends the outbid DM (this service has no Discord client).
  return { ...getAuction(guildId, auction.id), outbid };
}

/** Sends the outbid notice for the result of `bidOnProduct`. */
export async function notifyOutbidResult({ client, guildId, result, productName, currency = 'coins' }) {
  if (!result?.outbid) return false;
  return notifyOutbid({
    client,
    guildId,
    userId: result.outbid.userId,
    productName,
    amount: result.outbid.amount,
    currency,
  });
}

/**
 * Closes auctions left in `settling` by a restart or crash.
 *
 * The delivery log is written before the console command, so it tells us
 * whether a give was attempted:
 *  - a matching row exists: the item may be in the game. Mark the auction `won`
 *    and leave a log line for staff to check. No refund, so a delivered item
 *    is not paid for twice.
 *  - no row: nothing was sent. Refund the winner and mark the auction `failed`.
 */
export async function recoverStaleSettlingAuctions({ client = null, now = Date.now(), staleMs = STALE_SETTLING_MS } = {}) {
  const stale = getDb()
    .prepare("SELECT * FROM shop_auctions WHERE status = 'settling' AND COALESCE(settling_at, created_at) <= ?")
    .all(now - staleMs);

  let recovered = 0;
  for (const auction of stale) {
    const settings = getGuildSettings(auction.guild_id);
    const product = (settings.shop.products ?? []).find((entry) => String(entry.id) === String(auction.product_id));

    // Item gives log the shortname; kit gives log the kit name. Check both so
    // a kit auction that was cut off is not refunded after the kit was sent.
    const deliveryPatterns = [product?.shortname, product?.kit].filter(Boolean).map((value) => `%${value}%`);
    const delivered =
      deliveryPatterns.length > 0
        ? getDb()
            .prepare(
              `SELECT id FROM delivery_log
                WHERE guild_id = ? AND user_id = ? AND created_at >= ? AND (${deliveryPatterns.map(() => 'command LIKE ?').join(' OR ')})
                LIMIT 1`,
            )
            .get(
              auction.guild_id,
              auction.high_bidder,
              auction.settling_at ?? auction.created_at,
              ...deliveryPatterns,
            ) ?? null
        : null;

    if (delivered) {
      closeAuction(auction.id, 'won');
      log.warn(
        `Auction ${auction.id} was cut off while settling; delivery ${delivered.id} exists, so it is marked won. Check the winner in game.`,
      );
      await notifyRecovered({
        client,
        guildId: auction.guild_id,
        userId: auction.high_bidder,
        productName: product?.name ?? auction.product_id,
        amount: auction.high_bid,
        currency: settings.economy?.currency ?? 'coins',
      });
    } else {
      if (auction.high_bidder && auction.high_bid > 0) {
        credit({ guildId: auction.guild_id, userId: auction.high_bidder, amount: auction.high_bid, kind: 'shop_bid_refund', respectCap: false });
      }
      closeAuction(auction.id, 'failed');
      log.warn(`Auction ${auction.id} was cut off before delivery; the bid was refunded.`);
      if (auction.high_bidder && auction.high_bid > 0) {
        await notifyRefund({
          client,
          guildId: auction.guild_id,
          userId: auction.high_bidder,
          productName: product?.name ?? auction.product_id,
          amount: auction.high_bid,
          reason: 'the bot restarted before delivery',
          currency: settings.economy?.currency ?? 'coins',
        });
      }
    }
    recovered += 1;
  }
  return recovered;
}

/**
 * Closes due auctions. A winner gets the product delivered the same way a
 * purchase is delivered; if that fails, the held coins go back.
 */
export async function settleShopAuctions({ client = null, now = Date.now() } = {}) {
  const due = getDb()
    .prepare("SELECT * FROM shop_auctions WHERE status = 'open' AND closes_at <= ? ORDER BY closes_at LIMIT 50")
    .all(now);

  const result = { won: 0, failed: 0, unsold: 0, recovered: 0 };

  // A restart can leave a row in `settling` with the winner's coins held. Close
  // those first; recovery is safe to repeat because it only reads each row once.
  result.recovered = await recoverStaleSettlingAuctions({ client, now });

  for (const auction of due) {
    // Claim the row before any work. A second settlement run then finds the
    // row in `settling`, not `open`, so the item cannot be delivered twice.
    const claimed = getDb()
      .prepare("UPDATE shop_auctions SET status = 'settling', settling_at = ? WHERE id = ? AND status = 'open'")
      .run(Date.now(), auction.id).changes;
    if (claimed !== 1) continue;

    const settings = getGuildSettings(auction.guild_id);
    const product = (settings.shop.products ?? []).find((entry) => String(entry.id) === String(auction.product_id));

    if (!auction.high_bidder || auction.high_bid <= 0) {
      closeAuction(auction.id, 'unsold');
      result.unsold += 1;
      continue;
    }

    const currency = settings.economy?.currency ?? 'coins';

    if (!product || isSoldOut(product)) {
      credit({ guildId: auction.guild_id, userId: auction.high_bidder, amount: auction.high_bid, kind: 'shop_bid_refund', respectCap: false });
      closeAuction(auction.id, product ? 'failed' : 'cancelled');
      result.failed += 1;
      await notifyRefund({
        client,
        guildId: auction.guild_id,
        userId: auction.high_bidder,
        productName: product?.name ?? auction.product_id,
        amount: auction.high_bid,
        reason: product ? 'the product sold out' : 'the product was removed',
        currency,
      });
      continue;
    }

    try {
      if (product.shortname) {
        await deliverItemProduct({ guildId: auction.guild_id, userId: auction.high_bidder, product });
      }
    } catch (error) {
      // No item left the server, so the coins go back.
      credit({ guildId: auction.guild_id, userId: auction.high_bidder, amount: auction.high_bid, kind: 'shop_bid_refund', respectCap: false });
      closeAuction(auction.id, 'failed');
      result.failed += 1;
      log.warn(`Auction failed for ${product.name}; bid refunded`, error);
      await notifyRefund({
        client,
        guildId: auction.guild_id,
        userId: auction.high_bidder,
        productName: product.name,
        amount: auction.high_bid,
        reason: 'the item could not be delivered',
        currency,
      });
      continue;
    }

    // A registered kit goes out through the kit service, like a buy-now kit
    // purchase. A refusal means nothing reached the game, so the bid goes back.
    let auctionKit = null;
    let kitNote = null;
    if (product.kit) {
      const kit = (settings.misc.kits ?? []).find(
        (entry) => String(entry.name).toLowerCase() === String(product.kit).toLowerCase(),
      );
      if (kit) {
        try {
          const kitResult = await provideKit({
            guildId: auction.guild_id,
            userId: auction.high_bidder,
            kit: { ...kit, price: 0 },
            gamertag: getLink(auction.guild_id, auction.high_bidder)?.gamertag ?? null,
            connection: runtime.rconManager?.connectionFor?.(auction.guild_id) ?? null,
            actorId: auction.high_bidder,
            guild: client?.guilds?.cache?.get?.(auction.guild_id) ?? null,
            client,
            source: 'Shop auction win',
          });
          if (kitResult.refused) {
            credit({ guildId: auction.guild_id, userId: auction.high_bidder, amount: auction.high_bid, kind: 'shop_bid_refund', respectCap: false });
            closeAuction(auction.id, 'failed');
            result.failed += 1;
            log.warn(`Auction kit refused for ${product.name}; bid refunded`);
            await notifyRefund({
              client,
              guildId: auction.guild_id,
              userId: auction.high_bidder,
              productName: product.name,
              amount: auction.high_bid,
              reason: 'the server refused the kit delivery',
              currency,
            });
            continue;
          }
          auctionKit = kit;
          kitNote = kitResult.delivered
            ? `The kit **${kit.name}** was sent to your gamertag.`
            : `The kit **${kit.name}** is queued and will arrive when the server is online.`;
        } catch (error) {
          credit({ guildId: auction.guild_id, userId: auction.high_bidder, amount: auction.high_bid, kind: 'shop_bid_refund', respectCap: false });
          closeAuction(auction.id, 'failed');
          result.failed += 1;
          log.warn(`Auction kit failed for ${product.name}; bid refunded`, error);
          await notifyRefund({
            client,
            guildId: auction.guild_id,
            userId: auction.high_bidder,
            productName: product.name,
            amount: auction.high_bid,
            reason: 'the kit could not be delivered',
            currency,
          });
          continue;
        }
      }
    }

    // The item is out of the server now. Stock and the purchase row are
    // bookkeeping: a failure here must not refund a delivered auction.
    closeAuction(auction.id, 'won');
    result.won += 1;

    // Non-item products pay the same way a buy-now purchase does.
    try {
      if (product.coins) {
        credit({ guildId: auction.guild_id, userId: auction.high_bidder, amount: Number(product.coins), kind: 'shop_coins', respectCap: false });
      }
      if (product.kit && !auctionKit) {
        addItem({ guildId: auction.guild_id, userId: auction.high_bidder, itemKey: `kit:${product.kit}`, quantity: 1, metadata: { auctionId: auction.id } });
      }
      if (product.roleId && client?.guilds?.cache) {
        const guild = client.guilds.cache.get(auction.guild_id);
        const member = await guild?.members?.fetch(auction.high_bidder).catch(() => null);
        if (member) await member.roles.add(product.roleId, `Auction win: ${product.name}`).catch(() => null);
      }
    } catch (error) {
      log.warn(`Auction payout failed for ${product.name}`, error);
    }

    try {
      adjustStock(auction.guild_id, product.id, -1);
      recordPurchase({
        guildId: auction.guild_id,
        userId: auction.high_bidder,
        productId: product.id,
        quantity: product.quantity ?? 1,
        price: auction.high_bid,
      });
    } catch (error) {
      log.warn(`Auction won but stock/purchase bookkeeping failed for ${product.name}`, error);
    }
    log.info(`Auction won: ${product.name} for ${auction.high_bid} by ${auction.high_bidder}.`);
    await notifyWon({
      client,
      guildId: auction.guild_id,
      userId: auction.high_bidder,
      productName: product.name,
      amount: auction.high_bid,
      currency,
      note:
        [product.shortname ? 'The item was sent to your linked gamertag.' : null, kitNote].filter(Boolean).join(' ') || null,
    });
  }

  return result;
}
