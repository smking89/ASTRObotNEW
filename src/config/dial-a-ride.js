import { matchesChatPhrase } from '../utils/chat-text.js';

/**
 * Dial-A-Ride vehicles and Quick Chat phrases.
 *
 * The phrase is the Rust Console Quick Chat wheel line a player sends after
 * `[QC] Let's go!`. The shortname is the `entity.spawn` name.
 *
 * Capabilities (`needsFuel`, `canUseRockets`) come from the vehicle itself.
 * Admin switches (`giveFuel`, `giveRockets`) only work when the vehicle has
 * that capability, so fuel never appears on a bicycle and rockets never appear
 * on a vehicle that cannot fire them.
 */
export const DIAL_A_RIDE_VEHICLES = Object.freeze([
  {
    id: 'horse',
    name: 'Horse',
    shortname: 'testridablehorse',
    quickChat: 'Yes',
    category: 'rider',
    needsFuel: false,
    canUseRockets: false,
    giveFuel: false,
    cooldownSeconds: 120,
    roleIds: [],
    items: [
      { shortname: 'horse.saddle', quantity: 1 },
      { shortname: 'horse.shoes.basic', quantity: 1 },
      { shortname: 'horse.armor.wood', quantity: 1 },
    ],
  },
  {
    id: 'rhib',
    name: 'RHIB',
    shortname: 'rhib',
    quickChat: 'Goodbye',
    category: 'driver',
    needsFuel: true,
    canUseRockets: false,
    giveFuel: true,
    cooldownSeconds: 120,
    roleIds: [],
    items: [],
  },
  {
    id: 'mini',
    name: 'Minicopter',
    shortname: 'minicopter.entity',
    quickChat: 'No',
    category: 'pilot',
    needsFuel: true,
    canUseRockets: false,
    giveFuel: true,
    cooldownSeconds: 120,
    roleIds: [],
    items: [],
  },
  {
    id: 'scrap',
    name: 'Scrap Heli',
    shortname: 'scraptransporthelicopter',
    quickChat: 'OK',
    category: 'pilot',
    needsFuel: true,
    canUseRockets: true,
    giveFuel: true,
    giveRockets: false,
    rocketItem: 'ammo.rocket.hv',
    rocketAmount: 8,
    cooldownSeconds: 180,
    roleIds: [],
    items: [],
  },
  {
    id: 'modular',
    name: 'Modular Car',
    shortname: '2module_car_spawned.entity',
    quickChat: 'Hello',
    category: 'driver',
    needsFuel: true,
    canUseRockets: false,
    giveFuel: true,
    cooldownSeconds: 180,
    roleIds: [],
    items: [{ shortname: 'vehicle.1mod.engine', quantity: 1 }],
  },
  {
    id: 'bicycle',
    name: 'Bicycle',
    shortname: 'pedalbike',
    quickChat: 'Thank You',
    category: 'driver',
    needsFuel: false,
    canUseRockets: false,
    giveFuel: false,
    cooldownSeconds: 60,
    roleIds: [],
    items: [],
  },
  {
    id: 'trike',
    name: 'Trike',
    shortname: 'pedaltrike',
    quickChat: 'No Problem',
    category: 'driver',
    needsFuel: false,
    canUseRockets: false,
    giveFuel: false,
    cooldownSeconds: 60,
    roleIds: [],
    items: [],
  },
  {
    id: 'motorcycle',
    name: 'Motorcycle',
    shortname: 'motorbike',
    quickChat: "I'm Sorry",
    category: 'driver',
    needsFuel: true,
    canUseRockets: false,
    giveFuel: true,
    cooldownSeconds: 90,
    roleIds: [],
    items: [],
  },
  {
    id: 'attackheli',
    name: 'Attack Heli',
    shortname: 'attackhelicopter.entity',
    quickChat: 'Follow Me',
    category: 'pilot',
    needsFuel: true,
    canUseRockets: true,
    giveFuel: true,
    giveRockets: true,
    rocketItem: 'ammo.rocket.hv',
    rocketAmount: 8,
    cooldownSeconds: 300,
    roleIds: [],
    items: [],
  },
]);

export const DIAL_A_RIDE_ALIASES = Object.freeze({
  horse: 'horse',
  rhib: 'rhib',
  mini: 'mini',
  minicopter: 'mini',
  scrap: 'scrap',
  scrapheli: 'scrap',
  'scrap heli': 'scrap',
  'scrap transport helicopter': 'scrap',
  'transport heli': 'scrap',
  'transport helicopter': 'scrap',
  modular: 'modular',
  modularcar: 'modular',
  'modular car': 'modular',
  bicycle: 'bicycle',
  bike: 'bicycle',
  pedal_bike: 'bicycle',
  pedalbike: 'bicycle',
  trike: 'trike',
  pedaltrike: 'trike',
  motorcycle: 'motorcycle',
  motorbike: 'motorcycle',
  attackheli: 'attackheli',
  attackhelicopter: 'attackheli',
  'attack heli': 'attackheli',
  'attack helicopter': 'attackheli',
});

export const DIAL_A_RIDE_CATEGORY_LISTS = Object.freeze({
  rider: 'ridersList',
  pilot: 'pilotsList',
  driver: 'driversList',
});

/** The stock trigger stays active even when an owner sets a custom phrase. */
export const DIAL_A_RIDE_FALLBACK_TRIGGERS = Object.freeze(["Let's go!"]);

/** Every trigger phrase that opens a Dial-A-Ride session. */
export function dialARideTriggerPhrases(cfg) {
  const values = [cfg?.quickChatTrigger, ...DIAL_A_RIDE_FALLBACK_TRIGGERS]
    .map((value) => String(value ?? '').trim())
    .filter(Boolean);
  const seen = new Set();
  const phrases = [];
  for (const value of values) {
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    phrases.push(value);
  }
  return phrases;
}

/** Enabled vehicle reply phrases in config order. */
export function dialARideVehicleReplyPhrases(cfg) {
  return (cfg?.vehicles ?? [])
    .filter((vehicle) => vehicle && vehicle.enabled !== false && vehicle.quickChat)
    .map((vehicle) => String(vehicle.quickChat));
}

const toNumber = (value, fallback) => {
  if (value === null || value === undefined || value === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const toBoolean = (value, fallback) => {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['false', '0', 'no', 'off'].includes(normalized)) return false;
    if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
  }
  return Boolean(value);
};

const isRocketItem = (item) => /^ammo\.rocket\./i.test(String(item?.shortname ?? ''));

/** Merges guild overrides over the vehicle defaults. */
export function normalizeDialARideConfig(settings) {
  const raw = settings?.dialARide ?? {};
  const defaults = DIAL_A_RIDE_VEHICLES;
  const defaultById = new Map(defaults.map((vehicle) => [vehicle.id, vehicle]));
  const rawVehicles = Array.isArray(raw.vehicles) && raw.vehicles.length > 0 ? raw.vehicles : defaults;
  const defaultFuelAmount = Math.max(0, toNumber(raw.fuelAmount, 100));
  const vehicles = rawVehicles
    .map((vehicle) => {
      const id = DIAL_A_RIDE_ALIASES[String(vehicle?.id ?? '').toLowerCase()] ?? String(vehicle?.id ?? '').toLowerCase();
      const base = defaultById.get(id) ?? {};
      const needsFuel = base.id ? Boolean(base.needsFuel) : Boolean(vehicle?.needsFuel);
      const canUseRockets = base.id ? Boolean(base.canUseRockets) : Boolean(vehicle?.canUseRockets);
      const rawItems = Array.isArray(vehicle?.items) ? vehicle.items : base.items ?? [];
      const rocketItems = rawItems.filter(isRocketItem);
      const items = rawItems.filter((item) => !isRocketItem(item));
      const legacyRocketQuantity = Math.max(0, Math.trunc(toNumber(rocketItems[0]?.quantity, 0)));
      const giveFuel = needsFuel ? toBoolean(vehicle?.giveFuel, base.giveFuel ?? true) : false;
      const fuelAmount = needsFuel ? Math.max(0, toNumber(vehicle?.fuelAmount, defaultFuelAmount)) : 0;
      const rocketItem = canUseRockets ? String(vehicle?.rocketItem ?? base.rocketItem ?? 'ammo.rocket.hv') : null;
      const rocketAmount = canUseRockets
        ? Math.max(0, Math.trunc(toNumber(vehicle?.rocketAmount, base.rocketAmount ?? legacyRocketQuantity ?? 8)))
        : 0;
      const defaultGiveRockets = base.id
        ? Boolean(base.giveRockets)
        : legacyRocketQuantity > 0 || toNumber(vehicle?.rocketAmount, 0) > 0;
      const giveRockets = canUseRockets ? toBoolean(vehicle?.giveRockets, defaultGiveRockets) : false;
      return {
        ...base,
        ...vehicle,
        id: id || base.id,
        name: String(vehicle?.name ?? base.name ?? id ?? 'Vehicle'),
        shortname: String(vehicle?.shortname ?? base.shortname ?? id ?? ''),
        quickChat: String(vehicle?.quickChat ?? base.quickChat ?? ''),
        category: String(vehicle?.category ?? base.category ?? 'driver').toLowerCase(),
        enabled: vehicle?.enabled !== false,
        needsFuel,
        canUseRockets,
        giveFuel,
        fuelAmount,
        giveRockets,
        rocketItem,
        rocketAmount,
        cooldownSeconds: Math.max(0, toNumber(vehicle?.cooldownSeconds, base.cooldownSeconds ?? 120)),
        roleIds: Array.isArray(vehicle?.roleIds) ? vehicle.roleIds.map(String) : base.roleIds ?? [],
        items,
      };
    })
    .filter((vehicle) => vehicle.id && vehicle.shortname);

  return {
    enabled: raw.enabled !== false,
    quickChatTrigger: String(raw.quickChatTrigger ?? "Let's go!"),
    sessionSeconds: Math.max(1, toNumber(raw.sessionSeconds, 15)),
    cooldownSeconds: Math.max(0, toNumber(raw.cooldownSeconds, 120)),
    fuelAmount: defaultFuelAmount,
    spawnDistance: Math.max(0, toNumber(raw.spawnDistance, 4)),
    ridersList: Array.isArray(raw.ridersList) ? raw.ridersList.map(String) : [],
    pilotsList: Array.isArray(raw.pilotsList) ? raw.pilotsList.map(String) : [],
    driversList: Array.isArray(raw.driversList) ? raw.driversList.map(String) : [],
    vehicles,
  };
}

export function findDialARideVehicle(cfg, identifier) {
  const key = String(identifier ?? '').trim().toLowerCase();
  if (!key) return null;
  const alias = DIAL_A_RIDE_ALIASES[key] ?? key;
  return (
    cfg.vehicles.find((vehicle) => vehicle.id.toLowerCase() === alias) ??
    cfg.vehicles.find((vehicle) => vehicle.id.toLowerCase() === key) ??
    cfg.vehicles.find((vehicle) => vehicle.name.toLowerCase() === key) ??
    cfg.vehicles.find((vehicle) => vehicle.shortname.toLowerCase() === key) ??
    cfg.vehicles.find((vehicle) => vehicle.quickChat.toLowerCase() === key) ??
    null
  );
}

export function findDialARideReplyVehicle(cfg, message) {
  return (
    (cfg?.vehicles ?? []).find(
      (vehicle) => vehicle && vehicle.enabled !== false && matchesChatPhrase(message, vehicle.quickChat),
    ) ?? null
  );
}

export function normalizeQuickChatReply(value) {
  return String(value ?? '')
    .replaceAll('’', "'")
    .replaceAll('‘', "'")
    .replaceAll('“', '"')
    .replaceAll('”', '"')
    .replace(/^\s*\[qc\]\s*/i, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}
