import { ValidationError } from '../core/errors.js';
import { CUSTOM_EVENT_TYPES, eventDef, saveCustomEventConfig } from './custom-event-service.js';

function stripComment(line) {
  let quote = null;
  let depth = 0;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quote) {
      if (char === '\\' && quote === '"') {
        index += 1;
        continue;
      }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '{' || char === '[') depth += 1;
    else if (char === '}' || char === ']') depth = Math.max(0, depth - 1);
    else if (char === '#' && depth === 0 && (index === 0 || /\s/.test(line[index - 1]))) {
      return line.slice(0, index);
    }
  }
  return line;
}

function splitTopLevel(text, separator) {
  const parts = [];
  let quote = null;
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === '\\' && quote === '"') {
        index += 1;
        continue;
      }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '{' || char === '[') depth += 1;
    else if (char === '}' || char === ']') depth -= 1;
    else if (char === separator && depth === 0) {
      parts.push(text.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts;
}

function splitMapping(text) {
  let quote = null;
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === '\\' && quote === '"') {
        index += 1;
        continue;
      }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '{' || char === '[') depth += 1;
    else if (char === '}' || char === ']') depth -= 1;
    else if (char === ':' && depth === 0 && (index === text.length - 1 || /\s/.test(text[index + 1]))) {
      const key = text.slice(0, index).trim().replace(/^["']|["']$/g, '');
      const rest = text.slice(index + 1).trim();
      if (!key) return null;
      return { key, rest };
    }
  }
  return null;
}

function parseQuoted(text) {
  if (text.startsWith('"')) {
    try {
      return JSON.parse(text);
    } catch {
      throw new ValidationError('YAML has an invalid double-quoted string.');
    }
  }
  return text.slice(1, -1).replaceAll("''", "'");
}

function parseScalar(text) {
  const value = text.trim();
  if (!value) return null;
  if (value.startsWith('"') || value.startsWith("'")) {
    if (value.length < 2 || !value.endsWith(value[0])) throw new ValidationError('YAML has an unclosed quoted string.');
    return parseQuoted(value);
  }
  if (value.startsWith('{')) {
    if (!value.endsWith('}')) throw new ValidationError('YAML inline map is missing a closing brace.');
    const inner = value.slice(1, -1).trim();
    const result = {};
    if (!inner) return result;
    for (const entry of splitTopLevel(inner, ',')) {
      if (!entry) continue;
      const pair = splitMapping(entry);
      if (!pair) throw new ValidationError(`YAML inline map entry is invalid: ${entry}`);
      result[pair.key] = parseScalar(pair.rest);
    }
    return result;
  }
  if (value.startsWith('[')) {
    if (!value.endsWith(']')) throw new ValidationError('YAML inline list is missing a closing bracket.');
    const inner = value.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevel(inner, ',').filter(Boolean).map((entry) => parseScalar(entry));
  }
  if (/^(?:true|yes|on)$/i.test(value)) return true;
  if (/^(?:false|no|off)$/i.test(value)) return false;
  if (/^(?:null|~)$/i.test(value)) return null;
  if (/^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return value;
}

function looksLikeMapping(text) {
  return Boolean(splitMapping(text));
}

function parseYamlLines(source) {
  const rawLines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  const lines = [];
  for (let lineNumber = 0; lineNumber < rawLines.length; lineNumber += 1) {
    const raw = rawLines[lineNumber];
    if (/^\s*\t/.test(raw)) throw new ValidationError(`YAML line ${lineNumber + 1} uses a tab. Use spaces for indent.`);
    const cleaned = stripComment(raw).replace(/\s+$/, '');
    if (!cleaned.trim() || /^(?:---|\.\.\.)$/.test(cleaned.trim())) continue;
    const indent = cleaned.length - cleaned.trimStart().length;
    lines.push({ indent, text: cleaned.trim(), number: lineNumber + 1 });
  }
  if (lines.length === 0) throw new ValidationError('The config is empty.');
  return lines;
}

function parseBlock(lines, index, indent) {
  const first = lines[index];
  if (first.text === '-' || first.text.startsWith('- ')) return parseSequence(lines, index, indent);
  return parseMapping(lines, index, indent);
}

function parseMapping(lines, index, indent) {
  const result = {};
  let cursor = index;
  while (cursor < lines.length) {
    const line = lines[cursor];
    if (line.indent < indent) break;
    if (line.indent > indent) throw new ValidationError(`YAML line ${line.number} has unexpected indent.`);
    if (line.text === '-' || line.text.startsWith('- ')) break;
    const pair = splitMapping(line.text);
    if (!pair) throw new ValidationError(`YAML line ${line.number} is not a key: value pair.`);
    cursor += 1;
    if (pair.rest === '|' || pair.rest === '>') {
      const parts = [];
      while (cursor < lines.length && lines[cursor].indent > indent) {
        parts.push(lines[cursor].text);
        cursor += 1;
      }
      result[pair.key] = pair.rest === '|' ? parts.join('\n') : parts.join(' ');
    } else if (!pair.rest) {
      if (cursor < lines.length && lines[cursor].indent > indent) {
        [result[pair.key], cursor] = parseBlock(lines, cursor, lines[cursor].indent);
      } else {
        result[pair.key] = null;
      }
    } else {
      result[pair.key] = parseScalar(pair.rest);
    }
  }
  return [result, cursor];
}

function parseSequence(lines, index, indent) {
  const result = [];
  let cursor = index;
  while (cursor < lines.length) {
    const line = lines[cursor];
    if (line.indent < indent) break;
    if (line.indent !== indent || !(line.text === '-' || line.text.startsWith('- '))) break;
    const rest = line.text.slice(1).trim();
    cursor += 1;
    if (!rest) {
      if (cursor < lines.length && lines[cursor].indent > indent) {
        let value;
        [value, cursor] = parseBlock(lines, cursor, lines[cursor].indent);
        result.push(value);
      } else {
        result.push(null);
      }
      continue;
    }
    if (looksLikeMapping(rest) && !rest.startsWith('{')) {
      const pair = splitMapping(rest);
      const item = {};
      if (!pair.rest) {
        if (cursor < lines.length && lines[cursor].indent > indent) {
          [item[pair.key], cursor] = parseBlock(lines, cursor, lines[cursor].indent);
        } else {
          item[pair.key] = null;
        }
      } else {
        item[pair.key] = parseScalar(pair.rest);
      }
      while (cursor < lines.length && lines[cursor].indent > indent && !lines[cursor].text.startsWith('- ')) {
        const childIndent = lines[cursor].indent;
        const extraStart = cursor;
        let extra;
        [extra, cursor] = parseMapping(lines, cursor, childIndent);
        Object.assign(item, extra);
        if (cursor === extraStart) break;
      }
      result.push(item);
    } else {
      result.push(parseScalar(rest));
    }
  }
  return [result, cursor];
}

/** Parses the documented JSON or YAML event configuration subset. */
export function parseEventConfigDocument(text) {
  const source = String(text ?? '').trim();
  if (!source) throw new ValidationError('Paste a YAML or JSON event config first.');
  if (source.startsWith('{') || source.startsWith('[')) {
    try {
      return JSON.parse(source);
    } catch (error) {
      throw new ValidationError(`JSON config is invalid: ${error.message}`);
    }
  }
  const lines = parseYamlLines(source);
  const [parsed, cursor] = parseBlock(lines, 0, lines[0].indent);
  if (cursor < lines.length) throw new ValidationError(`YAML line ${lines[cursor].number} could not be read.`);
  return parsed;
}

const TOP_LEVEL_KEYS = new Set([
  'enabled',
  'prize',
  'durationMinutes',
  'duration_minutes',
  'radius',
  'channelId',
  'channel_id',
  'center',
  'start',
  'finish',
  'options',
]);

function eventPatchFromBlock(block) {
  if (!block || typeof block !== 'object' || Array.isArray(block)) {
    throw new ValidationError('An event config block must be a key: value map.');
  }
  const patch = {};
  const options = {};
  if (block.options && typeof block.options === 'object' && !Array.isArray(block.options)) {
    Object.assign(options, block.options);
  }
  for (const [key, value] of Object.entries(block)) {
    if (key === 'options') continue;
    if (!TOP_LEVEL_KEYS.has(key)) {
      options[key] = value;
      continue;
    }
    if (key === 'enabled') patch.enabled = Boolean(value);
    else if (key === 'prize') patch.prize = Math.max(0, Math.trunc(Number(value) || 0));
    else if (key === 'durationMinutes' || key === 'duration_minutes') {
      patch.durationMinutes = Math.max(1, Math.min(720, Math.trunc(Number(value) || 30)));
    } else if (key === 'radius') patch.radius = Math.max(1, Math.min(100, Number(value) || 10));
    else if (key === 'channelId' || key === 'channel_id') patch.channelId = value ? String(value) : null;
    else if (key === 'center' || key === 'start' || key === 'finish') {
      if (value === null) patch[key] = null;
      else if (typeof value === 'object' && [value.x, value.y, value.z].every((entry) => Number.isFinite(Number(entry)))) {
        patch[key] = { x: Number(value.x), y: Number(value.y), z: Number(value.z) };
      } else {
        throw new ValidationError(`${key} needs x, y and z numbers.`);
      }
    }
  }
  if (Object.keys(options).length > 0) patch.options = options;
  return patch;
}

/**
 * Imports YAML/JSON config text into one event or every event block in the
 * document. Returns the saved configs so callers can report the result.
 */
export function importEventConfigText({ guildId, type = null, text } = {}) {
  const parsed = parseEventConfigDocument(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ValidationError('The config must be a map of event settings.');
  }
  const eventKeys = CUSTOM_EVENT_TYPES.filter((entry) => entry !== 'booth' && parsed[entry] && typeof parsed[entry] === 'object');
  const entries = [];
  if (eventKeys.length > 0) {
    for (const key of eventKeys) entries.push([key, parsed[key]]);
  } else {
    const selected = String(type ?? '').trim();
    if (!selected || !eventDef(selected) || eventDef(selected).booth) {
      throw new ValidationError('Choose which event this YAML/JSON settings block belongs to.');
    }
    entries.push([selected, parsed]);
  }
  const imported = [];
  for (const [eventType, block] of entries) {
    const saved = saveCustomEventConfig(guildId, eventType, eventPatchFromBlock(block));
    imported.push({ type: eventType, config: saved });
  }
  return { imported, count: imported.length };
}
