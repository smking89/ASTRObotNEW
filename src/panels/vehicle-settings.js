import { ButtonStyle } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { normalizeDialARideConfig } from '../config/dial-a-ride.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, roleSelect, row, stringSelect } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { truncate } from '../utils/format.js';

const onOff = (value) => (value ? 'On' : 'Off');

function roleNames(ctx, ids = []) {
  if (!ids.length) return 'none';
  return ids
    .map((id) => ctx.guild?.roles?.cache?.get?.(String(id))?.name)
    .filter(Boolean)
    .map((name) => `@${name}`)
    .join(', ') || `${ids.length} role(s)`;
}

/** Per-vehicle controls for Dial-A-Ride fuel, rockets, cooldowns and toggles. */
export default {
  id: 'vehicle-settings',
  async render({ ctx, params }) {
    const settings = getGuildSettings(ctx.guildId);
    const cfg = normalizeDialARideConfig(settings);
    const requested = String(params.vehicleId ?? '');
    const selected = cfg.vehicles.find((vehicle) => vehicle.id === requested) ?? cfg.vehicles[0] ?? null;

    const embed = buildEmbed({
      title: `${icon('map')} Dial-A-Ride Vehicle Settings`,
      color: COLORS.brand,
      description:
        params.notice ??
        'Choose a vehicle, then turn fuel or rockets on or off and set their amounts. Fuel applies only to vehicles that need Low Grade Fuel. Rockets apply only to rocket-capable helicopters.',
      fields: [
        {
          name: 'Vehicles',
          value: truncate(
            cfg.vehicles
              .map((vehicle, index) => {
                const fuel = vehicle.needsFuel ? `fuel ${onOff(vehicle.giveFuel)}` : 'no fuel needed';
                const rockets = vehicle.canUseRockets ? `rockets ${onOff(vehicle.giveRockets)}` : 'no rockets';
                return `${vehicle.id === selected?.id ? '▶ ' : ''}${index + 1}. **${vehicle.name}** · ${onOff(vehicle.enabled)} · ${fuel} · ${rockets}`;
              })
              .join('\n'),
            1024,
          ) || 'No vehicles configured.',
        },
        {
          name: 'Selected vehicle',
          value: selected
            ? [
                `**${selected.name}** · ${onOff(selected.enabled)} · cooldown **${selected.cooldownSeconds}s**`,
                `Shortname: \`${selected.shortname}\` · Quick Chat: \`${selected.quickChat || 'none'}\``,
                `Category: **${selected.category}** · Roles: ${selected.roleIds?.length ? `custom list (${roleNames(ctx, selected.roleIds)})` : `category role list (${roleNames(ctx, selected.category === 'rider' ? cfg.ridersList : selected.category === 'pilot' ? cfg.pilotsList : cfg.driversList)})`}`,
                `Global Dial-A-Ride roles: ${roleNames(ctx, settings.access?.featureRoles?.dialARide ?? [])}`,
              ].join('\n')
            : 'No vehicle is available.',
        },
        {
          name: 'Fuel',
          value: !selected
            ? 'No vehicle selected.'
            : selected.needsFuel
              ? `${onOff(selected.giveFuel)} · **${selected.fuelAmount}** Low Grade Fuel`
              : 'Not needed — this vehicle does not use Low Grade Fuel.',
          inline: true,
        },
        {
          name: 'Rockets',
          value: !selected
            ? 'No vehicle selected.'
            : selected.canUseRockets
              ? `${onOff(selected.giveRockets)} · **${selected.rocketAmount}** × \`${selected.rocketItem ?? 'ammo.rocket.hv'}\``
              : 'Not supported — this vehicle cannot use rockets.',
          inline: true,
        },
        {
          name: 'Extra items',
          value: truncate(
            selected?.items?.length
              ? selected.items.map((item) => `${item.shortname} ×${item.quantity}`).join('\n')
              : 'None',
            1024,
          ),
        },
      ],
      footer: 'Fuel and rockets are capability-checked per vehicle · changes save immediately',
    });

    const controls = [];
    if (cfg.vehicles.length > 0) {
      controls.push(
        row(
          stringSelect({
            id: customId('vehicle-settings', 'select'),
            placeholder: 'Choose a Dial-A-Ride vehicle',
            options: cfg.vehicles.slice(0, 25).map((vehicle) => ({
              label: vehicle.name.slice(0, 100),
              value: vehicle.id,
              description: `${onOff(vehicle.enabled)} · ${vehicle.needsFuel ? `fuel ${onOff(vehicle.giveFuel)}` : 'no fuel'} · ${vehicle.canUseRockets ? `rockets ${onOff(vehicle.giveRockets)}` : 'no rockets'}`.slice(0, 100),
              default: vehicle.id === selected?.id,
            })),
          }),
        ),
      );
    }

    if (selected) {
      controls.push(
        row(
          button({
            id: customId('vehicle-settings', 'enabled', selected.id),
            label: `Vehicle: ${onOff(selected.enabled)}`,
            emoji: selected.enabled ? icon('check') : icon('star'),
            style: selected.enabled ? ButtonStyle.Secondary : ButtonStyle.Success,
          }),
          button({
            id: customId('vehicle-settings', 'fuel', selected.id),
            label: `Fuel: ${onOff(selected.giveFuel)}`,
            emoji: icon('kit'),
            style: selected.giveFuel ? ButtonStyle.Secondary : ButtonStyle.Success,
            disabled: !selected.needsFuel,
          }),
          button({
            id: customId('vehicle-settings', 'fuel-amount', selected.id),
            label: `Fuel Amount: ${selected.fuelAmount}`,
            emoji: icon('kit'),
            disabled: !selected.needsFuel,
          }),
          button({
            id: customId('vehicle-settings', 'rockets', selected.id),
            label: `Rockets: ${onOff(selected.giveRockets)}`,
            emoji: icon('fire'),
            style: selected.giveRockets ? ButtonStyle.Secondary : ButtonStyle.Success,
            disabled: !selected.canUseRockets,
          }),
          button({
            id: customId('vehicle-settings', 'rocket-amount', selected.id),
            label: `Rocket Amount: ${selected.rocketAmount}`,
            emoji: icon('fire'),
            disabled: !selected.canUseRockets,
          }),
        ),
        row(
          button({
            id: customId('vehicle-settings', 'rocket-item', selected.id),
            label: 'Rocket Item',
            emoji: icon('fire'),
            disabled: !selected.canUseRockets,
          }),
          button({
            id: customId('vehicle-settings', 'cooldown', selected.id),
            label: `Cooldown: ${selected.cooldownSeconds}s`,
            emoji: icon('clock'),
          }),
          button({
            id: customId('vehicle-settings', 'rolesclear', selected.id),
            label: 'Clear Custom Roles',
            emoji: icon('refresh'),
          }),
          button({
            id: customId('vehicle-settings', 'reset', selected.id),
            label: 'Reset Vehicle',
            emoji: icon('back'),
            style: ButtonStyle.Danger,
          }),
          button({
            id: customId('cfg', 'section', 'config', 'dial-a-ride'),
            label: 'Dial-A-Ride Settings',
            emoji: icon('config'),
          }),
        ),
      );
    }

    if (selected) {
      controls.push(
        row(
          roleSelect({
            id: customId('vehicle-settings', 'roles', selected.id),
            placeholder: `Roles allowed to use ${selected.name}`,
            min: 1,
            max: 25,
          }),
        ),
      );
    }

    controls.push(navRow({ backPanel: 'config', showRefresh: false }));
    return { embeds: [embed], components: controls };
  },
};
