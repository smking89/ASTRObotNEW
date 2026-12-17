/**
 * Quick Chat detection and reward automation.
 *
 * Separate from combat processing: a Quick Chat line never becomes a kill
 * event, and a kill event never calls this module. The shared console router
 * sends chat lines here before the legacy kit-bind path.
 */

import { getGuildSettings } from '../db/repositories/guilds.js';
import { getLinkByGamertag } from '../db/repositories/links.js';
import { recordQuickChatReward } from '../db/repositories/game-intelligence.js';
import { chatTriggerKey } from '../utils/chat-text.js';
import {
  COMBO_SETTINGS,
  DEFAULT_WATER_DIRECT_KIT,
  QUICK_CHAT_BY_KEY,
  QUICK_CHAT_BY_PHRASE,
  WATER_DIRECT_OPTIONS,
  normalizeQuickChatKey,
} from '../config/quick-chat-triggers.js';

const DEFAULT_DUPLICATE_WINDOW_MS = 5_000;

/** Quick Chat kit names that map to a different configured game kit. */
export const QUICK_CHAT_KIT_ALIASES = Object.freeze({
  VIPKIT: 'Vip',
});

function cleanMessage(message) {
  return String(message ?? '')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200d\ufeff]/g, '')
    .replace(/^\s*\[qc\]\s*/i, '')
    .trim();
}

/** Extracts the internal RCE Quick Chat key when the line carries one. */
export function extractQuickChatKey(message) {
  const raw = cleanMessage(message);
  if (!raw) return null;
  const item = /d11_quick_chat_(?:i_need|i_have|activities)_phrase_format\s+[a-z0-9_.]+/i.exec(raw);
  if (item) return normalizeQuickChatKey(item[0]);
  const single = /d11_quick_chat_[a-z0-9_]+/i.exec(raw);
  return single ? normalizeQuickChatKey(single[0]) : null;
}

/**
 * Detects a configured trigger or the combo primer.
 * Exact internal key wins; otherwise an exact translated phrase is matched.
 * Ordinary chat returns `{ type: 'none' }`.
 */
export function detectQuickChat(message) {
  const raw = cleanMessage(message);
  if (!raw) return { type: 'none', match: null, trigger: null };

  const key = extractQuickChatKey(raw);
  if (key) {
    if (key === normalizeQuickChatKey(COMBO_SETTINGS.primerKey)) {
      return {
        type: 'primer',
        match: 'key',
        key,
        phrase: COMBO_SETTINGS.primerPhrase,
        trigger: null,
      };
    }
    const trigger = QUICK_CHAT_BY_KEY.get(key);
    if (trigger) return { type: 'trigger', match: 'key', key, trigger };
    return { type: 'none', match: null, trigger: null, unknownKey: key };
  }

  const phraseKey = chatTriggerKey(raw);
  if (phraseKey && phraseKey === chatTriggerKey(COMBO_SETTINGS.primerPhrase)) {
    return {
      type: 'primer',
      match: 'phrase',
      key: normalizeQuickChatKey(COMBO_SETTINGS.primerKey),
      phrase: COMBO_SETTINGS.primerPhrase,
      trigger: null,
    };
  }
  const trigger = QUICK_CHAT_BY_PHRASE.get(phraseKey);
  if (trigger) {
    return { type: 'trigger', match: 'phrase', key: normalizeQuickChatKey(trigger.key), trigger };
  }
  return { type: 'none', match: null, trigger: null };
}

/** Picks the one active direct kit for a trigger. Water is never both. */
export function directKitFor(trigger, waterDirectKit = DEFAULT_WATER_DIRECT_KIT) {
  const direct = trigger?.directKit;
  if (Array.isArray(direct)) {
    if (trigger.exclusiveDirect) {
      const chosen = WATER_DIRECT_OPTIONS.includes(waterDirectKit) ? waterDirectKit : DEFAULT_WATER_DIRECT_KIT;
      return direct.includes(chosen) ? chosen : direct[0];
    }
    return direct[0] ?? null;
  }
  return direct ?? null;
}

/**
 * In-memory combo and duplicate state with injected reward callbacks.
 * The default callbacks are wired at the bottom of this file.
 */
export class QuickChatRewardEngine {
  constructor({
    findLink = async () => null,
    findKit = () => null,
    deliver = async () => ({ state: 'failed', reason: 'not-configured' }),
    record = () => {},
    now = () => Date.now(),
    timeoutMs = COMBO_SETTINGS.timeoutSeconds * 1000,
    duplicateWindowMs = DEFAULT_DUPLICATE_WINDOW_MS,
    logger = null,
  } = {}) {
    this.findLink = findLink;
    this.findKit = findKit;
    this.deliver = deliver;
    this.record = record;
    this.now = now;
    this.timeoutMs = timeoutMs;
    this.duplicateWindowMs = duplicateWindowMs;
    this.logger = logger;
    this.combos = new Map();
    this.recent = new Map();
  }

  playerKey(guildId, serverId, gamertag) {
    return `${guildId}:${serverId ?? ''}:${String(gamertag ?? '').toLowerCase()}`;
  }

  prune(now, duplicateWindowMs = this.duplicateWindowMs) {
    for (const [key, entry] of this.combos) {
      if (entry.expiresAt <= now) this.combos.delete(key);
    }
    for (const [key, entry] of this.recent) {
      const at = typeof entry === 'object' ? Number(entry?.at ?? 0) : Number(entry ?? 0);
      const windowMs = typeof entry === 'object' && Number.isFinite(entry?.windowMs) ? entry.windowMs : duplicateWindowMs;
      if (at <= 0 || now - at >= Math.max(windowMs, duplicateWindowMs)) this.recent.delete(key);
    }
  }

  /** Records the primer and opens one combo window for this guild/server/player only. */
  startCombo({ guildId, serverId, gamertag, now = this.now(), timeoutMs = this.timeoutMs }) {
    const key = this.playerKey(guildId, serverId, gamertag);
    const expiresAt = now + timeoutMs;
    this.combos.set(key, { startedAt: now, expiresAt, timeoutMs });
    return { ok: true, expiresAt };
  }

  clearCombo({ guildId, serverId, gamertag }) {
    this.combos.delete(this.playerKey(guildId, serverId, gamertag));
  }

  isDuplicate(key, now, duplicateWindowMs = this.duplicateWindowMs) {
    const entry = this.recent.get(key);
    const last = typeof entry === 'object' ? Number(entry?.at ?? 0) : Number(entry ?? 0);
    return last > 0 && now - last < duplicateWindowMs;
  }

  markTrigger(key, now, duplicateWindowMs = this.duplicateWindowMs) {
    this.recent.set(key, { at: now, windowMs: duplicateWindowMs });
    if (this.recent.size > 500) this.prune(now, duplicateWindowMs);
  }

  async handle({
    guildId,
    serverId = null,
    gamertag = null,
    message = '',
    waterDirectKit = DEFAULT_WATER_DIRECT_KIT,
    sessionVerified = true,
    deliveryContext = {},
    now = this.now(),
    timeoutMs = this.timeoutMs,
    duplicateWindowMs = this.duplicateWindowMs,
  } = {}) {
    const validTimeout = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Number(timeoutMs) : this.timeoutMs;
    const validDuplicate = Number.isFinite(Number(duplicateWindowMs)) && Number(duplicateWindowMs) >= 0 ? Number(duplicateWindowMs) : this.duplicateWindowMs;
    timeoutMs = validTimeout;
    duplicateWindowMs = validDuplicate;
    this.prune(now, duplicateWindowMs);
    const action = detectQuickChat(message);
    if (action.type === 'none') {
      return { handled: false, reason: action.unknownKey ? 'unknown-key' : 'unknown-phrase', action };
    }

    if (action.type === 'primer') {
      if (!gamertag) return { handled: true, type: 'primer', state: 'failed', reason: 'missing-identity' };
      const started = this.startCombo({ guildId, serverId, gamertag, now, timeoutMs });
      return {
        handled: true,
        type: 'primer',
        state: 'accepted',
        key: action.key,
        phrase: action.phrase,
        match: action.match,
        expiresAt: started.expiresAt,
      };
    }

    const trigger = action.trigger;
    const comboKey = this.playerKey(guildId, serverId, gamertag);
    const hadPrimer = Boolean(this.combos.get(comboKey) && this.combos.get(comboKey).expiresAt > now);
    let rewardType = 'direct';
    let requestedKit = directKitFor(trigger, waterDirectKit);

    if (hadPrimer && trigger.comboKit) {
      rewardType = 'combo';
      requestedKit = trigger.comboKit;
    } else if (hadPrimer && !trigger.comboKit) {
      // The primer stays open for the same player, but this trigger only has a direct kit.
      rewardType = 'direct';
    }

    const baseAudit = {
      guildId,
      serverId,
      gamertag,
      triggerKey: action.key,
      triggerPhrase: trigger.phrase,
      rewardType,
      primerUsed: hadPrimer,
      requestedKit,
      rawMessage: message,
      occurredAt: now,
    };

    if (!gamertag || !sessionVerified) {
      const entry = { ...baseAudit, state: 'failed', detail: 'missing player identity or session' };
      this.record(entry);
      return {
        handled: true,
        type: rewardType,
        trigger,
        kit: requestedKit,
        state: 'failed',
        reason: !gamertag ? 'missing-identity' : 'missing-session',
        detail: entry.detail,
        match: action.match,
      };
    }

    let link = null;
    try {
      link = await this.findLink(guildId, gamertag);
    } catch {
      link = null;
    }
    if (!link?.user_id) {
      const entry = { ...baseAudit, state: 'failed', detail: 'no linked player identity' };
      this.record(entry);
      return { handled: true, type: rewardType, trigger, kit: requestedKit, state: 'failed', reason: 'no-link', match: action.match };
    }

    let kit = null;
    try {
      kit = this.findKit(guildId, requestedKit);
    } catch {
      kit = null;
    }
    if (!kit) {
      this.record({ ...baseAudit, state: 'failed', detail: 'kit not configured' });
      // Let the normal kit-bind path handle the line when this kit is not set up.
      return {
        handled: false,
        reason: 'kit-not-configured',
        trigger,
        kit: requestedKit,
        rewardType,
        match: action.match,
      };
    }

    const duplicateKey = `${comboKey}:${action.key}:${requestedKit}`;
    if (this.isDuplicate(duplicateKey, now, duplicateWindowMs)) {
      this.record({ ...baseAudit, state: 'duplicate', detail: 'duplicate trigger inside protection window' });
      return {
        handled: true,
        type: rewardType,
        trigger,
        kit: requestedKit,
        state: 'duplicate',
        reason: 'duplicate',
        match: action.match,
      };
    }
    this.markTrigger(duplicateKey, now, duplicateWindowMs);
    if (rewardType === 'combo') this.clearCombo({ guildId, serverId, gamertag });

    const requested = { ...baseAudit, userId: link.user_id, state: 'requested', detail: 'delivery requested' };
    this.record(requested);

    let delivery = null;
    let state = 'failed';
    let detail = null;
    try {
      delivery = await this.deliver({
        guildId,
        serverId,
        gamertag,
        userId: String(link.user_id),
        kit,
        kitName: kit.name ?? requestedKit,
        trigger,
        triggerKey: action.key,
        rewardType,
        hadPrimer,
        message,
        now,
        ...deliveryContext,
      });
      state = delivery?.state ?? (delivery?.ok ? 'accepted' : 'failed');
      detail = delivery?.detail ?? delivery?.reason ?? null;
      if (!['requested', 'accepted', 'failed', 'delivery-unconfirmed'].includes(state)) state = 'failed';
    } catch (error) {
      state = 'failed';
      detail = error?.message ?? 'delivery threw';
      this.logger?.warn?.(`Quick Chat reward failed for ${gamertag}: ${detail}`);
    }

    this.record({
      ...baseAudit,
      userId: link.user_id,
      requestedKit: kit.name ?? requestedKit,
      state,
      detail,
    });

    return {
      handled: true,
      type: rewardType,
      trigger,
      kit: kit.name ?? requestedKit,
      state,
      reason: delivery?.reason ?? detail,
      delivery: delivery?.result ?? delivery ?? null,
      message: delivery?.message ?? null,
      match: action.match,
      primerUsed: hadPrimer,
    };
  }
}

/** Finds a configured kit by exact name, then by its Quick Chat alias. */
export function resolveQuickChatKit(kits, kitName) {
  const list = Array.isArray(kits) ? kits : [];
  const wanted = String(kitName ?? '').toLowerCase();
  const exact = list.find((kit) => String(kit.name ?? '').toLowerCase() === wanted);
  if (exact) return exact;
  const alias = QUICK_CHAT_KIT_ALIASES[String(kitName ?? '').trim().toUpperCase()];
  if (!alias) return null;
  return list.find((kit) => String(kit.name ?? '').toLowerCase() === alias.toLowerCase()) ?? null;
}

function findConfiguredKit(guildId, kitName) {
  const settings = getGuildSettings(guildId);
  const kits = Array.isArray(settings.misc?.kits) ? settings.misc.kits : [];
  return resolveQuickChatKit(kits, kitName);
}

/**
 * Turns one kit claim result into the Quick Chat delivery state and the safe
 * in-game lines to send. The claim message is sent only after the server
 * confirms delivery.
 */
export function summarizeDeliveryResult({ result, gamertag, kitName }) {
  const say = [];
  if (!result || typeof result !== 'object') {
    return {
      ok: false,
      state: 'failed',
      reason: 'error',
      detail: 'kit delivery failed',
      message: null,
      result: result ?? null,
      say,
    };
  }
  if (result.ok) {
    const delivered = result.delivery?.delivered === true;
    const queued = result.delivery?.queued === true && !delivered;
    const confirmed = result.delivery?.confirmed;
    if (delivered && confirmed !== false && result.claimMessage) say.push(result.claimMessage);
    const unconfirmed = !delivered || queued || confirmed === false;
    return {
      ok: delivered && confirmed !== false,
      state: unconfirmed ? 'delivery-unconfirmed' : 'accepted',
      reason: unconfirmed ? (queued ? 'queued' : 'delivery-unconfirmed') : null,
      detail: delivered ? 'delivered' : queued ? 'queued' : null,
      message: result.claimMessage ?? null,
      result,
      say,
    };
  }
  if (result.reason === 'cooldown' || result.reason === 'server-cooldown') {
    const line = result.legacyMessage ?? result.message;
    if (line) say.push(line);
    return {
      ok: false,
      state: 'failed',
      reason: result.reason,
      detail: `cooldown ${result.seconds ?? ''}s`.trim(),
      message: line ?? null,
      result,
      say,
    };
  }
  if (result.reason === 'combat-lock') {
    if (result.message) say.push(result.message);
    return {
      ok: false,
      state: 'failed',
      reason: 'combat-lock',
      detail: result.message ?? null,
      message: result.message ?? null,
      result,
      say,
    };
  }
  if (result.reason === 'refused') {
    say.push(`${gamertag}: the server refused kit ${kitName}. Ask staff.`);
    return {
      ok: false,
      state: 'failed',
      reason: 'refused',
      detail: 'server refused kit',
      message: null,
      result,
      say,
    };
  }
  if (result.reason === 'no-link') {
    return { ok: false, state: 'failed', reason: 'no-link', detail: 'no linked identity', message: null, result, say };
  }
  if (result.reason === 'no-role') {
    return {
      ok: false,
      state: 'failed',
      reason: 'no-role',
      detail: result.message ?? 'role required',
      message: result.message ?? null,
      result,
      say,
    };
  }
  if (result.reason === 'no-kit') {
    return {
      ok: false,
      state: 'failed',
      reason: 'kit-not-configured',
      detail: 'kit no longer exists',
      message: null,
      result,
      say,
    };
  }
  return {
    ok: false,
    state: 'failed',
    reason: result.reason ?? 'error',
    detail: result.message ?? 'kit delivery failed',
    message: result.message ?? null,
    result,
    say,
  };
}

async function defaultDeliver({ guildId, gamertag, kit, connection, client, now }) {
  const { executeKitClaim, sendGameSay } = await import('./action-engine.js');
  const result = await executeKitClaim({
    guildId,
    gamertag,
    kit,
    connection,
    source: 'ingame',
    client,
    now,
  });
  const summary = summarizeDeliveryResult({ result, gamertag, kitName: kit?.name ?? kit });
  if (connection) {
    for (const line of summary.say) {
      if (!line) continue;
      sendGameSay(connection, line, { global: true }).catch(() => null);
    }
  }
  const { say: _say, ...delivery } = summary;
  return delivery;
}

function recordAudit(entry) {
  try {
    recordQuickChatReward(entry);
  } catch {
    // Audit storage must never stop a reward path.
  }
}

function buildRuntimeEngine(timeoutMs, duplicateWindowMs) {
  return new QuickChatRewardEngine({
    findLink: (guildId, gamertag) => getLinkByGamertag(guildId, gamertag),
    findKit: (guildId, kitName) => findConfiguredKit(guildId, kitName),
    deliver: defaultDeliver,
    record: recordAudit,
    timeoutMs,
    duplicateWindowMs,
  });
}

export const quickChatRewards = buildRuntimeEngine(
  COMBO_SETTINGS.timeoutSeconds * 1000,
  DEFAULT_DUPLICATE_WINDOW_MS,
);

// One shared engine keeps combo state per guild, server and player. Window
// lengths are passed per handle() call, so a guild with a different combo or
// duplicate window never rebuilds the engine or clears another guild's state.

/** Router entry point. Returns null when Quick Chat does not own this line. */
export async function handleQuickChatRewards({
  guildId,
  serverId = null,
  gamertag,
  message,
  connection = null,
  client = null,
  now = Date.now(),
}) {
  if (!guildId || !gamertag || !message) return null;
  const settings = getGuildSettings(guildId);
  const config = settings.intelligence?.quickChat ?? {};
  if (config.enabled === false) return null;
  const waterDirectKit = config.waterDirectKit ?? DEFAULT_WATER_DIRECT_KIT;
  const timeoutSeconds = Number(config.comboTimeoutSeconds);
  const timeoutMs = Math.max(1, Number.isFinite(timeoutSeconds) ? timeoutSeconds : COMBO_SETTINGS.timeoutSeconds) * 1000;
  const duplicateSeconds = Number(config.duplicateWindowSeconds ?? DEFAULT_DUPLICATE_WINDOW_MS / 1000);
  const duplicateWindowMs = Math.max(0, Number.isFinite(duplicateSeconds) ? duplicateSeconds : DEFAULT_DUPLICATE_WINDOW_MS / 1000) * 1000;
  const engine = quickChatRewards;
  // The router gets chat from the live console connection, which proves a session.
  const sessionVerified = Boolean(connection?.connected || typeof connection?.request === 'function');
  return engine.handle({
    guildId,
    serverId,
    gamertag,
    message,
    waterDirectKit,
    sessionVerified,
    deliveryContext: { connection, client },
    now,
    timeoutMs,
    duplicateWindowMs,
  });
}
