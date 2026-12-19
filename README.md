# AstroBot

A Discord.js v14 server-management and gaming bot for Rust Console communities: economy, casino
mini-games, WebRCON telemetry, killfeeds, zone/raid protection alerts, teams, LFG, tickets,
licensing and a developer console — all driven by slash commands, panels and message components.

Main repository: https://github.com/smking89/ASTRObotNEW

> Server configuration lives in one panel layer; every parent command opens its panel, and every
> subcommand jumps straight into the matching control screen.

---

## Requirements

- Node.js **22+** (tested on 22.23.4). The project uses the built-in `node:sqlite` module, so the
  npm scripts pass `--experimental-sqlite`.
- A Discord application with a bot token.
- Privileged intents enabled in the Developer Portal: **Server Members** and **Message Content**
  (the latter is required by the Frank FAQ keyword listener).
- Network access from the bot host to your Rust servers' WebRCON ports.
- No website, dashboard, public domain or hosting is required. Everything is configured with slash
  commands and panels inside Discord.

## Quick start

```bash
cp .env.example .env        # fill in DISCORD_TOKEN, DISCORD_CLIENT_ID, DEVELOPER_IDS
npm install
npm run migrate             # create ./data/astrobot.db and apply schema.sql
npm run deploy              # register slash commands (dev guild if set, else global)
npm start
```

For development use `npm run dev` (Node `--watch`). If `DISCORD_DEV_GUILD_ID` is set, `npm run deploy`
registers commands to that guild instantly; otherwise global registration can take up to an hour.

## Run on boot (Linux, systemd)

The bot must stay up when the terminal closes and after a reboot. Two files do that:
`scripts/start-bot.sh` starts the bot from any folder, and `scripts/astrobot.service` is a
systemd user unit.

```bash
cp scripts/astrobot.service ~/.config/systemd/user/astrobot.service
systemctl --user daemon-reload
systemctl --user enable --now astrobot
loginctl enable-linger "$USER"   # start at boot, before you log in
```

```bash
systemctl --user status astrobot     # is it running?
journalctl --user -u astrobot -f     # follow the log
systemctl --user restart astrobot    # after a code change
systemctl --user stop astrobot       # stop it
```

The unit stores absolute paths. If you move the project, edit `WorkingDirectory` and
`ExecStart`, then run `systemctl --user daemon-reload`.

## Alerts, retention and restore

**Failure alert.** Set `ALERT_WEBHOOK_URL` in `.env` to a Discord webhook. The systemd unit calls
`astrobot-alert.service` when the bot stops, and that posts a short message. Without the variable the
script exits with `ALERT_WEBHOOK_URL is not set; no alert sent.` The bot now exits on an uncaught
exception instead of staying online in an unknown state, so systemd restarts a clean process.

**Delivery log.** Every item and kit gift writes a `delivery_log` row before the console command and
updates it after the reply: `confirmed`, `failed`, `unconfirmed` or `sending`. `/dev status` shows the
counts and the rows that need a person.

Unconfirmed rows are not resent automatically, because a second give would duplicate an item that did
arrive. Use `/dev delivery`:

- `action:list` — the rows that need a person, with their ids.
- `action:resend id:<n>` — sends the stored command again when the server is connected. Check the game
  afterwards; if the first copy arrived, this one is a duplicate.
- `action:dismiss id:<n>` — closes a row after you checked in game.

**Retention.** `RETENTION_DAYS=180` (0 keeps all) prunes `transactions`, posted `killfeed_events`,
finished `player_sessions`, `telemetry_events` and old `delivery_log` rows once a day and five minutes
after boot.

**Restore.** Stop the bot, then:

```bash
npm run restore-db -- --dry-run     # check the newest backup, change nothing
npm run restore-db                  # newest data/backups/pre-migrate-*.db
npm run restore-db -- --from data/backups/pre-migrate-<stamp>.db
```

The script refuses while the bot holds its lock, checks the backup with `PRAGMA integrity_check`, saves
the current database as `pre-restore-<stamp>.db`, and writes a clean copy. Start the bot again with
`systemctl --user start astrobot`.

## Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `DISCORD_TOKEN` | yes | Bot token |
| `DISCORD_CLIENT_ID` | yes | Application ID used for command registration |
| `DISCORD_DEV_GUILD_ID` | no | Developer server. Commands register here for fast updates, and `/dev` is available here only. |
| `DISCORD_DEV_GUILD_IDS` | no | More developer servers, comma separated. `/dev` works in each of them. |
| `DEVELOPER_IDS` | recommended | Comma-separated user IDs with the `developer` tier (`/dev`) |
| `OFFICIAL_GUILD_ID` | no | Enables `/leaderboards official` and cross-server hubs |
| `DEVELOPER_LOG_CHANNEL_ID` | recommended | Receives stack traces, RCON failures, task errors |
| `DATABASE_PATH` | no | SQLite file (default `./data/astrobot.db`) |
| `BOT_ENCRYPTION_KEY` | recommended | 32+ chars; AES-256-GCM key for RCON passwords at rest |
| `NODE_ENV` | no | `production` only changes the boot wording |
| `LOG_LEVEL` | no | `debug` / `info` / `warn` / `error` |
| `ENABLE_BACKGROUND_JOBS` | no | Toggles RCON, scheduler, playtime and webhook loops |
| `ENFORCE_GUILD_APPROVAL` | no | Require `/dev guild approve` before a guild can use the bot |
| `RCON_RECONNECT_MS` | no | Reconnect backoff |
| `STATS_CHANNELS_INTERVAL_SECONDS` | no | How often live players-queue channels refresh from RCON `serverinfo` (default 60, minimum 5). Renames also respect Discord's limit of two per ten minutes per channel |
| `PLAYTIME_COIN_*`, `NITRO_BOOSTER_MULTIPLIER`, `DEATH_PENALTY_PERCENT` | no | Economy defaults (guild settings override) |
| `BRAND_LOGO_URL` | no | Public https image used as the embed footer icon (fallback: bot avatar) |
| `BRAND_COPYRIGHT` | no | Footer copyright line (default `© <year> AstroBot. All rights reserved.`) |

Without `BOT_ENCRYPTION_KEY`, RCON passwords are stored with a `plain:` prefix and a warning is
logged at boot. Set the key before connecting real servers.

No website, public domain or hosted page is required. The bot needs Discord plus a WebRCON
connection to each Rust server; there is no web UI to start, secure or keep online.

## Branding

Every embed built by `src/ui/embeds.js` gets a footer with the copyright line, so panels, feeds,
alerts and error reports stay consistent. The upper-right thumbnail and upper-left author area are
left empty unless a feature supplies its own artwork or author. The footer icon is `BRAND_LOGO_URL`
when set; otherwise it falls back to the bot's avatar (resolved on ready). Discord renders that icon
at a fixed ~20px, so a tightly cropped square logo reads much better than a wide padded image.

The same builder normalises text everywhere: slash commands such as `/link` become inline code and
known `#channel-name` references become clickable channel mentions. The channel lookup is installed
on client ready from the channel cache and only searches the active guild, so a duplicate name never
links to another server's channel. Unknown names are left exactly as typed.

Discord only accepts http(s) URLs for footer icons, so a local file path cannot be used. To brand
the bot, either upload the logo as the application icon in the Developer Portal, or host it and set
`BRAND_LOGO_URL=https://.../logo.png`. Override `BRAND_COPYRIGHT` to change the copyright text.

## Layout

```
src/
  index.js                 boot: env -> db -> loader -> client -> jobs
  config/                  env, constants, default guild settings, settings schema
  core/                    loader, registry, router, context, permissions, rate limits,
                           panel-kit, reporter, logger, errors, client, runtime
  commands/                one folder per parent command, one file per subcommand
  components/              button/select/modal handlers, id = "ab:<handler>:<args>"
  panels/                  embed + component builders, one file per panel
  db/                      schema.sql, connection, repositories/
  services/                economy, progression, playtime, scheduler, backup, kits,
                           purchases, moderation helpers
    games/                 blackjack, clash, dice, slots, wheel, tower, mines, crash, plinko, roulette,
                           lootbox, defuse, minefield, recycler, range, scratch, challenge
    rcon/                  client, parser, manager, killfeed, protection, telemetry
  ui/                      embed/component builders, settings view, game views
  events/                  ready, guildCreate, messageCreate (Frank FAQ)
  utils/                   object, format, parse, random, crypto, async
scripts/                   deploy-commands, check, smoke, migrate, rcon-listen, package
```

## Command architecture

The loader is strictly file based — there is no central command switch:

- `src/commands/<name>/index.js` — parent command metadata (`name`, `label`, `description`,
  `access`, `panel`). The parent is what owns the category panel.
- `src/commands/<name>/<sub>.js` — one subcommand per file (`name`, `description`, optional
  `configure`, `execute`).
- `src/commands/<name>/<group>/<sub>.js` — nested subcommand group; `_group.js` supplies its
  description.
- `src/commands/<name>.js` — standalone top-level command exporting a `SlashCommandBuilder` as
  `data` plus `execute`.
- `src/panels/<id>.js` — exports `{ id, public?, render({ ctx, params }) }`.
- `src/components/<id>.js` — exports `{ id, access, execute(ctx) }`.

Because Discord refuses to invoke a parent that has subcommands, the loader appends a synthetic
`panel` subcommand to every parent that declares a panel (except where a real `panel` subcommand
already exists, e.g. `/staff panel`). The router also still handles a bare parent interaction if
one arrives from an API client.

### Dual-route behaviour

| Interaction | Result |
| --- | --- |
| `/config panel` (or bare parent via API) | Main Server Configuration Panel |
| `/config shop` | Opens that section directly, bypassing the root menu |
| `/play` | Games Panel |
| `/team` | Team panel or the no-team view |

### Adding a command

```js
// src/commands/config/example.js
import { SlashCommandSubcommandBuilder } from 'discord.js';

export default {
  name: 'example',
  description: 'Example configuration section.',
  configure: (sub) => sub.addStringOption((o) => o.setName('value').setDescription('New value')),
  async execute(ctx) {
    await ctx.panel('config', { section: 'misc', notice: 'Example saved.' });
  },
};
```

No registration step is needed: the loader discovers the file, validates names/descriptions, and
attaches it to the parent's payload.

## Command dictionary

### Parent commands (17)

| Command | Access | Subcommands |
| --- | --- | --- |
| `/badge` | staff | `give`, `list`, `remove` |
| `/coins` | player | `balance`, `send` |
| `/config` | restricted | `battle-pass`, `shop`, `economy`, `events`, `misc`, `staff`, `killfeed`, `rules`, `features`, `messages`, `frank`, `clan` |
| `/dev` | developer · dev guild only | `superadmin`, `guild approve`, `guild revoke`, `guild list`, `membership grant`, `membership revoke`, `license list`, `license revoke`, `plan assign`, `plan grant` |
| `/leaderboards` | player (official sub: `official`) | `referrals`, `official` |
| `/lfg` | player | `create`, `browse`, `manage`, `close` |
| `/license` | player | `activate`, `manage`, `transfer` |
| `/mod` | staff | panel only |
| `/partner` | admin | `request`, `status` |
| `/plan` | restricted | panel only |
| `/qrbroadcast` | restricted | `create`, `delete`, `test`, `toggle` |
| `/referral` | player | `create`, `redeem`, `leaderboard` |
| `/server` | admin | `manage`, `backup`, `template`, `wipe`, `repair`, `status` |
| `/set` | restricted | `pricing`, `channel`, `message`, `style`, `roles`, `lfg` |
| `/staff` | restricted | `panel`, `recruit` |
| `/team` | player | `create`, `manage`, `invite`, `leave`, `config`, `war`, `orp`, `badge`, `rank` |
| `/tp` | player | `home`, `booth` |

Every parent also accepts the generated `panel` subcommand (or its own `panel` subcommand, such as
`/staff panel`), which opens the category panel.

### Standalone commands

Players: `/battle-pass`, `/bounty`, `/card-style`, `/challenge`, `/claim`, `/commands`,
`/features`, `/freeroles`, `/invites`, `/journey`, `/link`, `/missions`, `/passport`, `/placeholders`,
`/player-panel`, `/play`, `/progression`, `/season`, `/seasonleaderboard`, `/shop`, `/sign`, `/support`, `/unlink`.

Template builder: `/builder` opens the private five-row killfeed/message builder for
In-Game (`global.say`, `<#HEX>` colors, no Unicode emojis) and Discord (emoji/Markdown)
layouts. Save writes the matching killfeed layout and shows the full template in a copyable code block.

Staff: `/competition`, `/kill-race`, `/mod-panel`, `/role-backups`, `/shop-report`.

Administrators and restricted roles: `/admin-panel`, `/announcements`, `/deploy-panels`,
`/game-asset`, `/give`, `/kit-panel`, `/market-panel`, `/nuke`, `/onboarding`,
`/poll`, `/qr`, `/reaction-roles`, `/rules`, `/shop-mint`, `/shop-panel`, `/support-setup`,
`/transfer`, `/link-roles`, `/server-name`, `/vip-store`, `/welcome-card`.

`/support-setup` creates the AstroBot ticket layout: the **Bot Owner** and **Staff** roles, the
`#player-support` and `#bot-owner-support` channels, the **Support** category, and both
panels. It is safe to run again; existing items are reused. Bot owners get five intakes in the
private channel. Players get Player Help and Ban Appeal in the public channel. Each ticket is a
private channel for its creator and Staff, and the pre-ticket modal asks for the server name or ID,
the gamertag and the issue.

Developer and official: `/dev superadmin` and `/white-label` (developer only; the white-label
panel backs up the database before writing), `/astro-panel` (official guild only).

`/link` and `/unlink` are intentionally not subcommands. `/link` checks the live `playerlist` over
WebRCON: the bot sends `playerlist` with a unique request id, reads the JSON reply and matches the
`DisplayName` case-insensitively. Full names are used, so gamertags with spaces work and nothing is
truncated the way the `players` text table truncates names. A match stores the link with the
server's internal id and shows **Online on server**; a name that is not online is refused. The
server must be connected, so the player links once while in game.

Steam uses a different check. Run `/link platform:steam steamid:<SteamID64 or profile link>`. The
bot shows a code such as `ASTRO-ABCDE`; put it in the **Summary** of the Steam profile, save, then
press **Verify Steam**. The bot reads the public XML profile, checks the code, saves the SteamID64
and applies **Linked** + **Steam**. If the server has no Steam role yet, the bot creates the five
link roles. A private profile is refused; set it to **Public** for the check. A linked Steam
account carries over to other servers without a second code.
`/create-lfg` no longer exists — use `/lfg create`.

## Permissions

Tiers, lowest to highest: `player` → `team` → `staff` → `admin` → `restricted` → `developer`.
`official` is a separate guild-scoped tier. The guild owner holds every tier except `developer`;
only `DEVELOPER_IDS` hold that tier, because `/dev` changes other guilds' plans and licenses. The
owner of `OFFICIAL_GUILD_ID` also holds `developer`, so an empty `DEVELOPER_IDS` cannot lock the
operator out. With `ENFORCE_GUILD_APPROVAL=true`, an empty `DEVELOPER_IDS` stops the boot;
members with the Discord **Administrator** permission pass `restricted` (unless
`access.strictRestricted` is enabled).

Checks are enforced in three places:

1. **Router** — every slash command and subcommand entry declares `access`; the router rejects the
   interaction before dispatch.
2. **Subcommand / handler** — handlers can add Discord permission bits (`permissions`) and
   domain checks (e.g. team ownership).
3. **Components** — button, select and modal handlers re-resolve grants from the member on every
   click (`ab:<handler>:<args>`); custom IDs never carry authority.

Panels also declare an `access` tier through their owning command; panel-scoped buttons route back
through the same component permission pass.

## Economy

- Wallet vs Safe Bank: cash can be lost on death, bank cannot. `/coins balance`, `/coins send`,
  deposits and withdrawals live in the Currency Panel.
- Currency scope: **Local** keeps the wallet in one server, **Global** shares it across every
  AstroBot server, and **Partner** shares it with servers linked through an accepted partnership.
  Set the scope in `/config` → **Shop**, or accept a partnership to switch both servers to the
  shared partner network automatically. Accepted partnerships can post a public announcement in both servers from `/config` → **Partnerships**. Switching from local to global/partner carries the server's existing local wallet balances into the shared bucket; switching back to local does not split shared balances apart.
- Minted currency: enable **Minted currency** in `/config` → **Feature switches** or **Shop**.
  Once enabled, only the configured game/event/daily/kill/playtime/shop sources can create coins;
  `/give` and `/shop-mint` reject manual grants, including from the server owner.
- Supply controls: wallet caps, minting and burning from `/shop-mint`; all movements write a
  `transactions` row.
- Shop catalog: `/shop` supports text search and previews the selected product image. Quick setup
  hides Tier 3 items and explosives by default; both can be included with the two toggles. Products
  can be deleted individually, or the whole shop can be cleared and disabled from `/shop-panel`.
  The Currency panel shows the active scope, minted mode, mint sources, supply and top wallets.
- Playtime coins: background loop (default every 10 minutes) with Nitro Booster multiplier,
  configured per guild.
- Kill rewards differentiate player and scientist victims; death penalties subtract a percentage
  of wallet only.
- Bounties, daily streaks, referrals, battle pass and progression all feed the same account row.
- Purchases are delivered by staff or internal purchase delivery; no Tip4Serv or external
  storefront webhook is used.
- The premium battle pass is a real-money product. Set **Premium checkout URL** to the server
  owner's store page. `/battle-pass` then links buyers straight to checkout; they enter their
  Discord ID and staff confirm the purchase. Premium costs no coins by default — the legacy coin
  path only appears when **Allow coin purchase** is explicitly enabled with a coin price. Until a
  checkout URL is set, `/battle-pass` marks premium as unavailable and hides the buy button.
- **Server Events** (`/events`) is the single panel for custom events (Node Pyramid, Node Houses,
  Bridge Building, Gun Game, Docked Cargo, Alpha Pack, Shark Infestation, Boss Madness, Most Wanted,
  Fallout Nuke, Shrinking Radiation Ring, Timed Modifier Event, Rotating Hot Zone, Treasure Hunt,
  Vehicle Rally, Wipe Eve Director) and The Booth game. Players join events there; admins configure
  rewards, duration, game settings and use **Gather POS** to save event points. Treasure Hunt and
  Vehicle Rally add player actions in `/events` (**Claim Treasure**, **Rally Checkpoint**). Temporary
  modifiers and event zones restore automatically on finish, stop or bot restart. Bridge Building
  has separate Start and Finish points. The old `/the-booth` command is removed; Booth settings open
  from `/events`.
- Minted currency is earned-only and cannot be given with `/give`. Only the server owner can
  configure or create it. The owner cannot remove it directly: they start a vote in `/shop-mint`,
  players vote with `/currency-vote` (or the posted buttons), and at least 60% of cast votes must be
  Yes after the 24-hour window for it to turn off.
- Admins and the server owner can wipe cooldown timers for one player or every player with
  `/reset-cooldowns`. This clears shared cooldowns, kit claim cooldowns and daily reward timers.

`/rules` (staff) posts the configured rules embed: bold rules text, `{support}` resolved to the
configured **Rules support channel** (falling back to the ticket channel), the embed timestamp, and
a footer carrying the configured copyright and brand icon. Edit the title, text, copyright, support
channel and default channel with `/config rules` (or under `/config` → **Server Rules**).

## LFG, partnerships and feature switches

- `/lfg` is either **local** (one server) or **global** (every server that has LFG enabled and has
  chosen the global scope). Global listings show their origin server; `/set lfg` and `/config` →
  **Looking for Group** control the scope, channel and party limits.
- `/partner request` opens a modal for brand name, duration, value proposition and a target guild
  ID, invite link or channel. The bot records the source server's live member count when the form
  is submitted, then posts an Accept/Decline card in the target's partnership inbox (or DMs its
  owner). Accepting links both economies into one partner network; declining notifies the requester.
  `/partner status` lists the server's requests. Configure the inbox and minimum member gate under
  `/config` → **Partnerships**.
- `/config features` opens a single dropdown of the major systems. Selecting a switch toggles it
  immediately; every change is applied and audited, so owners can turn off a feature without
  editing JSON.

## Player Marketplace

`/market` is a player-to-player marketplace for inventory items, kits and Discord roles. The server
owner turns it on and chooses the currency label, fee, delivery-lock minutes, listing types and VIP
role from `/config` → **Player Marketplace**. Balances use the existing economy wallet, so a minted
currency can be reused as the marketplace currency.

- Sellers list an owned asset as **Buy now**, **Auction** or **On sale**. Auctions accept bids and
  settle through the background job; a failed settlement is marked expired without charging the
  bidder.
- The bot blocks self-purchases and any trade where the buyer and seller share a team or clan. That
  check runs when a listing is bought and again when an auction settles.
- Purchased kits and roles receive a delivery lock (default **1 minute**, configurable, or `0` to
  disable). The seller's lock is cleared when the sale completes and the buyer's fresh lock is
  recorded; locked assets cannot be relisted. Roles are granted at purchase time, so the lock
  prevents immediate resale rather than delaying the role grant.
- The configured fee is deducted from the sale and credited to the server treasury account. The
  treasury balance is visible in `/market-panel`.
- VIP members get the VIP price (or the automatic VIP discount) and the VIP fee. Configure the VIP
  role, currency label, fee and discount in `/config` → **Player Marketplace**. `/market-panel`
  shows volume, fees, active listings, recent sales and top sellers; use **Marketplace settings** to
  change the fee, lock, currency or listing modes.

## Onboarding suite

`/onboarding` is the staff overview for the community suite. All features are configured from
`/config` → **Onboarding & Welcome**, **Onboarding Leaver & Channels** and **Onboarding Roles &
Events**.

- **Welcomer** posts a configurable embed to the welcome channel and can also send a DM. Tokens:
  `{user}`, `{username}`, `{server}`, `{memberCount}`, `{inviter}`, `{inviteCount}`; an optional
  image URL or the server banner is used for artwork.
- **Welcome card** draws a 1100×500 PNG at join and sends it as a raw attachment, with no embed
  frame. Layers: background (six presets or an owner upload, centre-cropped), 35% dark overlay,
  180 px avatar with a red ring, eyebrow, name (auto-shrink), member pill, inviter line, a 120×120
  logo slot at the top right and a 40 px bottom bar with **Powered by AstroBot** and **© AstroBot**.
  The logo slot stays empty until the owner uploads a logo. Turn the card on in `/welcome-card` or
  `/config` → **Onboarding & Welcome**. Upload with `/welcome-card background:<image> logo:<image>`:
  background PNG, JPEG or WebP up to 5 MB; logo transparent PNG or WebP up to 2 MB. Fonts and
  uploaded art are cached, so a join only fetches the member avatar.
- **Invite tracking** stores who invited each member and counts joins, leaves and active invites.
  `/invites` shows your count, your inviter and the top 10. The welcome card and `{inviter}` use the
  tracked name. The bot needs **Manage Server** to read invite uses. A join before the first cache
  fill cannot be attributed.
- **AutoRoles** grants configured roles on join, with an optional delay.
- **Borderwall** posts a code image and a **Enter code** button. The member has three tries to type
  the code; a correct code grants the verified role. Unverified members can be kicked after the
  configured timeout, and three wrong codes also kick when that switch is on.
- **FreeRoles** (`/freeroles`) lets members self-assign configured roles up to a maximum.
- **Reaction/Button Roles** posts a persistent role menu from `/reaction-roles`; choices are
  configured as `{roleId, label, emoji}` entries and members toggle them from the message.
- **Polls** (`/poll`) create durable button polls with 2–10 answers, a configurable duration and
  stored ballots. Open `/poll` with no question for the admin panel: basic analytics show totals,
  and advanced analytics show each voter's Xbox Gamertag / PSN ID, rival score, clan tag, team tag
  and clan rank.
- `/features` lists every system, `/commands` lists each member's unlocked commands, and `/placeholders` lists every killfeed and game-feed token. Official layouts no longer create extra guide channels; the guides open from the Player, Admin and Owner panels.
- **Combat Lock** blocks kits, shop deliveries, teleports and Dial-A-Ride after PvP damage or kills. Configure duration, triggers, optional Raid Block and per-feature switches in `/config` → **Combat & Safety**.
- The **`/player-panel`** menu is the player home with every player function: My profile, History, Server timeline, Teleports & Raid, Daily, Kits & Rides, Shop, Marketplace, Free roles, Events, Games, Jackpot, Wallet, Leaderboards, Battle pass, Challenges, Bounties, Teams, LFG, Referrals and Support.
- **Teleports** share one layer between `/player-panel` → **Teleports & Raid**, `/tp home slot:<n>` and in-game triggers: TP Home uses `server.printpos` with a +0.75 Y offset, role-based home slots (matching role bonuses add together, up to 20), optional extra role gates for TP Home, Team TP and Team Summon, Team TP, Team Summon with Accept/Decline prompts, a **Pending Summons** panel that shows every pending request across pages, a real warmup delay that blocks a second teleport, cancels when the player moves more than 1.5 m, and rechecks Combat Lock, cooldowns and connection before moving, and shared cooldowns. Configure in `/config` → **Teleports**.
- **Dial-A-Ride** runs from `/player-panel` → **Daily, Kits & Rides**, `/claim`, or in game: `[QC] Let's go!` opens a 15-second menu, then reply with the matching Quick Chat to spawn a vehicle south of you with fuel and gear. Rider, Pilot and Driver roles gate each vehicle category, and each vehicle can override that with its own role list. `/claim` and the Quick Chat menu show only vehicles the member's Discord roles allow. Configure roles, default fuel, distance and cooldowns in `/config` → **Dial-A-Ride**. Use the **Vehicle Settings Panel** button for per-vehicle roles, enable, fuel, rockets, rocket item, cooldown and reset controls; the Vehicles JSON field remains for advanced edits. Fuel applies only to vehicles that need Low Grade Fuel and rockets only to rocket-capable helis (Attack Heli and Scrap Transport Helicopter).
- **Role gates** let owners pick Discord roles for each feature in `/config` → **Feature roles** (Shop, Marketplace, Casino, LFG, Claim, Battle Pass, Teams, Bounties, Challenges, Referrals, Leaderboards, Events, Support, Moderation, Free roles and Dial-A-Ride). Empty means everyone; staff and admins always pass. Role settings use native Discord role pickers in `/config` and `/set`, and templates ship Rider, Pilot and Driver roles wired to Dial-A-Ride.
- The **Staff Panel** (`/mod-panel` or the posted staff card) holds Moderation, Staff management, Wipes and Server status. The **Admin Panel** (`/admin-panel`) holds every administrator tool. The **Owner Panel** (`/admin-panel` for owners) adds templates, setup wizard, licenses, analytics, backups and every server setting.
- The official layout also posts the **Astro Staff & Dev Panel** card in the private staff panel channel. It opens for Astro staff and developers: developer administration, licenses, server fleet, templates, announcements, analytics, marketplace, status, wipes, polls, QR broadcasts, Zone HUDs and signs. Developer administration stays limited to the developer allowlist and a developer guild.
- Templates can update a live server with **Update & prune**: matching channels keep their messages and move into the new categories, old emoji, custom icon and mangled prefixes are removed from channel and category names, missing structure and panels are added, and extra channels and empty categories are removed. Protected system channels and channels referenced in server settings stay. The apply saves a 24-hour undo copy. **Confirm & replace server** still does a full wipe and rebuild. Use `npm run channels:clean` to preview or `-- --apply` to clean live category and channel names.

Every built-in layout posts a Player Panel card in the public control-panel channel, a Support card, and Staff, Admin and Owner panel cards in the private staff panel channel. The standalone QR Broadcasts and Signs cards are gone; both panels open from the Admin and Owner menus.
- Built-in templates keep channel and category names plain. Categories use bold unicode letters and channels use thin unicode letters. No unicode emoji or custom icon markup is added to names. Roles keep plain names. Every template creates two `killfeed` channels: one for the local killfeed and one for the global killfeed. Both keep the same plain display name; the bot links them to `channels.killfeed` and `channels.globalKillfeed` on apply.
- Built-in layouts are panel-first with four categories: **Server** (welcome, general-chat, control-panel, bot-updates, local players-queue and local killfeed), **Global** (global players-queue and global killfeed), **Support** (player-support, plus bot-owner-support in official/network layouts, and ticket channels) and **Staff** (staff-panel). Both killfeed channels use the same `killfeed` name and are linked by settings. Other features live in the panels, not in their own channels.
- The **players-queue** channel is read only. Its name updates from RCON `serverinfo` as **`<players>-online-<queue>-queue`** (for example `10-online-3-queue`); the refresh interval is set by `STATS_CHANNELS_INTERVAL_SECONDS` (default 60 seconds). Every update runs `serverinfo`, then updates the regional and global counters. Discord allows two renames per ten minutes per channel, so the loop uses that rolling limit when the interval is shorter. Channel matching accepts spaces, Discord's hyphen form, old icon or emoji prefixes, and hyphen count formats.

Plan roles (`ASTRO PRO`, `VIP`, `Donator`, `Business`, `Creator`) are created only in the
developer guild. A template applied in any other server skips them.

## Icon set

The bot ships its own SVG icons. The art lives in `src/ui/icon-art.js` and is written to
`assets/icons/*.svg`. Discord cannot show raw SVG, so `npm run icons:app` uploads the set as
application emoji (`astro_<name>`) and saves the ids in `data/app-emojis.json`.

- Panels, buttons, select menus and embed text use the uploaded SVG icons instead of unicode emoji.
- Panels never fall back to unicode emoji. If an upload is missing, a button or menu option keeps its label with no icon, and embed text drops the old emoji.
- Channel and role names in templates stay plain: Discord does not allow custom emoji in names.
- `npm run icons:app -- --only <key>` replaces one uploaded icon without changing the other ids.
- `npm run icons:app -- --stale` replaces only stale or missing icons.
- `npm run icons:check` compares every live app emoji PNG with the local SVG art and reports missing or stale icons. Add `-- --offline` to check only `data/app-emojis.json`.
- The bot runs the freshness check at boot and every 30 minutes. It sends one alert to the bot log channel for each new set of stale or missing icons.
- Staff can open `/icons` to see every icon, its app emoji id, and any missing or stale uploads.
- Use `npm run previews` to rebuild the panel preview images and `npm run previews:upload` to update `#bot-previews`.
- Use `/features` for the full feature catalogue.

- `/white-label` is a developer-only command that tries to snapshot the SQLite database first, then
  changes the global brand name, favicon, wordmark image and colour scheme used by the bot. A failed
  backup does not block the change; the reply says if the backup was skipped. Run it again with
  `reset:true` to return to AstroBot defaults. Embed footers use the **favicon** at their small size;
  the wordmark is wide art and does not read there. The brand applies to new embeds. The bot **username
  and avatar** are set in the Discord Developer Portal and do not change per server.
- **Leaver** posts a farewell when a member leaves; **Rules on join** can send the configured rules
  embed to a channel or by DM.
- **TempChannels** creates a voice channel when a member joins the configured hub and deletes it
  when it becomes empty.
- **TimeRoles** grants configured roles after members have stayed the configured number of minutes.
- **Server analytics** in `/onboarding` shows joins, leaves and a 14-day growth strip; the existing
  `/analytics` panel continues to show RCON session retention.

## Games & wagers

`/play` opens the Games Panel: Blackjack, Color Clash, Dice, Spin Wheel, Treasure Slots, Tower Climb,
Mines, Astro Crash, Plinko, Roulette, Lootbox, The Defuse Wire, The Grid Minefield, The Ticket
Jackpot, The Recycler Roulette, The Target Range and four scratch cards: Radiation Rush, High-Voltage
Grid, The Royal Vault and The Scrap Pile. Scratch cards pre-generate a 3x3 grid with exactly three
target symbols; every scratch reveals one cell and the round ends when the third target appears. The
payout ladder is highest when the card completes in three scratches and tapers to a partial return on
the ninth. Sessions live in the runtime registry; wagers are debited
up front and payouts credited once (`settled` guard). Crash is advanced by a background loop so its
multiplier climbs in the message; its 30-second round settles automatically or when the player cashes
out. Slots, Wheel and Crash feed the persistent per-guild progressive jackpot, which is funded by a
small rake and resets after a win. The pool widget shows tuned per-game odds and a durable winner
history. Administrators can tune the jackpot seed, minimum payout, rake, per-game odds and milestone
threshold from `/play` → **Configure** → **Jackpot**. Set the milestone alert channel under
`/config` → **Games**; the bot announces once whenever the pool crosses the threshold. `/challenge`
escrows both wagers and posts an accept/decline card;
expired challenges are refunded by the background sweeper. `/card-style` selects the deck/card back
stored in player preferences.

Color Clash and Blackjack render real card art from `assets/cards/`: the Color Clash sprite sheet supplies number,
action, wild and draw-four faces plus the standard back, while Blackjack uses the individual
52-card PNG set. `/card-style` offers the three shipped card backs (Classic Red, Astro Blue and
Nebula Green) with a live preview of the selected art; each deck also chooses its matching table
artwork, and Color Clash uses the chosen back for the house hand unless an admin uploads `colorclash_back`.
Color Clash exposes a playable-card selector; selecting a wild card opens Red, Yellow,
Green and Blue color controls before the card is committed. Administrators can upload custom game
artwork with `/game-asset`: choose a game and a `cover`, `win` or `lose` slot, and attach a
PNG/JPEG/WebP up to 4 MB. Color Clash also accepts `colorclash_back` for the house hand card back and `colorclash_table`
for the table background. Run `/game-asset` without an image to list the server's uploads, or add
`remove:true` to delete a slot.

The Jackpot panel also runs a separate three-place raffle. Administrators configure **Prizes &
tickets** from the panel: choose fixed prizes for 1st/2nd/3rd or shares of the raffle pool, and define
custom ticket tiers with a cost and entry weight. Bronze, Silver and Gold tiers are included by
default. Tickets are paid in the guild currency, each tier adds its configured entries, and the pool
is funded by ticket sales. The panel's **Alert channel** shortcut opens a native channel picker for
jackpot milestone announcements without leaving the games flow. A draw pays the configured places and
requires at least three different ticket holders.

Every solo game and 1v1 game can also have an optional random **game prize pool**. Pools are disabled
by default; when enabled, a win credits one amount chosen at random from that game's configured list.
Open `/play` → **Configure** → **Prize pools** and edit the JSON map, for example
`{"blackjack":{"enabled":true,"prizes":[100,250,500]}}`. The base game payout and progressive
jackpot are unchanged; the pool prize is a separate `game_prize_pool` transaction.

## RCON, telemetry and protection

- Add servers with `/server manage` (label, host, port, password). Passwords are encrypted with
  `BOT_ENCRYPTION_KEY`; credentials are never exported by backups.
- The manager keeps one WebRCON connection per enabled server, reconnects with backoff, and fans
  frames out to the parser.
- The live `global-players-queue` and per-server `players-queue` channels are view-only. The bot
  denies post permissions and updates only the channel name (for example `0-online-0-queue`) from SQLite
  `server_live_stats`; it never posts stats messages. Old bot messages in those channels are
  removed once per process, and automation alert targets refuse those channel ids.
- Killfeed layout is a template with `{killer}`, `{victim}`, `{weapon}`, `{distance}`, `{grid}`,
  `{killer_clan}`, `{victim_clan}`, `{killer_id}`, `{victim_id}`, `{server}`, `{time}`. Clan tokens
  accept `{clan}`, `[clan]` and `[{clan}]`; empty clans never leave `[]`.
- Live game-feed placeholders work in the local and global killfeed layouts:
  `{KillerPlayerName}`, `{VictimPlayerName}`, `{KillerKills}`, `{KillerDeaths}`,
  `{KillerCurrentStreak}`, `{KillerBestStreak}`, `{KillerKD}`, `{KillerStreak}`,
  `{VictimKills}`, `{VictimDeaths}`, `{VictimCurrentStreak}`, `{VictimBestStreak}`, `{VictimKD}`,
  `{VictimStreak}`, `{KillerWallet}`, `{VictimWallet}`, `{KillerXP}`, `{VictimXP}`, `{KillerLevel}`,
  `{VictimLevel}`, `{KillerRank}`, `{VictimRank}`, `{KillerRivalPoints}`, `{VictimRivalPoints}`,
  `{KillerClanTag}`, `{VictimClanTag}`, `{KillerTeamTag}`, `{VictimTeamTag}`, `{KillerTeamName}`,
  `{VictimTeamName}`, `{Currency}`, `{Stolen}` and `{Distance}`. Rank tokens give the name only, which
  is all in-game text can carry; enable **Post killfeed as embeds** and the killer's real rank badge PNG
  is attached as the embed thumbnail.
  PvP tokens are `{KillerPvPKills}`, `{KillerPvPDeaths}`, `{KillerPvPKD}` plus the victim trio; PvE
  tokens are `{KillerPvEKills}`, `{KillerPvEDeaths}`, `{KillerPvEKD}` plus the victim trio. Both K/D
  ratios round to two decimals and use their own kill/death groups. `{Distance}` is killer-to-victim
  metres when a position is tracked, otherwise `Mystery Box`. `{Stolen}` is the wallet amount taken
  from the victim by that kill. Unknown tokens are left untouched so template typos stay visible.
  Run `/placeholders` in Discord to see every token, the legacy tokens and the formatting rules.
- Telemetry routes joins, leaves, kills, suicides, chat, structure damage and server status to the
  configured channels, awards kill coins/XP, and pushes RaidLink alerts to a team's private channel.
- ZORP reduces damage for offline teams inside their registered zone; SRP blocks raiding outside
  configured UTC windows. Both are evaluated per damage event.
- The scheduler runs stored tasks (console commands, restarts, broadcasts, wipe notices) and the
  night-skip vote tracker.

> RaidLink attribution depends on the server's damage log naming the structure owner ("owned by X").
> Without an owner in the log line, damage is still forwarded to the defending team channel but
> cannot be attributed to a specific clan.

### Admin Scope

- Server Owners configure Admin Scope from the Owner Panel in `/admin-panel` or
  `/admin-scope panel`. `/admin-scope toggle` enables or disables enforcement without clearing saved
  lists and settings. `/admin-scope test` sends a simulated alert to the log channel and Owner DM.
- Blacklist exact Rust item shortnames, configured kits, and turn on Smart Kit Guard to block kits
  that contain a restricted item. **Sync from game** in `/kit-panel` reads `kit list` and `kit info`
  so kit contents are stored in the bot for Smart Kit Guard. Non-owner staff item deliveries, spawns
  and kit claims/gifts are blocked before RCON; in-game Admin Menu spawn lines are matched from the
  WebRCON stream. `/rcon` commands and confirm buttons, plus custom event item and kit RCON paths,
  are guarded too. Scheduled events with no staff actor are blocked and logged without punishing.
- In-game `[SERVER] Giving ...` lines without a staff actor check `global.players` and
  `global.users` for the only active non-owner staff member. If unknown or ambiguous, the
  violation is log-only: no player is punished. A missing-actor line never targets the recipient.
- Punishments: Log & Block Only, Kick, Temp-Ban (with modal duration such as `1h`, `12h`, `24h`,
  `7d`, `30d`) and Permanent Ban. Target the staff violator only or both staff and recipient.
- Inventory cleanup is off by default (`inventory_cleanup_mode: 'off'`). **Strip Banned Item (All Players)** runs
  `inventory.clearitemfromplayers` for the restricted item across every player on the server, not only the
  recipient. **Full Recipient Inventory Wipe** runs `inventory.clearinventory` for the recipient.
  Optional corpse cleanup uses `inventory.removefromcorpses`.
- Optional public ban messages: **Discord Ban Message** posts in the Admin Scope log channel and
  **In-Game Ban Message** runs `global.say` when a non-owner staff member is temporarily or
  permanently banned. Both messages name the staff member, what was spawned and how much. The
  **Preview Messages** button shows example Discord and in-game text without sending anything.
- Optional native sync uses `banitem "<shortname>" "NoItemSpawn"` and `unbanitem "<shortname>"`.
  Turning Native Item Ban Sync off runs `unbanitem` for every synced item and saves the config.
  Every violation is logged in `admin_scope_logs` with a unique Case ID, posted to the configured
  log channel, and sent to the Owner by DM. Failed Owner DMs (for example Discord error 50007) are
  caught and mention the Owner in the log channel embed.
- Temp-bans are stored in `admin_scope_tempbans`; a 60-second background sweep runs `unban` and
  `server.writecfg` when each temp-ban expires.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm start` | Run the bot |
| `npm run dev` | Run with `--watch` |
| `npm run migrate` | Apply `schema.sql`, list tables |
| `npm run deploy` | Register slash commands |
| `npm run check` | Load every module and validate the command tree (no Discord connection) |
| `npm run smoke` | In-memory runtime test: economy, XP, parser, killfeed, protection, all game engines, every panel render, a settings edit |
| `npm run package` | Rebuild `astrobot.zip` without secrets, runtime data or dependencies |
| `npm run package -- --desktop` | Rebuild `astrobot.zip` and copy it to `~/Desktop/astrobot.zip` |
| `npm run package -- --check` | Validate the existing `astrobot.zip` without rebuilding it |
| `npm run icons:check` | Check that uploaded app emoji match the SVG icon art (`-- --offline` skips Discord) |
| `npm run channels:clean` | Preview old icon and emoji prefix cleanup on channel and category names (`-- --apply` renames them) |
| `npm run audit-panels` | Audit every registered panel and deploy missing entry panels (`-- --deploy`) |
| `npm run deploy:global-killfeed` | Create/configure the global killfeed channel for the selected guild |
| `npm run rcon:listen` | Print raw WebRCON frames and parsed events for one server (`--save` and `--replay` supported) |

`check` and `smoke` run without a token and are safe in CI.

## Data model

SQLite (WAL) through `node:sqlite`, repositories in `src/db/repositories/`. Tables: `guilds`,
`guild_settings`, `settings_audit`, `players`, `player_links`, `player_prefs`, `transactions`,
`inventory`, `teams`, `team_members`, `team_invites`, `team_wars`, `lfg_posts`, `referrals`,
`referral_claims`, `licenses`, `bounties`, `battle_pass`, `servers`, `scheduled_tasks`,
`telemetry_events`, `mod_cases`, `memberships`, `tickets`. Settings are JSON documents with an
audit trail; every mutation goes through `patchGuildSetting`.

`schema.sql` is applied idempotently with `CREATE TABLE IF NOT EXISTS`. Versioned migrations in
`src/db/migrations/` run once each, inside a transaction, and are recorded in `schema_migrations`;
add a numbered `.sql` file there for any column or table added to an existing deployment.

## Plans and billing

AstroBot is sold per guild. Basic is free forever, Pro is **$12/month or $120/year**, and Max is
**$29/month or $290/year**. Yearly billing includes two months free. A guild may start the
**14-day Pro trial once**; the trial is recorded in `plan_trials` and cannot be reset by leaving and
re-installing the bot. The server owner starts it with **Start 14-day Pro trial** in `/plan`.

| Feature | Basic — Free | Pro — $12/mo | Max — $29/mo |
| --- | --- | --- | --- |
| Discord servers | 1 | 1 (+$6/mo each) | 5 (+$6/mo each) |
| Rust/RCON servers | 1 | 3 | 10 |
| Core bot | Included | Included | Included |
| Games | Core set | Full suite + jackpot/raffle | Full suite + jackpot/raffle |
| RCON/killfeed | Basic live stats | Full telemetry + filters | Network-wide telemetry |
| Branding | AstroBot | Logo, colours & FAQ | Full white-label |
| Analytics | 14 days | 90 days | 365 days |
| Scheduled tasks | 3 | 25 | 100 |
| Server templates | 1 | All templates | All + custom |

Support is identical on every plan. There is no paid priority queue and no faster-response tier.

Limits are enforced where the resource is created: adding an RCON server, scheduling a task, saving a
template and opening the jackpot/raffle. `/plan` reports the guild's plan and analytics window.

Each Pro/Max membership carries Discord-server seats: Pro starts with 1 and Max with 5. An extra
server is **$6/month or $60/year** on either plan, delivered as one additional seat. The server owner
attaches a server with `/plan` on that server, releases a seat from the same panel, and moves the
subscription from another server with `/transfer` (or `/plan` → **Move a seat here**). The billing
owner is recorded on `guilds.plan_owner_id`; the seat count lives on `memberships.server_limit`.

Assign a paid plan manually with `/dev plan assign guild:<id> plan:<pro|max> owner:@buyer days:<n>`.
The owner is required for Pro/Max so the Discord-server seat allowance is enforced. Staff apply
plans manually and record the buyer as the owner. Grant a free trial to a player with:

```
/dev plan grant user:@player plan:<pro|max> duration:<lifetime|14|30|custom> servers:<n> [days:<n>]
```

`servers` defaults to the plan's included seat count. The grant also updates any servers already
attached to that player, releasing extras beyond the new seat count.

Reset a trial by server name or id:

```
/dev plan trial guild:<server name or id> days:<n>
```

The name is the one the owner set with `/server-name` (or the Discord server name), so no internal
id is needed. Branding is installation-wide; a server can set its own **server name** and welcome
logo, but the AstroBot wordmark stays on the card.

## Known limitations

- **Bare parent commands cannot be sent by Discord** when the command has subcommands. This is a
  Discord platform rule; AstroBot mitigates it with the generated `panel` subcommand and router
  fallback.
- Backups export settings plus informational structure metadata and restore **settings only**; they
  do not recreate channels or roles.
- The case-battle lobby, node/entity spawn tool, prison and granular wipe controller are represented
  by data/services but do not yet have shipped panels.
- The marketplace reuses the server economy wallet for all listings; the `marketplace.currency` and
  `marketplace.vip.currency` values are labels for that same balance, not separate currency ledgers.
- Card decks ship as presets; custom canvas upload is not rendered server-side.
- Global command propagation can take up to an hour after `npm run deploy`.

## Scheduled announcements and plans

- `/announcements` (also in the Staff and Admin panels) schedules a message for a calendar date
  and clock time, delivered to a Discord channel, the game console through RCON, or both. `once`,
  `daily` and `weekly` repeat modes are supported; paused announcements can be resumed or sent
  immediately, and the Discord channel can be changed from the panel.
- Plans are applied by staff. Set the plan payment links in `/config` → **Plan payments**. There is
  no checkout command and no Tip4Serv webhook. Staff assign plans and extra-server seats manually.
- `/plan` is the self-serve seat manager: attach this server, release it, or move a seat here. `/transfer`
  does the same move from a source-server picker and is restricted to the server owner.
- Licenses belong to the Discord account, not a server. `/license activate` turns a key into the
  account's Pro or Max membership, `/plan` attaches its seats to servers the account owns, and
  `/license transfer` moves the plan and seats to another account. Legacy `standard` licenses map to Pro;
  `enterprise` licenses map to Max.
- Polls close automatically when their timer expires: the message is refreshed with final results and
  a results embed is posted in the poll channel.
- `/kill-race` starts the automatic kill race on demand. Staff choose the prize, the length and the
  channel. One event can be open per server, and the event follows the same Pro/Max gate.

## VIP store

- `/vip-store` is the bot owner's real-money store. Add each kit once with its price, image, what it
  comes with and the role the buyer gets. Saving the same name again changes that kit.
- **Price & stock** sets the price, a discount, the stock limit, the role length in days and the names
  in a bundle. When stock reaches zero the card shows **Sold out**, or it is hidden when **Hide
  sold-out kits** is on.
- **Post store** publishes one public card per kit in `#vip-store`. The card holds the kit image, the
  price, the contents, a clickable role mention and a **Buy on Cash App** link with the amount filled
  in. The channel is created when it is missing, and the cards are edited in place on later posts.
- A buyer presses **Buy on Cash App**, pays the exact amount, then presses **I paid**. The bot opens a
  private receipt ticket under Support. The buyer attaches the receipt **image** in that ticket. Staff
  press **Delivered** to add the role, drop the stock by one and start the role timer.
- A **free kit** (price 0) has a **Claim free kit** button. The bot gives the role and drops the
  stock at once, with no payment and no ticket.
- **Purchases** lists every purchase with its price, buyer, status and ticket, plus the sales,
  revenue and refund totals. **Move kit** changes the card order and posts the cards again in the new
  order.
- **Gift this kit** lets a buyer choose another member. The buyer pays and opens the receipt ticket;
  staff delivery gives the role to the gift recipient. Free kits cannot be gifted.
- **Refund** in a delivery ticket asks for a yes or no. Yes removes the role from the buyer or gift
  recipient, puts the stock back and marks the purchase **refunded**. Revenue counts delivered sales
  only.
- **Coupons** opens the code list. Add a code with a percent off, an optional use limit and an
  optional end date. A buyer presses **Coupon code** on a paid kit and enters it; the ticket shows the
  lower price. One use is counted when staff press **Delivered**.
- **Set restock** gives a kit a restock timer: hours after it sells out and the quantity to refill.
  A job checks every 15 minutes, refills the kit and posts its card again.
- **Check store** tests the channel, cards, Cash App tag, kit roles and the bot role position. It
  lists each problem and the fix.
- A role with a set length gets a DM reminder three days before it ends. The bot removes the role when
  the term ends and marks the purchase **expired**.
- The owner sets the Cash App tag in `/vip-store`. `CASHAPP_TAG` is only a fallback for a fresh install.
  Without a tag, the cards ask the buyer to open a ticket.
- Payment is manual: staff give the role after they see the receipt. The game-coin kit shop is
  separate and still uses `/shop` and `/kit-panel`. Store revenue, sales, clicks and pending tickets
  show in `/analytics` → **Economy & Kits**.

## Link roles

- `/link-roles` creates **Linked**, **Unlinked**, **Xbox**, **PlayStation** and **Steam**, then applies
  them to every member. The console roles use the real logo art from `assets/icons`. A role that
  already has any icon keeps it; add `refresh-icons:true` to replace a custom icon with the AstroBot
  logo. Discord shows role icons only at boost tier 2 and above; below that the roles still work,
  without the picture.
- A finished link adds **Linked** and the console role. `/unlink` swaps them for **Unlinked** in every
  server. The role service caps this fan-out at three servers at a time. The bot applies the same roles
  when a linked member joins the server.
- `/server-name name:Astro 3X` sets the display name for this server. The welcome card and server
  messages use it, so an owner with several servers can tell them apart. A blank name uses the
  Discord server name.
- Put the bot role above these five roles, or it cannot give them.

## Astro Journey

Astro Journey adds an Event Passport, seasonal progression and mission cards on top of the
existing event, link and reward systems. It uses its own `journey_*` tables from migration
`107_astro_journey.sql`. Journey points are separate from coins. The legacy `/community`
Passport section and `passport_progress` table stay as they are.

- `/passport` opens the player Event Passport. It has a season card and seven stamp pages, and it
  can switch to a past season archive.
- `/journey` shows season level, journey points, milestones, rewards and the reward retry button.
- `/missions` shows mission cards by category, with progress and completion state.
- `/season` shows the season window, progress and community goals. The **Manage Season** button
  opens the admin builder for seasons, missions, rewards, community goals, corrections and settings.
- `/seasonleaderboard` shows the seasonal ranking from verified mission records.
- `/dev superadmin` opens the developer superadmin hub in a dev guild.

Progress comes only from verified Astro Journey events. Custom events call the journey hooks on
join, finish, hot-zone kill and boss kill. Duplicate event ids are refused. An event that is not
verified, has no linked player or comes from an unverified provider gives no progress.

Supported event types: `event_join`, `event_win`, `rally_join`, `rally_win`, `treasure_claim`,
`hot_zone_kill` and `boss_kill`. Hot-zone enter, hold and defend missions are not supported,
and placements below 1st are not supported. The GPORTAL and Nitrado adapters stay unverified
and reject progression until a verified feed is connected.

Rewards are delivered with idempotent claims. A failed role delivery is kept and retried by the
maintenance loop or the **Retry rewards** button. Manual admin corrections need a reason and are
written to the audit log. See `docs/ASTRO-JOURNEY.md` for the full rules and limits.

## Community features

- `/community` opens eight sections: **Contracts**, **War Map**, **Passport**, **Event Queue**, **Director**, **Wipe Recap**, **Danger Heatmap** and **Map Maker**. See `docs/EVENT-ENGINE.md` section 11 for the rules and state tables.
- The heatmap shows a red overlay for the top PvP areas and a yellow overlay for lower active PvP areas. Claimed clan areas use each clan's own colour with its tag in the centre.
- Maps use the server's Rust world size and grid, for example **3.5k** with grid **A0–W22**. The size and seed come from saved map info, the wipe map rotation, or live `serverinfo` data. See `src/services/map-info-service.js`.
- Staff can press **Post Live Map** in the War Map or Heatmap section. The posted map edits itself every 10 seconds. Press **Stop Live Map** to stop it. A server can have at most 3 live maps and each channel at most 1. Pressing **Post Live Map** again in the same channel edits the existing live map. If that message cannot be edited, the bot replaces it with a new one. Each refresh renders the map once per server, then reuses that image for all of the server's live maps.
- **Map Maker** builds a Rust Console map plan from a short description (biomes, terrain, rivers, lakes, roads, island shape and coast), a world size from 1k to 4.5k, a seed and a monument list. It writes world-generation boot commands for G-Portal or Nitrado and draws an approximate preview with the Rust grid. **Warning:** Rust world-generation commands can break a map. Test on a test server first, or make a full backup before you restart. Staff can save up to 10 plans, copy a description preset, choose monuments by category and sync the seed and world size from saved server map info. Monument positions and the exact terrain layout still come from Rust; the preview is approximate. Plans live in migration `106_map_maker.sql`.
- Event types now include **Shrinking Radiation Ring** (with kill-count fallback), **Timed Modifier Event**, **Rotating Hot Zone**, **Treasure Hunt**, **Vehicle Rally** and **Wipe Eve Director**.
- Temporary modifiers and event zones restore after a finish, restart or crash. A failed restore stays marked and retries on the next recovery tick.
- A successful wipe posts a **Wipe Story Recap** and resets war map zones, danger points and visit contracts.

## Feature switches

- `/config features` lists every feature with an On or Off state. Pick one to flip it. Each switch is
  saved for this Discord server only and applies at once to the commands, panels and feeds that use
  it. The **Features** button in the Admin Panel opens the same list.
- `/features` is the player feature guide, not a settings screen.
- **Feature roles** in `/config` add an optional Discord role gate to each feature. Leave a list
  empty for everyone, or pick roles with the native role menu. Staff and admins always pass.
  Dial-A-Ride also has Rider, Pilot and Driver category lists plus per-vehicle role pickers in the
  Vehicle Settings Panel; teleports accept extra role gates.
