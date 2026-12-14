import { runtime } from '../core/runtime.js';

/**
 * Clickable slash-command links.
 *
 * Discord renders `</name:COMMAND_ID>` as a command a member can press to fill
 * the input box. The id comes from Discord when the command tree is registered,
 * so it is read once and cached. Without a client (offline checks) or an id, the
 * plain `/name` text is used and every caller still works.
 */

const CACHE_MS = 10 * 60_000;
const idCache = new Map();

function addCommands(ids, collection) {
  for (const command of collection?.values?.() ?? []) {
    if (command?.name && command?.id) ids.set(command.name, command.id);
  }
}

export async function commandIdsFor(guildId = null) {
  const client = runtime.client;
  if (!client?.application) return new Map();

  const key = String(guildId ?? 'global');
  const cached = idCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.ids;

  const ids = new Map();
  // Global commands are the fallback. Guild commands win on a name clash, which
  // is why they are merged second.
  try {
    addCommands(ids, await client.application.commands.fetch());
  } catch {
    // No permission or no login yet: the fallback text is enough.
  }
  if (guildId) {
    try {
      addCommands(ids, await client.application.commands.fetch({ guildId }));
    } catch {
      // A guild without its own commands still gets the global names.
    }
  }

  // An empty answer is not cached, so a fetch that failed before the client was
  // ready is retried on the next open panel.
  if (ids.size > 0) idCache.set(key, { at: Date.now(), ids });
  return ids;
}

export function invalidateCommandLinkCache() {
  idCache.clear();
}

/** `</shop:123>` or a code span with the same name. */
export function commandLink(name, ids = null, sub = null) {
  const path = sub ? `${name} ${String(sub).replaceAll('/', ' ')}` : name;
  const id = ids?.get?.(name);
  return id ? `</${path}:${id}>` : `\`/${path}\``;
}
