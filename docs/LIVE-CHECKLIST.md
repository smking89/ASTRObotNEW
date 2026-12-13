# Live checklist

Run these in order with at least one player online. Tick each box and note the raw reply.

## 1. Command shapes

- [ ] `/selftest player:<gamertag>`
  - `server.printpos` gives coordinates.
  - `server.printrot` gives a rotation, and the log shows the raw reply.
  - `global.teleportpos` is accepted (the player moves 0.1 m up).

## 2. Kit sync

- [ ] `/kit-panel` → **Sync from game** → the panel lists the game kits.
- [ ] `/booth create` → the `kit:` dropdown lists those kits.

## 3. Booth with kit and teleport

- [ ] `/booth create name:test color:Green kit:freekit teleport:True`
  - Reply shows `Position from ...` and yaw.
- [ ] `/booth destination name:test x:500 y:35 z:900`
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

- [ ] `/dome create name:p1 radius:5 colors:cyan dest_x:500 dest_y:35 dest_z:900`
- [ ] Walk through the dome and confirm the teleport.

## 8. Template apply

- [ ] Apply a template from `/config template`.
  - If the panel channel is removed, the result arrives by DM.

Clean up test booths and domes with `/booth delete` and `/dome delete`.
