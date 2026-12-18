import { createLogger } from '../core/logger.js';
import { ValidationError } from '../core/errors.js';
import { listServers } from '../db/repositories/servers.js';
import { recordZoneHudEvent } from '../db/repositories/zone-huds.js';

const log = createLogger('zone-hud');

/** `encodeZoneName` keeps a zone name inside a Discord customId value. */
export function encodeZoneName(name) {
  return Buffer.from(String(name ?? ''), 'utf8').toString('base64url');
}

export function decodeZoneName(value) {
  try {
    return Buffer.from(String(value ?? ''), 'base64url').toString('utf8');
  } catch {
    return '';
  }
}

export function logZoneHudEvent({
  guildId,
  serverId = '',
  templateId = null,
  zoneName = null,
  actorId = null,
  action,
  detail = null,
}) {
  recordZoneHudEvent({ guildId, serverId, templateId, zoneName, actorId, action, detail });
  log.info(
    `${action}${templateId ? ` hud=${templateId}` : ''}${zoneName ? ` zone="${zoneName}"` : ''} guild=${guildId}${serverId ? ` server=${serverId}` : ''}${detail ? ` (${detail})` : ''}`,
  );
}

/** Server rows available for HUD storage in one guild. */
export function listZoneHudServers(guildId) {
  return listServers(guildId).map((row) => ({
    id: row.id,
    label: row.label || row.id,
    enabled: Boolean(row.enabled),
  }));
}

const SERVER_TOKEN_SPACE = 36 ** 5;

function serverTokenForId(serverId) {
  const text = String(serverId ?? '');
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return (hash % SERVER_TOKEN_SPACE).toString(36).padStart(5, '0');
}

/** Stable short custom-id token for a server row (does not shift when other servers change). */
export function zoneHudServerToken(guildId, serverId) {
  const wanted = String(serverId ?? '');
  if (!wanted) return '';
  return listZoneHudServers(guildId).some((entry) => entry.id === wanted) ? serverTokenForId(wanted) : '';
}

export function zoneHudServerIdFromToken(guildId, token) {
  const wanted = String(token ?? '');
  if (!wanted) return '';
  return listZoneHudServers(guildId).find((entry) => serverTokenForId(entry.id) === wanted)?.id ?? '';
}

export function assertConnectionScope(serverId, connection) {
  const scope = String(serverId ?? '');
  const connectionServerId = connection?.serverId;
  if (scope && connectionServerId != null && String(connectionServerId) !== scope) {
    throw new ValidationError('The selected Rust server is not connected. Open /zonehud and pick the server again.');
  }
}

/** Picks the selected Rust server, or one connected server when none is given. */
export function resolveZoneHudServerId({ guildId, requestedServerId = null, manager = null }) {
  const servers = listZoneHudServers(guildId);
  let serverId = String(requestedServerId ?? '').trim();
  if (serverId && servers.length > 0 && !servers.some((entry) => entry.id === serverId)) serverId = '';
  if (!serverId && manager) {
    let connections = [];
    if (typeof manager.connectionsFor === 'function') connections = manager.connectionsFor(guildId) ?? [];
    else if (typeof manager.connectionFor === 'function') {
      const one = manager.connectionFor(guildId);
      if (one) connections = [one];
    }
    if (connections.length === 1) serverId = String(connections[0]?.serverId ?? '');
    else if (connections.length > 1) {
      const chosen = connections.find((entry) => entry.connected) ?? connections[0];
      serverId = String(chosen?.serverId ?? '');
    }
  }
  if (!serverId && servers.length > 0) serverId = servers[0].id;
  return serverId;
}

/** Returns the RCON connection for one server scope, never another server's link. */
export function zoneHudConnectionFor({ guildId, serverId = '', manager = null }) {
  if (!manager) return null;
  const wanted = String(serverId ?? '');
  if (typeof manager.connectionsFor === 'function') {
    const connections = manager.connectionsFor(guildId) ?? [];
    if (connections.length === 0) return null;
    const match = connections.find((entry) => String(entry.serverId ?? '') === wanted);
    if (match) return match;
    if (!wanted && connections.length === 1) return connections[0];
    return null;
  }
  if (typeof manager.connectionFor !== 'function') return null;
  const single = manager.connectionFor(guildId) ?? null;
  if (!single) return null;
  if (wanted && single.serverId != null && String(single.serverId) !== wanted) return null;
  if (wanted && single.serverId == null) return null;
  return single;
}
