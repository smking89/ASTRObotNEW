import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { captureStructure, restoreStructure } from './guild-snapshot.js';
import { exportGuild, importGuild } from './backup-service.js';
import { ValidationError } from '../core/errors.js';

/**
 * One file for a whole server: roles, categories, channels, guild settings and
 * the team/server metadata rows. Files stay on disk under data/backups.
 *
 * RCON passwords are never written: the config export already excludes them.
 */

const BACKUP_DIR = path.join(process.cwd(), 'data', 'backups');

function folder(guildId) {
  return path.join(BACKUP_DIR, String(guildId));
}

/** Reads the live server and saves one JSON file. */
export async function createServerBackup(guild) {
  if (!guild?.id) throw new ValidationError('This action must be used inside a server.');

  const structure = await captureStructure(guild);
  const config = exportGuild(guild.id);
  const backup = {
    format: 'astrobot-server-backup',
    version: 1,
    savedAt: new Date().toISOString(),
    guild: structure.guild,
    structure,
    settings: config.settings,
    panelChannels: {
      ...(config.settings?.channels ?? {}),
      ...(config.settings?.staff ?? {}),
    },
    structureRows: config.structure,
  };

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const id = `SRV-${stamp}`;
  mkdirSync(folder(guild.id), { recursive: true });
  const file = path.join(folder(guild.id), `${id}.json`);
  writeFileSync(file, JSON.stringify(backup, null, 2), 'utf8');

  return {
    id,
    file,
    roles: structure.roles.length,
    categories: structure.categories.length,
    channels: structure.channels.length,
    settings: Object.keys(backup.settings ?? {}).length,
    servers: config.structure.servers.length,
    teams: config.structure.teams.length,
  };
}

export function listServerBackups(guildId, dir = folder(guildId)) {
  try {
    return readdirSync(dir)
      .filter((name) => /^SRV-\d{8}-\d{6}\.json$/.test(name))
      .map((name) => name.slice(0, -5))
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

export function loadServerBackup(guildId, id = 'latest', dir = folder(guildId)) {
  const wanted = !id || id === 'latest' ? listServerBackups(guildId, dir)[0] : id;
  if (!wanted) throw new ValidationError('No server backup exists yet. Run `/backup action:create` first.');

  try {
    const parsed = JSON.parse(readFileSync(path.join(dir, `${wanted}.json`), 'utf8'));
    if (parsed?.format !== 'astrobot-server-backup' || !parsed.structure?.channels) {
      throw new ValidationError('That file is not an AstroBot server backup.');
    }
    return { id: wanted, backup: parsed };
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new ValidationError(`Backup \`${wanted}\` could not be read.`);
  }
}

/**
 * Rebuilds structure first, then writes the saved settings back.
 *
 * The two steps are injectable so the offline test can check the order without
 * deleting a real channel.
 */
export async function restoreServerBackup(
  guild,
  backup,
  { actorId = null, restore = restoreStructure, importConfig = importGuild } = {},
) {
  if (!guild?.id) throw new ValidationError('This action must be used inside a server.');

  const structure = await restore(guild, backup.structure, {
    reason: `Server backup restore by ${actorId ?? 'staff'}`,
  });
  importConfig(
    guild.id,
    { format: 'astrobot-config', settings: backup.settings },
    { actorId },
  );

  return structure;
}
