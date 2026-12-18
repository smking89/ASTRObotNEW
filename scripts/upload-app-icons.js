import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ICON_ART } from '../src/ui/icon-art.js';
import { iconPng, iconSvg } from '../src/ui/icon-render.js';
import { reloadIcons } from '../src/ui/icons.js';
import { checkIconFreshness } from '../src/services/icon-freshness.js';

/**
 * Uploads the icon set as application emoji instead of guild emoji.
 *
 *   npm run icons:app                 # upload missing icons
 *   npm run icons:app -- --all        # upload every icon again (restyle)
 *   npm run icons:app -- --only <key> # replace one uploaded icon
 *   npm run icons:app -- --stale      # replace only stale or missing icons
 *   npm run icons:app -- --dry        # only write assets/icons/*.svg
 *
 * Application emoji belong to the bot, not one server, so the bot can use them
 * in every guild it joins. Discord allows 200 of them, which removes the
 * 50-slot cap of a tier 0 guild.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const ICON_DIR = path.join(root, 'assets', 'icons');
const DATA_FILE = path.join(root, 'data', 'app-emojis.json');

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const uploadAll = args.includes('--all');
const staleOnly = args.includes('--stale');
const onlyIndex = args.indexOf('--only');
const onlyKeys = onlyIndex >= 0 ? String(args[onlyIndex + 1] ?? '').split(',').map((key) => key.trim()).filter(Boolean) : null;
if (onlyKeys && (onlyKeys.length === 0 || onlyKeys.some((key) => !ICON_ART[key]))) {
  throw new Error(`Unknown icon key: ${onlyKeys.filter((key) => !ICON_ART[key]).join(', ') || '(none)'}`);
}
if (staleOnly && (uploadAll || onlyKeys)) {
  throw new Error('Use only one of --all, --only or --stale.');
}
const token = process.env.DISCORD_TOKEN;
const appId = process.env.DISCORD_CLIENT_ID || process.env.CLIENT_ID;


function readMap() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveMap(map) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, `${JSON.stringify(map, null, 2)}\n`);
}

async function api(url, options = {}, attempt = 0) {
  const response = await fetch(url, {
    ...options,
    headers: { Authorization: `Bot ${token}`, ...(options.headers ?? {}) },
  });
  if (response.status === 429 && attempt < 8) {
    const body = await response.json().catch(() => ({}));
    const wait = Math.min(60_000, Math.max(1000, Math.ceil((body.retry_after ?? 1) * 1000)));
    console.log(`rate limited, waiting ${Math.round(wait / 1000)}s`);
    await new Promise((resolve) => setTimeout(resolve, wait));
    return api(url, options, attempt + 1);
  }
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, body };
}

async function main() {
  fs.mkdirSync(ICON_DIR, { recursive: true });
  for (const key of Object.keys(ICON_ART)) {
    fs.writeFileSync(path.join(ICON_DIR, `${key}.svg`), iconSvg(key));
  }
  console.log(`Wrote ${Object.keys(ICON_ART).length} SVGs to ${ICON_DIR}`);
  if (dry) return;
  if (!token || !appId) throw new Error('DISCORD_TOKEN and DISCORD_CLIENT_ID are required.');

  const map = readMap();
  const existing = await api(`https://discord.com/api/v10/applications/${appId}/emojis`);
  if (!existing.ok) throw new Error(`Cannot list app emoji: ${existing.status} ${existing.body.message ?? ''}`);
  const byName = new Map((existing.body.items ?? []).map((emoji) => [emoji.name, emoji.id]));

  let targetKeys = onlyKeys ?? Object.keys(ICON_ART);
  if (staleOnly) {
    const freshness = await checkIconFreshness({ token, appId, ids: map });
    const wanted = new Set([
      ...freshness.missingInMap,
      ...freshness.missingLive,
      ...freshness.idMismatch,
      ...freshness.stale,
    ]);
    targetKeys = Object.keys(ICON_ART).filter((key) => wanted.has(key));
    if (targetKeys.length === 0) {
      console.log(`All ${Object.keys(ICON_ART).length} icons are fresh.`);
      return;
    }
    console.log(`Stale or missing icons: ${targetKeys.join(', ')}`);
  }

  const replaceAll = uploadAll || Boolean(onlyKeys) || staleOnly;
  for (const key of targetKeys) {
    const name = `astro_${key}`;
    if (!replaceAll && byName.has(name)) {
      map[key] = byName.get(name);
      continue;
    }
    if (replaceAll && byName.has(name)) {
      await api(`https://discord.com/api/v10/applications/${appId}/emojis/${byName.get(name)}`, { method: 'DELETE' });
    }
    const png = await iconPng(key);
    const result = await api(`https://discord.com/api/v10/applications/${appId}/emojis`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, image: `data:image/png;base64,${png.toString('base64')}` }),
    });
    if (!result.ok) {
      console.error(`failed ${name}: ${result.status} ${result.body.message ?? ''}`);
      continue;
    }
    map[key] = result.body.id;
    saveMap(map);
    console.log(`Uploaded ${name} (${result.body.id})`);
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }

  saveMap(map);
  console.log(`Saved ${Object.keys(map).length} app emoji ids to ${DATA_FILE}`);
  reloadIcons();
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
