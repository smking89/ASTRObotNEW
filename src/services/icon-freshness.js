import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ICON_ART } from '../ui/icon-art.js';
import { ICON_PNG_SIZE, iconHash } from '../ui/icon-render.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.resolve(here, '../../data/app-emojis.json');
const API_BASE = 'https://discord.com/api/v10';

/** Reads the key -> application emoji id map. Missing file returns {}. */
export function readAppEmojiIds(file = DATA_FILE) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function defaultKeys(iconKeys) {
  return [...new Set(iconKeys ?? Object.keys(ICON_ART))];
}

/**
 * Checks that every icon has a current, live application emoji whose stored
 * PNG matches the local SVG art.
 *
 * Offline mode checks only `data/app-emojis.json` completeness. Live mode also
 * lists Discord application emoji and compares each CDN PNG byte for byte with
 * the local render, so a changed SVG or deleted emoji is reported as stale or
 * missing.
 */
export async function checkIconFreshness({
  token = process.env.DISCORD_TOKEN,
  appId = process.env.DISCORD_CLIENT_ID || process.env.CLIENT_ID,
  ids = readAppEmojiIds(),
  iconKeys = null,
  offline = false,
  fetchImpl = fetch,
  concurrency = 6,
} = {}) {
  const keys = defaultKeys(iconKeys);
  const known = new Set(keys);
  const map = ids && typeof ids === 'object' ? ids : {};
  const result = {
    total: keys.length,
    fresh: 0,
    offline,
    ok: false,
    missingInMap: keys.filter((key) => !map[key]),
    extraInMap: Object.keys(map).filter((key) => !known.has(key)),
    duplicateIds: [],
    missingLive: [],
    idMismatch: [],
    stale: [],
    fetchErrors: [],
    extraLive: [],
  };

  const seenIds = new Map();
  for (const key of keys) {
    const id = map[key] ? String(map[key]) : null;
    if (!id) continue;
    if (seenIds.has(id)) result.duplicateIds.push(`${key}=${seenIds.get(id)}`);
    else seenIds.set(id, key);
  }

  if (!offline) {
    if (!token || !appId) throw new Error('DISCORD_TOKEN and DISCORD_CLIENT_ID are required for a live check.');
    const response = await fetchImpl(`${API_BASE}/applications/${appId}/emojis`, {
      headers: { Authorization: `Bot ${token}` },
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(`Cannot list application emoji: ${response.status} ${body.message ?? ''}`.trim());
    }
    const items = Array.isArray(body.items) ? body.items : [];
    const byName = new Map(items.map((item) => [item.name, item]));
    const iconNames = new Set(keys.map((key) => `astro_${key}`));

    result.extraLive = items
      .map((item) => String(item.name ?? ''))
      .filter((name) => name.startsWith('astro_') && !iconNames.has(name))
      .sort();

    const pending = keys.filter((key) => map[key]);
    let cursor = 0;
    const worker = async () => {
      while (cursor < pending.length) {
        const key = pending[cursor];
        cursor += 1;
        const live = byName.get(`astro_${key}`);
        if (!live) {
          result.missingLive.push(key);
          continue;
        }
        if (String(live.id) !== String(map[key])) {
          result.idMismatch.push(key);
          continue;
        }
        const image = await fetchImpl(
          `https://cdn.discordapp.com/emojis/${live.id}.png?size=${ICON_PNG_SIZE}&quality=lossless`,
        );
        if (!image.ok) {
          result.fetchErrors.push(`${key}: CDN ${image.status}`);
          continue;
        }
        const liveHash = sha256(Buffer.from(await image.arrayBuffer()));
        const localHash = await iconHash(key);
        if (liveHash !== localHash) result.stale.push(key);
        else result.fresh += 1;
      }
    };
    const workers = Math.max(1, Math.min(concurrency, pending.length));
    await Promise.all(Array.from({ length: workers }, () => worker()));

    const order = new Map(keys.map((key, index) => [key, index]));
    const sortKeys = (list) => list.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    for (const list of [result.missingLive, result.idMismatch, result.stale, result.fetchErrors]) {
      sortKeys(list);
    }
  }

  const localOk =
    result.missingInMap.length === 0 && result.extraInMap.length === 0 && result.duplicateIds.length === 0;
  const liveOk =
    result.missingLive.length === 0 &&
    result.idMismatch.length === 0 &&
    result.stale.length === 0 &&
    result.fetchErrors.length === 0;
  result.ok = localOk && (offline || liveOk);
  return result;
}

/** Human-readable failure lines for alerts and commands. */
export function iconFreshnessIssues(result) {
  const issues = [];
  if (result.missingInMap.length > 0) {
    issues.push(`Missing ids: ${result.missingInMap.join(', ')}. Run \`npm run icons:app\`.`);
  }
  if (result.extraInMap.length > 0) {
    issues.push(`Extra ids not in ICON_ART: ${result.extraInMap.join(', ')}.`);
  }
  if (result.duplicateIds.length > 0) {
    issues.push(`Duplicate ids: ${result.duplicateIds.join(', ')}.`);
  }
  if (result.missingLive.length > 0) {
    issues.push(`Missing on Discord: ${result.missingLive.join(', ')}. Run \`npm run icons:app -- --only ${result.missingLive.join(',')}\`.`);
  }
  if (result.idMismatch.length > 0) {
    issues.push(`Id mismatch: ${result.idMismatch.join(', ')}. Run \`npm run icons:app -- --only ${result.idMismatch.join(',')}\`.`);
  }
  if (result.stale.length > 0) {
    issues.push(`Stale images: ${result.stale.join(', ')}. Run \`npm run icons:app -- --stale\`.`);
  }
  if (result.fetchErrors.length > 0) {
    issues.push(`Image fetch errors: ${result.fetchErrors.join(', ')}.`);
  }
  return issues;
}
