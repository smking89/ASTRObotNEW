import { AttachmentBuilder } from 'discord.js';
import { patchGuildSetting } from '../db/repositories/guilds.js';
import { resolveColor } from '../config/colour-words.js';
import { ValidationError } from '../core/errors.js';
import { sanitizeInGameText, stripDiscordMarkdown, stripUnicodeEmoji } from '../utils/text.js';

/**
 * Interactive killfeed/message template builder state.
 *
 * A state is { mode, baseColor, tokens: [{ text, color }] }. In-Game output
 * uses `<#HEX>` tags and never contains Unicode emoji. Discord output keeps
 * emoji and markdown and ignores color tags.
 */

export const BUILDER_MODES = Object.freeze(['in-game', 'discord']);

export const CORE_PLACEHOLDERS = Object.freeze([
  '{KillerPlayerName}',
  '{VictimPlayerName}',
  '{Weapon}',
  '{Distance}',
  '{Grid}',
  '{verb}',
  '{KillerClanTag}',
  '{VictimClanTag}',
  '{KillerBadge}',
  '{VictimBadge}',
  '{KillerTeamTag}',
  '{VictimTeamTag}',
]);

export const CONNECTORS = Object.freeze([
  'killed',
  'from',
  'at',
  'with',
  'streak:',
  'K/D:',
  '|',
  '•',
  '»',
  '(',
  ')',
]);

export const DISCORD_EMOJIS = Object.freeze(['💀', '🔫', '🎯', '🏆', '🔥', '💰', '📍']);

export const STAT_TOKENS = Object.freeze([
  '{KillerKD}',
  '{KillerKills}',
  '{KillerDeaths}',
  '{KillerCurrentStreak}',
  '{KillerBestStreak}',
  '{VictimKD}',
  '{VictimKills}',
  '{VictimDeaths}',
  '{KillerPvPKD}',
  '{KillerPvEKD}',
]);

export const ECONOMY_TOKENS = Object.freeze([
  '{Stolen}',
  '{Currency}',
  '{KillerWallet}',
  '{VictimWallet}',
  '{KillerLevel}',
  '{KillerRank}',
  '{KillerRivalPoints}',
  '{Server}',
  '{time}',
]);

export const COLOR_PRESETS = Object.freeze([
  { label: 'Red #FF5555', value: '#FF5555', description: 'Red' },
  { label: 'Gold #FFD700', value: '#FFD700', description: 'Gold' },
  { label: 'Lime #55FF55', value: '#55FF55', description: 'Lime' },
  { label: 'Cyan #55FFFF', value: '#55FFFF', description: 'Cyan' },
  { label: 'Orange #FFAA00', value: '#FFAA00', description: 'Orange' },
  { label: 'Purple #AA55FF', value: '#AA55FF', description: 'Purple' },
  { label: 'White #FFFFFF', value: '#FFFFFF', description: 'White' },
  { label: 'Gray #AAAAAA', value: '#AAAAAA', description: 'Gray' },
  { label: 'Custom Hex...', value: 'custom', description: 'Type any hex colour' },
]);

/** Dummy kill used by the live preview. */
export const PREVIEW_DATA = Object.freeze({
  KillerPlayerName: 'AstroKing',
  VictimPlayerName: 'Bob',
  KillerClanTag: '[CLAN]',
  VictimClanTag: '[RIVALS]',
  KillerTeamTag: 'CLAN',
  VictimTeamTag: 'RIVALS',
  KillerBadge: 'Gold',
  VictimBadge: 'Silver',
  KillerClanName: 'Astro Clan',
  VictimClanName: 'Rivals',
  KillerTeamName: 'Astro Clan',
  VictimTeamName: 'Rivals',
  Weapon: 'AK-47',
  weapon: 'AK-47',
  Distance: '142m',
  distance: '142m',
  Grid: 'G7',
  grid: 'G7',
  verb: 'killed',
  Server: 'Astro 3X',
  server: 'Astro 3X',
  time: '20:30',
  KillerKD: '3.42',
  VictimKD: '1.18',
  KillerKills: '120',
  KillerDeaths: '35',
  KillerCurrentStreak: '7',
  KillerBestStreak: '14',
  VictimKills: '59',
  VictimDeaths: '50',
  VictimCurrentStreak: '2',
  VictimBestStreak: '6',
  KillerPvPKD: '2.80',
  KillerPvEKD: '4.10',
  KillerPvPKills: '96',
  KillerPvPDeaths: '34',
  VictimPvPKills: '44',
  VictimPvPDeaths: '37',
  VictimPvPKD: '1.19',
  KillerPvEKills: '24',
  KillerPvEDeaths: '1',
  VictimPvEKills: '15',
  VictimPvEDeaths: '13',
  VictimPvEKD: '1.15',
  KillerStreak: '7',
  VictimStreak: '2',
  Stolen: '1,250',
  Currency: 'coins',
  KillerWallet: '12,400',
  VictimWallet: '8,750',
  KillerLevel: '42',
  KillerRank: 'Gold',
  KillerRivalPoints: '310',
  KillerXP: '9,500',
  VictimXP: '4,200',
  VictimLevel: '27',
  VictimRank: 'Silver',
  VictimRivalPoints: '120',
});

const T = (text, color = null) => ({ text, color });

/** Starter presets for each target mode. */
export const BUILDER_PRESETS = Object.freeze({
  'in-game': Object.freeze([
    {
      id: 'classic',
      label: 'Classic killfeed',
      tokens: [
        T('{KillerClanTag}', '#AAAAAA'),
        T('{KillerPlayerName}', '#FFD700'),
        T('killed'),
        T('{VictimPlayerName}', '#FF5555'),
        T('from'),
        T('{Distance}', '#55FFFF'),
        T('('),
        T('{Weapon}', '#55FF55'),
        T(')'),
      ],
    },
    {
      id: 'distance-kd',
      label: 'Distance and K/D',
      tokens: [
        T('{KillerPlayerName}', '#FFD700'),
        T('killed'),
        T('{VictimPlayerName}', '#FF5555'),
        T('from'),
        T('{Distance}', '#55FFFF'),
        T('K/D:'),
        T('{KillerKD}', '#55FF55'),
      ],
    },
    {
      id: 'ranked',
      label: 'Ranked badge',
      tokens: [
        T('{KillerBadge}', '#FFAA00'),
        T('{KillerPlayerName}', '#FFD700'),
        T('killed'),
        T('{VictimPlayerName}', '#FF5555'),
        T('{Weapon}', '#55FFFF'),
      ],
    },
    {
      id: 'minimal',
      label: 'Minimal',
      tokens: [T('{KillerPlayerName}', '#FFD700'), T('killed'), T('{VictimPlayerName}', '#FF5555')],
    },
    {
      id: 'full-stats',
      label: 'Full stats',
      tokens: [
        T('{KillerPlayerName}', '#FFD700'),
        T('killed'),
        T('{VictimPlayerName}', '#FF5555'),
        T('|'),
        T('K/D:'),
        T('{KillerKD}', '#55FF55'),
        T('|'),
        T('streak:'),
        T('{KillerCurrentStreak}', '#FFAA00'),
      ],
    },
    {
      id: 'wallet',
      label: 'Wallet and steal',
      tokens: [
        T('{KillerPlayerName}', '#FFD700'),
        T('killed'),
        T('{VictimPlayerName}', '#FF5555'),
        T('stole'),
        T('{Stolen}', '#FFAA00'),
        T('{Currency}', '#55FF55'),
      ],
    },
    {
      id: 'grid',
      label: 'Grid and weapon',
      tokens: [
        T('{KillerPlayerName}', '#FFD700'),
        T('killed'),
        T('{VictimPlayerName}', '#FF5555'),
        T('at'),
        T('{Grid}', '#55FFFF'),
        T('with'),
        T('{Weapon}', '#55FF55'),
      ],
    },
  ]),
  discord: Object.freeze([
    {
      id: 'classic',
      label: 'Discord classic',
      tokens: [
        T('💀'),
        T('**{KillerClanTag}**'),
        T('**{KillerPlayerName}**'),
        T('killed'),
        T('**{VictimPlayerName}**'),
        T('from'),
        T('{Distance}'),
        T('('),
        T('{Weapon}'),
        T(')'),
      ],
    },
    {
      id: 'bold-duel',
      label: 'Bold duel',
      tokens: [
        T('**{KillerPlayerName}**'),
        T('killed'),
        T('**{VictimPlayerName}**'),
        T('from'),
        T('{Distance}'),
        T('('),
        T('{Weapon}'),
        T(')'),
      ],
    },
    {
      id: 'streak',
      label: 'Trophy streak',
      tokens: [
        T('🏆'),
        T('**{KillerPlayerName}**'),
        T('streak:'),
        T('{KillerCurrentStreak}'),
        T('|'),
        T('K/D:'),
        T('{KillerKD}'),
      ],
    },
    {
      id: 'bounty',
      label: 'Bounty hunt',
      tokens: [
        T('🎯'),
        T('**{KillerPlayerName}**'),
        T('killed'),
        T('**{VictimPlayerName}**'),
        T('stole'),
        T('{Stolen}'),
        T('{Currency}'),
        T('💰'),
      ],
    },
    {
      id: 'minimal',
      label: 'Minimal arrows',
      tokens: [T('**{KillerPlayerName}**'), T('»'), T('**{VictimPlayerName}**'), T('|'), T('{Weapon}')],
    },
    {
      id: 'full-stats',
      label: 'Full Discord stats',
      tokens: [
        T('{KillerPlayerName}'),
        T('💀'),
        T('{VictimPlayerName}'),
        T('|'),
        T('🎯'),
        T('K/D:'),
        T('{KillerKD}'),
        T('|'),
        T('🔥'),
        T('streak:'),
        T('{KillerCurrentStreak}'),
        T('|'),
        T('📍'),
        T('{Grid}'),
      ],
    },
    {
      id: 'clan-clash',
      label: 'Clan clash',
      tokens: [
        T('{KillerClanTag}'),
        T('**{KillerPlayerName}**'),
        T('🎯'),
        T('{VictimClanTag}'),
        T('**{VictimPlayerName}**'),
        T('from'),
        T('{Distance}'),
      ],
    },
  ]),
});

const docs = new Map();
const docKey = (guildId, userId) => `${guildId}:${userId}`;

export function normalizeMode(value) {
  return String(value) === 'discord' ? 'discord' : 'in-game';
}

/** Normalises one colour to #RRGGBB, or returns null when empty. */
export function normalizeHex(value, fallback = null) {
  const raw = String(value ?? '').trim();
  if (!raw) return fallback;
  try {
    return resolveColor(raw).hex.toUpperCase();
  } catch {
    return fallback;
  }
}

export function parseBuilderHex(value) {
  const raw = String(value ?? '').trim();
  if (!raw) throw new ValidationError('Enter a hex colour like #FFD700.');
  const withHash = raw.startsWith('#') ? raw : `#${raw}`;
  if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(withHash)) {
    throw new ValidationError('Use a hex colour like #FFD700, or a colour name like gold.');
  }
  const resolved = normalizeHex(withHash, null);
  if (!resolved) throw new ValidationError('That colour is not valid.');
  return resolved;
}

function presetFor(mode, id) {
  const list = BUILDER_PRESETS[normalizeMode(mode)];
  return list.find((entry) => entry.id === id) ?? list[0];
}

export function presetTokens(mode, id = null) {
  const preset = presetFor(mode, id);
  return preset.tokens.map((token) => ({ ...token }));
}

function freshDoc(mode = 'in-game') {
  return {
    state: { mode: normalizeMode(mode), baseColor: '#FFFFFF', tokens: presetTokens(mode) },
    history: [],
    brush: 'token',
  };
}

export function getBuilderDoc(guildId, userId) {
  const key = docKey(guildId, userId);
  if (!docs.has(key)) docs.set(key, freshDoc('in-game'));
  return docs.get(key);
}

/** The stored state JSON: { mode, baseColor, tokens }. */
export function getBuilderState(guildId, userId) {
  return getBuilderDoc(guildId, userId).state;
}

export function resetBuilderState(guildId, userId, mode = 'in-game') {
  docs.set(docKey(guildId, userId), freshDoc(mode));
  return getBuilderDoc(guildId, userId).state;
}

function pushHistory(doc) {
  doc.history.push({ ...doc.state, tokens: doc.state.tokens.map((token) => ({ ...token })) });
  if (doc.history.length > 40) doc.history.shift();
}

export function setBuilderMode(guildId, userId, mode) {
  const doc = getBuilderDoc(guildId, userId);
  const next = normalizeMode(mode);
  if (doc.state.mode === next) return doc.state;
  pushHistory(doc);
  doc.state.mode = next;
  if (next === 'in-game') {
    doc.state.tokens = doc.state.tokens
      .map((token) => ({ text: stripUnicodeEmoji(token.text).trim(), color: token.color ?? null }))
      .filter((token) => token.text.length > 0);
    doc.state.baseColor = normalizeHex(doc.state.baseColor, '#FFFFFF');
  }
  return doc.state;
}

export function loadBuilderPreset(guildId, userId, mode, presetId) {
  const doc = getBuilderDoc(guildId, userId);
  pushHistory(doc);
  doc.state = { mode: normalizeMode(mode), baseColor: '#FFFFFF', tokens: presetTokens(mode, presetId) };
  return doc.state;
}

export function addBuilderToken(guildId, userId, text, color = null) {
  const doc = getBuilderDoc(guildId, userId);
  let value = String(text ?? '');
  if (doc.state.mode === 'in-game') value = sanitizeInGameText(value);
  if (!value) return doc.state;
  pushHistory(doc);
  doc.state.tokens.push({
    text: value,
    color: doc.state.mode === 'in-game' ? normalizeHex(color, null) : null,
  });
  return doc.state;
}

export function setBuilderBrush(guildId, userId, brush) {
  const doc = getBuilderDoc(guildId, userId);
  doc.brush = brush === 'base' ? 'base' : 'token';
  return doc.brush;
}

export function setBuilderHexColor(guildId, userId, hex) {
  const doc = getBuilderDoc(guildId, userId);
  const color = parseBuilderHex(hex);
  if (doc.state.mode !== 'in-game') return { target: 'none', color: null };
  pushHistory(doc);
  if (doc.brush === 'base') {
    doc.state.baseColor = color;
    return { target: 'base', color };
  }
  const last = [...doc.state.tokens].reverse().find((token) => token.text !== '\n');
  if (!last) {
    doc.state.baseColor = color;
    return { target: 'base', color };
  }
  last.color = color;
  return { target: 'last', color };
}

export function undoBuilder(guildId, userId) {
  const doc = getBuilderDoc(guildId, userId);
  const previous = doc.history.pop();
  if (!previous) return false;
  doc.state = previous;
  return true;
}

export function clearBuilderHistory(guildId, userId) {
  getBuilderDoc(guildId, userId).history = [];
}

/** True when a space belongs between the visible text before and the next token. */
export function needsSpaceBetween(previous, next) {
  if (!previous || !next) return false;
  if (previous.endsWith('\n') || next.startsWith('\n')) return false;
  if (/\s$/.test(previous) || /^\s/.test(next)) return false;
  if (/^[,.;:!?)\]]/.test(next)) return false;
  if (/[(\[]$/.test(previous)) return false;
  return true;
}

function cleanTokenText(text, mode) {
  const raw = String(text ?? '');
  if (mode !== 'in-game') return raw;
  return sanitizeInGameText(raw);
}

function assemble(tokens, mode, baseColor, { wrap = false, replacer = null } = {}) {
  const base = normalizeHex(baseColor, '#FFFFFF');
  const segments = [];
  let output = '';
  // Colours are stored as #RRGGBB, so the Rust tag is `<` + colour + `>`.
  if (wrap && mode === 'in-game' && base !== '#FFFFFF') output += `<${base}>`;
  let previous = '';

  for (const token of tokens) {
    let text = cleanTokenText(token?.text, mode);
    if (replacer) text = replacer(text);
    if (!text) continue;
    const spacer = needsSpaceBetween(previous, text);
    if (spacer) {
      segments.push({ text: ' ', color: mode === 'in-game' ? base : null });
      output += ' ';
    }
    const color = mode === 'in-game' ? normalizeHex(token?.color, null) : null;
    if (wrap && color && color !== base) {
      output += `<${color}>${text}<${base}>`;
    } else {
      output += text;
    }
    segments.push({ text, color: mode === 'in-game' ? (color ?? base) : null });
    previous = text;
  }
  return { output, segments };
}

/** The exact string saved to the database. */
export function compileBuilder(state) {
  const mode = normalizeMode(state?.mode);
  const tokens = Array.isArray(state?.tokens) ? state.tokens : [];
  return assemble(tokens, mode, state?.baseColor, { wrap: true }).output;
}

function replacePreviewPlaceholders(text) {
  return String(text ?? '').replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(PREVIEW_DATA, key) ? PREVIEW_DATA[key] : match,
  );
}

/** Preview text plus colored segments for the live mock card. */
export function previewBuilder(state) {
  const mode = normalizeMode(state?.mode);
  const tokens = Array.isArray(state?.tokens) ? state.tokens : [];
  const { output, segments } = assemble(tokens, mode, state?.baseColor, {
    wrap: false,
    replacer: replacePreviewPlaceholders,
  });
  if (mode === 'discord') {
    return {
      mode,
      text: output,
      display: stripDiscordMarkdown(output),
      segments: segments.map((segment) => ({ ...segment, text: stripDiscordMarkdown(segment.text) })),
    };
  }
  return { mode, text: output, display: output, segments };
}

/** Renders the preview as a PNG so In-Game hex choices are visible. */
export function renderBuilderPreviewImage(preview, state) {
  try {
    // Imported lazily so the builder still works if the native canvas fails.
    return renderWithCanvas(preview, state);
  } catch {
    return null;
  }
}

let canvasModule = null;
let fontsReady = false;
function renderWithCanvas(preview, state) {
  if (!canvasModule) {
    // Synchronous require via createRequire is not available in ESM; the
    // caller uses renderBuilderPreviewImageAsync instead.
    return null;
  }
  if (!fontsReady && canvasModule.GlobalFonts) {
    fontsReady = true;
    try {
      canvasModule.GlobalFonts.registerFromPath('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 'AstroBuilderBold');
    } catch {
      // System fonts are fine.
    }
    try {
      canvasModule.GlobalFonts.registerFromPath('/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf', 'AstroBuilderEmoji');
    } catch {
      // Emoji fall back to the system font.
    }
  }
  const { createCanvas } = canvasModule;
  const width = 960;
  const lineHeight = 38;
  const maxTextWidth = width - 76;
  const ctxProbe = createCanvas(10, 10).getContext('2d');
  const font = (size = 26) => `${size}px ${fontsReady ? 'AstroBuilderBold, AstroBuilderEmoji' : 'sans-serif'}`;
  ctxProbe.font = font();

  // Wrap the visible preview on spaces while keeping each segment's colour.
  const lines = [[]];
  let lineWidth = 0;
  const pushChunk = (text, color) => {
    const pieces = String(text).match(/\n|[^\S\n]+|[^\s]+/g) ?? [];
    for (const piece of pieces) {
      if (piece === '\n') {
        lines.push([]);
        lineWidth = 0;
        continue;
      }
      const pieceWidth = ctxProbe.measureText(piece).width;
      if (lineWidth + pieceWidth > maxTextWidth && lines[lines.length - 1].length > 0 && !/^\s+$/.test(piece)) {
        lines.push([]);
        lineWidth = 0;
        if (/^\s+$/.test(piece)) continue;
      }
      lines[lines.length - 1].push({ text: piece, color: color ?? '#FFFFFF', width: pieceWidth });
      lineWidth += pieceWidth;
    }
  };
  for (const segment of preview?.segments ?? []) pushChunk(segment.text, segment.color);

  const colors = [...new Set((preview?.segments ?? []).filter((s) => s.color).map((s) => s.color))];
  const height = Math.max(150, 92 + lines.length * lineHeight + (preview.mode === 'in-game' ? 44 : 8));
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0d1320';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#1b2740';
  ctx.beginPath();
  ctx.roundRect(14, 14, width - 28, height - 28, 16);
  ctx.fill();

  ctx.fillStyle = preview.mode === 'in-game' ? '#55FFFF' : '#8fb6ff';
  ctx.font = font(17);
  ctx.fillText(preview.mode === 'in-game' ? 'IN-GAME PREVIEW' : 'DISCORD PREVIEW', 36, 48);

  ctx.font = font(25);
  lines.forEach((line, index) => {
    let x = 36;
    const y = 84 + index * lineHeight;
    for (const chunk of line) {
      ctx.fillStyle = chunk.color;
      ctx.fillText(chunk.text, x, y);
      x += chunk.width;
    }
  });

  if (preview.mode === 'in-game' && colors.length > 0) {
    let chipX = 36;
    const chipY = height - 38;
    ctx.font = font(13);
    for (const color of colors.slice(0, 10)) {
      ctx.fillStyle = color;
      ctx.fillRect(chipX, chipY, 14, 14);
      ctx.fillStyle = '#93a4c0';
      ctx.fillText(color, chipX + 19, chipY + 12);
      chipX += 19 + ctx.measureText(color).width + 16;
    }
  }
  return canvas.toBuffer('image/png');
}

/** Sets the native canvas module once, from the async import in the panel. */
export function setBuilderCanvasModule(module) {
  canvasModule = module ?? null;
}

export async function loadBuilderCanvas() {
  if (canvasModule) return canvasModule;
  try {
    canvasModule = await import('@napi-rs/canvas');
  } catch {
    canvasModule = null;
  }
  return canvasModule;
}

export function builderPreviewAttachment(buffer) {
  return new AttachmentBuilder(buffer, { name: 'builder-preview.png' });
}

/** Saves the compiled output to the matching killfeed layout setting. */
export function saveBuilderTemplate(guildId, userId, { actorId = null } = {}) {
  const state = getBuilderState(guildId, userId);
  const compiled = compileBuilder(state);
  if (!compiled.trim()) throw new ValidationError('Add at least one token or word before saving.');
  const path = state.mode === 'in-game' ? 'killfeed.gameChatLayout' : 'killfeed.layout';
  const { settings } = patchGuildSetting(guildId, path, compiled, { actorId: actorId ?? userId });
  return {
    compiled,
    path,
    label: state.mode === 'in-game' ? 'In-Game killfeed layout' : 'Discord killfeed layout',
    state: { ...state, tokens: state.tokens.map((token) => ({ ...token })) },
    settings,
  };
}

export function presetLabel(mode, id) {
  return presetFor(mode, id).label;
}
