import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { ICON_ART } from '../ui/icon-art.js';
import { reloadIcons } from '../ui/icons.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('icons');
const here = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.resolve(here, '../../data/icon-emojis.json');
const SIZE = 128;

function svgFor(key) {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${SIZE}" height="${SIZE}"`,
    ' fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">',
    ICON_ART[key].body,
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

const retryTimers = new Set();

/** A long emoji cooldown must not block a template apply. Retry once later. */
function scheduleRetry(guild, seconds) {
  const key = String(guild.id);
  if (retryTimers.has(key) || !seconds) return;
  const delay = Math.min(900, Math.max(30, Math.ceil(seconds))) * 1000;
  const timer = setTimeout(() => {
    retryTimers.delete(key);
    ensureGuildIcons(guild).catch(() => {});
  }, delay);
  timer.unref?.();
  retryTimers.add(key);
}

function saveMap(guildId, ids) {
  let all = {};
  try {
    all = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch {
    all = {};
  }
  all[String(guildId)] = { ...(all[String(guildId)] ?? {}), ...ids };
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, `${JSON.stringify(all, null, 2)}\n`);
  reloadIcons();
}

/**
 * Uploads the SVG icon set to one guild as `astro_*` emoji, so template cards
 * and panels can use them. Existing names are reused, so repeated template
 * applies cost nothing. Never throws: a guild without emoji permission keeps
 * the unicode fallback.
 */
function appIconCount() {
  try {
    const map = JSON.parse(fs.readFileSync(path.resolve(here, '../../data/app-emojis.json'), 'utf8'));
    return Object.keys(map).length;
  } catch {
    return 0;
  }
}

export async function ensureGuildIcons() {
  // Icons are application emoji now, so they work in every guild and use no
  // guild slots. New icons come from `npm run icons:app`, not from a join.
  const total = appIconCount();
  if (total === 0) log.warn('No application icons found. Run npm run icons:app.');
  return { uploaded: 0, total };

  /* Legacy guild upload kept for reference; unreachable on purpose.
  if (!guild?.emojis?.create) return { uploaded: 0, total: 0 };
  try {
    const keys = Object.keys(ICON_ART);
    const existing = await guild.emojis.fetch().catch(() => null);
    const byName = new Map([...(existing?.values?.() ?? [])].map((emoji) => [emoji.name, emoji.id]));

    // Discord gives 50 slots at tier 0, then 100/150/250. Do not attempt an
    // upload that the guild has no room for.
    const limit = [50, 100, 150, 250][Number(guild.premiumTier) || 0] ?? 50;
    const known = keys.filter((key) => byName.has(`astro_${key}`)).length;
    const free = Math.max(0, limit - byName.size);
    if (free === 0) return { uploaded: 0, total: known };

    const ids = {};
    let uploaded = 0;
    let rateLimited = false;

    for (const key of keys) {
      const name = `astro_${key}`;
      const found = byName.get(name);
      if (found) {
        ids[key] = found;
        continue;
      }
      // Out of slots: keep the icons already found and let the rest use the
      // unicode fallback. Template cards still render.
      if (uploaded >= free || rateLimited) break;

      let attempt = 0;
      while (attempt < 2) {
        attempt += 1;
        try {
          const emoji = await guild.emojis.create({ attachment: await pngFor(key), name });
          ids[key] = emoji.id;
          uploaded += 1;
          // Save after each success, so a rate limit halfway through does not
          // throw away the icons already uploaded.
          saveMap(guild.id, { [key]: emoji.id });
          await new Promise((resolve) => setTimeout(resolve, 350));
          break;
        } catch (error) {
          // rawError.retry_after is seconds; @discordjs/rest retryAfter is ms.
          const seconds =
            error?.rawError?.retry_after != null
              ? Number(error.rawError.retry_after)
              : Number(error?.retryAfter ?? 0) / 1000;
          if (seconds > 0 && attempt === 1 && seconds <= 5) {
            await new Promise((resolve) => setTimeout(resolve, Math.ceil(seconds * 1000)));
            continue;
          }
          if (seconds > 5) {
            rateLimited = true;
            scheduleRetry(guild, seconds);
            log.warn(`Emoji rate limit is ${Math.ceil(seconds)}s; the rest finish in the background or stay on plain emoji.`);
            break;
          }
          log.warn(`Could not upload ${name} to ${guild.id}: ${error.message}`);
          break;
        }
      }
    }

    if (Object.keys(ids).length > 0) saveMap(guild.id, ids);
    if (uploaded > 0) log.info(`Uploaded ${uploaded} icon(s) to ${guild.name ?? guild.id}.`);
    return { uploaded, total: Object.keys(ids).length };
  } catch (error) {
    log.warn(`Icon upload failed for ${guild.id}: ${error.message}`);
    return { uploaded: 0, total: 0 };
  }
  */
}
