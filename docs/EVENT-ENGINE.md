# Event Engine

The Event Engine extends `/events` and `/events-config` with configurable join/leave triggers, scheduled events, RCE-valid spawns and kill-log progression.

## 1. 200ms RCON command queue

`src/services/rcon/client.js` sends every `request()` and `send()` through `CommandScheduler` (`RCON_COMMAND_DELAY_MS = 200`). The scheduler starts at most one send every 200ms and keeps going even if a previous request is still waiting for its response. Per-request timeouts start when the command is actually sent, not while it waits in the queue. A disconnect rejects pending requests and clears queued commands.

All spawns happen one command at a time through this queue, so a Node House wave or a boss spawn cannot drop RCE packets.

## 2. Log parser

`src/services/rcon/parser.js`:

- `parseLine()` / `parseChatFrame()` parse kills, suicides, joins/leaves and chat.
- `parseQuickChatTrigger(message, { joinPhrases, leavePhrases })` matches Quick Chat wheel text (for example `"Let's go!"`, `"No"`) and optional global-chat aliases (`join`, `leave`).
- `weaponMatchesTier(weapon, shortname)` maps RCE kill weapons to Gun Game ladder tiers.

`TelemetryRouter.handleKill()` forwards each kill to `handleEventKill()` before killfeed filters. That drives Gun Game advancement, Most Wanted bounty payout and Boss Madness kill rewards.

`TelemetryRouter.handleChat()` forwards each chat line to `handleEventChat()`. Players join or leave with the configured Quick Chat phrase, by typing `join`/`leave` in global chat when enabled, or from the Discord event post buttons/reactions.

## 3. Event configuration schema

Defaults and the JSON Schema live in `src/config/event-schema.js` (`EVENT_ENGINE_SCHEMA`). Settings are stored in `custom_event_configs.options` as JSON. YAML uses the same keys:

```yaml
node_pyramid:
  enabled: true
  prize: 250
  durationMinutes: 10
  repeatMinutes: 60
  minPlayers: 2
  quickChatJoin: "Let's go!"
  quickChatLeave: "No"
  joinEmoji: "✅"
  leaveEmoji: "❌"
  joinMessage: "{player} joined {event}. {count}/{max} players."
  leaveMessage: "{player} left {event}. {count}/{max} players."
  discordJoinMessage: "**{player}** joined **{event}**."
  discordLeaveMessage: "**{player}** left **{event}**."
  houses:
    - { x: 100.0, y: 20.0, z: -200.0 }
    - { x: 140.0, y: 20.0, z: -200.0 }
  oreRatio: { stone: 50, metal: 30, sulfur: 20 }
  nodeCount: 8
  openRfFrequency: 1234
  closeRfFrequency: 4321
  warningMinutes: 1

gun_game:
  enabled: true
  durationMinutes: 20
  repeatMinutes: 120
  minPlayers: 2
  gunLadder:
    - rock
    - { weapon: bow.hunting, ammo: arrow.wooden, ammoQuantity: 32 }
    - { weapon: pistol.revolver, ammo: ammo.pistol, ammoQuantity: 48 }
    - { weapon: smg.thompson, ammo: ammo.pistol, ammoQuantity: 64 }
    - { weapon: smg.mp5, ammo: ammo.pistol, ammoQuantity: 64 }
    - { weapon: rifle.ak, ammo: ammo.rifle, ammoQuantity: 90 }
    - { weapon: rifle.l96, ammo: ammo.rifle, ammoQuantity: 24 }
    - knife.combat
```

Equivalent JSON:

```json
{
  "node_houses": {
    "enabled": true,
    "durationMinutes": 15,
    "repeatMinutes": 90,
    "houses": [{ "x": 100, "y": 20, "z": -200 }],
    "oreRatio": { "stone": 50, "metal": 30, "sulfur": 20 },
    "nodeCount": 8,
    "openRfFrequency": 1234,
    "closeRfFrequency": 4321,
    "warningMinutes": 1
  },
  "gun_game": {
    "enabled": true,
    "repeatMinutes": 120,
    "minPlayers": 2,
    "gunLadder": [
      "rock",
      { "weapon": "bow.hunting", "ammo": "arrow.wooden", "ammoQuantity": 32 },
      { "weapon": "rifle.ak", "ammo": "ammo.rifle", "ammoQuantity": 90 },
      "knife.combat"
    ]
  }
}
```

Nested aliases `messages`, `triggers`, `schedule` and `emotes` are accepted too.

### Trigger modes

- `repeatMinutes > 0`: recurring event; auto-starts again after that many minutes.
- `minPlayers > 0`: auto-starts only when at least that many players are online; re-arms after `playerCooldownMinutes` (or once the event ends).
- Both: the interval and the player threshold must both be met.
- Both `0`: manual start from `/events` only.

### Allowed spawn shortnames

`testridablehorse`, `bear`, `boar`, `chicken`, `simpleshark`, `stag`, `wolf`, `minicopter.entity`, `scraptransporthelicopter`, `rhib`, `rowboat`, `bradleyapc`, `patrolhelicopter`, `cargoshiptest` (and `cargoshipdynamic2` for the verified cargo ship), `codelockedhackablecrate`, `supply_drop`, `stone-ore`, `metal-ore`, `sulfur-ore`.

## 4. Event types

| Type | What it does |
| --- | --- |
| `node_pyramid` | Spawns a stacked stone/metal/sulfur node pyramid. |
| `node_houses` | Spawns node waves inside saved houses, opens RF doors, warns, closes RF doors and resets cooldown. |
| `gun_game` | Clears inventory, gives the ladder weapon/ammo, advances on kill logs and pays the final-tier winner. |
| `bridge_building` | Teleports players to start; first to reach finish wins. |
| `docked_cargo` | Spawns a cargo ship at the dock point with countdown warnings. |
| `alpha_pack` | Spawns a hackable crate/supply drop guarded by bears and wolves. |
| `shark_infestation` | Spawns a locked crate offshore with sharks around it. |
| `boss_madness` | Spawns multiple Bradley APCs / Patrol Helicopters; killer gets a coin reward. |
| `most_wanted` | Grants a kit to a random online player, broadcasts their grid, pays survivor or killer. |
| `fallout_nuke` | Countdown alerts and crates/supply drops for a timed fallout event. |
| `booth` | Existing colour booth game. |

## 5. Zones

`/events-config` → **Create Rust zone** saves the event area as a real `kill_zones` record (Sphere per Node House or event center) with mode `pvp`, so it appears in `/zone list`. It also sends native Rust `zones.createcustomzone` Sphere commands (gold color, area and chat message on) through the 200ms RCON queue when the server is connected. Failed in-game zone commands are counted in the panel notice.
