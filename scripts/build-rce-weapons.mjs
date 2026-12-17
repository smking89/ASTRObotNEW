import { readFileSync, writeFileSync } from 'node:fs';

const SOURCE_PATH = 'src/data/rust-items.json';
const OUTPUT_PATH = 'src/data/rce-weapons.json';
const reference = JSON.parse(readFileSync(SOURCE_PATH, 'utf8'));

const CONSOLE_CONFIRMED = new Map([
  ['rifle.ak', 'Rust Console Edition community-server docs use banitem "rifle.ak" (Assault Rifle).'],
  ['t1_smg', 'RCE Update 1.7 "Tactical Warfare" (30 Oct 2025) patch notes.'],
  ['rifle.sks', 'RCE Update 1.7 "Tactical Warfare" (30 Oct 2025) patch notes.'],
  ['revolver.hc', 'RCE Update 1.7 "Tactical Warfare" (30 Oct 2025) patch notes.'],
  ['minigun', 'RCE Update 1.7 "Tactical Warfare" (30 Oct 2025) patch notes.'],
  ['military flamethrower', 'RCE Update 1.7 "Tactical Warfare" (30 Oct 2025) patch notes.'],
  ['pistol.prototype17', 'RCE Update 1.90 "Underground Assault" (29 Feb 2024) patch notes.'],
  ['hmlmg', 'RCE Update 1.90 "Underground Assault" (29 Feb 2024) patch notes.'],
  ['shotgun.m4', 'RCE Update 1.90 "Underground Assault" (29 Feb 2024) patch notes.'],
  ['homingmissile.launcher', 'RCE dev blog #40 (mid-2025 content).'],
  ['rifle.l96', 'RCE Oceanbound dev blog #7 (2022).'],
  ['shotgun.spas12', 'RCE Update 1.23 and Update 1.32 patch notes mention Spas-12.'],
  ['multiplegrenadelauncher', 'RCE Update 1.4 patch notes mention the Multiple Grenade Launcher.'],
  ['pistol.nailgun', 'RCE Update 1.4 patch notes mention the Nailgun.'],
  ['grenade.molotov', 'RCE Update 1.4 patch notes mention the Molotov.'],
  ['grenade.flashbang', 'RCE Update 1.4 patch notes mention the Flashbang.'],
]);

const TOOL_WEAPONS = new Set([
  'torch',
  'divertorch',
  'salvaged.sword',
  'salvaged.cleaver',
  'krieg.chainsword',
  'pitchfork',
  'hatchet',
  'axe.salvaged',
  'pickaxe',
  'stone.pickaxe',
  'hammer.salvaged',
  'chainsaw',
]);

const TURRET_TRAP_PATTERN = /\b(?:autoturret|guntrap|flameturret|samsite|50cal\.mounted|industrial\.autoturret|40mm|trap\.landmine|spikes\.trap|trap\.bear|gamesroom\.shotgun\.trap)\b/i;
const AMMUNITION_PATTERN = /^ammo\.(?:rocket|grenadelauncher)\./i;
const SKIP_SHORTNAMES = new Set([
  'rockingchair.rockingchair3',
  'minigunammopack',
  'aiming.module.mlrs',
  'cannonball',
  'explosives',
  'catapult.ammo.bee',
  'catapult.ammo.incendiary',
  'catapult.ammo.explosive',
  'catapult.ammo.boulder',
]);

const ALIASES = {
  'rifle.ak': ['ak', 'ak47', 'ak-47', 'assault rifle', 'assaultrifle'],
  'rifle.l96': ['l96', 'l96 rifle', 'l96rifle'],
  'rifle.bolt': ['bolt action rifle', 'boltactionrifle'],
  'rifle.semiauto': ['semi-automatic rifle', 'semi automatic rifle', 'semiautomaticrifle', 'sar'],
  'rifle.lr300': ['lr-300', 'lr300', 'lr 300', 'lr-300 assault rifle', 'lr300 assault rifle'],
  'rifle.m39': ['m39', 'm39 rifle'],
  'rifle.sks': ['sks'],
  'smg.mp5': ['mp5', 'mp5a4'],
  'smg.2': ['custom smg', 'customsmg'],
  'smg.uzi': ['uzi'],
  'shotgun.pump': ['pump shotgun', 'pumpshotgun'],
  'shotgun.waterpipe': ['waterpipe shotgun', 'water pipe shotgun', 'waterpipeshotgun'],
  'shotgun.double': ['double barrel shotgun', 'double barrel', 'doublebarrelshotgun', 'doublebarrel'],
  'shotgun.spas12': ['spas-12', 'spas 12', 'spas12', 'spas-12 shotgun'],
  'shotgun.m4': ['m4 shotgun'],
  'pistol.python': ['python', 'python revolver'],
  'pistol.revolver': ['revolver'],
  'pistol.m92': ['m92', 'm92 pistol'],
  'pistol.eoka': ['eoka', 'eoka pistol'],
  'pistol.nailgun': ['nailgun', 'nail gun'],
  'hmlmg': ['handmade lmg', 'hmlmg'],
  'minigun': ['minigun'],
  'flamethrower': ['flame thrower', 'flamethrower'],
  'military flamethrower': ['military flame thrower', 'military flamethrower'],
  'bow.hunting': ['hunting bow', 'huntingbow'],
  'bow.compound': ['compound bow', 'compoundbow'],
  'crossbow': ['crossbow'],
  'crossbowbowless': ['bowless crossbow', 'bowlesscrossbow'],
  'minicrossbow': ['mini crossbow', 'minicrossbow'],
  'knife.combat': ['combat knife', 'combatknife'],
  'knife.bone': ['bone knife', 'boneknife'],
  'knife.skinning': ['skinning knife', 'skinningknife'],
  'salvaged.sword': ['salvaged sword', 'salvagedsword'],
  'salvaged.cleaver': ['salvaged cleaver', 'salvagedcleaver'],
  'rocket.launcher': ['rocket launcher', 'rocketlauncher'],
  'homingmissile.launcher': ['homing missile launcher', 'homingmissilelauncher'],
  'explosive.timed': ['timed explosive charge', 'timed explosive', 'c4'],
  'explosive.satchel': ['satchel charge', 'satchel'],
  'grenade.beancan': ['beancan grenade', 'beancan'],
  'grenade.f1': ['f1 grenade', 'f1'],
  'grenade.molotov': ['molotov cocktail', 'molotov'],
  'grenade.flashbang': ['flashbang', 'flash bang'],
  'autoturret': ['auto turret', 'autoturret'],
  'guntrap': ['shotgun trap', 'gun trap', 'guntrap'],
  'flameturret': ['flame turret', 'flameturret'],
  'samsite': ['sam site', 'samsite'],
  'snowballgun': ['snowball gun'],
  'paintballgun': ['paintball gun'],
  'blunderbuss': ['blunderbuss'],
  'machete': ['machete'],
  'mace': ['mace'],
  'rock': ['rock'],
  'torch': ['torch'],
};

const aliases = {};
for (const [shortname, list] of Object.entries(ALIASES)) {
  aliases[shortname] = [...new Set(list.map((value) => value.toLowerCase().trim()))];
}

const candidateItems = reference.items.filter((item) => {
  const shortname = String(item['Short Name'] ?? '').trim();
  const category = String(item.Category ?? '').trim();
  if (!shortname || SKIP_SHORTNAMES.has(shortname)) return false;
  if (category === 'Weapons' || category === 'Explosives') return true;
  if (TOOL_WEAPONS.has(shortname)) return true;
  if (category === 'Deployables' && TURRET_TRAP_PATTERN.test(shortname)) return true;
  if (category === 'Ammo' && AMMUNITION_PATTERN.test(shortname)) return true;
  return false;
});

const baseShortnames = new Set(candidateItems.map((item) => String(item['Short Name']).trim()));
const weapons = candidateItems
  .map((item) => {
    const shortname = String(item['Short Name']).trim();
    const name = String(item.Name ?? '').trim();
    const category = String(item.Category ?? '').trim();
    const parent = shortname
      .replace(/\.(?:item|entity|world)$/i, '')
      .split('.')
      .map((_, index, parts) => parts.slice(0, parts.length - index).join('.'))
      .find((candidate) => candidate !== shortname && baseShortnames.has(candidate));
    const entryType =
      category === 'Ammo'
        ? 'ammunition'
        : TURRET_TRAP_PATTERN.test(shortname) && category === 'Deployables'
          ? 'turret'
          : /^(?:grenade\.|explosive\.|rocket\.launcher)/.test(shortname) || category === 'Explosives'
            ? 'explosive'
            : parent
              ? 'skin'
              : 'weapon';
    const consoleNote = CONSOLE_CONFIRMED.get(shortname) ?? null;

    return {
      item_id: item.ItemID == null ? null : String(item.ItemID),
      shortname,
      display_name: name,
      category: entryType === 'weapon' || entryType === 'skin' ? 'weapon' : entryType,
      entry_type: entryType,
      base_shortname: parent ?? shortname,
      aliases: aliases[shortname] ?? [],
      image: typeof item.image === 'string' && item.image.startsWith('http') ? item.image : null,
      platform: consoleNote ? 'rust_console' : 'shared_reference',
      console_status: consoleNote ? 'confirmed' : 'corrosionhour_reference',
      console_evidence: consoleNote,
      verification: consoleNote ? 'rce_catalogue' : 'corrosionhour_reference',
      source_url: 'https://www.corrosionhour.com/rust-item-list/',
    };
  })
  .sort((a, b) => a.shortname.localeCompare(b.shortname) || a.display_name.localeCompare(b.display_name));

const counts = {};
for (const weapon of weapons) counts[weapon.entry_type] = (counts[weapon.entry_type] ?? 0) + 1;

const output = {
  _meta: {
    source: 'https://www.corrosionhour.com/rust-item-list/',
    rce_reference: 'https://rust-console-edition.gitbook.io/community-servers/feature-guides/item-management',
    rce_reference_note:
      'The Rust Console Edition community-server docs refer admins to the CorrosionHour item list and warn that some listed items may not be implemented in Console Edition yet.',
    built_from: 'src/data/rust-items.json',
    total_entries: weapons.length,
    counts,
    console_confirmed_entries: weapons.filter((weapon) => weapon.console_status === 'confirmed').length,
    reference_only_entries: weapons.filter((weapon) => weapon.console_status !== 'confirmed').length,
    reference_synced: reference._meta?.synced ?? null,
    caveat:
      'The Console build has no public item-list command and no official per-item RCE shortname manifest. Base fields come from CorrosionHour; entries marked confirmed have an explicit RCE doc or patch-note source. Other entries are shared reference-catalogue entries and may include PC-only items. Add new verified shortnames/aliases here without changing the parser.',
  },
  weapons,
};

writeFileSync(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`);
console.log(`Wrote ${weapons.length} RCE weapon entries (${Object.entries(counts).map(([k, v]) => `${k}:${v}`).join(', ')})`);
console.log(`Explicit console-confirmed: ${output._meta.console_confirmed_entries}`);
