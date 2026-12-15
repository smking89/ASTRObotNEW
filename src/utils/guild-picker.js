import { getGuild, getGuildSettings, listGuilds } from '../db/repositories/guilds.js';

/** Visible server label: the custom /server-name first, then the Discord name. */
export function guildLabel(guild) {
  if (!guild) return 'Unknown server';
  const custom = String(getGuildSettings(guild.id).serverName ?? '').trim();
  return custom || String(guild.name ?? 'Unnamed server');
}

/** Finds an installed server by its hidden id or by its visible name. */
export function resolveGuildInput(input) {
  const text = String(input ?? '').trim();
  if (!text) return null;
  if (/^\d{15,25}$/.test(text)) return getGuild(text);
  const matches = listGuilds({ limit: 250 }).filter((guild) => {
    const label = guildLabel(guild).toLowerCase();
    return label === text.toLowerCase() || String(guild.name ?? '').toLowerCase() === text.toLowerCase();
  });
  return matches.length === 1 ? matches[0] : null;
}

/** Autocomplete rows with visible server names and hidden guild ids. */
export function guildChoices(query = '', { limit = 250, filter = null } = {}) {
  const needle = String(query ?? '').trim().toLowerCase();
  return listGuilds({ limit })
    .filter((guild) => !filter || filter(guild))
    .map((guild) => ({ guild, label: guildLabel(guild) }))
    .filter(({ guild, label }) => !needle || `${label} ${guild.name ?? ''}`.toLowerCase().includes(needle))
    .slice(0, 25)
    .map(({ guild, label }) => ({ name: label.slice(0, 100), value: String(guild.id) }));
}
