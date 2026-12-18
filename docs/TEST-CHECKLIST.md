# AstroBot test checklist

Use this list to prove every feature works on a real Discord server and a real Rust Console server.
Tick a box only when you saw the expected result yourself.

Tags:
- `[DISCORD]` needs a live Discord guild and the bot online.
- `[RCON]` needs a reachable Rust server and a working WebRCON password.

The bot has no website or dashboard to test. Discord plus WebRCON is the whole surface.

## 0. Before you start

| Done | Step |
| --- | --- |
| [ ] | `cp .env.example .env`, then set `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DEVELOPER_IDS`, `BOT_ENCRYPTION_KEY`, `DEVELOPER_LOG_CHANNEL_ID`. |
| [ ] | `npm install` |
| [ ] | `npm run migrate` — prints `SQLite ready at ...` and lists tables. |
| [ ] | `npm run deploy` — prints the registered command count. |
| [ ] | `npm start` — prints `AstroBot online in ... mode`. |
| [ ] | `npm run check` — prints `AstroBot structure OK.` |
| [ ] | `npm run smoke` — prints `<n>/<n> smoke checks passed.` and `AstroBot runtime smoke OK.` |
| [ ] | Keep the shell visible. Every failure below names a log prefix you can search for there. |

## 1. Boot and environment

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Missing token fails fast | Start with `DISCORD_TOKEN` empty | Startup stops with `Missing required environment variables: DISCORD_TOKEN` | `src/config/env.js` → `assertRuntimeEnv` |
| [ ] | Empty developer list warns | Start with `DEVELOPER_IDS` empty | `[env] DEVELOPER_IDS is empty - /dev commands will be inaccessible.` | `src/config/env.js` |
| [ ] | Database created | `npm start` on a fresh folder | `[db] Applied migration(s): ...` then `[db] SQLite ready at ...` | `src/db/index.js`, `src/db/migrations/` |
| [ ] | Registry loads | Boot | `[loader] Loaded 55 commands (...)` and `Loaded 50 component handlers and 52 panels.` | `src/core/loader.js` |
| [ ] | Encryption warning | Start without `BOT_ENCRYPTION_KEY` | A boot warning about `plain:` RCON secrets | `src/utils/crypto.js` |
| [ ] | Migrations run twice | `npm run check` | Log line `Migrations: <n> files · second pass 0 · repeats <n> unchanged, <n> refused`, no error | `scripts/check.js` → `validateMigrations` |
| [ ] | One bot only | Run `npm start` while the service is active | `Another AstroBot is already running (pid ...)` | `src/core/instance-lock.js` |
| [ ] | Failure alert | Set `ALERT_WEBHOOK_URL`, then `systemctl --user stop astrobot` with a bad token | Webhook message, then `systemctl --user status astrobot` shows the failure | `scripts/notify-failure.sh`, `OnFailure=` in the unit |
| [ ] | Graceful shutdown | Press Ctrl+C | `Received SIGINT; shutting down.` then `Background jobs stopped.`, process exits 0 | `src/index.js`, `src/services/jobs.js` |

## 2. Slash command registration

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Dev guild registration `[DISCORD]` | Set `DISCORD_DEV_GUILD_ID`, run `npm run deploy` | Commands appear in that guild within seconds | `scripts/deploy-commands.js` |
| [ ] | Global registration `[DISCORD]` | Clear the dev guild, run `npm run deploy` | Commands appear within an hour | `scripts/deploy-commands.js` |
| [ ] | Parent commands `[DISCORD]` | Type `/config`, `/server`, `/team`, `/play` | Each opens its panel, not an error | `src/core/loader.js` appends the `panel` subcommand |
| [ ] | Subcommand routing `[DISCORD]` | `/config shop`, `/server manage` | Opens the matching screen directly | `src/core/router.js` |
| [ ] | Panel audit | `npm run audit-panels` | Reports missing entry panels, none | `scripts/audit-panels.js` |
| [ ] | Unknown command log | Use a stale command after a rename | Log: `Received unknown command /... Re-run npm run deploy.` | `src/core/router.js` |

## 3. Permission tiers and `/dev` lockout

Tiers, low to high: `player` → `team` → `staff` → `admin` → `restricted` → `developer`. `official` is separate.

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Player tier `[DISCORD]` | Plain member runs `/coins balance` | Wallet panel opens | `src/core/permissions.js` |
| [ ] | Player blocked `[DISCORD]` | Plain member runs `/config` | Ephemeral: `/config requires restricted.` | `src/core/router.js` layer 1 |
| [ ] | Staff by bit `[DISCORD]` | Member with Moderate Members runs `/mod` | Moderation panel opens | `src/core/permissions.js` |
| [ ] | Admin by bit `[DISCORD]` | Member with Administrator runs `/server` | Server panel opens | `src/core/permissions.js` |
| [ ] | Owner gets restricted `[DISCORD]` | Guild owner without any config role runs `/set` | Quick settings panel opens | `src/core/permissions.js` |
| [ ] | **Owner does not get `/dev`** `[DISCORD]` | Guild owner of a normal guild (not in `DEVELOPER_IDS`) runs `/dev` | Ephemeral denial: `/dev requires developer.` | `src/core/permissions.js` |
| [ ] | **Developer allowlist** `[DISCORD]` | A user listed in `DEVELOPER_IDS` runs `/dev` | Developer panel opens | `src/core/permissions.js` |
| [ ] | **Official owner fallback** `[DISCORD]` | Owner of `OFFICIAL_GUILD_ID` is not in `DEVELOPER_IDS`; run `/dev` | Developer panel opens, so an empty allowlist cannot lock you out of `/dev` | `src/core/permissions.js` |
| [ ] | **No `/dev` lockout** `[DISCORD]` | Set `ENFORCE_GUILD_APPROVAL=true` with empty `DEVELOPER_IDS`, start the bot | Startup stops with a clear message about the developer allowlist, so no guild can be approved | `src/config/env.js` |
| [ ] | **Revoke keeps you in control** `[DISCORD]` | `/dev guild revoke` on the only approved guild, with `ENFORCE_GUILD_APPROVAL=true` | Guild members are blocked, but a developer still runs `/dev guild approve` there because developers bypass the approval gate | `src/core/router.js`, `src/commands/dev/guild/revoke.js` |
| [ ] | Official tier `[DISCORD]` | In the `OFFICIAL_GUILD_ID` guild, owner runs `/leaderboards official` | Official standings load | `src/core/permissions.js` |
| [ ] | Component re-check `[DISCORD]` | Player clicks a staff-only button from an old message | Ephemeral denial, not a panel | `src/core/router.js` layer 3 |
| [ ] | Autocomplete is gated `[DISCORD]` | Player types `/badge give mem…` | No badge suggestions appear | `src/core/router.js` → `handleAutocomplete` |
| [ ] | Approval gate `[DISCORD]` | With `ENFORCE_GUILD_APPROVAL=true`, use an unapproved guild | `AstroBot is not approved for this server yet...` | `src/core/router.js` |

## 4. Economy

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Wallet and bank | `/coins balance`, use the Currency panel to deposit and withdraw | Wallet and bank split, totals match | `src/panels/coins.js` |
| [ ] | Send coins `[DISCORD]` | `/coins send user:@x amount:100` | Sender debited, recipient credited, transfer fee applied if set | `src/commands/coins/send.js` |
| [ ] | Cap safety | Send into a wallet near `walletCap` | Coins that do not fit go back to the sender, log `transfer_refund` | `src/services/economy-service.js` → `transfer` |
| [ ] | Daily bonus | `/claim` | Coins credited once, streak 1, next claim blocked for 24h | `src/services/economy-service.js` → `claimDaily` |
| [ ] | Daily on shared wallet | Set `economy.scope=global`, claim in server A, then server B | Second claim refused the same day | `src/services/economy-service.js` → `claimDaily` scope key |
| [ ] | Global scope | `/config` → Shop → scope Global, check `/coins balance` in two servers | Same wallet in both | `economyScopeKey` |
| [ ] | Minted currency | Enable minted currency, run `/give` | Rejected with the minted-currency message | `src/services/economy-service.js` → `assertManualMintAllowed` |
| [ ] | Bounty | `/bounty` place a bounty, then kill that player | Bounty paid on the kill | `src/components/bounty-panel.js` |
| [ ] | Referrals | `/referral create`, `/referral redeem`, `/referral leaderboard` | Code created, redeemed once, standings shown | `src/commands/referral/` |
| [ ] | Battle pass | `/battle-pass` | Tier progress, claim once per tier | `src/panels/battle-pass.js` |
| [ ] | Battle pass premium unset | Run `/battle-pass` with no checkout URL | Description says **Premium track is not available on this server yet**, Premium shows **Unavailable**, no buy button appears, and an old buy button says **Premium is not available on this server yet** | `src/panels/battle-pass.js`, `src/components/battlepass-panel.js` |
| [ ] | Progression | `/progression` | Level, XP bar, rank | `src/services/progression-service.js` |
| [ ] | Leaderboards | `/leaderboards` | Wallet, level and K/D boards load | `src/panels/leaderboards.js` |
| [ ] | K/D rank | Any place that shows a K/D rank (killfeed embed, player panel) | No `ERR_INVALID_ARG_TYPE` in the log | `src/db/repositories/players.js` → `rankFor` |

## 5. Shop, kits and item delivery `[RCON]`

Link a gamertag first. `/link` picks a random Quick Chat phrase and asks the player to send it in
game. The bot reads the chat line from WebRCON and links only the gamertag that sent the phrase.
The request expires after 5 minutes.

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Link asks for a phrase `[DISCORD]` | Run `/link platform:xbox gamertag:<name>` | Ephemeral embed shows one phrase such as **I need Scrap**, an expiry, and no link is stored yet | `src/commands/link.js`, `src/services/link-challenge-service.js` |
| [ ] | Wrong sender ignored `[RCON]` | Ask for a link as `Night Owl`, then send the phrase from a different gamertag | Nothing happens, `Night Owl` stays unlinked | `completeLinkFromChat` |
| [ ] | Wrong phrase ignored `[RCON]` | Send a different quick chat from the right gamertag | Nothing happens, the challenge stays open | `completeLinkFromChat` |
| [ ] | Link confirmed `[RCON]` | Send the exact phrase from the linked gamertag | Followup message `Account linked: **<name>**`, log `Chat link complete`, link saved | `src/services/link-challenge-service.js` |
| [ ] | Challenge expires `[RCON]` | Start a link, wait 5 minutes, then send the phrase | No link, challenge row removed by the sweeper | `sweepChallenges` |
| [ ] | Name already linked `[DISCORD]` | A second Discord user links the same gamertag | Refused: already linked to another account | `src/db/repositories/links.js` |
| [ ] | Relink | `/unlink`, then `/link` a new gamertag | Old link removed everywhere, phrase check again | `src/commands/unlink.js` |
| [ ] | Steam code `[DISCORD]` | Run `/link platform:steam steamid:<id or link>` | Ephemeral card shows a code, the profile name and a **Verify Steam** button | `src/commands/link.js`, `src/services/steam-link-service.js` |
| [ ] | Steam verify | Put the code in the Steam profile Summary, save, press **Verify Steam** | Link saved as `steam`, **Linked** + **Steam** roles applied; the reply names the Steam persona | `src/components/link.js` |
| [ ] | Steam private profile | Use a private Steam profile | Refused with “Set your Steam profile to Public” | `fetchSteamProfile` |
| [ ] | Steam carries over | Link Steam in server A, run `/link` with the same Steam id in server B | `Steam account carried over`, no second code | `src/commands/link.js` |
| [ ] | Quick configure | `/quickset` | Panel shows wager range, jackpot, death penalty and five feature flags | `src/panels/quick-config.js` |
| [ ] | Server preset | `/quickset` → **Competitive** | 18 settings written, wagers 250–500000, death penalty 25%, notice names the preset | `src/services/quick-config-service.js` |
| [ ] | Game preset only | `/quickset` → **Games: Casual** | Wagers and jackpot change, death penalty stays as it was | same file |
| [ ] | Shop browse | `/shop` | Catalog, search, product image preview, no shortnames shown to players | `src/components/shop-panel.js` |
| [ ] | Quick shop: auction | `/shop-panel` → Quick setup, press **Use auctions**, pick a role, create | Products carry a minimum bid, the summary says Auction, and no shortnames appear in `/shop` | `src/services/shop-quick-setup.js` |
| [ ] | Place a bid `[RCON]` | Open an auction item in `/shop`, press **Bid**, enter the minimum | Coins leave the wallet, embed shows the next bid and the end time | `src/components/shop-panel.js` |
| [ ] | Outbid refund and DM | Bid again from a second account with a higher amount | First bidder's coins return at once and they get a **You were outbid** DM; second bidder's coins are held | `src/services/shop-auction-notify.js` |
| [ ] | Auction close | Let the clock end with a linked winner online | Item delivered in game, stock drops, status `won`, winner gets a **You won the auction** DM | `settleShopAuctions` |
| [ ] | Auction DM opt out | `/notifications auction_dms:false`, then get outbid | No DM; coins still return; `/notifications auction_dms:true` turns it back on | `src/services/shop-auction-notify.js` |
| [ ] | Auction refund DM | Let an auction fail delivery or cancel it as staff | Bidder gets **Auction bid refunded** with the reason, coins return | `notifyRefund` |
| [ ] | Auction admin panel | `/shop-panel` → **Auctions** | Live auctions, recent results, auction product count | `src/panels/auction-admin.js` |
| [ ] | Mark a product as auction | Auction panel → pick a buy-now product, set a minimum bid | Shop admin list shows `🔨 AUCTION (min N)`, player shop shows Bid | `src/components/auction-admin.js` |
| [ ] | Cancel an auction | Auction panel → pick a live auction → **Cancel**, type CANCEL | Coins returned to the high bidder, status `cancelled`, second cancel refused | `cancelAuction` |
| [ ] | QR code broadcast | `/qr url:https://koba.games/link promo:KOBA QR TEST` | A QR grid appears as a compact-block `serverbroadcastmessage` under 4,000 characters, and a phone can scan it; the reply shows a PNG preview, not a code block | `src/services/qr-code.js`, `src/services/qr-preview-image.js` |
| [ ] | QR broadcast preset | `/qrbroadcast create name:KOBA url:https://koba.games/link side_text:SCAN TO CONNECT interval_minutes:15` | The preset saves by name with a PNG preview; the **Preview QR** and panel **Preview** buttons show the same HUD-style PNG without wrapping on a phone; `/qrbroadcast test`, `toggle` and `delete` autocomplete names; the QR Broadcast panel lists presets by name | `src/services/qr-broadcast-service.js`, `src/services/qr-preview-image.js`, `src/panels/qrbroadcast.js` |
| [ ] | QR broadcast limit | Try `/qrbroadcast create` with a 300-character link and four 40-character lines in top, side and bottom text | The bot refuses the preset with a message about the 4,000-character limit, and no preset is saved; an already saved oversized preset is refused on test and timer send | `buildQrBroadcastCommand` |
| [ ] | QR broadcast zone text | Create a zone named `probe` first, then `/qrbroadcast create name:Zone url:https://koba.games/link top_text:KOBA hud_mode:zone zone:probe` | The preset saves as zone banner text with the URL last; `/qrbroadcast test name:Zone` edits the zone `entermessage`; text over 100 characters is refused | `buildQrZoneBanner` |
| [ ] | Custom zone syntax | `npm run rcon:listen -- --send 'zones.createcustomzone "probe" (500,100,500) 0 Sphere 2 0 0 0 0 0'` | `Successfully created zone`; delete it afterwards | Console docs |
| [ ] | Neon zone sign | `/sign text:NUKE colors:cyan,magenta` | Dots form the word, colours mix where dots overlap, the reply gives the zone count and size | `src/services/zones/neon-signs.js` |
| [ ] | Signs panel | `/sign panel:true` or bare `/sign` as staff | Saved entity and neon signs appear by name with a preview; **New entity sign** and **New neon sign** build where you stand; **Rebuild** and **Remove** (with confirm) work on the selected sign; no id is typed; players cannot open it | `src/panels/signs.js`, `src/components/signs.js` |
| [ ] | Entity sign preview | `/sign preview:true text:Astro` | The dots show `ASTRO`, the count and the width, and nothing spawns | `src/services/entity-signs.js` |
| [ ] | Entity sign build | `/sign text:KOBA name:koba` | Four letters go up in front of you, the reply gives the size, and `koba` is saved | `src/commands/sign.js` |
| [ ] | Sign edit | `/sign edit:true name:koba text:Astro` | New dots go up, old dots go down, the name and Box zone stay | `swapSignDots` |
| [ ] | Layered portal dome | Stand at the centre, `/dome create name:test radius:4 colors:white,cyan,blue`; then stand at the arrival spot and press **Gather POS here** | Three shells, one chat message on the outer shell, `portals.json` row with a destination | `src/services/zones/portal-domes.js` |
| [ ] | Dome delete | `/dome delete name:test` | All shells removed via `zones.deletecustomzone`, row removed | `deleteDome` |
| [ ] | Box booth | Stand on a foundation, `/booth create name:q1 color:cyan width:1 depth:1 height:1` | One Box zone, bottom flush with the floor, `booths.json` row | `src/services/zones/box-booths.js` |
| [ ] | Booth position from button | `/booth create name:q1`, then stand elsewhere and press **Gather POS here** | The booth is created at your feet; the button makes the new spot the teleport target | `src/commands/booth/create.js` |
| [ ] | Booth destination without coords | `/booth destination name:q1` | Panel shows **Gather POS here**; the press sets the target from your live position | `src/commands/booth/destination.js` |
| [ ] | Booth exact size | `/booth create name:q1 size:2.7x4x3`, then change it in **Messages** | The glow is 2.7 m wide and 4 m deep, so it sits inside a built room, and the floor stays at your feet | `parseMetres`, `setBoothStyle` |
| [ ] | Booth snap to grid | Booth panel → **Snap to 3 m grid** | X and Z round to the nearest 3 m line, the reply shows the new spot, and a second press says it is already on the grid | `snapBoxBooth` |
| [ ] | Booth grid offset | Align a booth by hand on a foundation, press **Use this booth as grid**, then press **Snap to 3 m grid** on a second booth | The aligned booth does not move, the second booth lands on the same foundation line, and the reply shows the X and Z offsets | `setBoothGridHere`, `boothGrid` |
| [ ] | Restart while standing in a booth | Stand in a kit booth, restart the bot | No kit is given again on the first sweep; the booth panel **Last entry** shows the earlier entry | `sweepBooths({ seedOnly })` |
| [ ] | Booth without a marker | Walk into a booth and read chat | Chat shows only the enter text, no `[BOOTH:…]`; the kit or teleport still runs within about 10 seconds (7 s position tracker + 3 s watch) | `sweepBooths` |
| [ ] | Spawn picker | `/spawn` with no options | A panel opens with Category, Entity and How many selects, plus **Spawn now** and **Repeat every…**. Pick a bear, press Spawn now, and a bear appears at your feet | `src/panels/spawn.js` |
| [ ] | Repeating spawn from the panel | Pick an entity → **Repeat every…** → name and minutes | The embed says the point repeats; `/spawn list:True` shows it | `src/components/spawn-panel.js` |
| [ ] | Kit quick-chat trigger | `/kit-panel` → a kit → **Trigger phrase** → `I need Wood - I Need`, then use that quick chat in game | The kit arrives and chat shows the claim message; a second claim inside the player cooldown says the wait | `findKitByBind`, `claimKitFromChat` |
| [ ] | Kit server cooldown | **Cooldown & messages** → server cooldown 30, then claim on two accounts | The second player gets the cooldown text, not the kit | `serverCooldownLeft` |
| [ ] | Booth line-up buttons | Open the booth panel and press `X +0.1`, `Z -0.1`, `Lift 0.1` and `Turn left 5°` | The glow moves and turns a little on each press, the reply shows the new position and yaw, and `booths.json` matches | `boothAdjustRows`, `nudgeBoxBooth` |
| [ ] | Booth return box | Stand at the far end, press **Return box here**, then walk into that box | A second glow box goes up, chat shows `Back to q1`, and the player lands back in the booth once, not in a loop | `handleBoothReturn` |
| [ ] | Booth text, colour and size | Booth **Messages**: new enter text, `red`, `2x1x1` | Chat shows the new words, the glow turns red and the box is 6×3×3 m; `/dev booth` shows the same size | `setBoothStyle` |
| [ ] | Booth nudge | `/booth nudge name:q1 x:0.1 yaw:1` | Zone moves 0.1 m and turns 1°, saved values update | `nudgeBoxBooth` |
| [ ] | Booth entry | Walk into a booth with `action:queue` | Chat shows `Welcome to q1`; the player appears in `/booth list`; walking out shows `You left q1` and removes them. No action when nobody is inside | `handleBoothEntry` |
| [ ] | Booth teleport | Booth with `action:teleport data:x,y,z` | Player is moved with `global.teleportpos (x,y,z) "name"` | `[BOOTH:name]` handler |
| [ ] | Booth diagnose | `/dev booth name:q1` | Each check shows ✅; a moved or missing zone shows ❌ with the console value; recent marker lines appear | `src/commands/dev/booth.js` |
| [ ] | Booth delete | `/booth delete name:q1` | Zone removed, `booths.json` row gone, no leftover zone | `deleteBoxBooth` |
| [ ] | Portal teleport | Walk into a portal dome with a player online | Player moves to the destination; not yet seen live (Console `global.teleportpos` takes `(x,y,z)` then the player) | `buildTeleportCommand` |
| [ ] | Sign expiry (hidden) | Load the disabled `/sign` folder, set `player_hours:0.02`, make a sign, wait | Zones removed after the duration, `signs.json` row gone, notice posted | `sweepExpiredSigns` |
| [ ] | Auction recovery after restart | Bid on an auction, restart the bot while it settles | Sweep marks it `failed`, **pays the bid back** and DMs the bidder; or `won` when a delivery row exists and DMs them to check the item | `recoverStaleSettlingAuctions` in `src/services/shop-auction-service.js` |
| [ ] | Auction close without delivery | Let the clock end with no linked gamertag | Bid refunded, status `failed`, log `Auction failed ... bid refunded` | `settleShopAuctions` |
| [ ] | Item purchase `[RCON]` | Buy an item product | Coins debited, `[shop:delivery] Delivered 1x <shortname> to <gamertag>` and the item appears in game | `src/services/shop-delivery.js` |
| [ ] | Refused delivery refunded `[RCON]` | Make the console answer an item command with an error (buy an item with a bad shortname) | Coins refunded, `[rcon:delivery] ... console refused`, buyer sees `rejected the delivery ... refunded` | `src/services/shop-delivery.js`, `src/components/shop-panel.js` |
| [ ] | Confirmed delivery `[RCON]` | Buy a normal item on a connected server | Receipt reads `(server confirmed)` and `[rcon:delivery] ... console confirmed` appears | `src/services/rcon/delivery.js` |
| [ ] | Unconfirmed delivery `[RCON]` | Use a build that does not answer item commands | Purchase completes, receipt reads `sent, not confirmed by the server`, `[rcon:delivery] ... no console reply` logged | `src/services/rcon/delivery.js` |
| [ ] | Pin the real reply `[RCON]` | Capture the reply with `npm run rcon:listen -- --send 'inventory.giveto "<you>" "rifle.ak" 1'` | Add its exact shape to `DELIVERY_REPLIES.confirmed` (or `.failed`); anything that matches neither list stays `unconfirmed`. Already pinned: `Couldn't find player!` and `[KITMANAGER] ... does not exist!` | `src/services/rcon/delivery.js` |
| [ ] | Server offline before buy | Stop the Rust server, then buy an item | Refused before payment (`The Rust server is not connected ...`), no charge | `itemProductTarget` |
| [ ] | Kit purchase `[RCON]` | `/kit-panel`, buy a kit | Debit, kit command sent, item in game, `[rcon:delivery] kit ... console confirmed` | `src/services/kit-service.js` |
| [ ] | Refused kit refunded `[RCON]` | Claim a kit whose console command is wrong | Coins refunded, inventory copy removed, message says the server refused the kit | `src/services/kit-service.js`, `src/components/player-panel.js` |
| [ ] | Kit command shape `[RCON]` | Check the raw frame in `npm run rcon:listen` | `kit givetoplayer "<kit>" "<player>"` (or your `misc` template) | `buildKitCommand` |
| [ ] | Kit without link | Buy a kit with no linked gamertag | Recorded as inventory, not sent; no error | `src/services/kit-service.js` |
| [ ] | Stock control | Set a stock limit in `/shop-panel` | Sold out at zero, restock timer works | `src/services/shop-stock.js` |
| [ ] | Quick setup | `/shop-panel` → quick setup preview | Draft catalogue, no duplicate products | `src/services/shop-quick-setup.js` |
| [ ] | Minted shop | `/shop-mint` | Supply and burn applied, transaction row written | `src/components/mint-panel.js` |
| [ ] | Item command template | Change `shop.itemCommand` in `/config` | Raw frame uses your template with `{user}`, `{shortname}`, `{quantity}` | `src/services/rust-items.js` |

## 5b. VIP store, purchase tickets and link roles `[DISCORD]`

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Store card | `/vip-store` → **Add kit**, **Price & stock** (discount, stock, role days, bundle), **Post store** | Card shows the discounted price, stock, bundle, role length and **I paid**; Cash App link has the exact amount | `src/services/vip-store-service.js` |
| [ ] | Sold out | Set stock to 1, deliver one purchase, press **Post store** | Card shows **Sold out** with no buttons; with **Hide sold-out kits** on, the card is removed | `src/components/vip-store.js` |
| [ ] | Move kit | **Move kit** from 1 to 3 | Cards are posted again in the new order | `deployVipStore({ fresh: true })` |
| [ ] | Purchase ticket | Press **I paid**, then attach a receipt image | Private ticket under the support category, purchase row `pending`, staff are pinged, no image link field | `openPurchaseTicket` |
| [ ] | Double press | Press **I paid** twice | Same ticket link, no second purchase row | `pendingPurchase` |
| [ ] | Delivered | Staff press **Delivered** | Role added, stock drops by one, purchase `delivered`, revenue rises in the log and analytics | `deliverPurchase` |
| [ ] | Role timer | Set role days to 1, deliver, move the clock forward | DM reminder inside 3 days, role removed at the end, status `expired` | `tickVipPurchases` |
| [ ] | Close ticket | Press **Close ticket** before delivery | Status `cancelled`, buyer loses access, a new **I paid** opens a fresh ticket | `closePurchase` |
| [ ] | Store analytics | `/analytics` → **Economy & Kits** | VIP store revenue, sales, clicks and pending tickets match the log | `storeStats` |
| [ ] | Refund | Deliver a purchase, press **Refund**, then **Yes, refund** | Role removed, stock back up, status **refunded**, revenue drops | `refundPurchase` |
| [ ] | Gift a kit | Press **Gift this kit**, choose a member, pay and deliver | Ticket shows the gift recipient; the role goes to that member | `openPurchaseTicket({ giftTo })` |
| [ ] | Coupons | Add `SAVE20` at 20%, press **Coupon code** on a paid kit, deliver it | Ticket price is 20% lower; the use count rises only on delivery | `src/db/repositories/vip-coupons.js` |
| [ ] | Scheduled restock | Set 1 hour and 5 units, sell the kit out, wait for the job | Stock returns to 5 and the card updates | `tickVipRestocks` |
| [ ] | Server name and trial | `/server-name name:Astro 3X`, then `/dev plan trial guild:Astro 3X days:7` | The trial applies to that server and the reply shows its name | `src/commands/server-name.js` |
| [ ] | Custom role icon | Set an icon on the Xbox role, run `/link-roles` | The custom icon stays; `refresh-icons:true` replaces it | `ensurePlatformRoles` |
| [ ] | Footer favicon | Set a favicon and a different wordmark in `/white-label`, run any command | The embed footer shows the favicon | `src/ui/embeds.js` |
| [ ] | No ad system | Open `/dev` | No `ads` subcommand is listed | `src/commands/dev/` |
| [ ] | Link roles | `/link-roles` | Five roles exist and are applied; Xbox, PlayStation and Steam have icons at boost tier 2 | `src/services/platform-role-service.js` |
| [ ] | Link and unlink roles | `/link` a gamertag, then `/unlink` | **Linked** + console role after the link; **Unlinked** after the unlink | `completeLinkFromChat`, `src/commands/unlink.js` |
| [ ] | Low boost fallback | Run `/link-roles` on a server below boost tier 2 | Roles are created without icons and are still assigned | `ensurePlatformRoles` |
| [ ] | Real logos | Run `/link-roles` on a boosted server | Xbox, PlayStation and Steam roles show the real logo art on the brand colours | `assets/icons/xbox-mark.png`, `assets/icons/playstation-mark.png`, `assets/icons/steam-mark.png` |
| [ ] | Free kit | Set a kit price to 0, press **Post store**, press **Claim free kit** | Role and timer start at once, stock drops, purchase is logged for $0, no ticket | `claimFreeItem` |
| [ ] | Store check | Press **Check store** with one kit role deleted | The report names the kit, the missing role and the fix | `src/components/vip-store.js` |
| [ ] | Trial button | On a Basic server with no trial, `/plan` → **Start 14-day Pro trial** | Pro turns on, the button disappears, the trial is logged | `startProTrial` |
| [ ] | White-label | `/white-label brand-name:MyNet brand-color:purple` with the database busy | Branding saves even if the backup fails, and the reply says so; new embeds use the name and colour | `src/commands/white-label.js` |
| [ ] | Welcome card | Enable the card, join with a test account | 1100×500 PNG sent as a raw attachment: avatar, name, member pill, inviter, logo slot and the **Powered by AstroBot** bar | `src/services/welcome-card-service.js` |
| [ ] | Card uploads | `/welcome-card background:<image> logo:<image>` | Background is cropped to 1100×500; a transparent logo fits 120×120; the slot is empty with no logo | `src/commands/welcome-card.js` |
| [ ] | Invite tracking | Create an invite, join with it, run `/invites` | The join is credited to the inviter, `/invites` shows it, and the card shows the inviter | `src/services/invite-service.js` |
| [ ] | Join challenge | Enable Borderwall and join | Code image and **Enter code** button; a correct code grants the role; three wrong codes count | `buildChallengeImage`, `src/components/onboarding.js` |
| [ ] | Steam role | `/link-roles` | Five roles exist; the Steam role uses the Steam logo at boost tier 2 | `assets/icons/steam-mark.png` |

## 6. Games and wagers `[DISCORD]`

All games: wager debited once, payout credited once. Watch the wallet across two rounds.

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Games panel | `/play` | Game grid with odds and jackpot widget | `src/panels/play.js` |
| [ ] | Blackjack | Play to stand, hit, bust and double | Correct totals; A/A dealer shows `11+` while hidden | `src/services/games/blackjack.js` |
| [ ] | Color Clash | Play a card, choose a wild colour | Card plays, bot replies, win/lose settles | `src/services/games/colorclash.js` |
| [ ] | Dice, wheel, slots | One spin each | Result matches the panel odds | `src/services/games/` |
| [ ] | Tower | Climb one floor, cash out | Payout = multiplier × wager | `src/services/games/tower.js` |
| [ ] | Mines | Reveal a safe tile, cash out | Multiplier rises, cash out locks payout | `src/services/games/mines.js` |
| [ ] | Crash | Start, cash out before the crash | Multiplier climbs in the message, payout once | `src/services/crash-loop.js` |
| [ ] | Scratch cards | Play each of the four themes | Exactly three target symbols per card | `src/services/games/scratch.js` |
| [ ] | Slots pair label | Spin until a coin pair lands | Label reads `Pair — partial return · 0.8x` and it does not count as a win | `src/services/games/slots.js`, `src/ui/game-views.js` |
| [ ] | Jackpot | Win or contribute to the pool | Pool grows by the rake, resets after a win | `src/services/jackpot-service.js` |
| [ ] | Raffle | `/play` → Ticket Jackpot, buy three tiers | Entries and pool match the tier table | `src/services/jackpot-raffle-service.js` |
| [ ] | Challenge | `/challenge user:@x wager:100` | Both stakes escrowed, accept settles, decline refunds | `src/services/games/challenge.js` |
| [ ] | Challenge restart | Start a challenge, restart the bot, wait for the sweeper | Stake refunded (no lost coins) | `src/services/games/challenge.js`, `sweepChallenges` |
| [ ] | Prize pools | Enable a prize pool for one game, win | Separate `game_prize_pool` transaction | `src/services/game-prize-service.js` |
| [ ] | Game art | `/game-asset` upload a cover | Uploaded art appears in that game's panel | `src/services/game-asset-service.js` |

## 7. Teams, clan ranks and ORP

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Create team `[DISCORD]` | `/team create` | Team created, owner is first member | `src/commands/team/create.js` |
| [ ] | Invite and leave | `/team invite`, `/team leave` | Membership and capacity update | `src/commands/team/invite.js` |
| [ ] | Team config | `/team config` | Tag, name and channel saved | `src/commands/team/config.js` |
| [ ] | Clan ranks | `/team rank create`, `list`, `edit`, `delete` | Rank appears, icon resolves | `src/services/clan-service.js` |
| [ ] | Rank badge `[RCON]` | Kill with a linked rank | Killfeed embed shows the badge PNG | `src/ui/rank-icons.js` |
| [ ] | Team war | `/team war` | War recorded, opponent notified | `src/commands/team/war.js` |
| [ ] | Team badge | `/team badge upload` with a PNG | Badge stored under `clan-badges/<guildId>/` | `src/services/badge-service.js` |
| [ ] | Badges staff tools | `/badge give`, `/badge list`, `/badge remove` | Award, list and revoke work | `src/commands/badge/` |

## 8. Looking for group

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Create | `/lfg create` | Listing posted, owner counted as member 1 | `src/commands/lfg/create.js` |
| [ ] | Join and leave | Press Join, then Leave | Count updates, duplicate join blocked | `src/db/repositories/lfg.js` |
| [ ] | Full party | Fill the listing | Joins blocked once full | `src/services/` LFG guard |
| [ ] | Global scope | `/set lfg` → global, browse from another server | Listing shows its origin server | `src/commands/set/lfg.js` |
| [ ] | Disabled scope | Turn LFG off in `/config features` | Global list hides that server | `src/db/repositories/lfg.js` |

## 9. Marketplace

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | List an item | `/market` → sell a kit or role | Listing active with price and mode | `src/services/marketplace-service.js` |
| [ ] | Buy now | Second member buys | Seller paid, buyer owns the asset, fee to treasury | `src/services/marketplace-service.js` |
| [ ] | Double-buy guard | Two members press Buy on the same role listing at the same time | Exactly one sale; the other gets an error | `src/db/repositories/marketplace.js` → conditional update |
| [ ] | Self-purchase block | Try to buy your own listing | Blocked | `src/services/marketplace-service.js` |
| [ ] | Team-mate block | Buy from a member of your team | Blocked | same file |
| [ ] | Delivery lock | Relist immediately after buying | Refused while locked | `src/services/marketplace-service.js` |
| [ ] | Auction settle | Bid, wait for the timer | Winner charged once, listing sold or expired | `src/services/marketplace-service.js`, background loop |
| [ ] | Panel totals | `/market-panel` | Volume, fees and treasury balance match | `src/panels/market-admin.js` |

## 10. Tickets and moderation

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Support ticket | `/support` | Ticket channel or thread created | `src/commands/support.js` |
| [ ] | Ticket close and rate | Close a ticket, rate it | Closed, rating stored | `src/db/repositories/tickets.js` |
| [ ] | Warn, mute, kick, ban `[DISCORD]` | `/mod` actions | Punishment applied, case recorded | `src/components/mod-panel.js` |
| [ ] | Case list | `/mod` panel | Active punishments and history | `src/panels/mod.js` |
| [ ] | Appeal queue | Submit an appeal | Appeal appears for staff | `src/db/repositories/moderation.js` |
| [ ] | Server analytics | `/analytics` | Activity, economy and session retention load | `src/commands/analytics.js` |

## 11. Onboarding

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Welcomer `[DISCORD]` | Join with a test account | Embed in the welcome channel with `{user}`, `{server}`, `{memberCount}` filled | `src/services/onboarding-service.js` |
| [ ] | Welcome DM | Enable DM in `/config` → Onboarding | DM received | same file |
| [ ] | Autoroles | Join | Configured roles applied after the delay | same file |
| [ ] | Borderwall | Join and press Verify | Verified role granted | same file |
| [ ] | Freeroles | `/freeroles`, take a role | Role added, limit enforced | `src/components/freeroles.js` |
| [ ] | Reaction roles | `/reaction-roles` post a menu, click a role | Role toggles, survives a restart | `src/components/reaction-roles.js` |
| [ ] | Poll | `/poll` with 3 answers, vote | Ballots stored, close refreshes results | `src/services/poll-service.js` |
| [ ] | Onboarding overview | `/onboarding` | Analytics strip and feature status | `src/panels/onboarding.js` |
| [ ] | Rules post | `/rules` | Embed with `{support}` resolved and footer branding | `src/commands/rules.js` |

## 12. Announcements and scheduling

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Schedule a Discord message `[DISCORD]` | `/announcements` create, once, 1 minute ahead | Message posted at the time | `src/services/announcement-service.js` |
| [ ] | Schedule an in-game message `[RCON]` | Announcement with target `both` | `say <line>` frame, then in-game chat line | `announcement-service.js` → `connection.send('say ...')` |
| [ ] | Repeat modes | daily and weekly rows | Next run scheduled, paused rows skipped | same file |
| [ ] | Pause, resume, send now | Use the panel buttons | State changes, audit row written | `src/components/announcements.js` |
| [ ] | Retry after failure | Stop RCON, let an announcement come due | Retry backoff, `[shop]`/announcement log line | `sweepAnnouncementRetries` |

## 13. Licenses, plans and billing

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Activate a license | `/license activate` with a key | Plan attached to the account, not a server | `src/services/license-service.js` |
| [ ] | Attach a seat | `/plan` on a server you own | Server attached, seat counter drops | `src/services/plan-service.js` |
| [ ] | Transfer | `/license transfer user:@x` | Plan and seats move to the new owner | `src/services/license-service.js` |
| [ ] | `/dev plan assign` `[DISCORD]` | `/dev plan assign guild:<id> plan:pro owner:@buyer` | Plan applied, owner recorded | `src/commands/dev/plan/assign.js` |
| [ ] | `/dev plan grant` `[DISCORD]` | `/dev plan grant user:@player plan:pro duration:14` | Membership granted for 14 days | `src/commands/dev/plan/grant.js` |
| [ ] | `/dev membership` `[DISCORD]` | `/dev membership grant user:@x tier:pro` then `/dev membership revoke user:@x` | Membership set then removed | `src/commands/dev/membership/` |
| [ ] | `/dev license list` `[DISCORD]` | `/dev license list user:@x` | That account's licenses, not an error | `src/commands/dev/license/list.js` |
| [ ] | Plan limits | Try a second RCON server on Basic | Blocked with the plan limit message | `src/services/plan-service.js` |
| [ ] | Feature switches | `/config features` | Every switch shows On or Off, a choice flips it for this server | `src/panels/feature-switches.js` |
| [ ] | Custom events panel | Run `/events` | Node Pyramid, Bridge Building, Gun Game, Docked Cargo and The Booth appear; players can join and leave | `src/panels/events.js`, `src/components/events.js` |
| [ ] | Gather POS points | Admin opens an event → Configure → **Gather POS** | Live `server.printpos` saved; Bridge Building has separate Start and Finish buttons | `src/components/events-config.js` |
| [ ] | Booth moved into Events | Check `/commands` | `/the-booth` command is gone; Booth settings open from `/events` | `src/panels/the-booth.js`, `src/components/events.js` |
| [ ] | Cooldown reset | Run `/reset-cooldowns` for a player and for all players | Timers cleared for the chosen scope | `src/commands/reset-cooldowns.js`, `src/services/cooldown-service.js` |
| [ ] | Minted currency vote | Owner starts a vote in `/shop-mint`; players vote in `/currency-vote` | Needs at least 60% Yes after 24 hours; owner cannot toggle minted off directly | `src/services/minted-vote-service.js` |
| [ ] | Tip4Serv removed | Check startup logs and `/config` | No Tip4Serv webhook starts and no Tip4Serv fields appear | `src/services/jobs.js`, `src/config/env.js` |

## 14. Server management and RCON `[RCON]`

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Add a server | `/server manage` add label, host, port, password | Row saved, password encrypted (`v1:` prefix) | `src/commands/server/manage.js` |
| [ ] | Connect | Save and wait | `[rcon:<label>] connected` | `src/services/rcon/manager.js` |
| [ ] | Bad password | Save a wrong password | `[rcon:<label>] socket error`, then a reconnect attempt, no crash | `manager.js` error listener |
| [ ] | Reconnect | Stop the Rust server, start it again | Backoff messages, then `connected` again | `src/services/rcon/client.js` |
| [ ] | Status | `/server status` | Online players, uptime, connection state | `src/commands/server/status.js` |
| [ ] | Manual command | `/server manage` console command | Raw frame sent, response matched by identifier | `RconConnection.request` |
| [ ] | Repair | `/server repair` | Layout scan report, no writes | `src/services/repair-service.js` |
| [ ] | Server template | `/server template` | Capture and apply structure, settings only on restore. Built-in categories use emojis and bold letters; channels use emojis and thin letters. Panel-first layouts use four categories: Server (welcome, general-chat, control-panel, bot-updates, local players-queue and local killfeed), Global (global players-queue and global killfeed), Support (player-support, plus bot-owner-support in official/network layouts, and ticket channels) and Staff (staff-panel). Both killfeed channels share the same `💀・killfeed` display name and are linked to local and global settings. players-queue is read only and its title shows `🌐<players>｜⏰<queue>` from RCON `serverinfo`. No feature feed, shop, LFG, events, staff-chat or staff-log channels | `src/services/template-service.js`, `src/config/server-templates.js`, `src/services/stats-channels.js` |
| [ ] | Template prune (live server update) | Open `/server template`, preview the layout, then press **Update & prune** | Matching channels keep their messages and move into the new categories; extra channels and empty categories are removed; protected system channels and channels used in settings stay; an undo copy is saved for 24 hours | `src/services/template-service.js`, `src/panels/template-preview.js`, `src/components/templates.js` |
| [ ] | Template panels | Preview any built-in layout, then apply it in a test server | The public control-panel channel gets the Player Panel card with profile, history, timeline, games, jackpot and every player function. The private staff panel channel gets Staff Panel, Admin Panel and Owner Panel cards. The official layout also gets the Astro Staff & Dev Panel card; developers open developer tools only in the developer guild | `src/config/server-templates.js`, `src/services/panel-deploy.js`, `src/panels/owner-hub.js`, `src/panels/astro-dev.js` |

## 15. Live stats channels `[RCON]`

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Channel naming | Create `#players-queue` and `#global-players-queue` | Bot finds both by name | `src/services/stats-channels.js` |
| [ ] | Counts-only name | Wait one poll interval | Each channel is renamed to the counts only, for example `🌐0｜⏰0`; no words stay in the name. No spaces, because Discord turns a space into a hyphen and breaks the title display | `statsChannelName` |
| [ ] | Name kept after rename | Wait for the next count change | The name changes again by counts only; the channel is still found from `stats_channel_names` | `stats_channel_names` table |
| [ ] | View-only lock | Open either stats channel and its permissions | `@everyone` and inherited category roles keep View Channel and History but cannot post; only the channel name changes | `ensureStatsChannelReadOnly` |
| [ ] | No posts or alerts | Let stats update, then try a UCORD alert test in a stats channel | No posted line or embed; old bot stats messages are removed; a stats channel cannot be picked as an automation target | `src/services/stats-channels.js`, `src/services/ucord-automations.js`, `src/components/automations.js` |
| [ ] | No posted line | Open the channel | No bot message and no embed, only the channel name | `src/services/server-live-service.js` |
| [ ] | Stale data | Stop the Rust server | Line stops updating, no zero flicker | `LIVE_STATS_STALE_MS` |
| [ ] | Player list | Request `playerlist` | Online set updated | `manager.js` → `playerlist` |

## 16. Killfeed, local and global `[RCON]`

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Local killfeed | Kill a player | Line or embed in `channels.killfeed` | `src/services/rcon/killfeed.js` |
| [ ] | Placeholders | Use `{killer}`, `{weapon}`, `{distance}`, `{grid}` | All filled when the console sends that fact; unknown tokens left as typed. Astro 3X kill lines carry no weapon, so `{weapon}` drops its clause there | `src/services/rcon/placeholders.js` |
| [ ] | Colour names | `/colors`, `/colors search:neon` | Full list; space, hyphen and underscore names resolve; unknown name names examples; `#RRGGBB` and `RRGGBB` work in every colour option | `src/config/colour-words.js` |
| [ ] | Player sign permissions | Player runs `/sign` with `colors:`, spacing 4, `protect:true`, a third saved sign, or `remove:true` on another player's sign, including while the Rust server is offline | Refused with the matching permission or ownership message before any connection error; own signs show in `/sign list:true`; player can remove only own sign | `src/commands/sign.js` |
| [ ] | Empty clan brackets | Kill a player with no clan | No `[]` in the line | `formatKillfeed` |
| [ ] | Game-feed placeholders | Use `{KillerPlayerName}`, `{KillerKD}` | Names, stats and ratios filled | `placeholders.js` |
| [ ] | Placeholder list | Run `/placeholders` | Lists General, PvP, PvE and legacy tokens, formatting rules and the example | `src/commands/placeholders.js` |
| [ ] | Command and feature guides | Run `/commands` and `/features` | `/commands` has a category dropdown (All, Player, Staff, Admin, Restricted). **All** shows compact names plus a **New and updated** field with `/features`, `/player-panel`, `/claim`, `/config`, `/placeholders` and `/sign`. Selecting a category shows every command in it with descriptions and subcommands, split across fields with no `...` truncation. `/white-label`, `/dev` and `/superadmin-panel` never appear, even with developer access. `/features` lists signs, placeholders, Combat Lock, Teleports and Dial-A-Ride | `src/commands/commands.js`, `src/components/commands.js`, `src/services/panel-deploy.js` |
| [ ] | Home slots | `/player-panel` → **Teleports & Raid** and `/tp home slot:2` | Each saved slot has its own position; matching `homeSlotsByRole` bonuses add together up to 20; saving adds +0.75 Y from `server.printpos`; a slot above the role limit is refused on save and on teleport | `src/services/home-slots.js`, `src/services/tp-service.js`, `src/commands/tp/home.js`, `src/ui/tp-views.js` |
| [ ] | Teleport warmup | Set `teleports.warmupSeconds` to 3, then TP Home | Game chat warns first, the bot waits 3 seconds, then moves; moving during the wait cancels the teleport with no move and no cooldown; Combat Lock starting during the wait also cancels; a second teleport during warmup is blocked | `src/services/action-engine.js` |
| [ ] | Pending summon buttons | Summon a teammate, then open `/player-panel` → **Teleports & Raid** as that teammate | Pending request appears with **Accept 1** and **Decline 1** buttons; Accept teleports the teammate and marks the request accepted | `src/panels/player-actions.js`, `src/components/player-panel.js`, `src/db/repositories/unified-actions.js` |
| [ ] | All pending summons | Create five unexpired summon requests, then press **Pending Summons (5)** | Every request appears across page 1 and page 2 (four per page); Accept/Decline works for each request and the page refreshes | `src/panels/summons.js`, `src/components/summons.js` |
| [ ] | Vehicle settings panel | `/config` → **Dial-A-Ride** → **Vehicle Settings Panel** | Pick a vehicle; toggle enabled/fuel/rockets, edit amounts, rocket item and cooldown, pick per-vehicle roles or clear them, reset; fuel/rocket controls are disabled when the vehicle does not support them | `src/panels/vehicle-settings.js`, `src/components/vehicle-settings.js` |
| [ ] | Feature role gates | `/config` → **Feature roles** | Pick roles with the native role menu for a feature, clear them, confirm non-staff without a role is blocked while staff/admin still pass | `src/config/settings-schema.js`, `src/ui/settings-view.js`, `src/services/role-gate-service.js` |
| [ ] | Dial-A-Ride role filtering | Assign Rider/Pilot/Driver roles and open `/claim` and Quick Chat | Only vehicles allowed by the member's category or per-vehicle roles are listed; a direct summon without the role is refused | `src/panels/claim.js`, `src/services/action-engine.js` |
| [ ] | Teleport role gates | Set TP Home, Team TP or Team Summon extra roles | Members without the role are refused; staff/admin still pass | `src/services/action-engine.js` |
| [ ] | Dial-A-Ride fuel and rockets | Edit `dialARide.vehicles` in `/config` → **Dial-A-Ride** or use the vehicle settings panel | Fuel off stops fuel on a fuel vehicle; rockets on grants rockets only on Attack Heli or Scrap Transport Helicopter; Horse, Bicycle, Trike and RHIB never receive fuel or rockets when the switches say otherwise | `src/config/dial-a-ride.js`, `src/services/action-engine.js` |
| [ ] | Changelog channel mention fallback | Run `/changelog` in a server where `#bot-updates` is not cached or not readable | The description shows `#bot-updates` as plain text, never `#unknown` or a channel link from another server | `src/ui/embeds.js`, `src/core/client.js` |
| [ ] | Wiki card | Open `#astro-wiki` or deploy panels | Wiki lists `/features`, `/player-panel`, `/claim`, Combat Lock, Teleports, Dial-A-Ride, signs and **Killfeed placeholders**; the card refreshes at revision 8 and covers Feature roles and Rider/Pilot/Driver gates | `src/services/panel-deploy.js`, `wikiPayload` |
| [ ] | Features card | Open `#astro-features` or deploy panels | Features shows Combat Lock, Teleports, Dial-A-Ride, signs and placeholders; white-label and developer commands are not shown; the card refreshes at revision 12 and covers Feature roles and Rider/Pilot/Driver gates | `src/services/panel-deploy.js`, `featuresPayload` |
| [ ] | Embed mode | Enable `killfeed.embed` | Killer rank badge attached as thumbnail | `src/services/rcon/killfeed.js` |
| [ ] | NPC filter | Kill a scientist | Hidden when `killfeed.showNpc` is off, coins still paid | `telemetry.js` → `handleKill` |
| [ ] | Global feed | Enable `killfeed.globalEnabled`, set `channels.globalKillfeed` | Kill published within 5 seconds with the server label | `src/services/global-killfeed-service.js` |
| [ ] | Event spawns | Send `Cargo Ship spawned`, `Patrol Helicopter spawned`, `Bradley APC spawned`, `Supply Drop spawned` and `Meteor spawned` | Parsed as PvE/world events, not admin; **World event alerts** posts one alert per minute and the PvE event channel gets `PvE event` when set | `src/services/rcon/parser.js`, `src/services/ucord-automations.js` |
| [ ] | Admin spawn line | Send `ADMIN spawned ...` or `server spawned bear[...]` | Parsed as admin and posts to the admin feed | `src/services/rcon/parser.js`, `src/services/rcon/telemetry.js` |
| [ ] | Admin feed | Run `/spawn` and a repeating spawn | Admin feed shows staff, entity, count, position, source and repeating name/interval; a missing configured channel falls back to `#admin-feed` | `src/services/activity-feeds.js` |
| [ ] | Note feed format | Write a note with `[NOTE] Name: text` or `Name wrote a note: text` | Note feed embed shows `**Name** wrote in a note:` and the note text; markdown in the name/text is escaped and mentions do not ping; a missing configured channel falls back to `#note-feed` | `src/services/rcon/parser.js`, `src/services/activity-feeds.js` |
| [ ] | Global feed survives | Restart after a kill | Pending row posted after boot | `killfeed_events` table |
| [ ] | Stale rows | Leave a row older than 24h | Rejected with a reason | `validateKillfeedEvent` |
| [ ] | Death penalty | Kill a linked player with a wallet | `{Stolen}` matches the wallet loss | `expectedDeathPenalty` |

## 17. Chat and quickchat commands `[RCON]`

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Capture chat frames | `npm run rcon:listen` then type in game chat | Raw `Type: "Chat"` frame with the author field | see section 22 |
| [ ] | Parse chat | Send `Alice: hello` and a plugin `[CHAT] Alice: hello` | Parsed `kind: chat` with `player.name` | `src/services/rcon/parser.js` |
| [ ] | Skip night opens `[RCON]` | Turn on `Skip night by vote` in `/config events`, wait for the clock to pass 19:30 | `say Night has fallen...` and log `Night started on <server> at 19.xx` | `src/services/night-skip-service.js` → `tick` |
| [ ] | Quick Chat vote `[RCON]` | Open Quick Chat and send **Wait Here** | `say <name> voted to skip night (1/3)` and log `Night vote from ...` | `src/services/rcon/telemetry.js` → `handleChat` |
| [ ] | Vote dedupe `[RCON]` | Send **Wait Here** twice from one player | One vote | `src/services/night-skip-service.js` → `vote` |
| [ ] | Chat with author field | Build that sends `Username` and `Message` | Author carried into the event, not lost | `RconConnection.handleFrame` → chat branch |
| [ ] | Unknown chat | Send a message with no game command | No error, no Discord post | `handleChat` |

## 18. Spawnable items `[RCON]`

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Item catalog | Search a display name in `/shop-panel` | Catalog entry with shortname and image | `src/data/rust-items.json` |
| [ ] | Give an item `[RCON]` | Buy or grant an item product | Frame `inventory.giveto "<user>" "<shortname>" <qty>`, console reply logged as `console confirmed` or `reply not pinned` | `src/services/rust-items.js` |
| [ ] | Quantity | Buy quantity 3 | Frame carries `3`, three items arrive | `shop-delivery.js` |
| [ ] | No link | Give an item to a player with no link | Refused before payment | `itemProductTarget` |
| [ ] | Offline server | Attempt an item delivery with RCON down | Clear "not connected" message, no silent loss | `itemProductTarget` |
| [ ] | Stack size | Pick an item with stack size 1 and quantity above the stack | Split into valid stacks or refuse | `src/services/shop-delivery.js` |

## 19. ORP and ZORP `[RCON]`

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Register zone | `/team orp center:0,0,0 radius:100` | Zone saved on the team | `src/commands/team/orp.js` |
| [ ] | Clear zone | `/team orp ... clear:true` | Zone removed | same file |
| [ ] | Zone test | Damage a structure inside the zone | Raid alert with the damage total | `telemetry.js` → `handleDamage` |
| [ ] | ZORP reduction | Damage an offline team inside its zone | Damage reduced by `zorpDamageReduction`, alert shows the reason | `src/services/rcon/protection.js` |
| [ ] | SRP window | Damage outside the SRP window | Blocked, with the reason in the alert | `isSrpActive` |
| [ ] | Min damage | Damage below `raidLinkMinDamage` | No alert | `handleDamage` |
| [ ] | Owner missing | Damage log without `owned by X` | No alert; nothing crashes | `parser.js` |
| [ ] | Raid bucket | Hit the same base 20 times in 10 seconds | One alert with the summed damage, no dropped totals | `bucketFor` |
| [ ] | Alert channel | Set the team channel | Alert lands in the team's private channel | `raidChannelFor` |

## 20. Wipe, scheduler and night vote

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Wipe profile | `/server wipe` create a profile | Countdown and messages preview | `src/services/wipe-service.js` |
| [ ] | Wipe run `[RCON]` | Run a test wipe | Countdown posts, restart command sent, back-online notice | `wipe-service.js` → `executeWipe` |
| [ ] | Scheduled command `[RCON]` | Schedule a console command one minute ahead | Frame sent at the time | `src/services/scheduler-service.js` |
| [ ] | Scheduled broadcast | Schedule a broadcast | Channel message at the time | same file |
| [ ] | Pause and resume | Pause a task | No run while paused, audit row written | same file |
| [ ] | Link carries over | Link in server A, add the bot to server B, run `/link` there with the same gamertag while offline | `Account carried over` embed, no playerlist check, and `/player` shows the same gamertag in server B | `src/commands/link.js`, `src/db/repositories/links.js` |
| [ ] | Killstreak reward `[RCON]` | `/config events` → `Killstreak rewards` on, rewards `3:250,5:500,10:1500`, link two players, kill one three times | 3rd kill logs `reached a 3 kill streak`, pays 250, event channel gets the message, 4th kill pays nothing | `src/services/killstreak-service.js`, `src/services/rcon/telemetry.js` |
| [ ] | Automatic bounty `[RCON]` | `/config events` → `Automatic bounty` on, amount 300, interval 60, linked player online | Log `Auto bounty in <guild>: 300 on <tag>`, one bounty row, second run in the window places nothing | `src/services/auto-bounty-service.js` |
| [ ] | Gift drop event `[RCON]` | `/config events` → turn on `Automatic gift drop`, set amount and interval, have a linked player online | Log `[events] Gift drop in <guild>: N player(s) got X each.`, wallet credited once per interval, message in the gift channel | `src/services/event-service.js` |
| [ ] | Night skipped `[RCON]` | Collect enough **Wait Here** votes (3 minimum, 60% of online players) | `env.time 9` sent, `say Vote passed...`, clock jumps to morning | `src/services/night-skip-service.js` |

## 21. Backups

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Settings backup | `/server backup` create | File written, no RCON passwords in it | `src/services/backup-service.js` |
| [ ] | Restore | Restore that backup | Settings restored, audit rows written | same file |
| [ ] | Full server backup | `/backup action:create` | Full server snapshot in `data/backups/` | `src/services/server-backup.js` |
| [ ] | Role backup | `/role-backups` | Role snapshot saved and restorable | `src/services/role-backup-service.js` |
| [ ] | Old copies | Take five backups | Old files pruned or reported | backup service |
| [ ] | Double purchase guard | Press a shop buy button twice quickly | One charge, second reply `That purchase is already processing. Wait for the receipt.` | `src/components/shop-panel.js` |
| [ ] | Delivery log | Buy an item, then read `delivery_log` | Row appears with status `confirmed` or `unconfirmed`, never missing | `src/services/delivery-log.js` |
| [ ] | Staff view | `/dev status` | Deliveries, `Needs a check`, last backup and RCON state on one screen | `src/commands/dev/status.js` |
| [ ] | Delivery outbox | `/dev delivery action:list` | Unresolved rows with ids; `resend` needs a connected server, `dismiss` closes a row | `src/commands/dev/delivery.js` |
| [ ] | Restore dry run | `npm run restore-db -- --dry-run` with the bot stopped | Prints source, target, migration count, `nothing changed` | `scripts/restore-db.js` |
| [ ] | Retention | `RETENTION_DAYS=180`, wait for the first sweep or call `runRetention()` | Log `Retention: deleted <n> row(s) older than 180 day(s)`; pending killfeed rows are kept | `src/services/retention-service.js` |

## 22. Capturing real server output

`scripts/rcon-listen.js` connects to a saved server and prints two streams: the raw WebRCON frame and
the parsed event. Use it before you trust any killfeed, ORP or chat behaviour.

| Done | Step |
| --- | --- |
| [ ] | Start the listener: `npm run rcon:listen` (first enabled server), or add `-- --guild <id>`, `-- --server <serverId>`, or `-- --host <ip> --port <port> --password <pw>`. Use `-- --hide-raw` for parsed events only, `-- --json` for one JSON frame per line, `-- --save capture.log` to record, and `-- --send "serverinfo"` to run one command. |
| [ ] | Start it against a live server. Confirm the `CONNECTED` line, then wait for the first frame. |
| [ ] | Capture the link reply: `npm run rcon:listen -- --send playerlist --hide-raw` prints the raw reply, then a `PLAYERS` block with the name, id and ping the bot reads from it. Compare a failing link with `[link] Link failed for "<name>": playerlist returned ...` in the bot log. |
| [ ] | In game: join, leave, chat, send **Wait Here** in Quick Chat at night, kill a player, kill a scientist, damage a wall, take damage, spawn an item. |
| [ ] | Test linking: join the server, run `/link`, send the phrase it shows in Quick Chat, and check the bot replies that the account is linked. |
| [ ] | For each action, compare the raw frame with the parsed line. Both must name the same players and numbers. |
| [ ] | Any `UNPARSED` line is a gap: note the raw text, then add a pattern in `src/services/rcon/parser.js`. |
| [ ] | Any parsed line with wrong names, weapon or coordinates is a parser bug: fix the pattern, then re-run `npm run smoke`. |
| [ ] | Save a session with `-- --save capture.log`, then re-parse it later with `npm run rcon:listen -- --replay capture.log`. No server is needed for replay. |

## 23. What cannot be tested without a live server

| Item | Why | Proxy check |
| --- | --- | --- |
| Killfeed and death penalty | Needs real kill lines | `npm run smoke` parser checks, replay file from section 22 |
| Kit and item delivery | Needs a connected Rust server | The purchase waits for the console reply and logs `[rcon:delivery]`; the item must also appear in game |
| ORP, ZORP, SRP | Needs real structure damage with an owner | Unit-style checks in `npm run smoke`, plus a live damage test |
| Live stats channels | Needs `serverinfo` polling | Watch the read-only players-queue title change to `🌐<players>｜⏰<queue>` as players join; set `STATS_CHANNELS_INTERVAL_SECONDS` to change the check interval (Discord still allows two renames per ten minutes per channel) |
| In-game announcements | Needs `say` accepted by the server | Check the frame, then the in-game chat |
| Wipe countdown and restart | Restarts the real server | Dry-run the profile and read the countdown messages |
| Chat and quickchat commands | Chat frames differ per build | Section 22 raw capture |
| Account linking | Needs a player online on the server | `npm run smoke` covers exact match, spaces, server id and rejection; the listener shows the `playerlist` JSON |
| Gateway-dependent panels | Needs Discord latency and permissions | Manual click-through on a test guild |
| Custom Zone HUD in-game appearance | Needs a real player in an assigned zone | `npm run smoke` checks the preview PNG and native markup; live console read-back confirmed stored messages (see `docs/ZONE-HUDS.md`) |

## 24. Custom Zone HUD builder

Use temporary zones only. Never overwrite an existing zone such as `Targets`
unless the owner asks for it.

| Done | Step | Expected result | If it fails |
| --- | --- | --- | --- |
| [ ] | Run `/zonehud`, press **New**, enter a name | HUD design opens with header, badge/body buttons, colours, preview PNG and note that it is an approximation | `src/commands/zonehud.js`, `src/panels/zonehud.js` |
| [ ] | Edit **Header**, **Badge** and **Body** (use short text under 100 characters including tags) | Panel notice shows saved fields and character count; native message shows only `<b>`, `<color=#...>` and `<mark=#...>` | `src/components/zonehud.js`, `src/services/zone-hud-service.js` |
| [ ] | Open **Colours** and change each element; try a palette colour, **Custom HEX** and **Accent separators** | Only that element's colour changes in the panel and preview PNG | same files |
| [ ] | Press **Duplicate**, edit the copy, then delete the copy with confirmation | Copy is independent; deleted copy leaves the source unchanged; deleting an assigned HUD is blocked | same files |
| [ ] | Open **Zones & Assign**; confirm the dropdown shows real live zone names from the server (page arrows if more than 25) | Names match `zones.listcustomzones`; no zone is created | `src/panels/zonehud.js`, `src/services/zone-hud-service.js` |
| [ ] | Pick a temporary existing zone and press **Assign HUD** | Server read-back matches; assignment becomes **Active**; server shows `Show Chat Message [True]` and the exact `Enter Message [...]` | `applyZoneHudAssignment` |
| [ ] | Assign a second HUD to a second temporary zone | Both zones keep different messages and both are **Active** | same function |
| [ ] | In game (real player), enter each temporary zone | The matching notification appears; if not, record the real chat output before changing code (this step needs a player) | Rust Console client output |
| [ ] | Edit the first HUD, press **Refresh** in Zones & Assign, then **Reapply HUD** | Zone first shows **Needs reapply**; after Reapply it is **Active** with the new message confirmed on the server | `syncZoneHudAssignments`, `applyZoneHudAssignment` |
| [ ] | Change a zone message by hand in console, then press **Refresh** | Assignment shows **Needs reapply**; pressing Reapply restores the saved HUD | `syncZoneHudAssignments` |
| [ ] | Delete a temporary zone outside KOBA, then press **Refresh** | Assignment shows **Invalid (zone missing)**; KOBA does not recreate the zone | `applyZoneHudAssignment`, `syncZoneHudAssignments` |
| [ ] | Test confirmation: assign a HUD to a zone with a foreign message or a different HUD assigned | Confirmation prompt shows the current message; Cancel changes nothing; Confirm overwrites and marks Active | `src/components/zonehud.js` |
| [ ] | Press **Remove assignment** | KOBA's row disappears; the zone and its current message stay in game | `removeZoneHudAssignment` |
| [ ] | Try `/clearzones name:<protected zone>` and `/clearzones prefix:...` that includes a protected zone | Named protected zone is refused; bulk/prefix deletes skip it and report **Protected HUD-assigned zones kept** | `src/commands/clearzones.js` |
| [ ] | Restart WebRCON or restart the bot, then open `/zonehud` | Templates and assignments remain; connected server re-syncs Active/Stale/Invalid statuses; migration 098 adds `server_id` and stored `generated_message` | `src/db/migrations/098_zone_hud_server_scope.sql` |
| [ ] | In a guild with two Rust servers, open `/zonehud` and use the server picker | Only the selected server's templates, assignments and live zones show; the same zone name can have its own assignment on each server; `/clearzones` protects only the connection's server | `src/panels/zonehud.js`, `src/services/zone-hud-service.js`, `src/commands/clearzones.js` |
| [ ] | Have 27 or more assignments and press Refresh in Zones & Assign | Every assignment is checked by `zones.customzoneinfo`; an external change on assignment 27 shows **Needs reapply**; none are stamped synced without a check | `syncZoneHudAssignments` |
| [ ] | Replace an active HUD while the server refuses `entermessage` after `showchatmessage` changed | Old assignment stays **Active** when the old message and verified chat restore are confirmed; it becomes **Needs reapply** if the zone changed or the chat restore is not confirmed, never **Error** | `applyZoneHudAssignment` |
| [ ] | Run `npm run check` and `npm run smoke` | Structure checks pass; all runtime checks pass (including `scripts/test-zone-hud.js`) | Fix the failing check |

## 25. Admin Scope and config panels

| Done | Feature | Action | Expected result | If it fails |
| --- | --- | --- | --- | --- |
| [ ] | Config picker Cancel `[DISCORD]` | `/config` → Onboarding → pick a channel or role, press **Cancel** | The settings section returns with no `Unknown setting.` error | `src/components/config-editor.js` |
| [ ] | Config picker save `[DISCORD]` | Choose a channel, save a role, then press **Clear** on the role | Channel and role save; role clears and the notice confirms it | `src/components/config-editor.js` |
| [ ] | Admin Scope cleanup default `[DISCORD]` | Open `/admin-scope panel` with a new config | Inventory cleanup shows **Off** by default; the item-only choice is labelled **Strip Banned Item (All Players)** | `src/config/admin-scope-schema.js`, `src/panels/admin-scope.js` |
| [ ] | Admin Scope RCON guard `[DISCORD]` | Non-owner staff run `/rcon` with a restricted item or kit | The batch is blocked; audit log shows one Case ID; no RCON item or kit command is sent | `src/services/admin-scope.js`, `src/commands/rcon.js`, `src/components/rcon.js` |
| [ ] | Admin Scope event guard `[DISCORD]` | Non-owner staff start or join a custom event with restricted content | Event start or delivery is blocked; no event commands are sent; unknown or non-staff actors are log-only | `src/services/custom-event-service.js` |
| [ ] | Blocked scheduled event cooldown | Let a scheduled event with restricted content fail twice within its cooldown | One blocked Case ID is logged and the next tick waits for the normal cooldown | `src/services/event-scheduler.js` |
