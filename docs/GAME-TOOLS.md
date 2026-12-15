# In-game tools

Features that talk to the Rust Console server through WebRCON. Every tool reads
the staff member's live position, so nobody types x, y, z, shortnames or ids.

## Combat Lock, teleports and Dial-A-Ride

- **Combat Lock** starts from PvP damage or a PvP kill. Both linked players get the same lock
  timer. Optional Raid Block also locks the attacker and structure owner on raid damage.
  Set the duration, triggers and independent switches in `/config` → **Combat & Safety**.
- **Teleports**: `/player-panel` → **Teleports & Raid** and `/tp home slot:<n>` save Gather POS from `server.printpos`,
  add +0.75 Y and store it in the selected home slot. Role entries in
  `teleports.homeSlotsByRole` add together on top of `teleports.maxHomeSlots`, up to 20 slots.
  Every teleport waits `teleports.warmupSeconds` after the game warning. The player must stay
  still (moving more than 1.5 m cancels the teleport), a second teleport is blocked while the
  warmup runs, and Combat Lock, cooldown and server connection are rechecked before moving. TP
  Home, Team TP and Team Summon share cooldowns, access mode and Combat Lock with in-game
  triggers. Configure in `/config` → **Teleports**.
- **Team Summon** sends an Accept/Decline prompt to the teammate. The request also appears on
  `/player-panel` → **Teleports & Raid** with **Accept** and **Decline** buttons until it expires after
  `teleports.summonPromptSeconds`; only the summoned teammate can answer. **Pending Summons**
  opens a paged panel that shows every pending request, four per page, with Accept and Decline
  buttons for each.
- **Dial-A-Ride**: in Discord, `/player-panel` → **Daily, Kits & Rides** (or `/claim`) has the eligible kit picker and enabled vehicle picker.
  In game, `[QC] Let's go!` opens a session for `dialARide.sessionSeconds`. Reply with the
  matching Quick Chat (`Yes` = Horse, `Goodbye` = RHIB, `No` = Minicopter, `OK` = Scrap Heli,
  `Hello` = Modular Car, `Thank You` = Bicycle, `No Problem` = Trike, `I'm Sorry` = Motorcycle,
  `Follow Me` = Attack Heli). The vehicle spawns south of the live position and gives fuel and
  gear. Configure roles, fuel, distance and cooldowns in `/config` → **Dial-A-Ride**.
- **Dial-A-Ride vehicle settings**: on `/config` → **Dial-A-Ride**, press **Vehicle Settings
  Panel** to pick a vehicle and change enabled, fuel on/off, fuel amount, rockets on/off, rocket
  amount, rocket item, cooldown, or reset defaults. Controls for fuel and rockets are disabled
  when the vehicle cannot use them. `dialARide.vehicles` JSON remains as an advanced option.
  Fuel is granted only to vehicles that use Low Grade Fuel; setting fuel on Horse, Bicycle or
  Trike does nothing. Rockets are granted only to rocket-capable helis (Attack Heli, Scrap
  Transport Helicopter) when rockets are on. Attack Heli gives 100 fuel and 8 HV rockets by
  default; Scrap Heli has rockets ready but off by default.
- Blocked Discord actions return the exact remaining timer. In-game blocks and cooldown notices
  use `global.say`. Cooldowns are shared in `player_cooldowns` and Combat Lock in `combat_state`.

## Timed in-game ad

`/set` → **Messages**:

| Setting | What it does |
| --- | --- |
| In-game ad | Turns the ad on or off. |
| Ad interval in minutes | 1 to 1440. Default 30. |
| Ad message | Text sent to the game. Default `Powered by AstroBot`. |
| Add the server plan | Appends `· Pro plan` (Basic, Pro or Max). |

- Tokens: `{plan}` and `{server}`.
- Quotes are changed to `'`, so the `say` command stays valid.
- The first ad comes 1 minute after boot. After that the ad uses the interval.
  A restart does not send an ad at once, and a restart loop cannot stop the ads.
- Command sent: `say "<text>"`.

## Spawn one entity

`/spawn` opens a picker panel. Pick a category, an entity and a count, then
press **Spawn now**.

`/spawn entity:<pick> [amount:1-10]` also works and skips the panel.

- The picker lists NPCs, crates, vehicles, interactables and world objects
  (palm trees, ore nodes, Cargo Ship).
- The bot reads the live position and sends
  `entity.spawn <shortname> x,y,z`.
- Quotes are not allowed by the console; the bot never adds them.
- Staff only. The member must be linked and in game.

## Repeating spawns

`/spawn entity:<pick> name:<point> every:<minutes> [amount:1-10]`

- Pick an entity in the panel and press **Repeat every…** to add one without
  typing a command.
- Spawns once now, then again every `every` minutes.
- A point with no connected game server keeps its place and runs when the server
  returns.
- `/spawn list:True` shows the saved points.
- `/spawn name:<point> remove:True` stops one.
- Rows live in `data/spawn-points.json`. The loop checks every 30 seconds.
- `name` needs `every`, and `every` needs `name`.

## Admin and note feeds

- The **Admin feed** channel logs every admin or moderator spawn from `/spawn`, the spawn panel and repeating spawns. Each post shows the staff member, entity, count, position, server, source and repeating point name/interval when set. It also logs admin spawn lines from the console, such as `ADMIN spawned ...` or `server spawned bear[...]`. Set it in `/config` or `/set`, or leave it empty to use a channel named `admin-feed`.
- Console event spawns such as `Cargo Ship spawned`, `Patrol Helicopter spawned`, `Bradley APC spawned`, `Supply Drop spawned` and `Meteor spawned` are PvE world events, not admin spawns. They trigger **World event alerts** in UCORD automations when that rule has a channel, and they post to the **PvE event** telemetry channel (`channels.telemetry`) when one is set.
- The **Note feed** channel logs text that players write on notes in game. Set it in `/config` or `/set`, or leave it empty to use a channel named `note-feed`. The console line can look like `[NOTE] Name: text`, `Name wrote a note: text` or `Note by Name: text`; the bot keeps the player name and the note text. The post uses the format `**Name** wrote in a note:` followed by the note text. Discord markdown in the player name and note text is escaped, and mentions never ping.
- **Optional global note chat**: `/config` → **Note Feed & Global Chat** → **Global note chat (global.say)** is off by default. When on, each note also goes to the server broadcast HUD as `global.say <#FFD700>[CHAT] {player}:<#FFFFFF> {message}`. The same player waits `Same-player cooldown (seconds)` between notes (default 15). The **Profanity filter** blocks notes with blocked words from `global.say`; the Discord note feed still posts the raw note for staff. Set **Blocked words (JSON list)** to your own list, or leave it empty to use the built-in list. The **Global chat format** setting accepts `{player}` and `{message}`. Quotes, angle brackets and newlines from players are removed before the command is sent.

## Kit trigger and cooldowns

The **Kit Manager** panel (`/kit-panel`) sets a kit up without a command string:

1. Press **Register kit** and pick a kit that exists on the server.
2. Pick a trigger from the menu: **No trigger**, or a quick chat such as
   **I need Wood**. Rust Console has no chat commands, so a typed `!word` is
   not offered and is refused if typed into **Trigger phrase**.
3. Press **Cooldown & messages**. Set the player cooldown, the shared server
   cooldown, and the claim and cooldown text.
4. Pick one Discord role if only some members may claim it.

- A bind matches on case and spacing only. `I need Wood - I Need` also matches
  the line `I need Wood`, because Rust may send the menu label after ` - `.
- The server cooldown is one timer for the whole server: after one claim,
  everyone waits. It lives in memory, so a bot restart clears it.
- Messages use `{kit}`, `{user}`, `{time}` and `{price}`.
- An in-game auth group is not offered. This console has no auth-group command,
  so use a Discord role instead.
- Kit names come from the game. To change one, run this in `/rcon`:
  `kit edit "vipkit" changename "VIP Kit"`. Tested live. The in-game Kit
  Manager can show an old or masked tile until it is reopened, so check
  `kit list` on the console after a rename.

## QR codes in game chat

`/qr url:<link> [promo:<words>] [version:1|2] [send:true] [tags:true]`

- The link becomes a QR code with a one-module light quiet zone. Two module
  rows are one text row: light modules are visible blocks (`█` both light,
  `▀` top light, `▄` bottom light) and two dark modules are standard spaces.
  WebRCON keeps spaces, so every cell has the same width and the payload is
  about 700 characters instead of about 1,983.
- Error correction is L. Version 1 is 21×21 and gives 12 text rows of 23
  columns; version 2 is 25×25 and gives 14 text rows of 27 columns. A longer
  link grows to the smallest version that fits.
- The rows go out as one `global.say <message>` command with no outer
  quotes, inside `<line-height=55%><mspace=0.52em>` … `</mspace></line-height>`.
  Rows are joined with real newline bytes (0x0A), not the two characters `\`
  and `n`.
- `promo` holds up to 4 lines split by `|`, to the right of the middle rows.
  A line longer than 32 characters wraps at spaces into more lines instead of
  being cut. The command refuses text that needs more than 4 lines or a word
  longer than 32 characters. The first two lines are gold and bold, the third
  is `<size=80%>`, and the fourth is `<size=80%>` and bold. Each promo row
  closes and reopens `<mspace>`.
- `tags:false` drops the wrapper tags and uses spaces for dark modules.
- A custom zone message is **not** used: the console cuts `entermessage` at 100
  characters, and a QR code needs more than that. Tested live on 15 December
  2026. `zones.customzoneinfo` does keep block characters in a stored message.
- Live test on Astro 3X (15 December 2026): a version 1 code with 4 promo lines
  ran and came back as one `SERVER` chat message. In the WebRCON chat frame,
  block, box-drawing and braille characters came back as spaces, the quotes
  around `global.say "…"` came back inside the message, and a real newline
  stayed a newline while the two characters `\` + `n` stayed text. The sender
  now drops the outer quotes, uses real newline characters, and uses spaces for
  dark modules to cut the payload size. No player was online to check the
  in-game look.

## Repeating QR broadcasts

`/qrbroadcast create name:<preset name> url:<link> [qr_position:left|right|top|bottom] [top_text:<words>] [side_text:<words>] [bottom_text:<words>] [color:<name or #RRGGBB>] [size:40-150] [bold:true|false] [interval_minutes:1-1440] [hud_mode:top-right|zone] [zone:<Custom Zone>]`

`/qrbroadcast panel` opens the QR Broadcast panel. It lists each preset by name and has buttons to create, test, pause or resume, and delete. Users never type a row id.

- `qr_position` puts the QR on the left or right of `side_text`, or above or
  below it. `top_text` and `bottom_text` sit above and below the whole block.
  Each text field takes up to 4 lines split by `|`.
- The QR grid stays pure: text never changes the QR rows. Side text starts on
  the second QR row, so it sits at the top beside the QR and never in the
  middle.
- Every line is padded with spaces to the same visible character width. The
  Rust SERVER BROADCAST HUD centers lines by character count, so equal widths
  keep the QR and text columns in place.
- `color` takes a colour name such as Cyan, Red or White, or a `#RRGGBB` code.
  The bot wraps text lines in `<color=#HEX>...</color>` and `bold` adds `<b>`.
  `size` is clamped to 40-150%. One `<size=XX%>` tag opens at the start of the
  whole block and closes at the end, so the QR and all text share one size.
- The Discord panel and create reply show a compact preview with `[QR]` beside
  the words. The full QR grid is sent to the game, not shown in the Discord
  code block, so narrow mobile screens do not wrap words over the QR.
- `hud_mode:top-right` sends the QR through `global.say`. `hud_mode:zone`
  edits an existing Custom Zone `entermessage` with the plain `top_text`,
  `side_text` and `bottom_text` lines and the URL last. It shows no QR, because
  the console cuts zone entry messages at 100 characters and every QR layout is
  longer. The bot refuses banner text over 100 characters. Before saving, it
  checks that the zone exists on the connected server. It refuses game
  monument zones, arena zones, and zones used by AstroBot (signs, booths,
  domes, protect boxes, and ORP zones). Use a dedicated Custom Zone, because
  this changes the zone's own entry message. The banner URL is cleaned:
  whitespace, newlines, `<` and `>` are removed, and quotes become `'`.
- Presets are saved in the `qr_broadcasts` table with a unique name, URL, position, text,
  colour, size, interval and enabled state. Names ignore case when they are matched. The scheduler sends each enabled
  preset every `interval_minutes` when the Rust server is connected: top-right
  presets through `global.say`, zone presets through `zones.editcustomzone`.
- `/qrbroadcast test name:<name>` sends one preset now. `/qrbroadcast toggle name:<name>`
  pauses or resumes its timer. `/qrbroadcast delete name:<name>` removes it.
  All three options show saved preset names in autocomplete.
- Live test on Astro 3X (15 December 2026): the top-right QR send ran and
  returned an empty console reply. Zone Banner mode saved
  `FREE VIP+\nSCAN NOW\nhttps://discord.gg/astrobot` in a temporary zone, and
  `zones.customzoneinfo` showed the same text. The temporary zone was deleted.
  No player was online to see the game popup.

## Protect box

`/protect name:<name> [width:3-200] [depth:3-200] [height:3-200]`

- One Box zone over a hand-built base or monument. The box sits on the floor the
  staff member stands on.
- Building is off and building damage is off inside. The build cannot be
  extended or broken.
- No chat message; this is protection, not an entry zone.
- `/protect list:True` shows the boxes.
- `/protect name:<name> remove:True` removes the zone and the row.
- Rows live in `data/protects.json`.
- One zone keeps the console's five-zone local limit out of the way.

## Booth and dome messages

- A booth panel has **Messages**: enter text, leave text, glow colour and size.
- Colour is a word: `red`, `green`, `lime`, `blue`, `cyan`, `yellow`, `gold`,
  `orange`, `purple`, `pink`, `magenta`, `white`, `black`, `teal`. A hex code
  still works, but nobody has to type one. The same list serves `/dome`,
  `/team config` and every other colour field.
- The size is exact metres: width × depth × height, for example `2.7x3x2.7`.
  The inside of a built room is smaller than its foundation, because the walls
  take space, so a 2.7 m glow fits where a 3 m one cuts through the wall.
  `/booth create` takes the same `size:` option; `width`, `depth` and `height`
  are whole 3 m tiles and are ignored when `size` is given.
- A dome panel has **Messages**: enter text and leave text.
- Type `{name}` for the booth or dome name.
- Booth messages carry no hidden marker. The bot watches live positions, so
  players read only the words staff typed. A dome still uses `[PORTAL:name]`.
- Blank text uses the default line.
- A booth has two captured points. **Gather POS here** is where players arrive.
  **Return box here** is a box at your feet that sends players back to the booth.
  No coordinates are typed.

## Killfeed placeholders

Run `/placeholders` to see every killfeed and game-feed token with its formatting rules. The reply is private and has five parts:

- General Placeholders: names, kills, deaths, streaks, K/D, wallets, XP, levels, ranks, rival points, clan and team tags, badges, `{Currency}`, `{Stolen}` and `{Distance}`.
- PvP Stat Placeholders: PvP kills, PvP deaths and PvP K/D for the killer and the victim.
- PvE Stat Placeholders: PvE kills, PvE deaths and PvE K/D for the killer and the victim.
- Legacy and Game Feed Tokens: `{killer}`, `{victim}`, `{weapon}`, `{distance}`, `{grid}`, `{server}` and the other old tokens.
- Formatting notes: K/D rounds to 2 decimals. `{Distance}` shows `Mystery Box` when no position is tracked. A template with a PvE token replaces the stock message for PvE events. Unknown tokens stay visible.

Example: `{KillerPlayerName} killed {VictimPlayerName} from {Distance}`.

Use these tokens in `/builder`, `/config` → Killfeed, in the local killfeed layout and in the global killfeed layout.

## Killfeed template builder

`/builder` opens one private, live-updating message with five ActionRows:

- Row 1 picks the target (`In-Game` via `global.say`, or `Discord`) and loads one of seven starter presets for that mode.
- Row 2 adds the 12 core tokens and 11 connectors. Row 3 adds stats, economy, rank and legacy tokens. Both stay under Discord's 25-option limit.
- Row 4 is the color brush in In-Game mode (eight presets plus `Custom Hex...`) or the seven Discord emoji tokens in Discord mode.
- Row 5 has Undo, the color target toggle (`Last Token` / `Message Text`), New Line, Custom Word and Save.
- In-Game mode strips Unicode emojis and Discord Markdown, wraps colored tokens in `<#HEX>text<#BASE>` and restores the base color after each token. Discord mode keeps emoji and Markdown and emits no `<#HEX>` tags.
- Every select menu resets to its placeholder after a pick. The panel shows the exact compiled string, a mock preview (`AstroKing [CLAN] killed Bob from 142m (AK-47)`) and a colored preview image.
- Save writes `killfeed.gameChatLayout` (In-Game) or `killfeed.layout` (Discord), and the confirmation includes the full compiled template in a copyable code block.

## NPC names in the killfeed

Console prefabs map to clean names: Tunnel Dweller, Underwater Dweller, Heavy
Scientist, Scientist, Oil Rig Scientist, Cargo Scientist, Scarecrow, Bradley APC,
Patrol Helicopter, Polar Bear, Bear, Wolf, Boar, Stag, Chicken, Shark.

The console spawn list names every animal as `bear`, `boar`, `chicken`,
`simpleshark`, `stag` and `wolf`. All six are in the map, and the test checks
that each one is read as an NPC and gets a clean label.

- A bare numeric entity id shows as **NPC**, never as the number.
- Some NPCs die with only an id in the line, for example
  `3552184 was killed by Zero0None0`. The console sends no prefab there, and no
  console command turns an id back into a name (`entity.deleteentity` takes a
  name, `global.ent who` needs you looking at the object). The bot shows **NPC**.
  The in-game `SERVER` chat line is the game's own message and cannot be edited
  by the bot.
- Every NPC kill that no prefab matches writes the exact line:

```bash
journalctl --user -u astrobot | grep "Unknown NPC"
```

Send that line back and the prefab is added to the map.

## Zone limit (measured on the live server)

- 7 zones in a row at 6 m: accepted.
- 7 zones in a row at 12 m: accepted.
- A 5×7 dot grid at 6 m: refused at the 8th dot,
  `Too many zones nearby! Max [5]`.
- A 6-zone cluster: refused.

A **zone** dot sign therefore needs about 15 m between dots. A single letter is
about 30 by 42 m, and a word is over 100 m wide. That is why the zone route is a
mountain sign, not a wall sign.

## Entity signs

`/sign text:<text> [pixel:stone] [spacing:3]` builds text from real game
entities instead of zones. Entity spawns do not use the five-zone limit, so a
word fits.

Two example signs:

| Command | Result |
| --- | --- |
| `/sign text:Astro name:astro` | 5 letters, 78 dots, 84 m wide at spacing 3 |
| `/sign text:KOBA name:koba flip:true` | 4 letters, 68 dots, 66 m wide, read from the far side |

- Dot types: stone node, metal node, sulphur node, wood storage box, barrel.
- Text: A-Z, 0-9 and basic punctuation, up to 12 characters.
- Grid: the 5x7 font. Spacing is 1 to 5 m between dots (default 3),
  decimals allowed, for entity signs and edits. A wider spacing makes the sign
  wider but does not use fewer dots. Neon signs keep their fixed 1.68 m dot
  spacing so the dots overlap and blend.
- Player signs are capped: 8 letters per line, 1-3 m spacing, at most 80 dots
  and 2 saved signs per player. Players cannot make neon signs, protect a sign
  with a Box zone, or delete another player's sign. Permission, ownership and
  input errors show before the server connection check.
- The sign is placed 2 m in front of the staff member, at their live position
  and facing angle. No coordinates are typed.
- Limit: 140 entities per sign. Shorter text is safer for player frames.
- Direction: the text starts on your left when you face the sign. If a sign
  reads the wrong way, add `flip:true` to turn the text around, or `rotate:`
  (0, 90, 180, 270) to turn the whole sign. You do not type coordinates.
- Every sign is saved by name (default: the text), with its dots. Use `name:` to
  choose one.
- `/sign edit:true name:astro text:KOBA` changes the text of a saved sign. It
  stays at the same place and keeps its name and Box zone. The new dots go up
  before the old ones go down. If the console refuses a dot, the new dots go
  down again and the old sign stays.
- `/sign rebuild:true name:…` puts a saved sign back after a restart, because a
  restart clears spawned entities.
- A sign is protected by default. One Box zone covers the dots plus 4 m on
  every side, so players cannot build inside it and the dots cannot take damage.
  The box name starts with `sign-`. Turn it off with `protect:false`.
- `/sign remove` removes the Box zone too. If the zone stays, the reply gives the
  `/protect` command that removes it.
- After a game-server start the Box zone comes back with the dots.
- `/sign panel:true` or bare `/sign` (staff only) opens the Signs panel. It lists
  saved entity and neon signs by name and has buttons to build a new sign, rebuild,
  remove (with a confirm click), and switch player signs on or off. Players do
  not see the panel.
- `/sign preview:true text:Astro` shows the dots as text and the dot count.
  Nothing is spawned. `text:KOBA` is a second example.
- `/sign autobuild:false` stops the automatic rebuild on this server.
  `/sign autobuild:true` turns it back on. The manual rebuild always works.
- If some dots fail, the reply says the sign has gaps and gives the rebuild
  command that fills them.
- The bot also rebuilds signs by itself. It reads the server uptime every 2 min.
  A smaller uptime means the game server started again, so saved entity and neon
  signs go back up. If the seed or world size changed, the map was wiped: the
  bot clears old coordinates instead of rebuilding signs on the wrong ground. A
  bot restart alone does not rebuild anything.
- `/sign list:true` shows the saved signs (`astro`, `koba`), their text and
  their dot count. Staff see every sign, including neon signs. Players see only
  their own signs, so they can find the name to remove.
- Player signs stay small: each line holds up to 8 letters. Players cannot
  edit, rebuild, clear, turn on auto rebuild, protect with a Box zone, or
  delete another player's sign. Every sign row saves its owner, so a player
  can remove only their own sign; staff can remove any sign.
- The killfeed layout fills `{weapon}` and drops the weapon clause when the
  console kill line names no weapon.
- `/sign remove:true name:…` removes the sign without a restart. The bot runs
  `entid kill <id>` for each saved dot, then drops the saved row. Dots that the
  console refuses stay saved, so a second run can finish the job.
- `entity.find_entity <shortname>` lists entities with their id and position.
  Use it to check that a sign is gone.

Removal command tests on the live server:

| Command | Result |
| --- | --- |
| `entid kill 2494616` | Removed the entity. Empty reply. |
| `entity.kill <id>` | No reply, entity stayed. |
| `entity.deleteentity 2483027` | `No 2483027 entities found` (takes a name, not an id). |
| `global.ent kill <id>` | No reply. Not the id form. |
| `entity.destroy <id>` | No reply. |

Do not use `entity.deleteentity <shortname>` for a sign: it deletes **every**
entity of that type on the map, such as all stone nodes.

## Arena lobby

- `/createarena create name:targets minutes:5` makes a walk-in lobby where you
  stand. The custom zone uses the clean arena name as its title, so the title
  shows in the native banner header. The dome is white while open and hot pink
  while a match is live.
- The zone uses the native Custom Zone popup (`showchatmessage 1` and
  `entermessage`). There is no toast command on Console Edition.
- Match length is 5 minutes by default. `/createarena timer name:targets
  minutes:10` changes it. A live match counts down in the popup and the lobby
  opens again when the timer ends, even when nobody is online.
- The popup supports `{title}`, `{state}`, `{count}`, `{max}`, `{mode}`,
  `{timer}`, `{start}`, `{toggle}` and `{leave}`.
  `/createarena popup` sets it, max 100 characters. Type `\n` for a new line;
  the bot sends it as a native line break. `<color=#hex>` tags are kept.
- Players start with quick chat **Move out**, switch public/private with
  **Be careful**, and leave with **Retreat**. These actions update the zone
  banner and dome colour live. **Move out** turns the dome hot pink and shows
  the live state, **Be careful** rewrites the mode line, and **Retreat** resets
  the dome to white and shows the open menu again.

## Wipe reset, refresh schedule and countdown timers

- Every real `/wipe` run clears saved map coordinates for that server: entity
  and neon signs, protect boxes, arenas, booths and booth grid, portal domes,
  ORP zones, spawn points, staff kill zones, player homes and open kill-race
  events. Players and staff place them again on the new map. Test profiles do
  not change saved data.
- A server restart that changes the seed or world size is also treated as a
  wipe by the sign watcher, so stale coordinates are cleared and signs are not
  rebuilt at the old positions.
- `/wipe` → More tools → **Refresh schedule** configures an optional server
  refresh (restart without a wipe): on/off, local time `HH:MM`, frequency
  (`daily`, `weekly` with a weekday, or an hour interval such as `12` / `every 6 hours`), refresh warning minutes (blank turns warnings off), and the next refresh time. **Refresh now** runs it once.
- **Wipe countdown timer** and **Refresh countdown timer** post one editable live
  countdown message with Discord relative timestamps for the next wipe or
  refresh. Warning stages still work separately, and in-game warnings strip
  Unicode emojis before `global.say`.
- `ExecuteRefresh` restarts the server through the configured restart command,
  reschedules the next refresh and can announce when RCON reconnects. It does
  not reset map coordinates.

## Colors

- Every colour option uses one shared resolver: `/sign colors:`, `/dome create
  colors:`, `/booth create color:`, `/team config color:`,
  settings with colour fields, templates and custom zones.
- Type a name or a hex code. Spaces, hyphens and underscores do not matter:
  `Red Orange`, `red-orange`, `redorange`, `LIME GREEN` and `lime_green` all
  work. Any `#RRGGBB`, `RRGGBB` or `#RGB` code works too.
- Names cover all standard CSS colours plus multi-word, neon and gaming names
  such as `red orange`, `burnt orange`, `neon green`, `mint green`, `blurple`,
  `sky blue`, `hot pink`, `rose gold` and `off white`.
- The resolver gives two shapes: `hex` (`#FF4500`) for rich-text tags and
  `rgb` (`(255,69,0)`) for `zones.editcustomzone color`. An unknown name gives
  an error with examples.
- `/colors` lists every name; `/colors search:neon` filters the list.

Pyramids and houses are still built by players in game. `/spawn` can add nodes,
boxes and props to decorate or fill a build, and `/protect` keeps the build
safe.
