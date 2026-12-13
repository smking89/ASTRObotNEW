import { getDb, transaction } from '../db/index.js';
import { uniqueId } from '../utils/random.js';
import { getGuildSettings, invalidateSettingsCache, patchGuildSetting } from '../db/repositories/guilds.js';
import { migrateLocalBalances } from './economy-service.js';

/**
 * Partner board.
 *
 * A server owner posts terms. Another server owner accepts them. The two guilds
 * then share the chosen kits. When both sides pick `shared`, their wallets join
 * one partner network; `own` keeps each economy separate.
 */

export const PARTNER_DURATIONS = Object.freeze([
  { id: '1w', label: '1 week' },
  { id: '1m', label: '1 month' },
  { id: '1y', label: '1 year' },
]);

export const CURRENCY_MODES = Object.freeze([
  { id: 'shared', label: 'Mint one shared currency' },
  { id: 'own', label: 'Keep each server currency' },
]);

const DEFAULT_KIT_COMMAND = 'kit givetoplayer "{kit}" "{user}"';
const DURATION_DAYS = Object.freeze({ '1w': 7, '1m': 30, '1y': 365 });

export function partnershipEndsAt(duration, from = Date.now()) {
  return from + (DURATION_DAYS[duration] ?? 30) * 86_400_000;
}

export function durationLabel(id) {
  return PARTNER_DURATIONS.find((entry) => entry.id === id)?.label ?? String(id);
}

export function currencyLabel(id) {
  return CURRENCY_MODES.find((entry) => entry.id === id)?.label ?? String(id);
}

export function normalizeDuration(value) {
  const raw = String(value ?? '').toLowerCase().replaceAll(/\s+/g, '');
  if (['1w', 'week', '1week'].includes(raw)) return '1w';
  if (['1m', 'month', '1month'].includes(raw)) return '1m';
  if (['1y', 'year', '1year', '12m'].includes(raw)) return '1y';
  return null;
}

export function normalizeCurrency(value) {
  const raw = String(value ?? '').toLowerCase().trim();
  if (raw.startsWith('shared') || raw.startsWith('mint')) return 'shared';
  if (raw.startsWith('own') || raw.startsWith('separate')) return 'own';
  return null;
}

export function parseKits(value) {
  return [...new Set(String(value ?? '').split(',').map((name) => name.trim()).filter(Boolean))].slice(0, 10);
}

export function latestPopulation(guildId) {
  const row = getDb()
    .prepare('SELECT players, queue FROM analytics_samples WHERE guild_id = ? ORDER BY at DESC LIMIT 1')
    .get(String(guildId));
  return { players: Number(row?.players) || 0, queue: Number(row?.queue) || 0 };
}

export function createPartnerOffer({
  guild,
  userId,
  duration,
  currency,
  requirements = '',
  kits = '',
  partnerKits = '',
  roleName = null,
  minMinutes = 60,
  now = Date.now(),
}) {
  const ownerId = guild?.ownerId;
  if (!ownerId || String(ownerId) !== String(userId)) throw new Error('Only the server owner can post a partner offer.');
  const period = normalizeDuration(duration);
  if (!period) throw new Error('Duration must be 1w, 1m or 1y.');
  const mode = normalizeCurrency(currency);
  if (!mode) throw new Error('Currency must be shared or own.');

  const stock = latestPopulation(guild.id);
  const id = uniqueId('offer');
  const sourceKits = parseKits(kits);
  const targetKits = parseKits(partnerKits || kits);
  const allKits = [...new Set([...sourceKits, ...targetKits])];
  getDb()
    .prepare(
      `INSERT INTO partner_offers
         (id, guild_id, owner_id, server_name, population, queue, requirements, duration, currency_mode,
          kits, kits_source, kits_target, role_name, min_minutes, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
    )
    .run(
      id,
      String(guild.id),
      String(userId),
      String(guild.name ?? 'Partner server').slice(0, 100),
      stock.players,
      stock.queue,
      String(requirements ?? '').slice(0, 1000),
      period,
      mode,
      JSON.stringify(allKits),
      JSON.stringify(sourceKits),
      JSON.stringify(targetKits),
      roleName ? String(roleName).slice(0, 100) : null,
      Math.max(0, Math.min(100_000, Math.trunc(Number(minMinutes) || 0))),
      now,
    );
  return getPartnerOffer(id);
}

export function getPartnerOffer(id) {
  return getDb().prepare('SELECT * FROM partner_offers WHERE id = ?').get(String(id)) ?? null;
}

export function listOpenOffers(limit = 10) {
  return getDb()
    .prepare("SELECT * FROM partner_offers WHERE status = 'open' ORDER BY created_at DESC LIMIT ?")
    .all(Math.min(25, Math.max(1, limit)));
}

export function listOffersForGuild(guildId, limit = 10) {
  return getDb()
    .prepare('SELECT * FROM partner_offers WHERE guild_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(String(guildId), Math.min(25, Math.max(1, limit)));
}

export function listPartnerAgreements(guildId, limit = 25) {
  return getDb()
    .prepare(
      `SELECT * FROM partner_offers
       WHERE status IN ('accepted', 'ended') AND (guild_id = ? OR partner_guild_id = ?)
       ORDER BY accepted_at DESC LIMIT ?`,
    )
    .all(String(guildId), String(guildId), Math.min(25, Math.max(1, limit)));
}

export function partnerGuildIdFor(offer, guildId) {
  return String(offer.guild_id) === String(guildId) ? offer.partner_guild_id : offer.guild_id;
}

function mergePartnerKits(guildId, names, otherGuildId, minutes, expiresAt, roleId, actorId) {
  if (names.length === 0) return 0;
  const settings = getGuildSettings(guildId);
  const kits = [...(settings.misc?.kits ?? [])];
  const known = new Set(kits.map((kit) => String(kit.name).toLowerCase()));
  let added = 0;

  for (const name of names) {
    if (known.has(name.toLowerCase())) {
      // A kit with this name already exists: attach the partner unlock rule to
      // it instead of creating a second copy that would skip the playtime gate.
      const index = kits.findIndex((kit) => String(kit.name).toLowerCase() === name.toLowerCase());
      if (index >= 0) {
        kits[index] = {
          ...kits[index],
          partnerGuildId: String(otherGuildId),
          partnerMinutes: Math.max(0, Math.trunc(minutes)),
          partnerExpiresAt: expiresAt,
          partnerRoleId: roleId ?? kits[index].partnerRoleId ?? null,
        };
        added += 1;
      }
      continue;
    }
    kits.push({
      name,
      price: 0,
      rconCommand: DEFAULT_KIT_COMMAND,
      roleId: null,
      partnerGuildId: String(otherGuildId),
      partnerMinutes: Math.max(0, Math.trunc(minutes)),
      partnerExpiresAt: expiresAt,
      partnerRoleId: roleId ?? null,
    });
    known.add(name.toLowerCase());
    added += 1;
  }

  if (added > 0) patchGuildSetting(guildId, 'misc.kits', kits, { actorId });
  return added;
}

export function setOfferMessage(id, channelId, messageId) {
  getDb()
    .prepare('UPDATE partner_offers SET board_channel_id = ?, board_message_id = ? WHERE id = ?')
    .run(String(channelId), String(messageId), String(id));
}

/** Every rule that can refuse an acceptance, with no writes. */
export function validatePartnerAcceptance({ id, guild, userId }) {
  const offer = getPartnerOffer(id);
  if (!offer) throw new Error('That offer no longer exists.');
  if (offer.status !== 'open') throw new Error('That offer has already been answered.');
  if (String(offer.guild_id) === String(guild.id)) throw new Error('You cannot accept your own offer.');
  if (!guild.ownerId || String(guild.ownerId) !== String(userId)) {
    throw new Error('Only the owner of the accepting server can accept this offer.');
  }

  let networkId = null;
  if (offer.currency_mode === 'shared') {
    const networks = [offer.guild_id, guild.id].map(
      (target) => getGuildSettings(target).economy?.partnerNetworkId ?? null,
    );
    if (networks[0] && networks[1] && networks[0] !== networks[1]) {
      throw new Error('One of these servers already shares a currency with another partner. Use separate currencies for this deal.');
    }
    networkId = networks[0] ?? networks[1] ?? `partner:${offer.id}`;
  }
  return { offer, networkId };
}

export function acceptPartnerOffer({ id, guild, userId, roleIds = {}, actorId = null, now = Date.now() }) {
  const { offer, networkId } = validatePartnerAcceptance({ id, guild, userId });
  const legacyKits = JSON.parse(offer.kits ?? '[]');
  const sourceKits = JSON.parse(offer.kits_source ?? '[]');
  const targetKits = JSON.parse(offer.kits_target ?? '[]');
  // Each server shares its own list, and that list unlocks on the other server.
  // Legacy offers that stored one list share it both ways.
  const ownerShares = sourceKits.length ? sourceKits : targetKits.length ? [] : legacyKits;
  const partnerShares = targetKits.length ? targetKits : sourceKits.length ? [] : legacyKits;
  const minutes = Number(offer.min_minutes) || 0;
  const expiresAt = partnershipEndsAt(offer.duration, now);
  const sourceRoleId = roleIds[offer.guild_id] ?? offer.role_id_source ?? null;
  const targetRoleId = roleIds[guild.id] ?? offer.role_id_target ?? null;

  // One transaction: kits, wallets, settings and the accepted status apply
  // together or not at all.
  try {
  transaction((db) => {
    // Claim the offer first. A second accept changes no row and rolls back.
    const changed = db
      .prepare(
        `UPDATE partner_offers SET status = 'accepted', partner_guild_id = ?, accepted_by = ?, accepted_at = ?,
           role_id_source = ?, role_id_target = ?
         WHERE id = ? AND status = 'open'`,
      )
      .run(String(guild.id), String(userId), now, sourceRoleId, targetRoleId, String(id)).changes;
    if (!changed) throw new Error('That offer has already been answered.');

    if (ownerShares.length > 0) {
      mergePartnerKits(offer.guild_id, ownerShares, guild.id, minutes, expiresAt, sourceRoleId, actorId);
    }
    if (partnerShares.length > 0) {
      mergePartnerKits(guild.id, partnerShares, offer.guild_id, minutes, expiresAt, targetRoleId, actorId);
    }

    if (networkId) {
      migrateLocalBalances(offer.guild_id, networkId);
      migrateLocalBalances(guild.id, networkId);
      for (const target of [offer.guild_id, guild.id]) {
        patchGuildSetting(target, 'economy.partnerNetworkId', networkId, { actorId });
        patchGuildSetting(target, 'economy.scope', 'partner', { actorId });
      }
    }

  });
  } catch (error) {
    // A rolled-back settings write must not stay in the in-process cache.
    invalidateSettingsCache(offer.guild_id);
    invalidateSettingsCache(guild.id);
    throw error;
  }

  return { offer: getPartnerOffer(id), networkId };
}

export function declinePartnerOffer({ id, guildId, userId }) {
  const offer = getPartnerOffer(id);
  if (!offer) throw new Error('That offer no longer exists.');
  if (String(offer.guild_id) !== String(guildId)) throw new Error('Only the posting server can close this offer.');
  if (String(offer.owner_id) !== String(userId)) throw new Error('Only the server owner can close this offer.');
  getDb().prepare("UPDATE partner_offers SET status = 'closed' WHERE id = ?").run(String(id));
  return getPartnerOffer(id);
}

/**
 * Minutes a player still must play on the partner server before this kit
 * unlocks. 0 means the kit has no partner requirement.
 */
/**
 * Grants role rewards for accepted deals. Runs on a timer: a role-only deal
 * has no kit claim to trigger it, so playtime is checked directly.
 */
let sweepRunning = false;

export async function grantPartnerRoles(client, nowOrOptions = Date.now()) {
  if (!client?.guilds?.cache) return 0;
  if (sweepRunning) return 0;
  const options = typeof nowOrOptions === 'object' && nowOrOptions ? nowOrOptions : { now: nowOrOptions };
  const now = Number(options.now) || Date.now();
  // One run does a bounded number of member lookups. The rest waits for the
  // next tick, so a large server cannot stall the event loop.
  let callsLeft = Math.max(1, Number(options.budget) || 200);
  const offers = getDb()
    .prepare("SELECT * FROM partner_offers WHERE status = 'accepted' AND role_name IS NOT NULL LIMIT 25")
    .all();

  sweepRunning = true;
  let granted = 0;
  try {
  for (const offer of offers) {
    if (partnershipEnded(offer, now)) {
      getDb().prepare("UPDATE partner_offers SET status = 'ended' WHERE id = ?").run(offer.id);
      continue;
    }

    // Playtime on one server earns that server's role reward on the other
    // server. Playing on your own server must not grant your own reward.
    const pairs = [
      [offer.guild_id, offer.partner_guild_id, offer.role_id_target],
      [offer.partner_guild_id, offer.guild_id, offer.role_id_source],
    ];
    const requiredSeconds = (Number(offer.min_minutes) || 0) * 60;
    const seen = new Set();

    for (const [playedGuild, rewardGuild, roleId] of pairs) {
      if (!roleId || !playedGuild || !rewardGuild) continue;
      const guild = client.guilds.cache.get(String(rewardGuild));
      if (!guild) continue;

      const players = getDb()
        .prepare('SELECT user_id FROM players WHERE guild_id = ? AND playtime_seconds >= ?')
        .all(String(playedGuild), requiredSeconds);

      for (const player of players) {
        const key = `${rewardGuild}:${roleId}:${player.user_id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (callsLeft <= 0) return granted;
        callsLeft -= 1;
        try {
          const member = await guild.members.fetch(String(player.user_id));
          if (member && !member.roles.cache.has(roleId)) {
            await member.roles.add(roleId, 'Partner role reward');
            granted += 1;
          }
        } catch {
          // A player who left, or a missing role, must not stop the sweep.
        }
      }
    }
  }
  return granted;
  } finally {
    sweepRunning = false;
  }
}

export function partnershipEnded(offer, now = Date.now()) {
  if (!offer) return false;
  if (offer.status === 'ended') return true;
  if (offer.status !== 'accepted') return false;
  const endsAt = partnershipEndsAt(offer.duration, Number(offer.accepted_at) || 0);
  return endsAt <= now;
}

export function partnerKitExpired(kit, now = Date.now()) {
  const expiresAt = Number(kit?.partnerExpiresAt) || 0;
  return expiresAt > 0 && expiresAt <= now;
}

export function partnerKitRemainingMinutes(guildId, userId, kit) {
  const partnerGuildId = kit?.partnerGuildId ? String(kit.partnerGuildId) : null;
  const required = Number(kit?.partnerMinutes) || 0;
  if (!partnerGuildId || required <= 0) return 0;

  const row = getDb()
    .prepare('SELECT playtime_seconds FROM players WHERE guild_id = ? AND user_id = ?')
    .get(partnerGuildId, String(userId));
  const played = Math.floor((Number(row?.playtime_seconds) || 0) / 60);
  return Math.max(0, required - played);
}
