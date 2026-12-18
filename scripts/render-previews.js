import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import 'dotenv/config';
import WebSocket from 'ws';

/**
 * Renders the 12 preview images from the real panel payloads.
 *
 * Uses a temporary copy of the database with sample shop, Zone HUD and
 * leaderboard data, so the live database is never changed. Output goes to
 * data/previews by default. Pass --upload to update the posts in #bot-previews.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const upload = args.includes('--upload');
const outIndex = args.indexOf('--out');
const OUT = path.resolve(outIndex >= 0 && args[outIndex + 1] ? args[outIndex + 1] : path.join(ROOT, 'data', 'previews'));

const sourceDb = path.resolve(ROOT, process.env.DATABASE_PATH || './data/astrobot.db');
if (!fs.existsSync(sourceDb)) throw new Error(`Database not found: ${sourceDb}`);

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'astrobot-previews-'));
const tmpDb = path.join(workDir, 'preview.db');
fs.copyFileSync(sourceDb, tmpDb);
for (const suffix of ['-wal', '-shm']) {
  if (fs.existsSync(`${sourceDb}${suffix}`)) fs.copyFileSync(`${sourceDb}${suffix}`, `${tmpDb}${suffix}`);
}
process.env.DATABASE_PATH = tmpDb;

fs.mkdirSync(OUT, { recursive: true });

const { initDatabase, getDb } = await import('../src/db/index.js');
const { saveGuildSettings, invalidateSettingsCache, getGuildSettings } = await import('../src/db/repositories/guilds.js');
const { setBrandLogoUrl } = await import('../src/config/branding.js');
const { ICON_ART } = await import('../src/ui/icon-art.js');
const { getRustItem } = await import('../src/services/rust-items.js');
const { hubPayload, staffHubPayload } = await import('../src/panels/hub.js');
const { default: playerPanel } = await import('../src/panels/player-panel.js');
const { default: playerProfile } = await import('../src/panels/player-profile.js');
const { default: support } = await import('../src/panels/support.js');
const { default: shop } = await import('../src/panels/shop.js');
const { default: leaderboards } = await import('../src/panels/leaderboards.js');
const { default: gameSetup } = await import('../src/panels/game-setup.js');
const { default: adminHub } = await import('../src/panels/admin-hub.js');
const { ownerHubPayload } = await import('../src/panels/owner-hub.js');
const { default: zonehud } = await import('../src/panels/zonehud.js');
const { default: adminScope } = await import('../src/panels/admin-scope.js');
const { saveAdminScopeConfig } = await import('../src/db/repositories/admin-scope.js');

initDatabase();
const db = getDb();
const gid = process.env.OFFICIAL_GUILD_ID;
if (!gid) throw new Error('OFFICIAL_GUILD_ID is not set in .env');

// Bot avatar via REST, so the generator works without opening a gateway connection.
const me = await (await fetch('https://discord.com/api/v10/users/@me', {
  headers: { Authorization: `Bot ${process.env.DISCORD_TOKEN}` },
})).json();
if (!me?.id) throw new Error('Could not load the bot user. Check DISCORD_TOKEN.');
const guildInfo = await (await fetch(`https://discord.com/api/v10/guilds/${gid}`, {
  headers: { Authorization: `Bot ${process.env.DISCORD_TOKEN}` },
})).json();
const previewOwnerId = guildInfo?.owner_id ?? '0';
let avatarBuf;
if (me.avatar) {
  const ext = me.avatar.startsWith('a_') ? 'gif' : 'png';
  avatarBuf = Buffer.from(await (await fetch(`https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.${ext}?size=256`)).arrayBuffer());
} else {
  avatarBuf = fs.readFileSync(path.join(ROOT, 'assets', 'astro-icon.png'));
}
setBrandLogoUrl(`https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.png?size=256`);
const avatarData = `data:image/png;base64,${avatarBuf.toString('base64')}`;

// Sample data only in the temporary database copy. Every product takes its
// name, shortname and image from the real Rust item catalog, so the preview
// shows the matching in-game item image.
const sampleProduct = (id, shortname, fallbackName, category, price, extra = {}) => {
  const item = getRustItem(shortname);
  if (!item) throw new Error(`Rust catalog item not found: ${shortname}`);
  return {
    id,
    name: item.name || fallbackName,
    shortname,
    image: item.image,
    category,
    price,
    enabled: true,
    quantity: 1,
    ...extra,
  };
};
const current = getGuildSettings(gid);
saveGuildSettings(gid, {
  shop: {
    ...current.shop,
    enabled: true,
    products: [
      sampleProduct('ammo_556', 'ammo.rifle', '5.56 Rifle Ammo', 'Ammo', 12, { stock: 500 }),
      sampleProduct('ammo_shell', 'ammo.shotgun', '12 Gauge Buckshot', 'Ammo', 18, { stock: 300 }),
      sampleProduct('tool_hatchet', 'hatchet', 'Metal Hatchet', 'Tools', 250, { stock: 10, restockHours: 24, restockAmount: 5 }),
      sampleProduct('tool_pickaxe', 'pickaxe', 'Metal Pickaxe', 'Tools', 280, { stock: 10, restockHours: 24, restockAmount: 5 }),
    ],
  },
}, { audit: false });
invalidateSettingsCache(gid);

const safeMsg = '<mark=#16a34a><color=#ffffff><b>SAFE ZONE</b></color></mark> <color=#ffffff>No PvP here.</color>';
db.prepare(`UPDATE zone_hud_templates SET
  name = 'Safe Zone', header_enabled = 1, header_text = 'SAFE ZONE', header_text_color = '#ffffff',
  header_bg_enabled = 1, header_bg_color = '#16a34a', header_font_size = 100, header_bold = 1,
  badge_enabled = 0, badge_text = 'PROTECTED', badge_text_color = '#ffffff', badge_bg_color = '#2563eb', badge_bold = 1,
  description = 'No PvP here.', description_text_color = '#ffffff',
  description_bold = 0, description_font_size = 100, label_color = '#facc15', accent_enabled = 0, accent_color = '#3b82f6',
  sections_json = '[]', show_chat_message = 1, generated_message = ?, updated_at = ?
  WHERE id = 4 AND guild_id = ?`).run(safeMsg, Date.now(), gid);
const launchMsg = '<mark=#ef4444><color=#ffffff><b>SKIRMISH</b></color></mark> <color=#f97316>Event live!</color>';
db.prepare(`UPDATE zone_hud_templates SET
  name = 'Skirmish Zone', header_enabled = 1, header_text = 'SKIRMISH', header_text_color = '#ffffff',
  header_bg_enabled = 1, header_bg_color = '#ef4444', header_font_size = 100, header_bold = 1,
  badge_enabled = 0, badge_text = 'EVENT', description = 'Event live!', description_text_color = '#f97316',
  description_bold = 0, description_font_size = 100, sections_json = '[]', show_chat_message = 1,
  generated_message = ?, updated_at = ? WHERE id = 3 AND guild_id = ?`).run(launchMsg, Date.now(), gid);
db.prepare('DELETE FROM zone_hud_assignments WHERE guild_id = ?').run(gid);
db.prepare(`INSERT INTO zone_hud_assignments (guild_id, zone_name, template_id, status, created_at, updated_at, server_id)
  VALUES (?, 'Safe Zone', 4, 'active', ?, ?, 'srv_9041eb430ceb4ac2')`).run(gid, Date.now(), Date.now());

db.prepare('DELETE FROM players WHERE guild_id = ?').run(gid);
const sample = [
  ['1111111111111111101', 'Koba', 128, 34],
  ['1111111111111111102', 'RustyNova', 94, 41],
  ['1111111111111111103', 'Echo', 71, 52],
  ['1111111111111111104', 'Valkyrie', 52, 65],
  ['1111111111111111105', 'Nomad', 37, 48],
];
const insertPlayer = db.prepare(`INSERT INTO players (guild_id, user_id, kills, deaths, pvp_kills, pvp_deaths, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)`);
for (const [uid, name, kills, deaths] of sample) insertPlayer.run(gid, uid, kills, deaths, kills, deaths, Date.now());
const sampleNames = new Map(sample.map(([uid, name]) => [uid, name]));
saveAdminScopeConfig(gid, {
  enabled: true,
  restricted_items: ['rocket.launcher', 'c4', 'lmg.m249'],
  restricted_kits: ['freekit', 'Vip'],
  smart_kit_guard: true,
  punishment_type: 'permban',
  target_scope: 'both',
  inventory_cleanup_mode: 'full_wipe',
  strip_staff_roles: true,
  revoke_ingame_auth: true,
  dm_owner: true,
  native_item_ban: true,
  corpse_cleanup: true,
  discord_ban_message: true,
  ingame_ban_message: true,
});
invalidateSettingsCache(gid);

const ctx = { guildId: gid, userId: '0', guild: { id: gid, name: 'Rusthaven' } };
const jobs = {
  hub: async () => hubPayload(),
  'player-panel': async () => playerPanel.render({ ctx, params: {} }),
  'player-profile': async () => playerProfile.render({ ctx, params: {} }),
  support: async () => support.render({ ctx: { ...ctx, member: { roles: { cache: { has: () => false } } } }, params: {} }),
  shop: async () => shop.render({ ctx, params: { selected: 'ammo_556' } }),
  leaderboards: async () => {
    db.prepare("DELETE FROM players WHERE guild_id = ? AND user_id = '0'").run(gid);
    return leaderboards.render({
      ctx: {
        ...ctx,
        guild: {
          ...ctx.guild,
          members: {
            fetch: async (id) => ({
              id,
              displayName: sampleNames.get(String(id)) ?? 'Player',
              user: { username: sampleNames.get(String(id)) ?? 'Player' },
              roles: { cache: { has: () => false, some: () => false } },
              permissions: { has: () => false },
            }),
          },
        },
      },
      params: { metric: 'kills' },
    });
  },
  'game-setup': async () => gameSetup.render({ ctx, params: {} }),
  'staff-hub': async () => staffHubPayload(),
  'admin-hub': async () => adminHub.render({ ctx, params: {} }),
  'owner-hub': async () => ownerHubPayload(),
  'admin-scope': async () =>
    adminScope.render({
      ctx: {
        guildId: gid,
        userId: previewOwnerId,
        guild: { id: gid, name: 'Rusthaven', ownerId: previewOwnerId, channels: { cache: new Map() } },
        client: null,
      },
      params: { view: 'enforcement', preview: 'ban' },
    }),
  zonehud: async () => zonehud.render({ ctx, params: {} }),
};

function esc(value) {
  return String(value ?? '').replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
}
function svgIconHtml(key) {
  const art = ICON_ART[key];
  if (!art) return '';
  return `<span class="ico"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${art.body}</svg></span>`;
}
function inlineMd(text) {
  let out = esc(text);
  out = out.replace(/&lt;:astro_([a-z0-9_]+):\d+&gt;/g, (match, key) => svgIconHtml(key) || match);
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  out = out.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  return out;
}
function md(text) {
  const parts = String(text ?? '').split(/```\n?([\s\S]*?)```/g);
  let html = '';
  for (let index = 0; index < parts.length; index += 1) {
    if (index % 2 === 1) {
      html += `<pre>${esc(parts[index].replace(/\n$/, ''))}</pre>`;
      continue;
    }
    for (const line of parts[index].split('\n')) {
      if (line.startsWith('> ')) html += `<div class="quote">${inlineMd(line.slice(2))}</div>`;
      else if (line.trim() === '') html += '<div class="gap"></div>';
      else html += `<div>${inlineMd(line)}</div>`;
    }
  }
  return html;
}
function emojiHtml(emoji) {
  if (!emoji) return '';
  const name = typeof emoji === 'string' ? emoji : emoji.name;
  if (!name) return '';
  if (name.startsWith('astro_')) {
    const svg = svgIconHtml(name.slice('astro_'.length));
    if (svg) return svg;
  }
  return `<span class="emoji">${esc(name)}</span>`;
}
function cleanFooter(text) {
  return String(text ?? '').replace(/[\u200B-\u200F\u2060-\u206F\uFEFF]/g, '').replace(/\s+$/g, '');
}
function fileData(payload, url) {
  if (!url) return '';
  if (url.startsWith('attachment://')) {
    const name = url.slice('attachment://'.length);
    const file = (payload.files ?? []).find((entry) => entry.name === name) ?? payload.files?.[0];
    return file?.attachment ? `data:image/png;base64,${Buffer.from(file.attachment).toString('base64')}` : '';
  }
  return url;
}
const styleNames = { 1: 'primary', 2: 'secondary', 3: 'success', 4: 'danger', 5: 'link' };
function controlsHtml(payload) {
  const rows = (payload.components ?? []).map((row) => (row.toJSON ? row.toJSON() : row));
  let html = '';
  for (const row of rows) {
    const items = row.components ?? [];
    const selects = items.filter((item) => item.type === 3);
    if (selects.length > 0) {
      for (const select of selects) {
        const options = (select.options ?? []).map((option) => {
          const optionIcon = emojiHtml(option.emoji);
          const description = option.description ? `<div class="opt-desc">${esc(option.description)}</div>` : '';
          return `<div class="opt${option.default ? ' default' : ''}">${optionIcon ? `<span class="opt-ico">${optionIcon}</span>` : ''}<div class="opt-text"><div class="opt-label">${esc(option.label ?? '')}</div>${description}</div></div>`;
        }).join('');
        html += `<div class="row"><div class="select"><span class="ph">${esc(select.placeholder ?? '')}</span><span class="chev">›</span></div>${options ? `<div class="menu">${options}</div>` : ''}</div>`;
      }
      continue;
    }
    const buttons = items.filter((item) => item.type === 2).map((button) =>
      `<div class="btn ${styleNames[button.style] ?? 'secondary'}${button.disabled ? ' disabled' : ''}">${emojiHtml(button.emoji)}<span>${esc(button.label ?? '')}</span></div>`,
    ).join('');
    if (buttons) html += `<div class="row btns">${buttons}</div>`;
  }
  return html;
}
function fieldsHtml(fields = []) {
  let html = '';
  let group = [];
  const flush = () => {
    if (group.length === 0) return;
    for (let index = 0; index < group.length; index += 3) {
      html += `<div class="frow">${group.slice(index, index + 3).map((field) =>
        `<div class="field inline"><div class="fname">${md(field.name)}</div><div class="fvalue">${md(field.value)}</div></div>`,
      ).join('')}</div>`;
    }
    group = [];
  };
  for (const field of fields) {
    if (field.inline) group.push(field);
    else {
      flush();
      html += `<div class="field"><div class="fname">${md(field.name)}</div><div class="fvalue">${md(field.value)}</div></div>`;
    }
  }
  flush();
  return html;
}
function buildHtml(payload) {
  const embed = payload.embeds[0].toJSON ? payload.embeds[0].toJSON() : payload.embeds[0];
  const color = typeof embed.color === 'number' ? `#${embed.color.toString(16).padStart(6, '0')}` : '#e11d48';
  const image = embed.image?.url ? fileData(payload, embed.image.url) : '';
  const thumb = embed.thumbnail?.url ? fileData(payload, embed.thumbnail.url) : '';
  const footer = embed.footer?.text ? cleanFooter(embed.footer.text) : '';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #313338; }
  body { width: 1080px; padding: 24px 28px 34px; font-family: "Liberation Sans", Arial, sans-serif; color: #dbdee1; }
  .head { display: flex; align-items: center; gap: 16px; }
  .avatar { width: 64px; height: 64px; border-radius: 50%; object-fit: cover; background: #1e1f22; }
  .name { font-size: 27px; font-weight: 700; color: #f2f3f5; display: flex; align-items: center; gap: 10px; }
  .app { font-size: 13px; font-weight: 700; letter-spacing: .4px; background: #5865f2; color: #fff; border-radius: 5px; padding: 3px 7px; line-height: 1; }
  .time { font-size: 20px; font-weight: 400; color: #949ba4; margin-left: 2px; }
  .content { margin-left: 80px; margin-top: 2px; }
  .embed { background: #2b2d31; border-left: 6px solid ${color}; border-radius: 6px; padding: 20px 24px 20px 22px; }
  .etitle { font-size: 27px; line-height: 1.25; font-weight: 700; color: #f2f3f5; margin-bottom: 12px; }
  .edesc { font-size: 23px; line-height: 1.4; color: #dbdee1; margin-bottom: 4px; }
  .gap { height: 12px; }
  .quote { border-left: 4px solid #4e5058; padding-left: 12px; margin: 2px 0; }
  .field { margin-top: 16px; }
  .fname { font-size: 23px; font-weight: 700; color: #f2f3f5; line-height: 1.35; margin-bottom: 6px; }
  .fvalue { font-size: 23px; line-height: 1.4; color: #dbdee1; }
  .frow { display: flex; gap: 30px; align-items: flex-start; }
  .field.inline { flex: 1; min-width: 0; }
  code { font-family: "DejaVu Sans Mono", ui-monospace, monospace; font-size: 0.88em; background: #1e1f22; border-radius: 6px; padding: 2px 7px; color: #dbdee1; }
  pre { font-family: "DejaVu Sans Mono", ui-monospace, monospace; font-size: 20px; line-height: 1.42; background: #1e1f22; border: 1px solid #3f4147; border-radius: 7px; padding: 14px 16px; margin: 8px 0 2px; white-space: pre-wrap; word-break: break-word; color: #dbdee1; }
  b { color: #f2f3f5; font-weight: 700; }
  .eimage { margin-top: 16px; }
  .eimage img { display: block; max-width: 100%; border-radius: 8px; margin: 0 auto; }
  .thumb { float: right; width: 86px; height: 86px; object-fit: contain; margin: 0 0 10px 16px; border-radius: 6px; background: #1e1f22; }
  .efooter { display: flex; align-items: center; gap: 8px; margin-top: 16px; font-size: 19px; color: #949ba4; }
  .flogo { width: 24px; height: 24px; border-radius: 50%; object-fit: cover; }
  .row { margin-top: 13px; }
  .select { height: 68px; background: #1e1f22; border: 1px solid #3f4147; border-radius: 10px; display: flex; align-items: center; justify-content: space-between; padding: 0 22px; font-size: 23px; color: #949ba4; }
  .menu { margin-top: 8px; background: #1e1f22; border: 1px solid #3f4147; border-radius: 10px; padding: 8px; display: flex; flex-direction: column; gap: 4px; }
  .opt { display: flex; align-items: flex-start; gap: 12px; padding: 10px 12px; border-radius: 7px; }
  .opt.default { background: #2b2d31; }
  .opt-ico { width: 28px; height: 28px; display: inline-flex; align-items: center; justify-content: center; flex: none; margin-top: 1px; }
  .opt-ico .ico, .opt-ico .ico svg { width: 26px; height: 26px; }
  .opt-ico .emoji { font-size: 23px; }
  .opt-text { min-width: 0; }
  .opt-label { font-size: 21px; font-weight: 700; color: #f2f3f5; line-height: 1.25; }
  .opt-desc { font-size: 17px; color: #949ba4; line-height: 1.3; margin-top: 2px; }
  .chev { font-size: 40px; line-height: 1; color: #949ba4; transform: translateY(-3px); font-family: Arial, sans-serif; }
  .btns { display: flex; flex-wrap: wrap; gap: 12px; }
  .btn { height: 62px; display: inline-flex; align-items: center; gap: 12px; padding: 0 22px; border-radius: 10px; font-size: 23px; font-weight: 700; color: #fff; white-space: nowrap; }
  .btn.primary { background: #5865f2; }
  .btn.secondary { background: #4e5058; }
  .btn.success { background: #248046; }
  .btn.danger { background: #da373c; }
  .btn.link { background: #4e5058; }
  .btn.disabled { opacity: .55; }
  .ico { width: 27px; height: 27px; display: inline-flex; flex: none; }
  .ico svg { width: 27px; height: 27px; display: block; }
  .etitle .ico, .edesc .ico, .fname .ico, .fvalue .ico { width: 1em; height: 1em; display: inline-block; vertical-align: -0.16em; margin: 0 0.12em; }
  .etitle .ico svg, .edesc .ico svg, .fname .ico svg, .fvalue .ico svg { width: 1em; height: 1em; display: inline-block; vertical-align: -0.16em; }
  .emoji { font-family: "Noto Color Emoji", "Liberation Sans", sans-serif; font-size: 27px; line-height: 1; }
  </style></head><body>
  <div class="head"><img class="avatar" src="${avatarData}"><div class="name">AstroBot <span class="app">APP</span><span class="time">1:36 AM</span></div></div>
  <div class="content">
    <div class="embed">
      ${embed.title ? `<div class="etitle">${md(embed.title)}</div>` : ''}
      ${thumb ? `<img class="thumb" src="${thumb}">` : ''}
      ${embed.description ? `<div class="edesc">${md(embed.description)}</div>` : ''}
      ${fieldsHtml(embed.fields ?? [])}
      ${image ? `<div class="eimage"><img src="${image}"></div>` : ''}
      ${footer ? `<div class="efooter"><img class="flogo" src="${avatarData}"><span>${esc(footer)}</span></div>` : ''}
    </div>
    ${controlsHtml(payload)}
  </div>
  </body></html>`;
}

const chromePath = process.env.CHROME_PATH || 'google-chrome';
const port = Number(process.env.CHROME_PORT || 9333);
const profileDir = path.join(workDir, 'chrome');
let chrome;
let ws;
const results = [];
try {
  chrome = spawn(chromePath, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, 'about:blank',
  ], { stdio: 'ignore' });

  const waitForJson = async (url) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        const response = await fetch(url);
        if (response.ok) return await response.json();
      } catch {
        // Chrome is still starting.
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('Chrome did not start');
  };
  await waitForJson(`http://127.0.0.1:${port}/json/version`);
  const targets = await waitForJson(`http://127.0.0.1:${port}/json/list`);
  const page = targets.find((target) => target.type === 'page');
  if (!page) throw new Error('No Chrome page target found');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  let nextId = 1;
  const pending = new Map();
  ws.on('message', (raw) => {
    const message = JSON.parse(raw.toString());
    if (!message.id || !pending.has(message.id)) return;
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
  });
  const send = (method, params = {}) => {
    const id = nextId++;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  };
  await send('Page.enable');
  await send('Runtime.enable');

  for (const [type, run] of Object.entries(jobs)) {
    const payload = await run();
    const htmlPath = path.join(workDir, `${type}.html`);
    fs.writeFileSync(htmlPath, buildHtml(payload));
    const pngPath = path.join(OUT, `${type}.png`);
    await send('Page.navigate', { url: `file://${htmlPath}` });
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const ready = await send('Runtime.evaluate', {
        expression: `document.readyState === 'complete' && document.fonts.status === 'loaded' && [...document.images].every((image) => image.complete && image.naturalWidth > 0)`,
        returnByValue: true,
      });
      if (ready.result?.value) break;
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    await new Promise((resolve) => setTimeout(resolve, 120));
    const heightResult = await send('Runtime.evaluate', {
      expression: 'Math.ceil(document.documentElement.getBoundingClientRect().height)',
      returnByValue: true,
    });
    const height = Math.max(200, Number(heightResult.result?.value) || 400);
    await send('Emulation.setDeviceMetricsOverride', { width: 1080, height, deviceScaleFactor: 1, mobile: false });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const shot = await send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: 1080, height, scale: 1 },
    });
    fs.writeFileSync(pngPath, Buffer.from(shot.data, 'base64'));
    const bytes = fs.statSync(pngPath).size;
    results.push({ type, path: pngPath, width: 1080, height, bytes });
    console.log('rendered', type, `${1080}x${height}`, bytes);
  }
} finally {
  if (ws) ws.close();
  if (chrome) chrome.kill('SIGKILL');
  setTimeout(() => fs.rmSync(workDir, { recursive: true, force: true }), 100);
}

fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(results, null, 2));

if (upload) {
  const { Client, GatewayIntentBits } = await import('discord.js');
  const { PREVIEW_PANELS, upsertPreview, rebuildPreviewIndex } = await import('../src/services/preview-service.js');
  const { footerStarts } = await import('../src/ui/embed-markers.js');
  const { normalizeStructureName } = await import('../src/services/template-builder.js');
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  await client.login(process.env.DISCORD_TOKEN);
  setBrandLogoUrl(client.user.displayAvatarURL({ extension: 'png', size: 256 }));
  const guild = await client.guilds.fetch(gid);
  await guild.channels.fetch();
  const channel = [...guild.channels.cache.values()].find((entry) => /bot.?previews/i.test(normalizeStructureName(entry.name)));
  if (!channel) throw new Error('There is no #bot-previews channel');
  const existing = await channel.messages.fetch({ limit: 50 });
  for (const entry of PREVIEW_PANELS) {
    const old = existing.find((message) => footerStarts(message.embeds?.[0]?.footer?.text, `AstroBot preview · ${entry.type}`));
    const caption = old?.embeds?.[0]?.description?.slice(0, 2000) ?? null;
    const buffer = fs.readFileSync(path.join(OUT, `${entry.type}.png`));
    const image = {
      url: `data:image/png;base64,${buffer.toString('base64')}`,
      contentType: 'image/png',
      name: 'preview.png',
      size: buffer.length,
    };
    const result = await upsertPreview({ guild, type: entry.type, image, caption, channel });
    console.log(result.created ? 'created' : 'updated', entry.type, result.message.id);
  }
  await rebuildPreviewIndex(channel, guild.id);
  await client.destroy();
}

console.log('Saved preview images to', OUT);
