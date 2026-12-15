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

Nested aliases `messages`, `triggers`, `schedule` and `emotes` are accepted too. Both camelCase and snake_case keys work, for example `interval_minutes` or `min_server_players`. A nested edit only changes the fields it names.

Use `/event-config event:<event> config:<text>` to import YAML or JSON text live. The text can be one event block like the examples above, a direct map of settings, or several event blocks at once. No restart is needed.

### Trigger modes

The old `repeatMinutes`, `minPlayers` and `maxPlayers` keys still work and stay in sync with these scheduler keys:

| Key | Default | Meaning |
| --- | --- | --- |
| `interval_minutes` (`intervalMinutes`) | `0` | Cooldown between completed runs, in minutes. `0` = off. |
| `min_server_players` (`minServerPlayers`) | `0` | Minimum online players to trigger. `0` = off. |
| `trigger_mode` (`triggerMode`) | `AND` | `AND`: interval elapsed AND enough players. `OR`: interval elapsed OR enough players. |
| `surge_cooldown_minutes` (`surgeCooldownMinutes`) | `15` | Guard for `OR` player-surge starts. |
| `allow_concurrent` (`allowConcurrent`) | `false` | Allows a non-major event beside another non-major event. Major arena events never overlap. |
| `requires_lobby` (`requiresLobby`) | `true` for Gun Game and Bridge Building | Opens Stage 1 `LOBBY_OPEN` before the match. `false` starts at once. |
| `lobby_duration_seconds` (`lobbyDurationSeconds`) | `120` | Lobby sign-up window, 5–3600 seconds. |
| `min_participants` (`minParticipants`) | `2` | Minimum lobby sign-ups to start the match. |
| `max_participants` (`maxParticipants`) | `0` | Maximum sign-ups, `0` = unlimited. A full lobby starts early. |
| `cancel_retry_minutes` (`cancelRetryMinutes`) | `15` | Short retry cooldown after a low-player lobby cancels. |

Both `interval_minutes` and `min_server_players` set to `0` means manual start only.

## 4. 60-second Event Scheduler and condition gate

`src/services/event-scheduler.js` runs `EventScheduler` every 60 seconds from `src/services/jobs.js`.

Each tick:

1. Runs active event maintenance and lobby timers.
2. Reads each enabled event config.
3. Checks the event lock and `allow_concurrent` rule. `isMajorEventActive` covers `lobby_open`, `requires_lobby` events and major event types. A major arena event cannot overlap another event.
4. Queries the live player count through RCON `playerlist` (with the cached online set as fallback).
5. Evaluates `evaluateTriggerGate()`:
   - `AND`: `minutes_since_last_run >= interval_minutes` AND `online_player_count >= min_server_players`.
   - `OR`: interval elapsed OR player count reached. Player-surge starts wait for `surge_cooldown_minutes`.
6. Starts a lobby (`requires_lobby: true`) or starts at once (`requires_lobby: false`).

The scheduler writes `lastAutoRunAt` (last run timestamp) and `lastRunCooldownMinutes` only when the event starts, opens a lobby, activates, or cancels. A skipped tick never changes the timestamp, so an overdue event with too few players starts as soon as enough players log on.

## 5. Two-stage Lobby Manager

`src/services/event-lobby-service.js` owns `LobbyManager`: `IDLE -> LOBBY_OPEN -> ACTIVE -> COOLDOWN`.

- **Stage 1 `LOBBY_OPEN`**: `openLobby()` stores a `custom_events` row with status `lobby_open`. It moves existing sign-ups into the lobby roster, broadcasts join instructions with RCON `global.say`, and posts a Discord card with a **Join Event** button and a live counter, for example `2/16 Joined — Min 4 Required`.
- **Joins**: Quick Chat phrase (`Let's go!` by default) parsed from RCON chat logs, the Discord **Join Event** button, reactions, or `/events`. A join needs a linked account and cannot add the same player twice. All RCON messages go through the 200ms queue.
- **Early start**: if `max_participants > 0` and the roster reaches max, the lobby closes early and the match starts.
- **Timer expiry with enough players**: status changes to `running`, the roster locks, the old lobby card closes, `is_major_event_active` is active, and the normal event start callback runs kits, teleports, arenas and timers.
- **Timer expiry with too few players**: status changes to `cancelled`, the lobby broadcasts `[Event Name] cancelled — not enough players joined (X/Y)` in global chat and Discord, clears participants, releases locks and sets `lastAutoRunAt` with `lastRunCooldownMinutes = cancel_retry_minutes`.
- **Admin stop**: the Events panel Stop button cancels an open lobby instead of ending it.

## 6. Live admin `/event-config` command

`src/commands/event-config.js` (admin access) changes one event live without a restart. Options: `event` (required), `interval_minutes`, `min_server_players`, `trigger_mode` (`AND`/`OR`), `lobby_duration_seconds`, `min_participants`, `max_participants`, `surge_cooldown_minutes`, `cancel_retry_minutes`, `requires_lobby`, `allow_concurrent`, `enabled`. Every change is saved in `custom_event_configs.options`; the next 60-second tick reads it.

## 7. Role gate denial message

`role-gate-service.js` now passes the real role-gate text as the `PermissionError.userMessage` too. A denied player sees the required role mentions and an action: `Ask an admin to give you one of these roles, or update Feature roles in /config.` Staff and admin tiers still bypass the gate. The `/link` Steam and Quick Chat flows also tell staff to run `/link-roles` if the bot cannot add the Linked or platform role.

### Allowed spawn shortnames

`testridablehorse`, `bear`, `boar`, `chicken`, `simpleshark`, `stag`, `wolf`, `minicopter.entity`, `scraptransporthelicopter`, `rhib`, `rowboat`, `bradleyapc`, `patrolhelicopter`, `cargoshiptest` (and `cargoshipdynamic2` for the verified cargo ship), `codelockedhackablecrate`, `supply_drop`, `stone-ore`, `metal-ore`, `sulfur-ore`.

## 8. Event types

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

## 9. Zones

`/events-config` → **Create Rust zone** saves the event area as a real `kill_zones` record (Sphere per Node House or event center) with mode `pvp`, so it appears in `/zone list`. It also sends native Rust `zones.createcustomzone` Sphere commands (gold color, area and chat message on) through the 200ms RCON queue when the server is connected. Failed in-game zone commands are counted in the panel notice.
