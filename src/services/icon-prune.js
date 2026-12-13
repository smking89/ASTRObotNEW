import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { reloadIcons } from '../ui/icons.js';

/**
 * Removes ids from the guild icon map when the emoji no longer exists.
 *
 * Discord keeps an emoji id forever in old messages, but a deleted emoji
 * renders as plain text. The bot must forget the id so the unicode fallback
 * comes back and the upload job can replace the icon.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.resolve(here, '../../data/icon-emojis.json');
const APP_DATA_FILE = path.resolve(here, '../../data/app-emojis.json');

function readMap() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function pruneGuildIcons(client, guildId) {
  if (!client?.guilds?.cache || !guildId) return 0;
  const guild = client.guilds.cache.get(String(guildId));
  if (!guild) return 0;

  let live;
  try {
    live = await guild.emojis.fetch();
  } catch {
    return 0;
  }
  const liveIds = new Set([...live.values()].map((emoji) => String(emoji.id)));
  const map = readMap();
  const guildMap = map[String(guildId)];
  if (!guildMap) return 0;

  let removed = 0;
  for (const [key, id] of Object.entries(guildMap)) {
    if (!liveIds.has(String(id))) {
      delete guildMap[key];
      removed += 1;
    }
  }
  if (removed > 0) {
    fs.writeFileSync(DATA_FILE, `${JSON.stringify(map, null, 2)}\n`);
    reloadIcons();
  }
  return removed;
}

/** Prunes application emoji ids that no longer exist. */
export async function pruneAppIcons(client) {
  const manager = client?.application?.emojis;
  if (!manager) return 0;
  let live;
  try {
    live = await manager.fetch();
  } catch {
    return 0;
  }
  const liveIds = new Set([...live.values()].map((emoji) => String(emoji.id)));
  let map;
  try {
    map = JSON.parse(fs.readFileSync(APP_DATA_FILE, 'utf8'));
  } catch {
    return 0;
  }
  if (!map || typeof map !== 'object') return 0;

  let removed = 0;
  for (const [key, id] of Object.entries(map)) {
    if (!liveIds.has(String(id))) {
      delete map[key];
      removed += 1;
    }
  }
  if (removed > 0) {
    fs.writeFileSync(APP_DATA_FILE, `${JSON.stringify(map, null, 2)}\n`);
    reloadIcons();
  }
  return removed;
}

/** Prunes every guild and the app emoji set. Safe at boot and after an upload. */
export async function pruneAllGuildIcons(client) {
  if (!client?.guilds?.cache) return 0;
  let removed = await pruneAppIcons(client).catch(() => 0);
  for (const guild of client.guilds.cache.values()) {
    removed += await pruneGuildIcons(client, guild.id).catch(() => 0);
  }
  return removed;
}
