import { createCanvas, loadImage } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';
import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import { getLink } from '../db/repositories/links.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('link-roles');

const ROLE_ICON_TIER = 2;
const MARK_CACHE = new Map();

// White marks from the attached logo art, copied to assets/icons. Each one is
// composited on its brand colour so Discord shows it on any theme.
const MARK_FILES = {
  xbox: new URL('../../assets/icons/xbox-mark.png', import.meta.url),
  playstation: new URL('../../assets/icons/playstation-mark.png', import.meta.url),
  steam: new URL('../../assets/icons/steam-mark.png', import.meta.url),
};

function dataUrl(buffer) {
  return `data:image/png;base64,${Buffer.from(buffer).toString('base64')}`;
}

async function brandMark(kind, background) {
  if (MARK_CACHE.has(kind)) return MARK_CACHE.get(kind);
  const canvas = createCanvas(128, 128);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background;
  ctx.beginPath();
  ctx.arc(64, 64, 64, 0, Math.PI * 2);
  ctx.fill();
  const image = await loadImage(fileURLToPath(MARK_FILES[kind]));
  ctx.drawImage(image, 24, 24, 80, 80);
  const url = dataUrl(canvas.toBuffer('image/png'));
  MARK_CACHE.set(kind, url);
  return url;
}

const DESIGNS = [
  { key: 'linkedRoleId', name: 'Linked', color: 0x57f287, mark: null },
  { key: 'unlinkedRoleId', name: 'Unlinked', color: 0x99aab5, mark: null },
  { key: 'xboxRoleId', name: 'Xbox', color: 0x107c10, mark: () => brandMark('xbox', '#107C10') },
  { key: 'playstationRoleId', name: 'PlayStation', color: 0x003791, mark: () => brandMark('playstation', '#003791') },
  { key: 'steamRoleId', name: 'Steam', color: 0x171a21, mark: () => brandMark('steam', '#171a21') },
];

function canUseRoleIcon(guild) {
  return Number(guild?.premiumTier) >= ROLE_ICON_TIER;
}

/** Finds or creates the link roles and saves their ids in the settings. */
export async function ensurePlatformRoles({ guild, actorId = null, refreshIcons = false } = {}) {
  if (!guild?.id) throw new Error('The link roles need a server.');
  await guild.roles.fetch().catch(() => null);
  const settings = getGuildSettings(guild.id);
  const ids = { ...(settings.links ?? {}) };
  const created = [];
  const reused = [];
  const iconsUpdated = [];

  for (const design of DESIGNS) {
    const saved = String(ids[design.key] ?? '').trim();
    let role = saved ? guild.roles.cache.get(saved) : null;
    if (!role) role = [...guild.roles.cache.values()].find((entry) => entry.name === design.name) ?? null;

    if (role) {
      ids[design.key] = role.id;
      reused.push(design.name);
      // Keep an icon the owner set. Only an iconless role gets the logo, unless
      // the owner asks for a refresh with /link-roles refresh-icons:true.
      if (design.mark && (refreshIcons || !role.icon) && canUseRoleIcon(guild) && typeof role.edit === 'function') {
        const icon = await design.mark();
        const edited = await role
          .edit({ icon })
          .then(() => true)
          .catch((error) => {
            log.warn(`Role icon update failed for ${design.name}: ${error.message}`);
            return false;
          });
        if (edited) iconsUpdated.push(design.name);
      }
      continue;
    }

    const icon = design.mark && canUseRoleIcon(guild) ? await design.mark() : null;
    const base = {
      name: design.name,
      colors: { primaryColor: design.color },
      permissions: [],
      mentionable: false,
      hoist: false,
      reason: 'AstroBot account link roles',
    };
    try {
      role = await guild.roles.create({ ...base, ...(icon ? { icon } : {}) });
    } catch (error) {
      // A guild below tier 2, or a server that rejects the image, still gets
      // the role. The icon is a bonus, never a blocker.
      if (!icon) throw error;
      log.warn(`Role icon rejected for ${design.name}: ${error.message}`);
      role = await guild.roles.create(base);
    }
    ids[design.key] = role.id;
    created.push(design.name);
  }

  patchGuildSetting(guild.id, 'links', ids, { actorId });
  return { ids, created, reused, iconsUpdated, icons: canUseRoleIcon(guild) };
}

async function changeRoles(member, add, remove) {
  const toAdd = [...new Set(add.filter(Boolean))].filter((id) => !member.roles.cache.has(id));
  const toRemove = [...new Set(remove.filter(Boolean))].filter(
    (id) => member.roles.cache.has(id) && id !== member.guild.roles.everyone.id,
  );
  if (toAdd.length > 0) {
    await member.roles.add(toAdd, 'Account link role').catch((error) => {
      log.warn(`link role add failed for ${member.id}: ${error.message}`);
      return null;
    });
  }
  if (toRemove.length > 0) {
    await member.roles.remove(toRemove, 'Account link role').catch((error) => {
      log.warn(`link role remove failed for ${member.id}: ${error.message}`);
      return null;
    });
  }
}

/** Adds Linked + the console role, or Unlinked. Removes the other side. */
export async function syncMemberLinkRoles({ guild, userId, platform = null, linked = true } = {}) {
  if (!guild?.id || !userId) return false;
  const links = getGuildSettings(guild.id).links ?? {};
  const member = guild.members.cache?.get(userId) ?? (await guild.members.fetch(userId).catch(() => null));
  if (!member || member.user?.bot) return false;

  const platformId = String(platform ?? '').toLowerCase();
  const consoleRole =
    platformId === 'xbox'
      ? links.xboxRoleId
      : platformId === 'playstation'
        ? links.playstationRoleId
        : platformId === 'steam'
          ? links.steamRoleId
          : null;
  const allConsoleRoles = [links.xboxRoleId, links.playstationRoleId, links.steamRoleId].filter(Boolean);

  if (linked) {
    await changeRoles(
      member,
      [links.linkedRoleId, consoleRole],
      [links.unlinkedRoleId, ...allConsoleRoles.filter((roleId) => roleId !== consoleRole)],
    );
  } else {
    await changeRoles(member, [links.unlinkedRoleId], [links.linkedRoleId, ...allConsoleRoles]);
  }
  return true;
}

/** Used by /link-roles: one pass over every member. */
export async function syncAllLinkRoles({ guild } = {}) {
  if (!guild?.id) return { linked: 0, unlinked: 0, failed: 0 };
  const members = await guild.members.fetch();
  let linked = 0;
  let unlinked = 0;
  let failed = 0;

  for (const member of members.values()) {
    if (member.user?.bot) continue;
    const link = getLink(guild.id, member.id);
    try {
      await syncMemberLinkRoles({
        guild,
        userId: member.id,
        platform: link?.platform ?? null,
        linked: Boolean(link),
      });
      if (link) linked += 1;
      else unlinked += 1;
    } catch {
      failed += 1;
    }
  }
  return { linked, unlinked, failed };
}

/** Call after a new link or an unlink. Never throws into the link flow. */
/** Unlink fan-out: every guild, at most a few role writes at a time. */
export async function syncUserLinkRolesEverywhere({ client, userId, linked = false, platform = null, concurrency = 3 } = {}) {
  const guilds = [...(client?.guilds?.cache?.values?.() ?? [])].filter(Boolean);
  let updated = 0;
  for (let index = 0; index < guilds.length; index += concurrency) {
    const chunk = guilds.slice(index, index + concurrency);
    const results = await Promise.all(
      chunk.map((guild) => syncMemberLinkRoles({ guild, userId, linked, platform }).catch(() => false)),
    );
    updated += results.filter(Boolean).length;
  }
  return updated;
}

export async function applyLinkRolesFromClient({ client, guildId, userId, platform = null, linked = true } = {}) {
  try {
    const guild = client?.guilds?.cache?.get(String(guildId)) ?? (await client?.guilds?.fetch?.(String(guildId)).catch(() => null));
    if (!guild) return false;
    return await syncMemberLinkRoles({ guild, userId, platform, linked });
  } catch (error) {
    log.warn(`link role sync skipped: ${error.message}`);
    return false;
  }
}
