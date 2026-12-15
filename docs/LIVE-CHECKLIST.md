# Live checklist

Run these in order with at least one player online. Tick each box and note the raw reply.

## 1. Command shapes

- [ ] `/selftest player:<gamertag>`
  - `server.printpos` gives coordinates.
  - `server.printrot` gives a rotation, and the log shows the raw reply.
  - `global.teleportpos` is accepted (the player moves 0.1 m up).

## 2. Combat Lock, teleports and Dial-A-Ride

- [ ] `/player-panel` → **Teleports & Raid** → **Gather POS (Set Home)**: the reply shows a home point with the +0.75 Y offset.
- [ ] Press **TP Home**: the player moves to that point; press it again and the remaining cooldown shows.
- [ ] Set `maxHomeSlots` above 1 and give a role extra slots in `/config` → **Teleports**; the **Home Slot** button cycles slots and saves each one.
- [ ] `/tp home slot:2` opens slot 2; the **Home Slot** button cycles every allowed slot and each slot saves its own point.
- [ ] Press **Gather POS** on slot 2: the reply shows slot 2, the point and the +0.75 Y offset.
- [ ] Set Warmup to 3 seconds in `/config` → **Teleports**, then press **TP Home**: the game says the player moves in 3 seconds, waits, then moves. Move during the wait and confirm the teleport cancels; press TP Home twice and confirm the second press is blocked.
- [ ] `/player-panel` → **Teleports & Raid**: pick a linked online teammate, then **TP to Teammate**; the player moves to the teammate.
- [ ] Press **Summon Teammate**: the teammate gets an Accept/Decline prompt and the same request shows **Accept** and **Decline** buttons on their `/player-panel` → **Teleports & Raid**.
- [ ] Press **Pending Summons** on `/player-panel` → **Teleports & Raid** after several requests: every pending request shows across the pages; Accept or Decline works for each.
- [ ] Press **Accept** on the summoned teammate's `/player-panel` → **Teleports & Raid**: the teammate moves to the sender.
- [ ] With two linked players in a team online, damage one in PvP and immediately press **TP Home** in Discord and type `!home` in game: both show the same Combat Lock timer.
- [ ] While Combat Locked, buy a shop item on Discord: the purchase is refused before any coins are taken.
- [ ] `/config` → **Dial-A-Ride** and `/claim`: choose a vehicle and press **Summon Vehicle**; the vehicle spawns south of the player with fuel and gear.
- [ ] Press **Vehicle Settings Panel** on `/config` → **Dial-A-Ride**: pick Attack Heli, toggle fuel off and set rockets, then summon it: settings match the panel.
- [ ] Check both stats channels (`#players-queue` and `#global-players-queue`): they are view-only, have no bot posts, and only the channel name updates with player counts.
- [ ] Set `giveRockets:true` on Scrap Heli, then summon it: HV rockets are granted. Horse, Bicycle and Trike never get fuel or rockets even when those switches are true.
- [ ] In game, send `[QC] Let's go!`: game chat lists the Quick Chat keys and waits 15 seconds.
- [ ] Reply `Follow Me` within 15 seconds: an Attack Heli spawns south of the player with Low Grade Fuel and HV rockets.

## 3. Kit sync

- [ ] `/kit-panel` → **Register kit** → the picker lists the game kits that are not in AstroBot yet. Pick one.
  - The kit opens with price free and role everyone. No command and no id is typed.
- [ ] On the kit, press **Set price** → type only the price. Pick a role from the role list.
- [ ] Press **Set bind** → type a chat word such as `!starter`.
  - Type `!starter` in game chat as a linked player: the kit arrives and your claim message shows.
  - Type it again: the cooldown message shows with the wait time.
- [ ] Press **Cooldown & messages** → set minutes and both messages.
- [ ] `/kit-panel` → **Sync from game** → the panel lists every game kit.
- [ ] `/booth create` → the `kit:` dropdown lists those kits.

## 4. Booth with kit and teleport

- [ ] `/booth create name:test color:Green kit:freekit teleport:True`
  - Reply shows `Position from ...` and yaw, plus **Gather POS here** and **Teleport me there**.
- [ ] Stand at the destination and press **Gather POS here**.
  - Reply confirms the point; the kit line stays.
- [ ] Walk into the booth.
  - The kit arrives.
  - The player moves to the destination.
  - The log shows the teleport command and reply.

## 5. Diagnose

- [ ] `/dev booth name:test`
  - Checks pass.
  - Last entry shows the player, the action, the point and the source.

## 6. Clear a destination

- [ ] `/booth destination name:test clear:True`
  - Reply says the teleport is gone and the kit stays.
- [ ] Walk in again: kit only, no teleport.

## 7. RCON confirmation

- [ ] `/rcon commands:server.save` runs at once.
- [ ] `/rcon commands:server.save; quit` waits for **Run batch anyway**.
- [ ] Press **Cancel**: nothing runs.

## 8. Portal

- [ ] Stand at the centre, then `/dome create name:p1 radius:5 colors:cyan portal:True`
- [ ] Stand at the arrival spot, then press **Gather POS here** on the reply.
- [ ] Walk through the dome and confirm the teleport.

## 9. Template apply

- [ ] Apply a template from `/server template`.
  - If the panel channel is removed, the result arrives by DM.

Clean up test booths and domes with `/booth delete` and `/dome delete`.
