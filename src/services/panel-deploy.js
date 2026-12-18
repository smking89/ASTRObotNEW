import { ButtonStyle, ChannelType } from 'discord.js';
import { button, customId, row } from '../ui/components.js';
import { footerHas } from '../ui/embed-markers.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { normalizeStructureName } from './template-builder.js';
import { icon, runWithIcons } from '../ui/icons.js';
import { hubPayload, staffHubPayload } from '../panels/hub.js';
import { supportPayload } from '../panels/support.js';
import { invitePayload } from '../config/invite.js';
import playerProfilePanel from '../panels/player-profile.js';
import { deletePostedPanel, getPostedPanel, listPostedPanels, savePostedPanel } from '../db/repositories/posted-panels.js';
import { commandIdsFor, commandLink } from './command-links.js';

/**
 * Builds and posts the interactive panels a template wants in place.
 *
 * Every panel is a static entry card with a button that opens the real panel
 * through the shared `openpanel` component, so the buttons keep working after
 * a restart. Panels are idempotent: each embed carries a footer marker, so
 * re-applying a template repairs a missing panel without stacking duplicates.
 */

/**
 * Builds a panel payload with the guild's SVG icon set. Every caller goes
 * through here, so a template card never falls back to unicode emoji when the
 * guild has the uploaded icons.
 */
export async function panelPayload(definition, guildId) {
  // A card that lists commands needs the live command ids to make them
  // clickable. The fetch is cached, so a sweep of many panels is cheap.
  const ids = definition?.commandLinks ? await commandIdsFor(guildId) : null;
  return runWithIcons(guildId, () => definition.payload(ids));
}

const open = (panelId, label, emoji) =>
  button({ id: customId('openpanel', panelId), label, emoji, style: ButtonStyle.Success });

// Older layouts call the ticket panel `tickets`; the deployed panel is the same.
const PANEL_ALIASES = Object.freeze({ tickets: 'support' });
const canonicalPanelType = (type) => PANEL_ALIASES[String(type ?? '').toLowerCase()] ?? String(type ?? '').toLowerCase();

export function featuresPayload(ids = null) {
  return {
    embeds: [
      buildEmbed({
        title: '✨ AstroBot Features',
        color: COLORS.brand,
        description:
          'Every AstroBot system in one place. Run `/features` to open this guide again. Use `/commands` to see what your roles unlock, or open a panel with the button below.',
        fields: [
          { name: '💰 Economy & marketplace', value: 'Wallets, banks, shops, kits, auctions, player trading, marketplace fees and Astro Pro pricing tiers.', inline: false },
          { name: '⚔️ Combat Lock & safety', value: 'Combat Lock after PvP damage or kills, optional Raid Block, and independent switches for teleports, Dial-A-Ride and kits/shop deliveries. Set duration and triggers in `/config` → **Combat & Safety**.', inline: false },
          { name: '📍 Teleports & team moves', value: 'TP Home with `server.printpos` +0.75 Y, role-based home slots, Team TP, Team Summon with Accept/Decline prompts, warmup, shared cooldowns and Combat Lock. Open `/player-panel` or `/tp`; configure access, VIP role and extra role gates in `/config` → **Teleports**.', inline: false },
          { name: '🗺️ Dial-A-Ride', value: "In-game `[QC] Let's go!` opens a 15-second Quick Chat menu for 9 vehicles. `/claim` offers an eligible kit picker and role-filtered vehicle picker: riders, pilots, drivers and per-vehicle roles use Discord roles like Koas. Vehicles spawn south of you with fuel and gear. Set Rider/Pilot/Driver roles, per-vehicle roles, fuel, distance and cooldowns in `/config` → **Dial-A-Ride** and the Vehicle Settings Panel.", inline: false },
          { name: '🎭 Roles & feature gates', value: 'Every feature can have its own Discord role gate. Open `/config` → **Feature roles** and pick roles for Shop, Marketplace, Casino, LFG, Claim, Battle Pass, Teams, Bounties, Challenges, Referrals, Leaderboards, Events, Support, Moderation, Free roles and Dial-A-Ride. Empty means everyone; staff and admins always pass. Use native Discord role pickers in `/config` and `/set`, plus per-vehicle role pickers for Dial-A-Ride and teleport role gates.', inline: false },
          { name: '📊 Poll intelligence', value: 'Basic totals and advanced voter profiles: Xbox Gamertag / PSN ID, Astro Score rival rating, clan tag, team tag and clan rank.', inline: false },
          { name: '🎮 Games & progression', value: 'Solo casino games, 1v1 duels, jackpots, battle pass, daily streaks, badges, bounties, leaderboards and referrals.', inline: false },
          { name: '🛡️ Teams & wars', value: 'Clans, team tags, member ranks, rival wins, team wars, ORP zones and shared clan identity.', inline: false },
          { name: '🎪 Event Engine', value: 'Open `/events` to join or leave events and `/events-config` to configure each event. Every event has its own announcement channel, in-game and Discord join/leave messages, Quick Chat/global-chat triggers, optional Discord reaction emojis, and manual, repeat-every-X-minutes or X-players-online triggers. Event types: Node Pyramid, Node Houses, Bridge Building, Gun Game, Docked Cargo, Alpha Pack, Shark Infestation, Boss Madness, Most Wanted, Fallout Nuke and The Booth. The RCON queue sends one command every 200ms.', inline: false },
          { name: '👋 Onboarding & community', value: 'Welcomer, auto roles, borderwall verification, free roles, reaction roles, temp channels, time roles and join/leave analytics.', inline: false },
          { name: '🖥️ Server operations', value: 'RCON servers, live status, wipe scripts, killfeed, raid alerts, staff tickets, moderation and backups. The read-only **players-queue** and **global-players-queue** channels run RCON `serverinfo` on every refresh and show live player and queue counts; set the interval with `STATS_CHANNELS_INTERVAL_SECONDS`.', inline: false },
          { name: '🎮 Player Panel & role panels', value: 'The **Player Panel** (`/player-panel` or the posted card) puts every player tool in one menu: profile, history, timeline, teleports and raids, daily rewards, kits and rides, shop, marketplace, free roles, events, games, jackpot, wallet, leaderboards, battle pass, challenges, bounties, teams, LFG, referrals and support. The private staff channel has the **Staff Panel**, **Admin Panel** and **Owner Panel**.', inline: false },
          { name: '🎨 Custom Zone HUDs', value: 'Use `/zonehud` or the Admin/Owner panels to design native Custom Zone HUD messages with header, badge, body, equipment rows, colours and preview. Assign a HUD to a real Custom Zone from the live server; sync changes only `showchatmessage` and `entermessage`, and never creates or deletes a zone.', inline: false },
          { name: '📺 QR broadcasts, signs and placeholders', value: 'QR codes from `/qr` and repeating QR broadcast presets from `/qrbroadcast` use `serverbroadcastmessage` with rich-text marks. Entity and neon signs come from `/sign`, and `/placeholders` lists every killfeed and game feed token with PvP and PvE stats, K/D ratios, wallets, distance, legacy tokens and formatting rules.', inline: false },
          { name: '🛡️ Admin Scope (Owner)', value: 'Owner-only anti-admin-abuse: blacklist items and kits with Smart Kit Guard, block non-owner staff spawns/gifts from AstroBot and the in-game Admin Menu, punish with kick/temp-ban/permanent ban, clean inventories, log audit alerts and DM the owner. Use `/admin-scope panel`, `/admin-scope toggle` and `/admin-scope test`, or **Admin Scope** in the Owner Panel (`/owner`).', inline: false },
          { name: '🧱 Templates & control panels', value: 'Official panel-first layouts with Server, Global, Support and Staff categories: local feeds in Server, the global player count/queue and killfeed in Global, ticket panels in Support, and owner/admin/moderator command panels in Staff. Includes a full template builder, **Update & prune** to update a live server while keeping matching channels and messages, template repair, one-click panel deployment, a Staff Panel for moderation, staff, wipes and status, an Admin Panel for admin tools and an Owner Panel for every server setting.', inline: false },
          {
            name: '⌨️ Command list',
            value: `Open ${commandLink('commands', ids)} to see every command your roles unlock. Jump straight in with ${commandLink('player-panel', ids)}, ${commandLink('claim', ids)}, ${commandLink('shop', ids)}, ${commandLink('play', ids)}, ${commandLink('team', ids)}, ${commandLink('placeholders', ids)} or ${commandLink('support', ids)}.`,
            inline: false,
          },
        ],
        footer: 'AstroBot panel · astro features · v17',
      }),
    ],
    components: [
      row(button({ id: customId('openpanel', 'hub'), label: 'Open player hub', emoji: icon('hub'), style: ButtonStyle.Success })),
      row(
        button({ id: customId('openpanel', 'timeline'), label: 'History & Timeline', emoji: icon('timeline'), style: ButtonStyle.Primary }),
      ),
    ],
  };
}

/**
 * The public wiki card. One field per system, written for players first and
 * staff second, so a member can find the right command without a ticket.
 */
export function wikiPayload() {
  return {
    embeds: [
      buildEmbed({
        title: '📖 AstroBot Wiki',
        color: COLORS.info,
        description:
          'Guides for every AstroBot system. Pick the section you need. Staff tools need a staff role.',
        fields: [
          { name: '🚀 Start here', value: 'Run `/link` to connect your Xbox or PSN name. Run `/commands` to see what your roles unlock. Run `/features` for the full feature guide. The player hub holds every panel.', inline: false },
          { name: '🎫 Support', value: 'Use the buttons in #player-support to open a private ticket. Only you and staff see it. Closed tickets move to a private archive that only bot owners can see.', inline: false },
          { name: '💰 Coins, shop and market', value: 'Use `/shop` for kits and packs. Use `/claim` for your daily streak, eligible kit claims and Dial-A-Ride vehicles. Use `/market` to trade with players. Use `/leaderboards` to see the top players.', inline: false },
          { name: '📍 Teleports, Combat Lock & Dial-A-Ride', value: "Open `/player-panel` for Gather POS, TP Home, role-based home slots, Team TP and Team Summon. `/tp home` works too. In game, send `[QC] Let's go!` then answer with the matching Quick Chat within 15 seconds. Riders, pilots and drivers see only the vehicles their Discord roles allow. Combat Lock blocks kits, teleports and vehicles after PvP damage or kills. Set everything in `/config` → **Combat & Safety**, **Teleports**, **Dial-A-Ride** and **Feature roles**.", inline: false },
          { name: '🎮 Games', value: 'Use `/play` for solo casino games and 1v1 duels. Every wager uses coins from your wallet.', inline: false },
          { name: '🛡️ Teams, wars and events', value: 'Use `/team` to create a clan and set an ORP zone. Use `/challenge` for a 1v1 wager. Use `/bounty` to place a bounty. Use `/battle-pass` and `/progression` to see your rewards.', inline: false },
          { name: '🎪 Event Engine', value: 'Use `/events` to join or leave custom events. Players can join with Quick Chat (for example `Let\'s go!`) or global chat `join`, or from the event post buttons and reaction emojis. Staff use `/events-config` to pick the event post channel, edit join/leave messages, set a recurring interval or a minimum online player count, configure Gun Game weapon ladders, Node House ore ratios and RF frequencies, and create real Rust zones.', inline: false },
          { name: '👋 Community', value: 'Use `/freeroles` to pick roles. Use `/poll` to start a vote. Use `/lfg` to find teammates. Use `/referral` to invite friends.', inline: false },
          { name: '📺 QR broadcasts and signs', value: 'Use `/qr` for a one-off QR code, or `/qrbroadcast panel` to create, test, pause or delete repeating QR broadcast presets by name. Both use `serverbroadcastmessage` with rich-text marks. Use `/sign` or `/sign panel:true` for entity and neon signs; staff manage saved signs by name in the Signs panel.', inline: false },
          { name: '📋 Killfeed placeholders', value: 'Run `/placeholders` to see every token and formatting rule. General tokens cover names, kills, deaths, streaks, K/D, wallets, XP, levels, ranks, rival points, clan and team tags, badges, currency, stolen coins and distance. PvP and PvE tokens use their own kills and deaths. K/D rounds to 2 decimals, and `{Distance}` shows Mystery Box when no position is tracked. Use the tokens in `/config` → Killfeed.', inline: false },
          { name: '🎭 Roles & feature gates', value: 'Use `/config` → **Feature roles** to choose which roles unlock each feature. Empty means everyone, and staff and admins always pass. Dial-A-Ride has Rider, Pilot and Driver roles plus per-vehicle role lists; teleports take extra role gates. Role settings use native Discord role pickers in `/config` and `/set`.', inline: false },
          { name: '🧱 Server setup (staff only)', value: 'Use `/config` for settings. Use `/support-setup` for the ticket area. Use `/deploy-panels` to post the panels. Use `/onboarding` for welcome tools. The Staff Panel holds moderation, staff, wipes and status. The Admin Panel opens QR broadcasts and signs.', inline: false },
          { name: '❓ Still stuck?', value: 'Open a ticket from #player-support. Give your server name, your gamertag and a short description of the problem.', inline: false },
        ],
        footer: 'AstroBot panel · astro wiki · v9',
      }),
    ],
    components: [row(button({ id: customId('openpanel', 'hub'), label: 'Open player hub', emoji: icon('hub'), style: ButtonStyle.Success }))],
  };
}

const FEATURE_CATALOGUE_REQUIREMENTS = Object.freeze([
  { label: 'Polls', tokens: [/poll/i] },
  { label: 'Economy', tokens: [/economy/i] },
  { label: 'Server operations', tokens: [/RCON/i] },
  { label: 'QR broadcasts and signs', tokens: [/QR broadcast/i, /entity and neon signs/i] },
  { label: 'Combat Lock', tokens: [/Combat Lock/i, /Raid Block/i] },
  { label: 'Teleports and team moves', tokens: [/TP Home/i, /Team TP/i, /Team Summon/i] },
  { label: 'Dial-A-Ride', tokens: [/Dial-A-Ride/i, /Quick Chat/i] },
  { label: 'Role gates', tokens: [/Feature roles/i, /Rider/i, /Pilot/i, /Driver/i] },
  { label: 'Killfeed placeholders', tokens: [/\/placeholders/, /PvP/i, /PvE/i, /game feed/i] },
  { label: 'Templates', tokens: [/template/i] },
  { label: 'Astro Pro', tokens: [/Astro Pro/i] },
  { label: 'Command discovery', tokens: [/\/commands/, /\/features/] },
  { label: 'Player and role panels', tokens: [/Player Panel/i, /Staff Panel/i, /Admin Panel/i, /Owner Panel/i] },
  { label: 'Live player queue', tokens: [/players-queue/i, /serverinfo/i, /read.only/i] },
  { label: 'Custom Zone HUDs', tokens: [/Custom Zone HUD/i, /showchatmessage/i] },
  { label: 'Template prune', tokens: [/Update & prune/i] },
  { label: 'Admin Scope', tokens: [/Admin Scope/i, /Smart Kit Guard/i, /\/admin-scope panel/i, /\/admin-scope toggle/i, /\/admin-scope test/i] },
]);

/** Staff and developer tools belong in their own panels, not the public guide. */
const FEATURE_CATALOGUE_DEV_ONLY = Object.freeze([
  /bot-previews/i,
  /\/preview\b/i,
  /\/deploy-panels\b/i,
  /Astro Staff & Dev Panel/i,
]);

/**
 * Keeps the advertised feature catalogue honest as the product changes. The
 * check runs in `npm run check`, so a renamed feature or dropped capability
 * fails validation instead of silently disappearing from `/features`.
 */
export function featureCatalogueIssues() {
  const payload = featuresPayload();
  const embed = payload.embeds?.[0]?.data ?? payload.embeds?.[0] ?? {};
  const fields = Array.isArray(embed.fields) ? embed.fields : [];
  const text = [`${embed.description ?? ''}`, ...fields.map((field) => `${field.name}\n${field.value}`)].join('\n');
  const issues = [];

  if (fields.length < 8) issues.push(`Feature catalogue has only ${fields.length} fields.`);
  if (fields.length > 25) issues.push(`Feature catalogue has ${fields.length}/25 fields.`);
  if (new Set(fields.map((field) => field.name)).size !== fields.length) issues.push('Feature catalogue has duplicate field names.');
  for (const field of fields) {
    if (!String(field.name ?? '').trim() || !String(field.value ?? '').trim()) issues.push('Feature catalogue has an empty field.');
    if (String(field.value ?? '').length > 1024) issues.push(`Feature catalogue field "${field.name}" exceeds 1024 characters.`);
  }

  const total = fields.reduce((sum, field) => sum + String(field.value ?? '').length, 0);
  if (total > 6000) issues.push(`Feature catalogue body is ${total}/6000 characters.`);

  for (const requirement of FEATURE_CATALOGUE_REQUIREMENTS) {
    if (!requirement.tokens.every((token) => token.test(text))) {
      issues.push(`Feature catalogue is missing the ${requirement.label} capability.`);
    }
  }
  for (const token of FEATURE_CATALOGUE_DEV_ONLY) {
    if (token.test(text)) issues.push(`Feature catalogue exposes developer-only text: ${token}`);
  }
  return issues;
}

export const PANEL_DEFINITIONS = Object.freeze({
  // The hub is the front door: dropdowns for every player and staff panel, so
  // nobody has to remember slash commands.
  hub: {
    marker: 'AstroBot panel · hub',
    revision: 2,
    payload: () => hubPayload(),
  },
  support: {
    // The ticket intake uses its own privacy footer instead of the generic
    // panel footer; match it so an existing card is never duplicated.
    marker: 'can see your ticket.',
    payload: () => supportPayload({ audience: 'player' }),
  },
  invite: {
    marker: 'AstroBot invite',
    payload: () => invitePayload(),
  },
  'player-profile': {
    marker: 'Only you can see your profile replies',
    payload: () => playerProfilePanel.render(),
  },
  'bot-owner-support': {
    marker: 'can see your ticket.',
    payload: () => supportPayload({ audience: 'owner' }),
  },
  // The staff master panel is posted in the staff area, never with the players.
  'staff-hub': {
    marker: 'AstroBot panel · staff hub',
    revision: 5,
    payload: () => staffHubPayload(),
  },
  'admin-hub': {
    marker: 'AstroBot panel · admin hub',
    revision: 2,
    payload: () => ({
      embeds: [
        buildEmbed({
          title: '🛡️ Admin Panel',
          color: COLORS.gold,
          description:
            'Administrator and owner tools: server management, announcements, events, QR broadcasts, signs, configuration, features, VIP store, shop, kits, templates, licenses and analytics. Press **Open Admin Panel** to choose a destination.',
          footer: 'AstroBot panel · admin hub · v2',
        }),
      ],
      components: [
        row(
          button({
            id: customId('openpanel-admin', 'admin-hub'),
            label: 'Open Admin Panel',
            emoji: icon('admin'),
            style: ButtonStyle.Success,
          }),
        ),
      ],
    }),
  },
  'owner-hub': {
    marker: 'AstroBot panel · owner hub',
    revision: 1,
    payload: () => ({
      embeds: [
        buildEmbed({
          title: '👑 Owner Panel',
          color: COLORS.gold,
          description:
            'Server owner tools: templates, setup wizard, licenses, analytics, backups and every server setting. Press **Open Owner Panel** to choose a destination. Admins can use it too.',
          footer: 'AstroBot panel · owner hub · v1',
        }),
      ],
      components: [
        row(
          button({
            id: customId('openpanel-admin', 'owner-hub'),
            label: 'Open Owner Panel',
            emoji: icon('crown'),
            style: ButtonStyle.Success,
          }),
        ),
      ],
    }),
  },
  'astro-dev': {
    marker: 'AstroBot panel · astro dev',
    revision: 1,
    payload: () => ({
      embeds: [
        buildEmbed({
          title: '🛠️ Astro Staff & Dev Panel',
          color: COLORS.danger,
          description:
            'Astro staff and developer tools: developer administration, licenses, server fleet, templates, announcements, analytics, marketplace, QR broadcasts, Zone HUDs, signs, wipes and polls. Press **Open Astro Staff & Dev Panel**.',
          footer: 'AstroBot panel · astro dev · v1',
        }),
      ],
      components: [
        row(
          button({
            id: customId('openpanel-astro', 'astro-dev'),
            label: 'Open Astro Staff & Dev Panel',
            emoji: icon('dev'),
            style: ButtonStyle.Success,
          }),
        ),
      ],
    }),
  },
  qrbroadcast: {
    marker: 'AstroBot panel · qr broadcast',
    revision: 2,
    payload: () => ({
      embeds: [
        buildEmbed({
          title: 'QR Broadcasts',
          color: COLORS.brand,
          description: 'Create, test, pause and delete repeating QR broadcasts in game. Press **Open QR Broadcasts** to pick a preset by name.',
          footer: 'AstroBot panel · qr broadcast · v2',
        }),
      ],
      components: [row(button({ id: customId('qrbroadcast', 'open'), label: 'Open QR Broadcasts', emoji: icon('qr'), style: ButtonStyle.Success }))],
    }),
  },
  zonehud: {
    marker: 'AstroBot panel · zone hud',
    revision: 1,
    payload: () => ({
      embeds: [
        buildEmbed({
          title: '🎨 Custom Zone HUDs',
          color: COLORS.brand,
          description:
            'Design native Custom Zone HUD messages with header, badge, sections and colours. Preview them, pick a real zone from the live server and apply the HUD without creating or deleting zones. Press **Open Custom Zone HUDs**.',
          footer: 'AstroBot panel · zone hud · v1',
        }),
      ],
      components: [
        row(button({ id: customId('zonehud', 'open'), label: 'Open Custom Zone HUDs', emoji: icon('palette'), style: ButtonStyle.Success })),
      ],
    }),
  },
  signs: {
    marker: 'AstroBot panel · signs',
    revision: 1,
    payload: () => ({
      embeds: [
        buildEmbed({
          title: 'Signs',
          color: COLORS.brand,
          description: 'Build, rebuild and remove entity and neon signs by name. Press **Open Signs** to manage saved signs.',
          footer: 'AstroBot panel · signs · v1',
        }),
      ],
      components: [row(button({ id: customId('signs', 'open'), label: 'Open Signs', style: ButtonStyle.Success }))],
    }),
  },

  shop: {
    marker: 'AstroBot panel · shop',
    payload: () => ({
      embeds: [
        buildEmbed({
          title: '🛒 Server Shop',
          color: COLORS.brand,
          description: 'Browse kits, items and coin packs. Press **Open shop** to see live stock and prices.',
          footer: 'AstroBot panel · shop',
        }),
      ],
      components: [row(button({ id: customId('shop', 'open'), label: 'Open shop', emoji: icon('shop'), style: ButtonStyle.Success }))],
    }),
  },
  lfg: {
    marker: 'AstroBot panel · lfg',
    payload: () => ({
      embeds: [
        buildEmbed({
          title: '🤝 Looking for Group',
          color: COLORS.brand,
          description: 'Find teammates for your next wipe. Press **Browse listings** to join a squad or create your own.',
          footer: 'AstroBot panel · lfg',
        }),
      ],
      components: [row(button({ id: customId('lfg', 'browse'), label: 'Browse listings', emoji: icon('search'), style: ButtonStyle.Success }))],
    }),
  },
  games: {
    marker: 'AstroBot panel · games',
    revision: '3',
    payload: () => ({
      embeds: [
        buildEmbed({
          title: '🎮 Games & Casino',
          color: COLORS.brand,
          description:
            'Pick from the full game catalogue and open a wager prompt in one step. Solo games include Blackjack, Color Clash, Dice, Treasure Slots, Spin Wheel, Tower, Mines, Crash, Plinko, Roulette and four themed scratch cards; 1v1 challenges are available inside the Games panel.',
          fields: [
            { name: 'Solo games', value: 'Blackjack · Color Clash · Dice · Slots · Wheel · Tower · Mines · Crash · Plinko · Roulette · Radiation Rush · High-Voltage Grid · The Royal Vault · The Scrap Pile', inline: false },
            { name: 'Open the panel', value: 'Press **Open games** to choose a game, buy jackpot raffle tickets, or configure the casino.', inline: false },
          ],
          footer: 'AstroBot panel · games · v3',
        }),
      ],
      components: [row(open('play', 'Open games', '🎮'))],
    }),
  },
  teams: {
    marker: 'AstroBot panel · teams',
    payload: () => ({
      embeds: [
        buildEmbed({
          title: '🛡️ Teams & Clans',
          color: COLORS.brand,
          description: 'Create a team, invite players and register your ORP zone. Press **Open teams** to manage your clan.',
          footer: 'AstroBot panel · teams',
        }),
      ],
      components: [row(open('team', 'Open teams', '🛡️'))],
    }),
  },
  referral: {
    marker: 'AstroBot panel · referrals',
    payload: () => ({
      embeds: [
        buildEmbed({
          title: '🎟️ Referrals',
          color: COLORS.brand,
          description: 'Create your code, redeem a friend’s code and climb the referral board. Press **Open referrals**.',
          footer: 'AstroBot panel · referrals',
        }),
      ],
      components: [row(open('referral', 'Open referrals', '🎟️'))],
    }),
  },
  challenges: {
    marker: 'AstroBot panel · challenges',
    payload: () => ({
      embeds: [
        buildEmbed({
          title: '📈 Challenges',
          color: COLORS.brand,
          description:
            'Start a 1v1 challenge, or check your badges and milestones. Press **Open challenges**.',
          footer: 'AstroBot panel · challenges',
        }),
      ],
      components: [row(open('progression', 'Open challenges', '📈'))],
    }),
  },
  rewards: {
    marker: 'AstroBot panel · rewards',
    payload: () => ({
      embeds: [
        buildEmbed({
          title: '🎁 Daily Rewards',
          color: COLORS.brand,
          description: 'Claim your daily streak, open crates and see everything waiting for you. Press **Open rewards**.',
          footer: 'AstroBot panel · rewards',
        }),
      ],
      components: [row(open('claim', 'Open rewards', '🎁'))],
    }),
  },
  kits: {
    marker: 'AstroBot panel · kits',
    revision: 1,
    payload: () => ({
      embeds: [
        buildEmbed({
          title: '🎒 Kit Claim',
          color: COLORS.brand,
          description: 'Claim the kits your roles unlock and have them delivered in game. Press **Open kits**.',
          footer: 'AstroBot panel · kits · v1',
        }),
      ],
      components: [row(open('claim', 'Open kits', '🎒'))],
    }),
  },
  battlepass: {
    marker: 'AstroBot panel · battle pass',
    payload: () => ({
      embeds: [
        buildEmbed({
          title: '🎖️ Battle Pass',
          color: COLORS.brand,
          description: 'Track your tier, unlock rewards and claim everything you have earned. Press **Open battle pass**.',
          footer: 'AstroBot panel · battle pass',
        }),
      ],
      components: [row(open('battle-pass', 'Open battle pass', '🎖️'))],
    }),
  },
  leaderboards: {
    marker: 'AstroBot panel · leaderboards',
    payload: () => ({
      embeds: [
        buildEmbed({
          title: '🏆 Leaderboards',
          color: COLORS.brand,
          description: 'See who leads the server in kills, coins, playtime and Astro Score. Press **Open leaderboards**.',
          footer: 'AstroBot panel · leaderboards',
        }),
      ],
      components: [row(open('leaderboards', 'Open leaderboards', '🏆'))],
    }),
  },
  bounties: {
    marker: 'AstroBot panel · bounties',
    payload: () => ({
      embeds: [
        buildEmbed({
          title: '🎯 Bounties',
          color: COLORS.brand,
          description: 'Place a bounty on a rival or check the ones already live. Press **Open bounties**.',
          footer: 'AstroBot panel · bounties',
        }),
      ],
      components: [row(open('bounty', 'Open bounties', '🎯'))],
    }),
  },
  events: {
    marker: 'AstroBot panel · events',
    payload: () => ({
      embeds: [
        buildEmbed({
          title: '🎪 Server Events',
          color: COLORS.brand,
          description: 'Join custom events, check the next event and open The Booth. Press **Open events**.',
          footer: 'AstroBot panel · events',
        }),
      ],
      components: [row(open('events', 'Open events', '🎪'))],
    }),
  },
  features: {
    marker: 'AstroBot panel · astro features',
    revision: 17,
    commandLinks: true,
    payload: (ids) => featuresPayload(ids),
  },
  wiki: {
    marker: 'AstroBot panel · astro wiki',
    revision: 9,
    payload: () => wikiPayload(),
  },
});

/** Channel-name rules used when a template does not list panels explicitly. */
const RULES = Object.freeze([
  { type: 'bot-owner-support', pattern: /bot.owner.support/i },
  { type: 'support', pattern: /^(?!.*bot.owner).*\b(support|tickets?)\b/i },
  { type: 'shop', pattern: /\bshop\b|\bstore\b/i },
  { type: 'lfg', pattern: /\blfg\b|looking.for.group/i },
  { type: 'games', pattern: /\bgames?\b|\bcasino\b|\barcade\b/i },
  { type: 'teams', pattern: /\bclans?\b|\bteams\b|\bfind-a-team\b|\bwars?\b/i },
  { type: 'rewards', pattern: /reward|claim|daily|streak/i },
  { type: 'referral', pattern: /\breferral|invite.?code|invite.?friends\b/i },
  { type: 'challenges', pattern: /\bchallenge/i },
  { type: 'kits', pattern: /\bkit/i },
  { type: 'battlepass', pattern: /battle.?pass/i },
  { type: 'leaderboards', pattern: /leaderboard|ranking|rankings/i },
  { type: 'events', pattern: /\bevents?\b|network.events|event.hub/i },
  { type: 'bounties', pattern: /bount(y|ies)/i },
  { type: 'invite', pattern: /add.?astrobot/i },
  { type: 'player-profile', pattern: /player.?profiles?|master.profiles?/i },
  { type: 'features', pattern: /astro.?features|bot-features|features/i },
  { type: 'wiki', pattern: /\bwiki\b/i },
  { type: 'staff-hub', pattern: /astrobot.staff|staff.panel|admin.panel/i },
  { type: 'admin-hub', pattern: /astrobot.staff|staff.panel|admin.panel/i },
  { type: 'owner-hub', pattern: /astrobot.staff|staff.panel|admin.panel/i },
  { type: 'hub', pattern: /astrobot.panel|control.panel|bot.panel/i },
]);

/** Chooses which panels belong in a template, explicit panels first. */
export function planTemplatePanels(template) {
  const explicit = Array.isArray(template?.panels) ? template.panels : [];
  const plan = explicit
    .map((entry) => ({
      type: canonicalPanelType(entry?.type),
      channelName: String(entry?.channelName ?? entry?.channel ?? ''),
    }))
    .filter((entry) => entry.channelName && PANEL_DEFINITIONS[entry.type]);

  // Templates that list some panels explicitly still get every other panel
  // whose channel they define, so applying a layout never leaves a panel out.
  const channels = (template?.channels ?? []).map((channel) => String(channel.name ?? '')).filter(Boolean);
  for (const rule of RULES) {
    if (plan.some((entry) => entry.type === rule.type)) continue;
    const channelName = channels.find((name) => rule.pattern.test(normalizeStructureName(name)));
    if (channelName) plan.push({ type: rule.type, channelName });
  }
  return plan;
}

function isPostable(channel) {
  return channel && (channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement);
}

/** Finds a channel by name in a live guild cache or a fetched collection. */
export function findPanelChannel(guild, channelName, channelIds = new Map()) {
  const key = normalizeStructureName(channelName);
  const cache = guild?.channels?.cache;
  const fromMap = channelIds.get(key) ? cache?.get?.(channelIds.get(key)) : null;
  if (isPostable(fromMap)) return fromMap;

  const pool = [...(cache?.values?.() ?? [])];
  return pool.find((channel) => normalizeStructureName(channel.name) === key && isPostable(channel)) ?? null;
}

/**
 * Reads recent channel history and reports whether the panel exists and still
 * carries buttons. Missing Read Message History is treated as "unknown" so a
 * repair never spams a duplicate panel it simply cannot see.
 */
/** The state of one message that carries this panel marker. */
function describeMessage(message, definition) {
  const components = message.components;
  const count = Number(components?.size ?? components?.length ?? 0);
  const footer = String(message.embeds?.[0]?.footer?.text ?? '');
  const stale = Boolean(definition.revision && !footerHas(footer, `v${definition.revision}`));
  return { found: true, hasButtons: count > 0, stale, message };
}

const guildIdOf = (channel) => channel.guildId ?? channel.guild?.id ?? null;

/** Remembers the card this deploy posted or repaired. */
export function rememberPanel(guildId, channel, message, definition) {
  if (!guildId || !message?.id || !channel?.id) return;
  try {
    savePostedPanel({ guildId, marker: definition.marker, channelId: channel.id, messageId: message.id });
  } catch {
    // A storage fault must not fail the deploy; the history scan still works.
  }
}

export async function inspectPanelMessage(channel, definition) {
  if (!isPostable(channel)) return { found: false, hasButtons: false, unknown: false };
  if (typeof channel.messages?.fetch !== 'function') return { found: false, hasButtons: false, unknown: true };

  // Prefer the remembered card: one fetch instead of reading 50 messages. A
  // missing card is forgotten here, so the scan below can find it again.
  const guildId = guildIdOf(channel);
  if (guildId) {
    let stored = null;
    try {
      stored = getPostedPanel(guildId, definition.marker);
    } catch {
      // An older database may not have the table yet: scan as before.
      stored = null;
    }
    if (stored && String(stored.channel_id) === String(channel.id)) {
      let storedMessage = null;
      try {
        storedMessage = await channel.messages.fetch(String(stored.message_id));
      } catch {
        storedMessage = null;
      }
      const storedFooter = String(storedMessage?.embeds?.[0]?.footer?.text ?? '');
      if (storedMessage && footerHas(storedFooter, definition.marker)) return describeMessage(storedMessage, definition);
      try {
        deletePostedPanel(guildId, definition.marker);
      } catch {
        // Same as above: the scan is still correct without the table.
      }
    }
  }

  let recent;
  try {
    recent = await channel.messages.fetch({ limit: 50 });
  } catch {
    return { found: false, hasButtons: false, unknown: true };
  }

  // buildEmbed appends the brand copyright to every footer, so the panel
  // marker is a prefix, never the whole footer text. An exact comparison made
  // the bot blind to its own panels and re-posted them on every repair.
  const botId = channel.client?.user?.id ?? null;
  const message =
    recent?.find?.(
      (entry) =>
        (!botId || entry.author?.id === botId) &&
        footerHas(entry.embeds?.[0]?.footer?.text, definition.marker),
    ) ?? null;
  if (!message) return { found: false, hasButtons: false, unknown: false, stale: false };
  return describeMessage(message, definition);
}

/**
 * Rewrites every existing panel card with the current icon set. It never posts
 * a new card and never touches a channel that has no panel.
 */
export async function refreshPanelCards({ guild } = {}) {
  if (!guild?.channels?.cache) return 0;
  const template = { channels: [...guild.channels.cache.values()].map((channel) => ({ name: channel.name })) };
  const plan = planTemplatePanels(template);
  const entries = new Map(plan.map((entry) => [entry.type, entry]));

  // Channel rules only know the main cards. Remembered cards cover every
  // other panel the bot posted, such as the staff-channel tools.
  let stored = [];
  try {
    stored = listPostedPanels(guild.id);
  } catch {
    stored = [];
  }
  for (const row of stored) {
    const match = Object.entries(PANEL_DEFINITIONS).find(([, definition]) => definition.marker === row.marker);
    if (!match || entries.has(match[0])) continue;
    const [type, definition] = match;
    let channel = guild.channels.cache.get(String(row.channel_id)) ?? null;
    if (!isPostable(channel) && typeof guild.channels.fetch === 'function') {
      try {
        channel = await guild.channels.fetch(String(row.channel_id));
      } catch {
        channel = null;
      }
    }
    if (isPostable(channel)) entries.set(type, { type, channelName: channel.name, channel });
  }

  // Older staff-channel cards may not have a remembered row yet. Only refresh
  // cards that exist in that channel; never post a new card here.
  const staffChannel = [...guild.channels.cache.values()].find(
    (channel) =>
      isPostable(channel) &&
      /astrobot.staff|staff.panel|admin.panel/i.test(normalizeStructureName(channel.name)),
  );
  if (staffChannel) {
    for (const type of ['astro-dev', 'qrbroadcast', 'zonehud', 'signs']) {
      if (PANEL_DEFINITIONS[type] && !entries.has(type)) {
        entries.set(type, { type, channelName: staffChannel.name, channel: staffChannel });
      }
    }
  }

  let refreshed = 0;

  for (const entry of entries.values()) {
    const definition = PANEL_DEFINITIONS[entry.type];
    if (!definition) continue;
    const channel = entry.channel ?? findPanelChannel(guild, entry.channelName);
    if (!channel) continue;
    const state = await inspectPanelMessage(channel, definition);
    if (!state.found || !state.message) continue;
    try {
      await state.message.edit({ ...(await panelPayload(definition, guild.id)), allowedMentions: { parse: [] } });
      rememberPanel(guild.id, channel, state.message, definition);
      refreshed += 1;
    } catch {
      // A locked or deleted card must not stop the sweep.
    }
  }
  return refreshed;
}

export async function deployTemplatePanels({ guild, template, channelIds = new Map(), actorId = null } = {}) {
  const plan = planTemplatePanels(template);
  const posted = [];
  const errors = [];
  let repaired = 0;

  for (const entry of plan) {
    const definition = PANEL_DEFINITIONS[entry.type];
    if (!definition) continue;

    let channel = findPanelChannel(guild, entry.channelName, channelIds);
    if (!isPostable(channel) && typeof guild?.channels?.fetch === 'function') {
      const id = channelIds.get(normalizeStructureName(entry.channelName));
      if (id) {
        try {
          channel = await guild.channels.fetch(id);
        } catch {
          channel = null;
        }
      }
    }
    if (!isPostable(channel) || typeof channel.send !== 'function') {
      errors.push(`panel ${entry.type}: channel ${entry.channelName} is missing`);
      continue;
    }

    const state = await inspectPanelMessage(channel, definition);
    if (state.found && state.hasButtons && !state.stale) continue;

    try {
      if (state.found && state.message) {
        await state.message.edit({ ...(await panelPayload(definition, guild.id)), allowedMentions: { parse: [] } });
        rememberPanel(guild.id, channel, state.message, definition);
        repaired += 1;
        posted.push(`${entry.type} → <#${channel.id}> (buttons restored)`);
      } else if (!state.unknown) {
        const sent = await channel.send({ ...(await panelPayload(definition, guild.id)), allowedMentions: { parse: [] } });
        rememberPanel(guild.id, channel, sent, definition);
        posted.push(`${entry.type} → <#${channel.id}>`);
      }
    } catch (error) {
      errors.push(`panel ${entry.type}: ${error.message}`);
    }
  }

  return { posted: posted.length, channels: posted, repaired, errors };
}
