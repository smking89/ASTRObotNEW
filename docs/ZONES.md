# Custom zones: neon signs, domes and portals

All findings below were checked against the live server
`45.137.246.107:28316` on 12 December 2026 with
`npm run rcon:listen -- --send "<command>"`.

## Confirmed console syntax

```text
zones.createcustomzone "Name" (x,y,z) <yaw> Sphere <radius> <pvp> <npc> <radiation> <buildDamage> <allowBuilding>
zones.editcustomzone "Name" "setting" "value"
zones.deletecustomzone "Name"
zones.customzoneinfo "Name"
zones.listcustomzones
```

- A **sphere radius must be greater than 1**. `1.05` is accepted, `1` and `0.2` are refused with
  `Input a size greater than 1 (on each side)!`.
- `color` takes **`(R,G,B)`** with values 0-255. Names such as `cyan` are refused.
- `showarea` and `showchatmessage` both default to **True**; a sign dot must turn the chat message off.
- The console **refuses a sixth zone near the first five**:
  `Cannot create zone: Too many zones nearby! Max [5]`. A row at 4 m spacing passes; a 5x7 dot
  glyph at 3-4 m spacing fails at the sixth dot.
- The wiki lists `global.teleportpos (x,y,z) "player ID"`; the position comes first.
  The bot now sends that exact form. It was not tested with a live player.

## What is implemented

- `src/services/zones/zone-queue.js`: one queue per guild, 6 commands/second, waits for the console
  reply so a refused zone is reported rather than lost.
- `src/services/zones/colors.js`: hex, named and `(r,g,b)` colours, horizontal and vertical gradients.
- `src/services/zones/font-5x7.js`: A-Z, 0-9 and basic punctuation.
- `src/services/zones/neon-signs.js`: sign geometry, spawning, deleting, `signs.json`, expiry sweep.
- `src/services/zones/portal-domes.js`: 1-3 shell domes, `portals.json`, portal enter message and teleport.
- `/dome create|delete|list`; `/booth create|nudge|delete|list`; `/notifications` for auction DM opt-out.
- `/sign colors:…` builds a neon sign from small zones (create away, then move). `/sign` without
  colours builds a dot sign from real game entities.
- Settings live in guild settings under `signs.*` (this bot has no `config.json`; SQLite is the config store).

## Dot-matrix signs: create away, then move

The console refuses a sixth zone near five others: `Too many zones nearby! Max [5]`. The rule is
about density, not a total count. Live tests on 15 December 2026:

- Ten dots in a line 4 m apart: all created.
- A 6x5 grid at 2.05 m spacing: five created, the sixth refused.
- Twelve dots created 4 m apart, then moved with `position` into a 2.05 m grid: all twelve moved,
  and `zones.customzoneinfo` showed the new positions.

So a dot is created 120 m from the sign and then moved into its letter. `position` is not checked.
`/sign colors:cyan,magenta text:NUKE` uses this: 2-5 colours, one random colour per dot, dots
1.68 m apart so they overlap and blend, and an optional lower line with `text2`.

A dot cannot be smaller than 1.05 m, so a letter is about 8 x 12 m. A short word is a large sign.

## Domes

Three shells at one centre stay under the five-zone limit and were created and deleted on the live
server. Only the outer shell has `showchatmessage 1` and the `[PORTAL:name]` enter message, so one
crossing sends one message. The teleport itself needs a test with a player in game.

## Box booths

`/booth create` builds one `Box` zone over a foundation. Only the name is needed: the bot reads
the live position and yaw from `server.printrot`. The yaw snaps to the nearest 90° step for now;
free angles wait for a live test. It reads the position from `playerlist` (`posi`). If that reply
has no position, it tries the last tracked point, then `server.printpos "<name or id>"` from the
Console wiki. Tiles are 3 m:
`sizeX = width * 3`, `sizeY = height * 3`, `sizeZ = depth * 3`, and the centre Y is
`playerY + sizeY / 2` so the glow floor sits on the foundation. Yaw snaps to 90°
steps unless `snap:false` is given.

```text
zones.createcustomzone "booth_queue1" (500,36.5,900) 90 Box (3,3,3) 0 0 0 0 0
zones.editcustomzone "booth_queue1" showarea 1
zones.editcustomzone "booth_queue1" color (0,255,255)
zones.editcustomzone "booth_queue1" showchatmessage 1
zones.editcustomzone "booth_queue1" entermessage "Welcome to queue1"
zones.editcustomzone "booth_queue1" leavemessage "You left queue1"
```

- The chat lines hold only the words staff typed. There is no marker: a
  position watch (`src/services/booth-watch.js`, every 2.5 s) finds players
  inside a box and runs the entry, leave and return actions. It asks the server
  only about players the tracker saw within 8 m of a box.
- **Snap to 3 m grid** rounds the box centre to the nearest grid line on X and
  Z; height and yaw stay.
- The world grid is not always at zero. Press **Use this booth as grid** on a
  booth you lined up by hand; that saves the X and Z offset in
  `data/booth-grid.json`, and every later snap follows the same foundation
  line.
- `/booth destination name:queue1` needs no coordinates. It shows a panel;
  stand at the destination and press **Gather POS here**. x, y and z are still
  accepted for a target you cannot stand on. `clear:True` removes the target and
  keeps the kit.
- `/booth create` has no x/y/z options. The reply has **Gather POS here** and
  **Teleport me there** buttons.
- Before a new box goes down, the bot deletes a leftover zone with the same
  name. A failed create can leave one behind, and two zones at one spot look
  like a doubled glow box. A saved row whose zone is gone is replaced too.
- Pressing **Gather POS here** on an older booth also rewrites its enter and
  leave messages.
- `/booth nudge` uses `position (x,y,z)` and `rotation <yaw>` edits, then saves the new values.
- `/dev booth` shows the last entry attempt and the last five attempts. Both survive a restart, because they are saved on the booth in `booths.json`.
- **Return box here** puts a second Box zone at your feet that sends players
  back to the booth, so one booth works both ways:

```text
zones.createcustomzone "booth_queue1_back" (700,41.5,800) 0 Box (3,3,3) 0 0 0 0 0
zones.editcustomzone "booth_queue1_back" color (0,255,255)
zones.editcustomzone "booth_queue1_back" entermessage "Back to queue1"
```

  The box is refused when it sits on the arrival point, or players would bounce
  straight back. After a return teleport the booth ignores that player for 12
  seconds, so the booth does not send them out again.
- **Messages** changes the enter text, the leave text, the glow colour and the
  size in 3 m tiles (`1x1x1`). Colour and size are sent with
  `color (r,g,b)` and `size (x,y,z)`; a taller box also sends a new `position`
  so its floor stays under the players' feet. Both edits are confirmed on the
  live console.
- `/booth delete` removes both zones and the `booths.json` row.
- Entry and exit messages track occupants in memory. `teleport` moves the player,
  `kit` delivers a **registered kit** from `misc.kits` (console gift + inventory row, free),
  `queue` only tracks the booth.
- The console sends the zone message as `SERVER`, with no player name. The bot
  asks for `playerlist`, finds the players whose live position is inside the box,
  and compares that list with the occupants it knows. An entry marker from a
  player outside the box does nothing. A kit pays once per player per 10 minutes.
- A marker printed as console output is also captured: the bot logs
  `Zone line captured: ...`, then runs the same position check.
- One booth is one zone, so the console's five-zone local limit is not an issue.

## Shared helpers

`src/services/zones/zone-store.js` owns the file read, the atomic write and the
command runner for signs, domes and booths. Each service keeps its own file name,
key and log label; its public functions did not change.

## Rate limit

All zone commands go through one queue at 6 per second (the requested 5-8 range). A refused command
does not stop the queue; the caller sees which command failed and why.
