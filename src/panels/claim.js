import { ButtonStyle } from 'discord.js';
import { countDailyClaims, getOrCreateAccount } from '../db/repositories/players.js';
import { listItems } from '../db/repositories/inventory.js';
import { ensureProgress } from '../db/repositories/battlepass.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { formatCoins, relativeTimestamp, truncate } from '../utils/format.js';
import { CRATE_ITEMS, VOUCHER_ITEMS, hasVoucher } from '../services/voucher-service.js';
import { CLAIM_MILESTONES, STREAK_REWARDS } from '../services/economy-service.js';
import { loginStreakConfig, loginStreakState } from '../services/login-streak-service.js';
import { emoteBindAllows, kitCooldownMs, kitCooldownText } from '../services/kit-service.js';
import { normalizeDialARideConfig } from '../config/dial-a-ride.js';
import { dialARideVehicleAllowed, dialARideVehicleList } from '../services/action-engine.js';

const DAY_MS = 86_400_000;

/** "12 h 5 min", or "45 min" for a short stay. */
const playtimeLabel = (minutes) => {
  const value = Math.max(0, Math.trunc(Number(minutes) || 0));
  return value >= 60 ? `${Math.floor(value / 60)} h ${value % 60} min` : `${value} min`;
};

const describeReward = (reward) =>
  [
    Number(reward?.coins) > 0 ? `🪙 ${formatCoins(Number(reward.coins))}` : null,
    reward?.kit ? `🎒 ${reward.kit}` : null,
    reward?.roleId ? '🎭 role' : null,
  ]
    .filter(Boolean)
    .join(' · ') || 'nothing extra';

/**
 * Builds the reward-flow rail: a start node, then one node per streak day.
 * Claimed days are ticks, the day you can claim now is the lit gift, later
 * days are locks and day 7 is the star jackpot.
 */
function streakRail(streak, canClaim, rewards) {
  const cycleDay = streak > 0 ? ((streak - 1) % 7) + 1 : 0;
  const nextDay = streak === 0 ? 1 : (cycleDay % 7) + 1;

  const nodes = rewards.slice(0, 7).map(({ day }, index) => {
    const number = Number(day) || index + 1;
    if (cycleDay > 0 && number <= cycleDay) return '✅';
    if (canClaim && number === nextDay) return '🎁';
    return number === 7 ? '⭐' : '🔒';
  });

  return { rail: ['▶️', ...nodes].join(' ━ '), nodes, cycleDay, nextDay };
}

function vehicleIcon(vehicle) {
  if (vehicle.category === 'rider') return icon('team');
  if (vehicle.category === 'pilot') return icon('play');
  return icon('map');
}

/** /claim panel: daily rewards, kit fallback, Dial-A-Ride fallback and inventory. */
export default {
  id: 'claim',
  async render({ ctx, params }) {
    const account = getOrCreateAccount(ctx.guildId, ctx.userId);
    const settings = getGuildSettings(ctx.guildId);
    const config = settings.streak ?? {};
    const rewards = Array.isArray(config.rewards) && config.rewards.length ? config.rewards : STREAK_REWARDS;
    const items = listItems(ctx.guildId, ctx.userId);
    const pass = ensureProgress(ctx.guildId, ctx.userId);
    const lastDaily = account.last_daily ? Number(account.last_daily) : 0;
    const ready = !lastDaily || Date.now() - lastDaily > DAY_MS;
    const streak = Number(account.streak ?? 0);

    const requiredRoleId = config.requiredRoleId || null;
    const minLevel = Number(config.minLevel ?? 0);
    const hasRole = requiredRoleId ? Boolean(ctx.member?.roles?.cache?.has?.(requiredRoleId)) : true;
    const meetsLevel = Number(account.level ?? 0) >= minLevel;
    const blocked = config.enabled === false ? 'off' : !hasRole ? 'role' : !meetsLevel ? 'level' : null;
    const canClaimDaily = ready && !blocked;

    const { rail, nodes, cycleDay, nextDay } = streakRail(streak, canClaimDaily, rewards);
    const nextReward = rewards[nextDay - 1] ?? STREAK_REWARDS[nextDay - 1];
    const nextPayout = Number(nextReward?.coins) || Number(settings.economy.dailyStreakBase) || 100;

    const crate = hasVoucher(ctx.guildId, ctx.userId, VOUCHER_ITEMS.weeklyChest)
      ? VOUCHER_ITEMS.weeklyChest
      : hasVoucher(ctx.guildId, ctx.userId, VOUCHER_ITEMS.luckyKey)
        ? VOUCHER_ITEMS.luckyKey
        : null;
    const vouchers = items.filter((item) => item.item_key.startsWith('streak_') || item.item_key.startsWith('milestone_'));
    const crates = vouchers.filter((item) => CRATE_ITEMS.includes(item.item_key));

    const loginConfig = loginStreakConfig(settings);
    const login = loginConfig.enabled ? loginStreakState(ctx.guildId, ctx.userId, { config: loginConfig }) : null;
    // Oldest day on the left, today on the right: one mark per day.
    const loginDays = login ? login.days.slice(0, 7).reverse().map((day) => (day.counted ? '✅' : '◻️')).join(' ') : null;

    const lifetime = countDailyClaims(ctx.guildId, ctx.userId);
    const milestoneTrack = CLAIM_MILESTONES.map((entry) => `${lifetime >= entry.at ? '✅' : '◻️'} ${Math.min(lifetime, entry.at)}/${entry.at}`).join(' · ');
    const milestoneIcons = CLAIM_MILESTONES.map((entry) => (lifetime >= entry.at ? '✅' : '◻️')).join(' ━ ');
    const nextMilestone = CLAIM_MILESTONES.find((entry) => lifetime < entry.at) ?? null;

    const requirementText =
      blocked === 'off'
        ? 'Daily rewards are turned off on this server.'
        : blocked === 'role'
          ? `You need <@&${requiredRoleId}> to claim.`
          : blocked === 'level'
            ? `You need level ${minLevel} to claim (you are level ${Number(account.level ?? 0)}).`
            : blocked === null && (requiredRoleId || minLevel > 0)
              ? [requiredRoleId ? `<@&${requiredRoleId}>` : null, minLevel > 0 ? `level ${minLevel}+` : null].filter(Boolean).join(' · ')
              : null;

    // Kit fallback: only show kits this member can actually claim.
    const allKits = Array.isArray(settings.misc?.kits) ? settings.misc.kits : [];
    const eligibleKits = allKits
      .map((kit, index) => ({ kit, index }))
      .filter(({ kit }) => {
        if (kit.emoteBind) return emoteBindAllows(kit.emoteBind, ctx.member, settings);
        if (kit.roleId) return Boolean(ctx.member?.roles?.cache?.has?.(kit.roleId));
        return true;
      })
      .slice(0, 25);
    const selectedKitIndex =
      params.kitIndex !== undefined && params.kitIndex !== null && params.kitIndex !== ''
        ? Number(params.kitIndex)
        : null;
    const selectedKitEntry = eligibleKits.find((entry) => entry.index === selectedKitIndex) ?? null;
    const selectedKit = selectedKitEntry?.kit ?? null;
    const kitCooldownHint = selectedKit
      ? kitCooldownMs(selectedKit) > 0
        ? ` · cooldown ${kitCooldownText(kitCooldownMs(selectedKit))}`
        : ''
      : '';

    // Dial-A-Ride fallback: only enabled vehicles this member's roles allow.
    const darCfg = normalizeDialARideConfig(settings);
    const vehicles = darCfg.enabled
      ? dialARideVehicleList(darCfg, { enabledOnly: true }).filter((vehicle) =>
          dialARideVehicleAllowed(darCfg, vehicle, ctx.member, settings),
        )
      : [];
    const selectedVehicle =
      vehicles.find((vehicle) => vehicle.id === String(params.vehicleId ?? '')) ?? null;

    const embed = buildEmbed({
      title: '🎁 Daily reward flow',
      color: COLORS.success,
      description:
        params.notice ??
        (blocked
          ? 'This server runs its own login rewards. Meet the requirements below, then claim once a day.'
          : 'Claim once a day to move along the track. Miss a day and the flow resets — day 7 pays the jackpot box.'),
      fields: [
        {
          name: canClaimDaily ? `Day ${nextDay} of 7 · ready` : `Day ${cycleDay} of 7 · claimed`,
          value: [
            rail,
            ...nodes.map((mark, index) => {
              const reward = rewards[index] ?? STREAK_REWARDS[index];
              const today = canClaimDaily && index + 1 === nextDay ? ' ← today' : '';
              return `${mark} **${index + 1}** · ${reward.label ?? STREAK_REWARDS[index].label} · ${describeReward(reward)}${today}`;
            }),
            canClaimDaily
              ? `**Payout:** ${formatCoins(nextPayout)} · +${50 * (streak + 1)} XP`
              : blocked
                ? '**Payout:** locked until you meet the requirements'
                : `**Next claim** ${relativeTimestamp(lastDaily + DAY_MS, 'R')} · streak ${streak}`,
          ].join('\n'),
        },
        ...(requirementText ? [{ name: 'Requirements', value: requirementText }] : []),
        {
          name: 'Lifetime claim track',
          value: `${milestoneIcons}\n${milestoneTrack}${nextMilestone ? `\nNext crate: **${nextMilestone.label}** at ${nextMilestone.at} claims` : '\nEvery milestone crate unlocked'}`,
        },
        { name: 'Battle pass', value: `Tier ${pass.tier}${pass.premium ? ' · premium' : ''}`, inline: true },
        { name: 'Unclaimed tiers', value: `${Math.max(0, Number(pass.tier) - JSON.parse(pass.claimed || '[]').length)}`, inline: true },
        { name: 'Streak', value: `${streak} day${streak === 1 ? '' : 's'}`, inline: true },
        ...(login
          ? [
              {
                name: 'Login streak',
                value: `${login.streak} day${login.streak === 1 ? '' : 's'} · today ${login.todayMinutes}/${login.minutesPerDay} min · total ${playtimeLabel(login.totalMinutes)}${
                  login.nextMilestone ? ` · next reward at ${login.nextMilestone.days} days` : ' · every milestone reached'
                }\n${loginDays} · oldest to today`,
                inline: true,
              },
            ]
          : []),
        {
          name: `Streak vouchers (${vouchers.length})`,
          value: truncate(
            vouchers.map((item) => `${item.item_key.replace('streak_', '').replaceAll('_', ' ')} ×${item.quantity}`).join('\n'),
            1024,
          ) || 'None held — claim a few days in a row.',
        },
        {
          name: `Inventory (${items.length})`,
          value: truncate(items.map((item) => `${item.item_key} ×${item.quantity}`).join('\n'), 1024) || 'Empty',
        },
        {
          name: 'Quick claim & Dial-A-Ride',
          value: `Choose a kit and press **Claim Kit**${selectedKit ? ` (${selectedKit.name}${kitCooldownHint})` : ''}.\nChoose a vehicle and press **Summon Vehicle**${selectedVehicle ? ` (${selectedVehicle.name})` : ''}. Only vehicles your Discord roles allow are listed here and in Quick Chat. Both share cooldowns and Combat Lock.`,
        },
      ],
      footer: 'Streak rewards are set by this server — kits and vehicles use the unified action layer',
    });

    const controls = [
      row(
        button({
          id: customId('claim', 'daily'),
          label: canClaimDaily ? `Claim day ${nextDay}` : blocked ? 'Locked' : 'Claimed today',
          emoji: icon('rewards'),
          style: ButtonStyle.Success,
          disabled: !canClaimDaily,
        }),
        button({ id: customId('claim', 'pass'), label: 'Battle pass', emoji: icon('pass') }),
        button({ id: customId('claim', 'crate'), label: crate ? 'Open crate' : 'No crate', emoji: icon('lock'), disabled: !crate }),
      ),
    ];

    if (eligibleKits.length > 0) {
      controls.push(
        row(
          stringSelect({
            id: customId('claim', 'kit-select', selectedVehicle?.id ?? 'none'),
            placeholder: 'Choose an eligible kit to claim…',
            options: eligibleKits.map(({ kit, index }) => ({
              label: kit.name,
              value: String(index),
              description: `${kit.price ? formatCoins(kit.price) : 'free'}${kit.roleId ? ' · role required' : ''}${kitCooldownMs(kit) > 0 ? ` · ${kitCooldownText(kitCooldownMs(kit))} cooldown` : ''}`.slice(0, 100),
              emoji: icon('kit'),
              default: selectedKitEntry?.index === index,
            })),
          }),
        ),
      );
    }

    controls.push(
      row(
        button({
          id: customId('claim', 'kit-claim', selectedKitEntry ? String(selectedKitEntry.index) : 'none'),
          label: selectedKit ? `Claim Kit · ${selectedKit.name}` : 'Claim Kit',
          emoji: icon('kit'),
          style: ButtonStyle.Success,
          disabled: !selectedKit,
        }),
        button({
          id: customId('claim', 'dar-summon', selectedVehicle ? selectedVehicle.id : 'none'),
          label: selectedVehicle ? `Summon Vehicle · ${selectedVehicle.name}` : 'Summon Vehicle',
          emoji: icon('map'),
          style: ButtonStyle.Primary,
          disabled: !selectedVehicle,
        }),
      ),
    );

    if (vehicles.length > 0) {
      controls.push(
        row(
          stringSelect({
            id: customId('claim', 'dar-select', selectedKitEntry ? String(selectedKitEntry.index) : 'none'),
            placeholder: 'Choose a Dial-A-Ride vehicle…',
            options: vehicles.slice(0, 25).map((vehicle) => ({
              label: vehicle.name,
              value: vehicle.id,
              description: `${vehicle.category} · ${vehicle.cooldownSeconds}s cooldown`,
              emoji: vehicleIcon(vehicle),
              default: selectedVehicle?.id === vehicle.id,
            })),
          }),
        ),
      );
    }

    controls.push(navRow({ backPanel: 'claim' }));

    return { embeds: [embed], components: controls.slice(0, 5) };
  },
};
