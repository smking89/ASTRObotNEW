import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import { DIAL_A_RIDE_VEHICLES, normalizeDialARideConfig } from '../config/dial-a-ride.js';
import { ValidationError } from '../core/errors.js';
import { customId, modal } from '../ui/components.js';
import { parseIntStrict } from '../utils/parse.js';

function loadVehicle(guildId, vehicleId) {
  const cfg = normalizeDialARideConfig(getGuildSettings(guildId));
  return { cfg, vehicle: cfg.vehicles.find((entry) => entry.id === vehicleId) ?? null };
}

function saveVehicle(ctx, vehicleId, update) {
  const cfg = normalizeDialARideConfig(getGuildSettings(ctx.guildId));
  const vehicle = cfg.vehicles.find((entry) => entry.id === vehicleId);
  if (!vehicle) throw new ValidationError('That Dial-A-Ride vehicle no longer exists.');
  const next = cfg.vehicles.map((entry) => (entry.id === vehicleId ? update({ ...entry }) : entry));
  patchGuildSetting(ctx.guildId, 'dialARide.vehicles', next, { actorId: ctx.userId });
  return next.find((entry) => entry.id === vehicleId);
}

function amountModal(ctx, action, vehicle, { title, label, value, maxLength = 8, placeholder }) {
  if (!ctx.isModal) {
    return ctx.modal(
      modal({
        id: customId('vehicle-settings', action, vehicle.id),
        title,
        fields: [
          {
            id: 'value',
            label,
            value: String(value),
            placeholder,
            required: true,
            maxLength,
          },
        ],
      }),
    );
  }
  return null;
}

/** Per-vehicle Dial-A-Ride settings buttons and modals. */
export default {
  id: 'vehicle-settings',
  access: 'restricted',
  async execute(ctx) {
    const [action, vehicleId] = ctx.args ?? [];
    if (!action) return ctx.panel('vehicle-settings');

    if (action === 'select') {
      return ctx.panel('vehicle-settings', { vehicleId: ctx.values?.[0] ?? null });
    }

    if (action === 'fuel-amount') {
      const { vehicle } = loadVehicle(ctx.guildId, vehicleId);
      if (!vehicle) throw new ValidationError('That Dial-A-Ride vehicle no longer exists.');
      if (!vehicle.needsFuel) throw new ValidationError('This vehicle does not use Low Grade Fuel.');
      const pendingModal = amountModal(ctx, action, vehicle, {
        title: 'Dial-A-Ride fuel amount',
        label: 'Low Grade Fuel quantity (0-10000)',
        value: vehicle.fuelAmount,
        placeholder: 'e.g. 100',
      });
      if (pendingModal) return pendingModal;
      const amount = parseIntStrict(ctx.option('value'), { min: 0, max: 10_000, label: 'Fuel amount' });
      saveVehicle(ctx, vehicleId, (entry) => ({ ...entry, fuelAmount: amount }));
      return ctx.panel('vehicle-settings', {
        vehicleId,
        notice: `Fuel amount for **${vehicle.name}** is now **${amount}**.`,
      });
    }

    if (action === 'rocket-amount') {
      const { vehicle } = loadVehicle(ctx.guildId, vehicleId);
      if (!vehicle) throw new ValidationError('That Dial-A-Ride vehicle no longer exists.');
      if (!vehicle.canUseRockets) throw new ValidationError('This vehicle cannot use rockets.');
      const pendingModal = amountModal(ctx, action, vehicle, {
        title: 'Dial-A-Ride rocket amount',
        label: 'Rocket quantity (0-500)',
        value: vehicle.rocketAmount,
        placeholder: 'e.g. 8',
      });
      if (pendingModal) return pendingModal;
      const amount = parseIntStrict(ctx.option('value'), { min: 0, max: 500, label: 'Rocket amount' });
      saveVehicle(ctx, vehicleId, (entry) => ({ ...entry, rocketAmount: amount }));
      return ctx.panel('vehicle-settings', {
        vehicleId,
        notice: `Rocket amount for **${vehicle.name}** is now **${amount}**.`,
      });
    }

    if (action === 'rocket-item') {
      const { vehicle } = loadVehicle(ctx.guildId, vehicleId);
      if (!vehicle) throw new ValidationError('That Dial-A-Ride vehicle no longer exists.');
      if (!vehicle.canUseRockets) throw new ValidationError('This vehicle cannot use rockets.');
      const pendingModal = amountModal(ctx, action, vehicle, {
        title: 'Dial-A-Ride rocket item',
        label: 'Rocket ammo shortname',
        value: vehicle.rocketItem ?? 'ammo.rocket.hv',
        placeholder: 'ammo.rocket.hv',
        maxLength: 80,
      });
      if (pendingModal) return pendingModal;
      const item = String(ctx.option('value') ?? '').trim().toLowerCase();
      if (!/^ammo\.rocket\.[a-z0-9._-]+$/.test(item)) {
        throw new ValidationError('Rocket item must be a rocket ammo shortname such as ammo.rocket.hv.');
      }
      saveVehicle(ctx, vehicleId, (entry) => ({ ...entry, rocketItem: item }));
      return ctx.panel('vehicle-settings', {
        vehicleId,
        notice: `Rocket item for **${vehicle.name}** is now \`${item}\`.`,
      });
    }

    if (action === 'cooldown') {
      const { vehicle } = loadVehicle(ctx.guildId, vehicleId);
      if (!vehicle) throw new ValidationError('That Dial-A-Ride vehicle no longer exists.');
      const pendingModal = amountModal(ctx, action, vehicle, {
        title: 'Dial-A-Ride vehicle cooldown',
        label: 'Cooldown in seconds (0-86400)',
        value: vehicle.cooldownSeconds,
        placeholder: 'e.g. 180',
      });
      if (pendingModal) return pendingModal;
      const seconds = parseIntStrict(ctx.option('value'), { min: 0, max: 86_400, label: 'Cooldown' });
      saveVehicle(ctx, vehicleId, (entry) => ({ ...entry, cooldownSeconds: seconds }));
      return ctx.panel('vehicle-settings', {
        vehicleId,
        notice: `Cooldown for **${vehicle.name}** is now **${seconds}s**.`,
      });
    }

    if (action === 'roles') {
      const { cfg, vehicle } = loadVehicle(ctx.guildId, vehicleId);
      if (!vehicle) throw new ValidationError('That Dial-A-Ride vehicle no longer exists.');
      const ids = [...new Set((ctx.values ?? []).map(String))].filter((id) => /^\d{17,20}$/.test(id));
      if (ids.length === 0) throw new ValidationError('Pick at least one role from the dropdown.');
      const next = cfg.vehicles.map((entry) => (entry.id === vehicleId ? { ...entry, roleIds: ids } : entry));
      patchGuildSetting(ctx.guildId, 'dialARide.vehicles', next, { actorId: ctx.userId });
      return ctx.panel('vehicle-settings', {
        vehicleId,
        notice: `Roles for **${vehicle.name}** set to ${ids.map((id) => `<@&${id}>`).join(', ')}.`,
      });
    }

    if (action === 'rolesclear') {
      const { vehicle } = loadVehicle(ctx.guildId, vehicleId);
      if (!vehicle) throw new ValidationError('That Dial-A-Ride vehicle no longer exists.');
      saveVehicle(ctx, vehicleId, (entry) => ({ ...entry, roleIds: [] }));
      return ctx.panel('vehicle-settings', {
        vehicleId,
        notice: `Custom roles cleared for **${vehicle.name}**. It now uses the **${vehicle.category}** category role list.`,
      });
    }

    if (action === 'enabled') {
      const updated = saveVehicle(ctx, vehicleId, (entry) => ({ ...entry, enabled: !entry.enabled }));
      return ctx.panel('vehicle-settings', {
        vehicleId,
        notice: `**${updated.name}** is now ${updated.enabled ? 'enabled' : 'disabled'}.`,
      });
    }

    if (action === 'fuel') {
      const { vehicle } = loadVehicle(ctx.guildId, vehicleId);
      if (!vehicle) throw new ValidationError('That Dial-A-Ride vehicle no longer exists.');
      if (!vehicle.needsFuel) throw new ValidationError('This vehicle does not use Low Grade Fuel.');
      const updated = saveVehicle(ctx, vehicleId, (entry) => ({ ...entry, giveFuel: !entry.giveFuel }));
      return ctx.panel('vehicle-settings', {
        vehicleId,
        notice: `Fuel for **${updated.name}** is now ${updated.giveFuel ? 'on' : 'off'}.`,
      });
    }

    if (action === 'rockets') {
      const { vehicle } = loadVehicle(ctx.guildId, vehicleId);
      if (!vehicle) throw new ValidationError('That Dial-A-Ride vehicle no longer exists.');
      if (!vehicle.canUseRockets) throw new ValidationError('This vehicle cannot use rockets.');
      const updated = saveVehicle(ctx, vehicleId, (entry) => ({ ...entry, giveRockets: !entry.giveRockets }));
      return ctx.panel('vehicle-settings', {
        vehicleId,
        notice: `Rockets for **${updated.name}** are now ${updated.giveRockets ? 'on' : 'off'}.`,
      });
    }

    if (action === 'reset') {
      const defaults = DIAL_A_RIDE_VEHICLES.find((entry) => entry.id === vehicleId);
      if (!defaults) throw new ValidationError('That Dial-A-Ride vehicle no longer exists.');
      const cfg = normalizeDialARideConfig(getGuildSettings(ctx.guildId));
      const next = cfg.vehicles.map((entry) => (entry.id === vehicleId ? { ...defaults } : entry));
      patchGuildSetting(ctx.guildId, 'dialARide.vehicles', next, { actorId: ctx.userId });
      return ctx.panel('vehicle-settings', {
        vehicleId,
        notice: `**${defaults.name}** was reset to its default settings.`,
      });
    }

    return ctx.panel('vehicle-settings', { vehicleId: vehicleId ?? null });
  },
};
