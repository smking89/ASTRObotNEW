import { ButtonStyle } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { listServers } from '../db/repositories/servers.js';
import { COLORS } from '../config/constants.js';
import {
  FEATURE_LABELS,
  WIZARD_ROLE_TIERS,
  WIZARD_STEPS,
  WIZARD_TOTAL,
  roleTier,
} from '../config/wizard-steps.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, channelSelect, customId, roleSelect, row, stringSelect } from '../ui/components.js';
import { icon } from '../ui/icons.js';

const stepOf = (value) => Math.min(WIZARD_TOTAL, Math.max(1, Math.trunc(Number(value)) || 1));
const onOff = (value) => (value === false ? 'Off' : 'On');

const stepButton = (label, to, { emoji = icon('play'), style = ButtonStyle.Secondary, action = 'step' } = {}) =>
  button({ id: customId('setupwiz', action, String(to)), label, emoji, style });

/** Staff hub, Back, Skip, Next and Close. Close uses the shared nav handler. */
const navRow = (step) =>
  row(
    button({ id: customId('nav', 'back', 'staff-hub'), label: 'Staff hub', emoji: icon('hub') }),
    ...(step > 1 ? [stepButton('Back', step - 1, { emoji: icon('back') })] : []),
    ...(step < WIZARD_TOTAL
      ? [stepButton('Skip', step + 1), stepButton('Next', step + 1, { action: 'next', style: ButtonStyle.Success })]
      : []),
    button({ id: customId('nav', 'close'), label: 'Close', emoji: icon('close'), style: ButtonStyle.Danger }),
  );

/** Display name of a member, or null when the member is not cached or fetchable. */
async function memberName(ctx, id) {
  if (!id) return null;
  const cached = ctx.guild?.members?.cache?.get?.(id) ?? null;
  const member = cached ?? (await ctx.guild?.members?.fetch?.(id).catch?.(() => null));
  const name = member?.displayName ?? member?.user?.username ?? null;
  return typeof name === 'string' && name.length > 0 ? name : null;
}

const FEATURE_HELP = {
  killfeed: 'Posts each kill from the Rust server in the killfeed channel from step 2.',
  streak: 'Pays coins, kits and roles to players who play every day.',
  games: 'Blackjack, coinflip and the other coin games.',
  shop: 'The kit and item shop, auctions and the market.',
  tickets: 'A private support channel for each player request.',
};

/**
 * First-run setup, one step at a time. Steps 1-3 set the server, channels and
 * staff ladder. Steps 4-8 turn on each main function. Step 9 is the summary.
 * Every step saves at once, so Back and Skip never lose a change.
 */
export default {
  id: 'setup-wizard',
  async render({ ctx, params = {} }) {
    const step = stepOf(params.step);
    const settings = getGuildSettings(ctx.guildId);
    const servers = listServers(ctx.guildId);
    const channels = settings.channels ?? {};
    const access = settings.access ?? {};

    const ownerId = ctx.guild?.ownerId ? String(ctx.guild.ownerId) : null;
    const inviterId = access.inviterId ? String(access.inviterId) : null;
    const roleValues = (tier) => settings[tier.group]?.[tier.path] ?? [];

    const features = ['killfeed', 'streak', 'games', 'shop', 'tickets'];
    const done = {
      server: servers.length > 0,
      channels: Boolean(channels.killfeed && channels.modLog),
      roles: WIZARD_ROLE_TIERS.some((tier) => roleValues(tier).length > 0),
      features: features.some((key) => settings[key]?.enabled !== false),
    };
    const ready = done.server && done.channels && done.roles;

    const progress = [
      `${done.server ? '✅' : '◻️'} Connect a Rust server`,
      `${done.channels ? '✅' : '◻️'} Pick the main channels`,
      `${done.roles ? '✅' : '◻️'} Set staff roles`,
      `${done.features ? '✅' : '◻️'} Turn on features`,
      `${ready ? '✅' : '◻️'} Finish`,
    ].join('\n');
    const progressField = { name: 'Progress', value: progress };

    const channelLine = (id) => (id ? `<#${id}>` : 'Not set');
    const roleLine = (ids) => (ids.length ? ids.map((id) => `<@&${id}>`).join(', ') : 'Not set');
    const roleName = (id) => ctx.guild?.roles?.cache?.get?.(id)?.name ?? null;
    const entry = WIZARD_STEPS[step - 1] ?? WIZARD_STEPS[0];
    const featureKey = entry.feature ?? null;

    let body;
    let extraRow = null;

    if (step === 1) {
      const ownerName = await memberName(ctx, ownerId);
      body = {
        description:
          'This wizard walks the first setup: the Rust server, channels, staff roles, then each main function. Every step saves at once. Use Next to go on, Skip to keep a step as it is, and Back to return.',
        fields: [
          {
            name: 'Rust server',
            value: servers.length
              ? servers.map((server) => `• \`${server.host}:${server.port}\` · ${server.enabled ? 'enabled' : 'disabled'}`).join('\n')
              : 'No server yet. Open **Server settings**, add the RCON host and port, then press **Test connection**.',
          },
          ...(ownerId ? [{ name: 'Server owner', value: ownerName ? `@${ownerName}` : `<@${ownerId}>` }] : []),
          progressField,
        ],
      };
      extraRow = row(button({ id: customId('openpanel-admin', 'server'), label: 'Server settings', emoji: icon('server') }));
    } else if (step === 2) {
      body = {
        description:
          'Pick the channels players and staff will see. Killfeed shows kills. Staff log gets warnings and failed rewards. Joins shows who comes and goes. Pick any channel again to change it.',
        fields: [
          { name: 'Killfeed', value: channelLine(channels.killfeed), inline: true },
          { name: 'Staff log', value: channelLine(channels.modLog), inline: true },
          { name: 'Joins and leaves', value: channelLine(channels.joins), inline: true },
          progressField,
        ],
      };
    } else if (step === 3) {
      const tier = roleTier(params.tier) ?? WIZARD_ROLE_TIERS[0];
      const ownerName = await memberName(ctx, ownerId);
      const inviterName = inviterId ? await memberName(ctx, inviterId) : null;
      const ownerLines = [
        `Server owner: ${ownerName ? `@${ownerName}` : ownerId ? `<@${ownerId}>` : 'not known yet'}`,
        inviterId
          ? `Added the bot: ${inviterName ? `@${inviterName}` : `<@${inviterId}>`}`
          : 'Added the bot: not read yet',
        'Only the server owner gets owner access. Any member with Manage Server can add a bot.',
      ];

      body = {
        description:
          'Staff ranks, top to bottom: owner, Co-Owner, Head admin, Admin, Moderator, Support. The owner is found from Discord, so only the rank roles need a pick. Pick a rank in the first menu, then pick its role. A pick adds a role. Use the remove menu to drop one role, or Clear to drop the whole list. Head admin keeps the restricted tools even when a server asks for a separate restricted role.',
        fields: [
          { name: 'Owner', value: ownerLines.join('\n') },
          ...WIZARD_ROLE_TIERS.map((entryTier) => ({
            name: entryTier.label,
            value: roleLine(roleValues(entryTier)),
            inline: true,
          })),
          progressField,
        ],
      };

      extraRow = row(
        stringSelect({
          id: customId('setupwiz', 'tier'),
          placeholder: `Rank: ${tier.label}`,
          options: WIZARD_ROLE_TIERS.map((entryTier) => ({
            label: entryTier.label,
            value: entryTier.key,
            description: entryTier.grants,
            default: entryTier.key === tier.key,
          })),
        }),
      );
    } else if (featureKey) {
      const on = settings[featureKey]?.enabled !== false;
      const fields = [{ name: FEATURE_LABELS[featureKey], value: onOff(on), inline: true }];
      if (featureKey === 'killfeed' && !channels.killfeed) {
        fields.push({ name: 'Channel missing', value: 'Set the killfeed channel in step 2, or the feed has nowhere to post.', inline: true });
      }
      if (featureKey === 'streak' && !channels.modLog) {
        fields.push({ name: 'Staff log missing', value: 'A failed reward has nowhere to warn staff without the staff log from step 2.', inline: true });
      }
      fields.push(progressField);
      body = {
        description: `${FEATURE_HELP[featureKey]}\nPress the button to turn it on or off. Skip keeps the current setting.`,
        fields,
      };
      const toggle = button({
        id: customId('setupwiz', 'feature', featureKey),
        label: on ? `Turn off ${FEATURE_LABELS[featureKey]}` : `Turn on ${FEATURE_LABELS[featureKey]}`,
        emoji: on ? icon('close') : icon('check'),
        style: on ? ButtonStyle.Secondary : ButtonStyle.Success,
      });
      extraRow = row(toggle);
    } else {
      body = {
        description:
          'Setup is done. Check the summary, then open the staff hub. To change a setting later, use Config or run the wizard again: it never undoes a step you already finished.',
        fields: [
          {
            name: 'Server',
            value: servers.length ? `${servers.length} server(s) configured` : 'No server yet — add one in Server settings',
            inline: true,
          },
          {
            name: 'Channels',
            value: `${channels.killfeed ? 'killfeed ✅' : 'killfeed ◻️'} · ${channels.modLog ? 'staff log ✅' : 'staff log ◻️'}`,
            inline: true,
          },
          {
            name: 'Staff roles',
            value: WIZARD_ROLE_TIERS.map((tier) => `${tier.label}: ${roleValues(tier).length}`).join(' · '),
          },
          { name: 'Features on', value: features.filter((key) => settings[key]?.enabled !== false).map((key) => FEATURE_LABELS[key]).join(', ') || 'None' },
          progressField,
        ],
      };
      extraRow = row(
        button({ id: customId('openpanel-admin', 'staff-hub'), label: 'Open staff hub', emoji: icon('hub'), style: ButtonStyle.Success }),
      );
    }

    const embed = buildEmbed({
      title: `${icon('hub')} Setup wizard · Step ${step} of ${WIZARD_TOTAL} · ${entry.title}`,
      color: step === WIZARD_TOTAL ? COLORS.success : COLORS.brand,
      footer: `Step ${step} of ${WIZARD_TOTAL} · each step saves at once`,
      ...body,
    });

    const components = [];

    if (step === 2) {
      for (const [key, placeholder] of [
        ['killfeed', 'Killfeed channel'],
        ['modLog', 'Staff log channel'],
        ['joins', 'Joins and leaves channel'],
      ]) {
        components.push(row(channelSelect({ id: customId('setupwiz', 'channel', key), placeholder })));
      }
    }

    if (step === 3) {
      const tier = roleTier(params.tier) ?? WIZARD_ROLE_TIERS[0];
      const tierRoles = roleValues(tier);
      components.push(
        extraRow,
        row(roleSelect({ id: customId('setupwiz', 'role', tier.key), placeholder: `Pick a role for ${tier.label}` })),
      );
      // One role can be dropped on its own, without clearing the whole list.
      if (tierRoles.length > 0) {
        components.push(
          row(
            stringSelect({
              id: customId('setupwiz', 'roleremove', tier.key),
              placeholder: `Remove one role from ${tier.label}`,
              options: tierRoles.map((roleId) => ({
                label: roleName(roleId) ?? 'Deleted role',
                value: roleId,
                description: `Remove this role from ${tier.label}`,
              })),
            }),
          ),
        );
      }
      components.push(
        row(
          button({
            id: customId('setupwiz', 'roleclear', tier.key),
            label: `Clear ${tier.label}`,
            emoji: icon('close'),
            disabled: tierRoles.length === 0,
          }),
        ),
      );
    } else if (extraRow) {
      components.push(extraRow);
    }

    components.push(navRow(step));

    return { embeds: [embed], components };
  },
};
