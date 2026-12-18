import { ButtonStyle } from 'discord.js';
import { button, customId, row, stringSelect } from './components.js';
import { buildEmbed } from './embeds.js';
import { COLORS } from '../config/constants.js';
import { boothDestination, boothMessages, normaliseBoothRules } from '../services/zones/box-booths.js';
import { colourLabel } from '../config/colour-words.js';
import { icon } from './icons.js';
const number = (value) => Math.round(Number(value) * 100) / 100;
const onOff = (value) => (value ? 'on' : 'off');

/** One short line about the last entry attempt, so staff see the watch work. */
function lastEntryText(entry) {
  if (!entry?.at) return 'none yet';
  const at = Math.floor(Number(entry.at) / 1000);
  const who = entry.gamertag ? ` · ${entry.gamertag}` : '';
  const what = entry.handled ? entry.action ?? 'handled' : entry.reason ?? 'no action';
  return `${what}${who} · <t:${at}:R>`;
}

/** Shared panels for /tp home and /tp booth, so buttons can redraw them. */
export function homeView({ home = null, homes = null, notice = null, slot = 1, slotLimit = 1 } = {}) {
  const slotNumber = Math.max(1, Math.trunc(Number(slot) || 1));
  const limit = Math.max(1, Math.trunc(Number(slotLimit) || 1));
  const lines = [];
  if (notice) lines.push(notice);
  lines.push(
    home
      ? `Home · slot **${slotNumber}/${limit}**: **(${number(home.x)}, ${number(home.y)}, ${number(home.z)})**\nSaved <t:${Math.floor(Number(home.updated_at) / 1000)}:R>`
      : `No home saved yet in slot **${slotNumber}/${limit}**.`,
  );
  if (Array.isArray(homes) && homes.length > 0) {
    lines.push(
      `Saved slots: ${homes
        .map((entry) => `${Number(entry.slot) === slotNumber ? '▶ ' : ''}${entry.slot}`)
        .join(' · ')}`,
    );
  }
  lines.push('Stand where you want your home and press **Gather POS**. The bot reads your live position from the server.');

  const controls = [
    button({
      id: customId('tp', 'home-save', String(slotNumber)),
      label: 'Gather POS',
      emoji: icon('map'),
      style: ButtonStyle.Primary,
    }),
    button({ id: customId('tp', 'home-go', String(slotNumber)), label: 'Go home', emoji: icon('play'), disabled: !home }),
  ];
  if (limit > 1) {
    controls.push(
      button({
        id: customId('tp', 'home-slot', String(slotNumber)),
        label: `Home Slot ${slotNumber}/${limit}`,
        emoji: icon('map'),
      }),
    );
  }

  return {
    embeds: [
      buildEmbed({
        title: 'Teleport home',
        description: lines.join('\n\n'),
        color: COLORS.brand,
      }),
    ],
    components: [row(...controls)],
  };
}

export function domeView({ dome, notice = null } = {}) {
  const lines = [];
  if (notice) lines.push(notice);
  if (dome) {
    const destination = dome.portal?.destination ?? null;
    lines.push(
      `Dome **${dome.name}** at **(${number(dome.center.x)}, ${number(dome.center.y)}, ${number(dome.center.z)})**`,
      `${dome.rings?.length ?? 0} shell(s): ${(dome.colors ?? []).join(' → ') || 'none'}`,
      destination
        ? `Portal sends players to **(${number(destination.x)}, ${number(destination.y)}, ${number(destination.z)})**`
        : 'Portal destination: **not set**',
    );
  } else {
    lines.push('Dome not found.');
  }
  lines.push('Stand where the portal should send players, then press **Gather POS here**. You do not type coordinates.');

  return {
    embeds: [
      buildEmbed({
        title: dome ? `Dome: ${dome.name}` : 'Dome',
        description: lines.join('\n'),
        color: COLORS.brand,
      }),
    ],
    components: dome
      ? [
          row(
            button({ id: customId('tp', 'dome-save', dome.name), label: 'Gather POS here', emoji: icon('map'), style: ButtonStyle.Primary }),
            button({ id: customId('tp', 'dome-messages', dome.name), label: 'Messages', emoji: icon('support') }),
          ),
        ]
      : [],
  };
}

/**
 * Line-up buttons: one press moves the box 0.1 m, or turns it 5°. Staff line a
 * booth up with a foundation by pressing, not by typing numbers.
 */
export function boothAdjustRows(booth) {
  if (!booth) return [];
  const id = (axis, step) => customId('tp', 'booth-nudge', booth.name, axis, step);
  return [
    // Move the way the box faces, not the way the world points.
    row(
      button({ id: customId('tp', 'booth-nudge', booth.name, 'forward', '0.5'), label: 'Forward 0.5', emoji: icon('up') }),
      button({ id: customId('tp', 'booth-nudge', booth.name, 'back', '0.5'), label: 'Back 0.5', emoji: icon('down') }),
      button({ id: customId('tp', 'booth-nudge', booth.name, 'left', '0.5'), label: 'Left 0.5', emoji: icon('back') }),
      button({ id: customId('tp', 'booth-nudge', booth.name, 'right', '0.5'), label: 'Right 0.5', emoji: icon('next') }),
    ),
    row(
      button({ id: id('x', '-0.1'), label: 'X -0.1' }),
      button({ id: id('x', '0.1'), label: 'X +0.1' }),
      button({ id: id('z', '-0.1'), label: 'Z -0.1' }),
      button({ id: id('z', '0.1'), label: 'Z +0.1' }),
    ),
    row(
      button({ id: id('y', '0.1'), label: 'Lift 0.1' }),
      button({ id: id('y', '-0.1'), label: 'Drop 0.1' }),
      button({ id: id('yaw', '-5'), label: 'Turn left 5°' }),
      button({ id: id('yaw', '5'), label: 'Turn right 5°' }),
    ),
    row(
      button({ id: customId('tp', 'booth-snap', booth.name), label: 'Snap to 3 m grid' }),
      button({ id: customId('tp', 'booth-snap', booth.name, 'force'), label: 'Snap anyway' }),
      button({ id: customId('tp', 'booth-grid', booth.name), label: 'Use this booth as grid' }),
      button({ id: customId('tp', 'booth-go', booth.name), label: 'Teleport me there', emoji: icon('bounty') }),
    ),
  ];
}

/** Rules panel for one booth. Each button sends one zone edit; nothing is typed. */
export function boothRulesView({ booth, notice = null } = {}) {
  const rules = normaliseBoothRules(booth?.rules ?? {});
  const pick = (action) => customId('tp', 'booth-rules', booth.name, action);
  const toggle = (on) => (on ? ButtonStyle.Success : ButtonStyle.Secondary);
  return {
    embeds: [
      buildEmbed({
        title: `Rules: ${booth.name}`,
        description: [
          notice,
          [
            `PvP damage: **${onOff(rules.pvp)}**`,
            `Building: **${onOff(rules.building)}**`,
            `Building damage: **${onOff(rules.buildingDamage)}**`,
            `NPC damage: **${onOff(rules.npc)}**`,
            `Radiation: **${rules.radiation ? `${rules.radiation} per tick` : 'off'}**`,
          ].join('\n'),
          'These rules change this booth only. The zone next to it keeps its own rules.',
          'The console has no separate switch for deployables. **Building** is the only build switch it offers.',
        ]
          .filter(Boolean)
          .join('\n\n'),
        color: COLORS.brand,
      }),
    ],
    components: [
      row(
        button({ id: pick('pvp'), label: `PvP: ${onOff(rules.pvp)}`, emoji: icon('battle'), style: toggle(rules.pvp) }),
        button({ id: pick('building'), label: `Building: ${onOff(rules.building)}`, emoji: icon('templates'), style: toggle(rules.building) }),
      ),
      row(
        button({ id: pick('buildingDamage'), label: `Building damage: ${onOff(rules.buildingDamage)}`, emoji: icon('fire'), style: toggle(rules.buildingDamage) }),
        button({ id: pick('npc'), label: `NPC damage: ${onOff(rules.npc)}`, emoji: icon('game_mines'), style: toggle(rules.npc) }),
      ),
      row(
        button({
          id: pick('radiation'),
          label: `Radiation: ${rules.radiation ? 'on' : 'off'}`,
          emoji: icon('game_scratch_radiation'),
          style: toggle(rules.radiation > 0),
        }),
      ),
      row(
        stringSelect({
          id: customId('tp', 'booth-rad', booth.name),
          placeholder: 'Radiation amount per tick',
          min: 1,
          max: 1,
          options: [1, 5, 10, 25, 50, 100].map((value) => ({
            label: `${value} per tick`,
            // Discord wants select values of 10 characters or more.
            value: `radiation:${value}`,
            default: rules.radiation === value,
          })),
        }),
      ),
      row(button({ id: pick('back'), label: 'Back', emoji: icon('back') })),
    ],
  };
}

export function boothView({ booth, notice = null } = {}) {
  const lines = [];
  if (notice) lines.push(notice);
  if (booth) {
    const kit = booth.kitName ?? (booth.actionType === 'kit' ? booth.actionData : null);
    const rules = normaliseBoothRules(booth.rules ?? {});
    const destination = boothDestination(booth);
    const back = booth.returnBox ?? null;
    const messages = boothMessages(booth);
    lines.push(
      `Booth **${booth.name}** · where players step in: **(${number(booth.x)}, ${number(booth.y)}, ${number(booth.z)})**`,
      `Sends players to: **${destination ? `(${destination})` : 'not set'}**`,
      `Return box: **${back ? `(${number(back.x)}, ${number(back.y)}, ${number(back.z)})` : 'not set'}**`,
      `Kit on entry: **${kit ?? 'none'}**`,
      `Enter text: **${messages.enter}**`,
      `Leave text: **${messages.leave}**`,
      `Glow: **${colourLabel(booth.color)}** · **${booth.sizeX}×${booth.sizeZ}×${booth.sizeY} m** (width × depth × height)`,
      `Rules: PvP **${onOff(rules.pvp)}** · Building **${onOff(rules.building)}** · Building damage **${onOff(rules.buildingDamage)}** · NPC damage **${onOff(rules.npc)}** · Radiation **${rules.radiation ? `${rules.radiation}/tick` : 'off'}**`,
      `Last entry: **${lastEntryText(booth.lastEntry)}**`,
    );
  } else {
    lines.push('Booth not found.');
  }
  lines.push(
    '**Forward, Back, Left and Right** move the box 0.5 m the way it faces.',
    'The buttons below move the box 0.1 m or turn it 5° per press.',
    '**Snap to 3 m grid** puts the box centre on the nearest grid line on X and Z. A jump over 0.75 m usually means the line is wrong for this room.',
    '**Use this booth as grid** only saves the line through this box. It does not move the box. To centre the box, stand in the middle of the room and press **Center box on me**. Then press **Use this booth as grid** so later booths follow the same line.',
    '**Gather POS here** sets where players arrive.',
    '**Return box here** puts a box at your feet that sends players back to the booth.',
    '**Center box on me** puts the booth box exactly where you stand now. The return box stays where it is.',
    '**Messages** changes the enter text, the leave text, the colour and the size.',
    '**Rules** turns PvP, building, building damage, NPC damage and radiation on or off for this booth only.',
  );

  return {
    embeds: [
      buildEmbed({
        title: booth ? `Booth teleport: ${booth.name}` : 'Booth teleport',
        description: lines.join('\n'),
        color: COLORS.brand,
      }),
    ],
    components: booth
      ? [
          row(
            button({ id: customId('tp', 'booth-save', booth.name), label: 'Gather POS here', emoji: icon('map'), style: ButtonStyle.Primary }),
            button({ id: customId('tp', 'booth-back', booth.name), label: 'Return box here', emoji: icon('refresh'), style: ButtonStyle.Primary }),
            button({ id: customId('tp', 'booth-move', booth.name), label: 'Center box on me', emoji: icon('item') }),
            button({ id: customId('tp', 'booth-messages', booth.name), label: 'Messages', emoji: icon('support') }),
            button({ id: customId('tp', 'booth-rules', booth.name, 'open'), label: 'Rules', emoji: icon('config') }),
          ),
          ...boothAdjustRows(booth),
        ]
      : [],
  };
}
