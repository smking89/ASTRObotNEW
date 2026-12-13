import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { ICON_ART } from '../src/ui/icon-art.js';

/**
 * Builds the AstroBot icon set and uploads it as guild emoji.
 *
 *   npm run icons                 # build + upload to the official guild
 *   npm run icons -- --guild=ID   # upload to one guild
 *   npm run icons -- --dry        # only write assets/icons/*.svg
 *
 * Discord gives a tier 0 guild 50 emoji slots, so the set is capped below
 * that. Existing `astro_<name>` emoji are reused, which makes the script safe
 * to run again.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const ICON_DIR = path.join(root, 'assets', 'icons');
const DATA_FILE = path.join(root, 'data', 'icon-emojis.json');
const SIZE = 128;

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const guildArg = args.find((arg) => arg.startsWith('--guild='));
const guildId = guildArg ? guildArg.split('=')[1] : (process.env.OFFICIAL_GUILD_ID || process.env.DISCORD_DEV_GUILD_ID);

function svgFor(key) {
  const art = ICON_ART[key];
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${SIZE}" height="${SIZE}"`,
    ' fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">',
    art.body,
    '</svg>',
  ].join('');
}

async function pngFor(key) {
  const image = await loadImage(Buffer.from(svgFor(key)));
  const canvas = createCanvas(SIZE, SIZE);
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, SIZE, SIZE);
  context.drawImage(image, 0, 0, SIZE, SIZE);
  return canvas.encode('png');
}

async function api(pathname, options = {}) {
  const response = await fetch(`https://discord.com/api/v10${pathname}`, {
    ...options,
    headers: {
      Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  });
  const text = response.status === 204 ? '' : await response.text();
  if (!response.ok) throw new Error(`${options.method ?? 'GET'} ${pathname} -> ${response.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

function saveMap(next) {
  let all = {};
  try {
    all = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch {
    all = {};
  }
  // Merge, never replace: a run that hits the emoji rate limit must keep the
  // ids saved by earlier runs.
  all[String(guildId)] = { ...(all[String(guildId)] ?? {}), ...next };
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, `${JSON.stringify(all, null, 2)}\n`);
}

async function main() {
  if (!process.env.DISCORD_TOKEN) throw new Error('DISCORD_TOKEN is not set.');
  if (!guildId) throw new Error('Set OFFICIAL_GUILD_ID, DISCORD_DEV_GUILD_ID or pass --guild=ID.');
  const keys = Object.keys(ICON_ART);
  if (keys.length > 50) throw new Error(`The icon set has ${keys.length} icons; Discord allows 50 at tier 0.`);

  fs.mkdirSync(ICON_DIR, { recursive: true });
  for (const key of keys) fs.writeFileSync(path.join(ICON_DIR, `${key}.svg`), svgFor(key));
  console.log(`Wrote ${keys.length} SVGs to assets/icons.`);
  if (dry) return;

  // Discord returns an array here (older docs show `{items}`), so accept both
  // shapes. Reading only `items` made every run re-upload the whole set and
  // hit the emoji rate limit.
  const existing = await api(`/guilds/${guildId}/emojis`);
  const list = Array.isArray(existing) ? existing : (existing?.items ?? []);
  const byName = new Map(list.map((emoji) => [emoji.name, emoji.id]));
  const map = {};

  for (const key of keys) {
    const name = `astro_${key}`;
    const found = byName.get(name);
    if (found) {
      map[key] = found;
      continue;
    }
    try {
      const png = await pngFor(key);
      const uploaded = await api(`/guilds/${guildId}/emojis`, {
        method: 'POST',
        body: JSON.stringify({ name, image: `data:image/png;base64,${png.toString('base64')}` }),
      });
      map[key] = uploaded.id;
      byName.set(name, uploaded.id);
      console.log(`Uploaded ${name} (${uploaded.id})`);
      await new Promise((resolve) => setTimeout(resolve, 350));
    } catch (error) {
      console.error(`Could not upload ${name}: ${error.message}`);
    }
  }

  saveMap(map);
  console.log(`Saved ${Object.keys(map).length}/${keys.length} icon ids to data/icon-emojis.json for guild ${guildId}.`);
}

main().catch((error) => {
  console.error(`Icon upload failed: ${error.message}`);
  process.exitCode = 1;
});
