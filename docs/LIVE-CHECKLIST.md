# Live checklist

Run these in order with at least one player online. Tick each box and note the raw reply.

## 1. Command shapes

- [ ] `/selftest player:<gamertag>`
  - `server.printpos` gives coordinates.
  - `server.printrot` gives a rotation, and the log shows the raw reply.
  - `global.teleportpos` is accepted (the player moves 0.1 m up).

## 2. Kit sync

- [ ] `/kit-panel` → **Register kit** → the picker lists the game kits that are not in AstroBot yet. Pick one.
  - The kit opens with price free and role everyone. No command and no id is typed.
- [ ] On the kit, press **Set price** → type only the price. Pick a role from the role list.
- [ ] Press **Set bind** → type a chat word such as `!starter`.
  - Type `!starter` in game chat as a linked player: the kit arrives and your claim message shows.
  - Type it again: the cooldown message shows with the wait time.
- [ ] Press **Cooldown & messages** → set minutes and both messages.
- [ ] `/kit-panel` → **Sync from game** → the panel lists every game kit.
- [ ] `/booth create` → the `kit:` dropdown lists those kits.

## 3. Booth with kit and teleport

- [ ] `/booth create name:test color:Green kit:freekit teleport:True`
  - Reply shows `Position from ...` and yaw, plus **Gather POS here** and **Teleport me there**.
- [ ] Stand at the destination and press **Gather POS here**.
  - Reply confirms the point; the kit line stays.
- [ ] Walk into the booth.
  - The kit arrives.
  - The player moves to the destination.
  - The log shows the teleport command and reply.

## 4. Diagnose

- [ ] `/dev booth name:test`
  - Checks pass.
  - Last entry shows the player, the action, the point and the source.

## 5. Clear a destination

- [ ] `/booth destination name:test clear:True`
  - Reply says the teleport is gone and the kit stays.
- [ ] Walk in again: kit only, no teleport.

## 6. RCON confirmation

- [ ] `/rcon commands:server.save` runs at once.
- [ ] `/rcon commands:server.save; quit` waits for **Run batch anyway**.
- [ ] Press **Cancel**: nothing runs.

## 7. Portal

- [ ] Stand at the centre, then `/dome create name:p1 radius:5 colors:cyan portal:True`
- [ ] Stand at the arrival spot, then press **Gather POS here** on the reply.
- [ ] Walk through the dome and confirm the teleport.

## 8. Template apply

- [ ] Apply a template from `/config template`.
  - If the panel channel is removed, the result arrives by DM.

Clean up test booths and domes with `/booth delete` and `/dome delete`.
