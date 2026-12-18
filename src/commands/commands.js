import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { registry } from '../core/registry.js';
import { ACCESS_LABELS, hasAccess, resolveGrants } from '../core/permissions.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { getTeamForUser } from '../db/repositories/teams.js';
import { ValidationError } from '../core/errors.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { truncate } from '../utils/format.js';
import { commandIdsFor, commandLink } from '../services/command-links.js';
import { customId, row, stringSelect } from '../ui/components.js';

const TIER_ORDER = ['player', 'team', 'staff', 'admin', 'restricted'];
const PUBLIC_HIDDEN_TIERS = new Set(['developer', 'official']);
const PUBLIC_HIDDEN_COMMANDS = new Set(['dev', 'white-label', 'superadmin-panel']);

/** Developer and operator tools stay off public command embeds. */
function isPublicCommand(command) {
  return !PUBLIC_HIDDEN_TIERS.has(command.access) && !PUBLIC_HIDDEN_COMMANDS.has(command.name);
}

/** New tools shown in their own field when the member can use them. */
export const COMMAND_HIGHLIGHTS = Object.freeze([
  { name: 'features', summary: 'the full AstroBot feature guide' },
  { name: 'player-panel', summary: 'the Player Panel with every player tool in one menu' },
  { name: 'claim', summary: 'daily rewards, eligible kit claim and Dial-A-Ride vehicle summon' },
  { name: 'config', summary: 'every server setting: Combat & Safety, Teleports, Dial-A-Ride and more' },
  { name: 'builder', summary: 'interactive five-row killfeed and message template builder' },
  { name: 'placeholders', summary: 'every killfeed and game-feed placeholder token' },
  { name: 'qrbroadcast', summary: 'repeating QR broadcasts by preset name' },
  { name: 'sign', summary: 'entity and neon signs by name' },
  { name: 'zonehud', summary: 'Custom Zone HUD editor and live zone assignment' },
  { name: 'preview', summary: 'add or replace panel screenshots in #bot-previews' },
  { name: 'mod-panel', summary: 'the Staff Panel: moderation, staff tools, wipes and status' },
  { name: 'admin-panel', summary: 'the Admin Panel for server tools and settings' },
  { name: 'deploy-panels', summary: 'check and deploy missing panel cards' },
]);

/** Dropdown categories for /commands. */
export const COMMAND_CATEGORIES = Object.freeze([
  {
    value: 'all',
    label: 'All',
    description: 'Command names in every category',
    tiers: null,
    detailed: false,
  },
  {
    value: 'player',
    label: 'Player',
    description: 'Player and team commands',
    tiers: ['player', 'team'],
    detailed: true,
  },
  {
    value: 'staff',
    label: 'Staff',
    description: 'Staff and moderation commands',
    tiers: ['staff'],
    detailed: true,
  },
  {
    value: 'admin',
    label: 'Admin',
    description: 'Server admin commands',
    tiers: ['admin'],
    detailed: true,
  },
  {
    value: 'restricted',
    label: 'Restricted',
    description: 'Restricted staff commands',
    tiers: ['restricted'],
    detailed: true,
  },
]);

export function normalizeCommandCategory(value) {
  const wanted = String(value ?? '').trim().toLowerCase();
  return COMMAND_CATEGORIES.find((category) => category.value === wanted)?.value ?? 'all';
}

/** Splits long lists without cutting a command line. */
function chunkLines(lines, max = 1000) {
  const chunks = [];
  let current = '';
  for (const line of lines) {
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length <= max) {
      current = candidate;
      continue;
    }
    if (current) chunks.push(current);
    if (line.length <= max) {
      current = line;
      continue;
    }
    let rest = line;
    while (rest.length > max) {
      chunks.push(rest.slice(0, max));
      rest = rest.slice(max);
    }
    current = rest;
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Builds the /commands reply for one member and category. All shows compact
 * command names; a category shows full descriptions and subcommands, split
 * across fields so no command is trimmed.
 */
export async function buildCommandsPayload({
  guildId,
  targetId,
  member,
  grants,
  category = 'all',
  self = false,
}) {
  const selected = COMMAND_CATEGORIES.find((entry) => entry.value === normalizeCommandCategory(category)) ?? COMMAND_CATEGORIES[0];
  const ids = await commandIdsFor(guildId);
  const byTier = new Map();

  for (const command of registry.commands.values()) {
    if (command.name === 'commands' || !isPublicCommand(command)) continue;
    const tier = command.access ?? 'player';
    if (selected.tiers && !selected.tiers.includes(tier)) continue;

    const subcommands = command.subcommands
      ? [...command.subcommands.values()].filter((sub) => isPublicCommand(sub) && hasAccess(grants, sub.access))
      : [];
    if (!hasAccess(grants, command.access) && subcommands.length === 0) continue;

    const subNames = [...new Set(subcommands.map((sub) => sub.name))];
    const description = truncate(String(command.data?.description ?? '').trim(), 90);
    let line = commandLink(command.name, ids);
    if (selected.detailed) {
      if (description) line += ` — ${description}`;
      if (subNames.length > 0) {
        line += `\n↳ ${subNames.map((name) => `/${command.name} ${name}`).join(', ')}`;
      }
    } else if (subNames.length > 0) {
      line += ` (${subNames.map((name) => `/${name}`).join(', ')})`;
    }

    const lines = byTier.get(tier) ?? [];
    lines.push(line);
    byTier.set(tier, lines);
  }

  const fields = [];
  for (const tier of TIER_ORDER) {
    const lines = byTier.get(tier);
    if (!lines?.length) continue;
    const label = ACCESS_LABELS[tier] ?? tier;
    const chunks = chunkLines(lines);
    for (const [index, value] of chunks.entries()) {
      fields.push({
        name: chunks.length > 1 ? `${label} (${index + 1}/${chunks.length})` : label,
        value,
      });
    }
  }

  if (fields.length === 0) {
    fields.push({
      name: selected.label,
      value: 'No commands in this category are available for these roles.',
    });
  }

  if (selected.value === 'all') {
    const highlights = COMMAND_HIGHLIGHTS.filter(({ name }) => {
      const command = registry.commands.get(name);
      return command && hasAccess(grants, command.access ?? 'player');
    });
    if (highlights.length > 0) {
      fields.push({
        name: '✨ New and updated',
        value: truncate(highlights.map(({ name, summary }) => `${commandLink(name, ids)} — ${summary}`).join('\n'), 1024),
      });
    }
    fields.push({
      name: 'Your access',
      value: TIER_ORDER.filter((tier) => grants.has(tier)).map((tier) => ACCESS_LABELS[tier] ?? tier).join(' · ') || 'Player',
    });
  }

  const memberName = member?.user?.username ?? member?.displayName ?? 'this member';
  const filterNote =
    selected.value === 'all'
      ? ' Pick a category below to see full descriptions and subcommands.'
      : ` Showing **${selected.label}** commands with full descriptions and subcommands.`;
  const description = self
    ? `Only commands your current roles unlock are listed. Staff-only tools stay hidden.${filterNote}`
    : `Showing the commands **${memberName}** can use from their current roles.${filterNote}`;

  const select = stringSelect({
    id: customId('commands', 'filter', String(targetId ?? member?.id ?? member?.user?.id ?? '')),
    placeholder: `Category: ${selected.label}`,
    options: COMMAND_CATEGORIES.map((entry) => ({
      label: entry.label,
      value: entry.value,
      description: entry.description,
      default: entry.value === selected.value,
    })),
  });

  return {
    embeds: [
      buildEmbed({
        title: `📜 AstroBot · Commands for ${memberName}`,
        color: COLORS.brand,
        description,
        fields,
        footer: self ? 'Use the category menu to filter commands' : 'Staff preview · use the category menu to filter',
      }),
    ],
    components: [row(select)],
  };
}

/** Lists every command the selected member's roles can actually run. */
export default {
  data: new SlashCommandBuilder()
    .setName('commands')
    .setDescription('List every command your roles can use.')
    .setDMPermission(false)
    .addUserOption((option) =>
      option.setName('member').setDescription('Staff only: preview another member\'s available commands').setRequired(false),
    ),
  access: 'player',
  async execute(ctx) {
    const targetId = ctx.option('member') ?? ctx.userId;
    const self = String(targetId) === String(ctx.userId);

    if (!self && !ctx.grants?.has?.('staff')) {
      throw new ValidationError('Only staff can preview another member\'s commands.');
    }

    const member = self ? ctx.member : await ctx.guild.members.fetch(targetId).catch(() => null);
    if (!member) throw new ValidationError('That member is no longer in this server.');

    const guildConfig = ctx.guildConfig ?? getGuildSettings(ctx.guildId) ?? null;
    const inTeam = self ? Boolean(ctx.team) : Boolean(getTeamForUser(ctx.guildId, member.id));
    const grants = self && ctx.grants ? ctx.grants : resolveGrants({ member, guild: ctx.guild, guildConfig, inTeam });

    const payload = await buildCommandsPayload({
      guildId: ctx.guildId,
      targetId: member.id ?? targetId,
      member,
      grants,
      category: 'all',
      self,
    });

    return ctx.reply({ ...payload, flags: MessageFlags.Ephemeral });
  },
};
