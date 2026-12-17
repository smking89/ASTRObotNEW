import { getGuildSettings } from '../db/repositories/guilds.js';
import { COMBO_SETTINGS, QUICK_CHAT_TRIGGERS } from '../config/quick-chat-triggers.js';
import {
  dialARideTriggerPhrases,
  dialARideVehicleReplyPhrases,
  normalizeDialARideConfig,
} from '../config/dial-a-ride.js';
import { chatTriggerKey } from '../utils/chat-text.js';
import { kitChatTriggersForGuild } from './kit-service.js';
import { LINK_PHRASES } from './link-challenge-service.js';
import { NIGHT_SKIP_PHRASES } from './night-skip-service.js';
import { ORP_TRIGGER_PHRASES } from './orp-zones.js';
import { PANIC_PHRASES } from './raid-alert-service.js';
import { arenaChatPhrasesForGuild } from './zones/arena-zones.js';

export const EVENT_CHAT_ALIASES = Object.freeze({
  join: Object.freeze(['join', '!join', 'event join']),
  leave: Object.freeze(['leave', '!leave', 'event leave']),
});

/**
 * Chat phrases another system owns. Event triggers must not reuse them, or one
 * Quick Chat line would run two actions. Each list comes from the owner service
 * so matching and validation use the same phrases.
 */
export function reservedEventChatSystems(guildId = '') {
  const settings = getGuildSettings(guildId);
  const list = [];
  const seen = new Set();
  const add = (label, phrase, { prefix = false } = {}) => {
    const key = chatTriggerKey(phrase);
    if (!key || seen.has(key)) return;
    seen.add(key);
    list.push({ label, phrase: String(phrase).trim(), key, prefix });
  };
  const dar = normalizeDialARideConfig(settings);
  if (dar.enabled) {
    for (const phrase of dialARideTriggerPhrases(dar)) add('Dial-A-Ride trigger', phrase);
    for (const phrase of dialARideVehicleReplyPhrases(dar)) add('Dial-A-Ride reply', phrase);
  }
  for (const phrase of PANIC_PHRASES) add('Panic Button', phrase);
  for (const phrase of NIGHT_SKIP_PHRASES) add('Night skip vote', phrase);
  for (const phrase of ORP_TRIGGER_PHRASES) add('ORP zone trigger', phrase);
  for (const phrase of arenaChatPhrasesForGuild(guildId)) add('Arena control', phrase);
  for (const phrase of LINK_PHRASES) add('Link verification', phrase);
  for (const phrase of ['tp home', 'go home', '!home', "i'm going home"]) {
    add('Teleport action', phrase);
  }
  for (const phrase of ['!tpto', 'tp to', '!tp', '!summon']) {
    add('Teleport/summon command', phrase, { prefix: true });
  }
  for (const phrase of [...EVENT_CHAT_ALIASES.join, ...EVENT_CHAT_ALIASES.leave]) {
    add('event chat alias', phrase);
  }
  for (const trigger of kitChatTriggersForGuild(settings?.misc?.kits)) add(trigger.label, trigger.phrase);
  for (const trigger of QUICK_CHAT_TRIGGERS) add('Quick Chat reward', trigger.phrase);
  add('Quick Chat reward', COMBO_SETTINGS.primerPhrase);
  return list;
}

/** Problems that make an event's Quick Chat triggers collide with another system. */
export function eventChatTriggerProblems(type, config) {
  if (String(type ?? '') === 'booth') return [];
  const options = config?.options ?? {};
  const problems = [];
  const join = chatTriggerKey(options.quickChatJoin);
  const leave = chatTriggerKey(options.quickChatLeave);
  if (join && leave && join === leave) {
    problems.push('Quick Chat join and leave triggers must be different.');
  }
  const reserved = reservedEventChatSystems(config?.guildId ?? '');
  for (const [kind, raw] of [
    ['join', options.quickChatJoin],
    ['leave', options.quickChatLeave],
  ]) {
    const key = chatTriggerKey(raw);
    if (!key) continue;
    const hit = reserved.find((entry) => entry.key === key || (entry.prefix && key.startsWith(`${entry.key} `)));
    if (hit) {
      problems.push(`Quick Chat ${kind} trigger "${String(raw).trim()}" is used by ${hit.label}. Pick a different phrase.`);
    }
  }
  return problems;
}

/** Join and leave phrase lists for one event config, including global aliases. */
export function eventChatPhraseLists(options = {}) {
  const aliases = options.globalChatJoin !== false;
  return {
    joinPhrases: [options.quickChatJoin, ...(aliases ? EVENT_CHAT_ALIASES.join : [])],
    leavePhrases: [options.quickChatLeave, ...(aliases ? EVENT_CHAT_ALIASES.leave : [])],
  };
}
