#!/usr/bin/env node
// Build master_items.json: the full Rust item baseline with icons.
//
// Modes:
//   node tools/scrape-items.mjs                     scrape corrosionhour, icons from our catalog
//   node tools/scrape-items.mjs --from-catalog      skip the web, rebuild from src/data/rust-items.json
//   node tools/scrape-items.mjs --cdn-base URL      fill missing icons from <URL>/<shortname>.png
//   node tools/scrape-items.mjs --download-icons    save every icon into tools/out/icons
//
// Every request is throttled to 5 per second, so the site and the CDN see a
// polite client and no rate limit is hit.

import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const SOURCE_URL = 'https://www.corrosionhour.com/rust-item-list/';
const OUT_DIR = 'tools/out';
const MASTER_FILE = path.join(OUT_DIR, 'master_items.json');
const ICON_DIR = path.join(OUT_DIR, 'icons');
const CATALOG_FILE = 'src/data/rust-items.json';
const RATE_PER_SECOND = 5;
const SPACING_MS = Math.ceil(1000 / RATE_PER_SECOND);
const RETRIES = 3;

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback = '') => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? (args[index + 1] ?? fallback) : fallback;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchText(url, { headers = {} } = {}) {
  let lastError = null;
  for (let attempt = 1; attempt <= RETRIES; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: {
          'user-agent': 'AstroBotCatalog/1.0 (+item baseline for a Discord bot)',
          accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
          ...headers,
        },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.text();
    } catch (error) {
      lastError = error;
      await sleep(SPACING_MS * attempt * 3);
    }
  }
  throw new Error(`GET ${url} failed: ${lastError?.message}`);
}

const decode = (text) =>
  String(text)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();

/** Reads the corrosionhour table into plain rows. */
function parseTable(html) {
  const rows = [];
  for (const chunk of html.split(/<tr[\s>]/i).slice(1)) {
    const cells = [...chunk.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((match) => match[1]);
    if (cells.length < 4) continue;

    const nameCell = cells[0];
    const link = nameCell.match(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    const name = decode(link?.[2] ?? nameCell);
    if (!name || /^(name|item)$/i.test(name)) continue;

    const texts = cells.map((cell) => decode(cell));
    // Columns: name | shortname | item id | description | stack size.
    const shortnameIndex = texts.findIndex((text, index) => index > 0 && /^[a-z0-9][a-z0-9._-]{2,}$/.test(text));
    if (shortnameIndex < 0) continue;
    const shortname = texts[shortnameIndex];
    const idText = texts.slice(shortnameIndex + 1).find((text) => /^-?\d{1,10}$/.test(text)) ?? '';
    const description = texts
      .slice(shortnameIndex + 1)
      .find((text) => text.length > 12 && !/^-?\d+$/.test(text) && !text.startsWith('#')) ?? '';
    const stackText = [...texts].reverse().find((text) => /^\d{1,6}$/.test(text)) ?? '';

    rows.push({
      name: name.startsWith('#') ? '' : name,
      shortname,
      itemId: idText ? Number(idText) : null,
      stackSize: stackText ? Number(stackText) : null,
      description,
      pageUrl: link?.[1] ?? '',
    });
  }
  return rows;
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  if (flag('download-icons')) await mkdir(ICON_DIR, { recursive: true });

  // Icons and ids from our current catalog. It already holds a good baseline.
  const catalog = existsSync(CATALOG_FILE)
    ? JSON.parse(await readFile(CATALOG_FILE, 'utf8')).items
    : [];
  const known = new Map(
    catalog.map((item) => [
      String(item['Short Name']).toLowerCase(),
      { iconUrl: item.image ?? item.Image ?? '', itemId: item.ItemID ?? null },
    ]),
  );

  // The local catalog is the baseline: it has readable names, ids, stack sizes
  // and icon links. The web table fills gaps and corrects fields when it has a
  // readable value; a localisation key from the site never replaces a name.
  const items = catalog.map((item) => ({
    name: item.Name,
    shortname: item['Short Name'],
    itemId: Number(item.ItemID) || null,
    stackSize: Number(item['Default Stacksize']) || null,
    // A localisation key is not a description.
    description: String(item['Item Description'] ?? '').startsWith('#') ? '' : (item['Item Description'] ?? ''),
    pageUrl: '',
    iconUrl: item.image ?? '',
  }));
  const byShortname = new Map(items.map((item) => [String(item.shortname).toLowerCase(), item]));

  if (!flag('from-catalog')) {
    console.log(`Reading ${SOURCE_URL} ...`);
    const rows = parseTable(await fetchText(SOURCE_URL));
    console.log(`Table rows: ${rows.length}`);
    let added = 0;
    let corrected = 0;
    for (const row of rows) {
      const existing = byShortname.get(String(row.shortname).toLowerCase());
      if (!existing) {
        const iconUrl = known.get(String(row.shortname).toLowerCase())?.iconUrl ?? '';
        const item = {
          name: row.name || row.shortname,
          shortname: row.shortname,
          itemId: row.itemId,
          stackSize: row.stackSize,
          // A localisation key is not a description.
          description: row.description.startsWith('#') ? '' : row.description,
          pageUrl: row.pageUrl,
          iconUrl,
        };
        items.push(item);
        byShortname.set(String(row.shortname).toLowerCase(), item);
        added += 1;
        continue;
      }
      if (row.itemId != null && row.itemId !== 0) existing.itemId = row.itemId;
      if (row.stackSize) existing.stackSize = row.stackSize;
      if (row.description && row.description !== existing.description) {
        existing.description = row.description;
        corrected += 1;
      }
      if (row.name && !existing.name) existing.name = row.name;
      if (!existing.iconUrl) existing.iconUrl = known.get(String(row.shortname).toLowerCase())?.iconUrl ?? '';
    }
    console.log(`Web table: ${rows.length} rows, ${added} added, ${corrected} descriptions updated.`);
  } else {
    console.log('Source: local catalog only (--from-catalog).');
  }

  const cdnBase = value('cdn-base', '').replace(/\/+$/, '');
  let missing = 0;
  for (const item of items) {
    const prior = known.get(String(item.shortname).toLowerCase());
    if (!item.iconUrl) item.iconUrl = prior?.iconUrl ?? '';
    if (item.itemId == null) item.itemId = prior?.itemId ?? null;
    if (!item.pageUrl && prior?.pageUrl) item.pageUrl = prior.pageUrl;
    if (item.stackSize == null) item.stackSize = null;
    if (!item.iconUrl && cdnBase) item.iconUrl = `${cdnBase}/${item.shortname}.png`;
    if (!item.iconUrl) missing += 1;
  }

  if (flag('download-icons')) {
    console.log(`Downloading icons into ${ICON_DIR} ...`);
    let saved = 0;
    let skipped = 0;
    for (const item of items) {
      if (!item.iconUrl) continue;
      const file = path.join(ICON_DIR, `${item.shortname}.png`);
      if (existsSync(file)) {
        item.iconFile = `icons/${item.shortname}.png`;
        skipped += 1;
        continue;
      }
      try {
        const response = await fetch(item.iconUrl, {
          headers: { 'user-agent': 'AstroBotCatalog/1.0', referer: 'https://www.corrosionhour.com/' },
          signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const bytes = Buffer.from(await response.arrayBuffer());
        if (bytes.length < 100) throw new Error('empty image');
        await writeFile(file, bytes);
        item.iconFile = `icons/${item.shortname}.png`;
        saved += 1;
      } catch (error) {
        console.warn(`  icon failed ${item.shortname}: ${error.message}`);
      }
      await sleep(SPACING_MS);
    }
    console.log(`Icons: saved ${saved}, already had ${skipped}.`);
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    source: flag('from-catalog') ? CATALOG_FILE : SOURCE_URL,
    note: 'PC item baseline. The Console scan decides which entries exist on the server.',
    totalItems: items.length,
    items,
  };
  await writeFile(MASTER_FILE, JSON.stringify(payload, null, 2) + '\n');
  console.log(`Wrote ${MASTER_FILE}: ${items.length} items, ${missing} without an icon.`);
  if (flag('download-icons')) {
    const icons = await readdir(ICON_DIR).catch(() => []);
    console.log(`Icon folder now holds ${icons.length} files.`);
  }
}

main().catch((error) => {
  console.error(`Scrape failed: ${error.message}`);
  process.exitCode = 1;
});
