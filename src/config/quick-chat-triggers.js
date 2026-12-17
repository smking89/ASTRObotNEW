import { chatTriggerKey } from '../utils/chat-text.js';

/**
 * Rust Console Quick Chat reward trigger configuration.
 *
 * Source: supplied `Kit strings d11_260527_185235.txt` and the KOBA Quick Chat
 * specification. The keys are the internal RCE locale keys. The phrases are
 * the English wheel text. Detection prefers an exact key and falls back to an
 * exact translated phrase; see `quick-chat-rewards.js`.
 */

export const COMBO_SETTINGS = Object.freeze({
  primerKey: 'd11_quick_chat_combat_slot_6',
  primerPhrase: 'Out of ammo',
  timeoutSeconds: 15,
});

/** 24 trigger entries: 25 direct kit options (water has two) and 22 combos. */
export const QUICK_CHAT_TRIGGERS = Object.freeze([
  { key: 'd11_quick_chat_i_need_phrase_format wood', phrase: 'I need Wood', directKit: 'FREEKIT', comboKit: null },
  { key: 'd11_quick_chat_i_need_phrase_format stones', phrase: 'I need Stones', directKit: 'VIPKIT', comboKit: null },
  { key: 'd11_quick_chat_i_need_phrase_format metal_fragments', phrase: 'I need Metal Fragments', directKit: 'ELITEKIT', comboKit: 'ELITEKIT23' },
  { key: 'd11_quick_chat_i_need_phrase_format high_quality_metal', phrase: 'I need High Quality Metal', directKit: 'ELITEKIT2', comboKit: 'ELITEKIT24' },
  { key: 'd11_quick_chat_i_need_phrase_format scrap', phrase: 'I need Scrap', directKit: 'ELITEKIT3', comboKit: 'ELITEKIT25' },
  { key: 'd11_quick_chat_i_need_phrase_format low_grade_fuel', phrase: 'I need Low Grade Fuel', directKit: 'ELITEKIT4', comboKit: 'ELITEKIT26' },
  { key: 'd11_quick_chat_i_need_phrase_format food', phrase: 'I need Food', directKit: 'ELITEKIT5', comboKit: 'ELITEKIT27' },
  {
    key: 'd11_quick_chat_i_need_phrase_format water',
    phrase: 'I need Water',
    directKit: ['FREEKIT2', 'ELITEKIT6'],
    comboKit: 'ELITEKIT28',
    exclusiveDirect: true,
  },

  { key: 'd11_quick_chat_i_have_phrase_format d11_Hatchet', phrase: 'I have Hatchet', directKit: 'ELITEKIT7', comboKit: 'ELITEKIT29' },
  { key: 'd11_quick_chat_i_have_phrase_format d11_High_Quality_Metal', phrase: 'I have High Quality Metal', directKit: 'ELITEKIT8', comboKit: 'ELITEKIT30' },
  { key: 'd11_quick_chat_i_have_phrase_format d11_Scrap', phrase: 'I have Scrap', directKit: 'ELITEKIT9', comboKit: 'ELITEKIT31' },
  { key: 'd11_quick_chat_i_have_phrase_format d11_Low_Grade_Fuel', phrase: 'I have Low Grade Fuel', directKit: 'ELITEKIT10', comboKit: 'ELITEKIT32' },
  { key: 'd11_quick_chat_i_have_phrase_format d11_Food', phrase: 'I have Food', directKit: 'ELITEKIT11', comboKit: 'ELITEKIT33' },
  { key: 'd11_quick_chat_i_have_phrase_format d11_Water', phrase: 'I have Water', directKit: 'ELITEKIT12', comboKit: 'ELITEKIT34' },
  { key: 'd11_quick_chat_i_have_phrase_format d11_Hunting_Bow', phrase: 'I have Hunting Bow', directKit: 'ELITEKIT13', comboKit: 'ELITEKIT35' },
  { key: 'd11_quick_chat_i_have_phrase_format d11_Pickaxe', phrase: 'I have Pickaxe', directKit: 'ELITEKIT14', comboKit: 'ELITEKIT36' },

  { key: 'd11_quick_chat_activities_phrase_format d11_Stone', phrase: "I'm going for Stone", directKit: 'ELITEKIT15', comboKit: 'ELITEKIT37' },
  { key: 'd11_quick_chat_activities_phrase_format d11_Wood', phrase: "I'm going for Wood", directKit: 'ELITEKIT16', comboKit: 'ELITEKIT38' },
  { key: 'd11_quick_chat_activities_phrase_format d11_Metal', phrase: "I'm going for Metal", directKit: 'ELITEKIT17', comboKit: 'ELITEKIT39' },
  { key: 'd11_quick_chat_activities_phrase_format d11_Food', phrase: "I'm going for Food", directKit: 'ELITEKIT18', comboKit: 'ELITEKIT40' },
  { key: 'd11_quick_chat_activities_phrase_format d11_Water', phrase: "I'm going for Water", directKit: 'ELITEKIT19', comboKit: 'ELITEKIT41' },
  { key: 'd11_quick_chat_activities_phrase_format d11_Scrap', phrase: "I'm going for Scrap", directKit: 'ELITEKIT20', comboKit: 'ELITEKIT42' },
  { key: 'd11_quick_chat_activities_phrase_format d11_Metal_Fragments', phrase: "I'm going for Metal Fragments", directKit: 'ELITEKIT21', comboKit: 'ELITEKIT43' },
  { key: 'd11_quick_chat_activities_phrase_format d11_Medicine', phrase: "I'm going for Medicine", directKit: 'ELITEKIT22', comboKit: 'ELITEKIT44' },
]);

/** Water direct reward choice: exactly one of the two options is active. */
export const WATER_DIRECT_OPTIONS = Object.freeze(['FREEKIT2', 'ELITEKIT6']);
export const DEFAULT_WATER_DIRECT_KIT = 'FREEKIT2';

/** Lower-case, single-space key normal form. */
export function normalizeQuickChatKey(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200d\ufeff]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export const QUICK_CHAT_BY_KEY = new Map(
  QUICK_CHAT_TRIGGERS.map((trigger) => [normalizeQuickChatKey(trigger.key), trigger]),
);

export const QUICK_CHAT_BY_PHRASE = new Map(
  QUICK_CHAT_TRIGGERS.map((trigger) => [chatTriggerKey(trigger.phrase), trigger]),
);
