#!/usr/bin/env node
// Build the catalog page from scan results.
//
//   node tools/build-catalog.mjs                  confirmed items only
//   node tools/build-catalog.mjs --include-unknown also show unanswered items
//   node tools/build-catalog.mjs --all             every item from master_items.json
//
// Writes tools/out/index.html. Open it in a browser, or upload the folder
// to a free static host (see tools/README.md).

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const OUT = 'tools/out/index.html';
const DIRECTORY_IN = 'src/data/rce-items.json';
const DIRECTORY_OUT = 'tools/out/console_items.json';
const MASTER_FILE = 'tools/out/master_items.json';
const RESULT_FILE = 'tools/out/console_catalog.json';

const args = process.argv.slice(2);
const includeUnknown = args.includes('--include-unknown');
const allItems = args.includes('--all');

const escapeHtml = (text) =>
  String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

async function main() {
  if (!existsSync(MASTER_FILE)) throw new Error(`Missing ${MASTER_FILE}. Run tools/scrape-items.mjs first.`);
  const master = existsSync(MASTER_FILE) ? JSON.parse(await readFile(MASTER_FILE, 'utf8')) : { items: [] };
  const scan = existsSync(RESULT_FILE) ? JSON.parse(await readFile(RESULT_FILE, 'utf8')) : { items: {} };
  const results = scan.items ?? {};

  const wanted = new Set(['confirmed']);
  if (includeUnknown) wanted.add('unknown');

  const directory = existsSync(DIRECTORY_IN) ? JSON.parse(await readFile(DIRECTORY_IN, 'utf8')) : null;
  const baseItems = directory?.items?.length
    ? directory.items.map((item) => ({
        name: item.display_name,
        shortname: item.shortname,
        itemId: item.item_id,
        description: item.description ?? '',
        stackSize: item.stack_size,
        category: item.category ?? null,
        icon: item.image_url ?? '',
        status: item.console_status ?? 'unscanned',
        testedAt: item.console_tested_at ?? null,
      }))
    : master.items
        .filter((item) => item.shortname)
        .map((item) => {
          const result = results[item.shortname];
          return {
            name: item.name,
            shortname: item.shortname,
            itemId: item.itemId,
            description: item.description ?? '',
            stackSize: item.stackSize,
            category: null,
            icon: item.iconFile ?? item.iconUrl ?? '',
            status: result?.status ?? 'unscanned',
            testedAt: result?.at ?? null,
          };
        });

  const rows = baseItems
    .filter((row) => (allItems ? true : wanted.has(row.status)))
    .sort((a, b) => a.name.localeCompare(b.name));

  const withIcons = rows.filter((row) => row.icon).length;
  const missingIcons = rows.length - withIcons;
  const scanned = Object.keys(results).length;

  const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rust Console Item Catalog</title>
<style>
  :root { --bg:#101215; --panel:#171a1e; --line:#2a3037; --text:#e8ecef; --muted:#93a0ab; --accent:#d9822b; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font:14px/1.45 "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
  header { position:sticky; top:0; z-index:2; background:rgba(16,18,21,.97); border-bottom:1px solid var(--line); padding:14px 20px; }
  h1 { margin:0 0 4px; font-size:18px; letter-spacing:.02em; }
  .sub { color:var(--muted); font-size:12px; }
  .tools { display:flex; gap:10px; flex-wrap:wrap; margin-top:12px; align-items:center; }
  input[type=search] { flex:1 1 280px; min-width:180px; padding:9px 12px; border-radius:6px; border:1px solid var(--line); background:var(--panel); color:var(--text); }
  input[type=search]:focus { outline:2px solid var(--accent); outline-offset:1px; }
  .chip { border:1px solid var(--line); background:var(--panel); color:var(--muted); border-radius:999px; padding:4px 10px; font-size:12px; }
  main { padding:0 20px 40px; }
  table { width:100%; border-collapse:collapse; }
  thead th { position:sticky; top:104px; background:var(--panel); border-bottom:1px solid var(--line); text-align:left; padding:9px 10px; font-size:12px; color:var(--muted); cursor:pointer; user-select:none; white-space:nowrap; }
  thead th:hover { color:var(--text); }
  tbody td { border-bottom:1px solid var(--line); padding:8px 10px; vertical-align:middle; }
  tbody tr:hover { background:#1b1f24; }
  .icon { width:34px; height:34px; object-fit:contain; display:block; }
  .icon-fallback { width:34px; height:34px; display:flex; align-items:center; justify-content:center; border:1px dashed var(--line); border-radius:4px; color:var(--muted); font-size:11px; }
  .name { font-weight:600; }
  code { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size:12px; color:#c9d6e2; cursor:pointer; }
  code:hover { color:var(--accent); }
  .stack { text-align:right; color:var(--muted); font-variant-numeric:tabular-nums; }
  .desc { color:var(--muted); max-width:520px; }
  .empty { color:var(--muted); padding:30px 0; }
  .rowcount { margin-left:auto; color:var(--muted); font-size:12px; }
</style>
</head>
<body>
<header>
  <h1>Rust Console Edition Item Catalog</h1>
  <div class="sub">${rows.length} items shown${allItems ? ' (unfiltered)' : ' that the server accepted'} &middot; ${scanned} items scanned &middot; ${withIcons} with icons${missingIcons ? `, ${missingIcons} missing icons` : ''}</div>
  <div class="tools">
    <input id="search" type="search" placeholder="Search name, shortname, ID or description..." autofocus>
    <span class="chip" id="count">${rows.length}</span>
    <span class="chip">Stacksize</span>
    <span class="chip">Click a shortname to copy it</span>
  </div>
</header>
<main>
  <table>
    <thead>
      <tr>
        <th data-key="icon">Icon</th>
        <th data-key="name">Display name</th>
        <th data-key="shortname">Shortname</th>
        <th data-key="itemId">Item ID</th>
        <th data-key="description">Description</th>
        <th data-key="stackSize" class="stack">Stack</th>
      </tr>
    </thead>
    <tbody id="rows"></tbody>
  </table>
  <div class="empty" id="empty" hidden>No item matches that search.</div>
</main>
<script>
const DATA = ${JSON.stringify(rows.map((row) => ({ ...row, icon: escapeHtml(row.icon) })))};
const tbody = document.getElementById('rows');
const search = document.getElementById('search');
const counter = document.getElementById('count');
const empty = document.getElementById('empty');
const esc = (value) => String(value ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function render(rows) {
  tbody.innerHTML = rows.map((row, index) => \`
    <tr>
      <td>\${row.icon
        ? \`<img class="icon" loading="lazy" alt="" src="\${esc(row.icon)}" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'icon-fallback',textContent:'?'}))">\`
        : '<div class="icon-fallback">?</div>'}</td>
      <td class="name">\${esc(row.name)}</td>
      <td><code data-copy="\${esc(row.shortname)}" title="Copy shortname">\${esc(row.shortname)}</code></td>
      <td>\${row.itemId == null ? '' : esc(row.itemId)}</td>
      <td class="desc">\${esc(row.description)}</td>
      <td class="stack">\${row.stackSize == null ? '' : esc(row.stackSize)}</td>
    </tr>\`).join('');
  counter.textContent = rows.length;
  empty.hidden = rows.length > 0;
}

function filterRows() {
  const query = search.value.trim().toLowerCase();
  if (!query) return render(DATA);
  const terms = query.split(/\\s+/);
  render(DATA.filter((row) => {
    const haystack = [row.name, row.shortname, row.itemId, row.description].join(' ').toLowerCase();
    return terms.every((term) => haystack.includes(term));
  }));
}

let sortKey = 'name';
let descending = false;
function sortRows(key) {
  if (sortKey === key) descending = !descending;
  else { sortKey = key; descending = false; }
  const direction = descending ? -1 : 1;
  DATA.sort((a, b) => {
    const left = a[key] ?? '';
    const right = b[key] ?? '';
    if (key === 'itemId' || key === 'stackSize') return (Number(left || 0) - Number(right || 0)) * direction;
    return String(left).localeCompare(String(right)) * direction;
  });
  filterRows();
}

search.addEventListener('input', filterRows);
document.querySelectorAll('thead th').forEach((th) => th.addEventListener('click', () => sortRows(th.dataset.key)));
tbody.addEventListener('click', async (event) => {
  const code = event.target.closest('code[data-copy]');
  if (!code) return;
  const text = code.dataset.copy;
  try {
    await navigator.clipboard.writeText(text);
    const before = code.textContent;
    code.textContent = 'copied';
    setTimeout(() => { code.textContent = before; }, 700);
  } catch { /* clipboard blocked: the shortname stays selectable */ }
});

filterRows();
</script>
</body>
</html>
`;

  await writeFile(OUT, page);
  await writeFile(
    DIRECTORY_OUT,
    `${JSON.stringify(
      {
        _meta: {
          generated_at: new Date().toISOString(),
          source: DIRECTORY_IN,
          scan_updated_at: scan.updatedAt ?? null,
          total: rows.length,
          note: allItems
            ? 'All reference and tested items.'
            : 'Console items accepted by the live server scan (plus unknown when requested).',
        },
        items: rows.map((row) => ({
          display_name: row.name,
          shortname: row.shortname,
          item_id: row.itemId,
          image_url: row.icon || null,
          category: row.category ?? null,
          stack_size: row.stackSize ?? null,
          description: row.description || null,
          console_status: row.status,
          console_tested_at: row.testedAt,
        })),
      },
      null,
      2,
    )}\n`,
  );
  console.log(`Wrote ${OUT}: ${rows.length} rows (${withIcons} icons).`);
  console.log(`Wrote ${DIRECTORY_OUT}: ${rows.length} items.`);
  if (rows.length === 0) {
    console.log('No confirmed rows yet. Run the scan, or pass --all to preview every item.');
  }
  console.log(`Open it: file://${path.resolve(OUT)}`);
}

main().catch((error) => {
  console.error(`Build failed: ${error.message}`);
  process.exitCode = 1;
});
