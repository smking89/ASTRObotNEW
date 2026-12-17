# KOBA Game Intelligence (Rust Console Edition)

Shared PvP/PvE killfeed intelligence and Quick Chat reward automation for the
KOBA ecosystem inside AstroBot.

## Phase 1. Codebase audit

Existing infrastructure reused, not duplicated:

| Area | Existing component | Use |
| --- | --- | --- |
| WebRCON connection | `src/services/rcon/client.js`, `manager.js` | Console frames and line splitting |
| Console parser | `src/services/rcon/parser.js` | Captured RCE kill, environment, suicide, chat, join/leave, damage, PVE and admin lines |
| Event router | `src/services/rcon/telemetry.js` | Existing stats, rewards, killfeed, chat features |
| Killfeed | `src/services/rcon/killfeed.js`, `global-killfeed-service.js` | Discord local/global feeds and placeholders |
| Player identity | `src/db/repositories/links.js` via `resolveIdentity()` | Gamertag to Discord user and team |
| Item catalogue | `src/data/rust-items.json`, `src/services/rust-items.js` | 1,331 RCE item records with ID, shortname, name, image |
| Console item directory | `src/data/rce-items.json`, `scripts/build-rce-items.mjs` | Normalized 1,329-item directory with display name, CDN image URL, item ID, shortname and live Console test status |
| Entity names | `src/services/rcon/killfeed.js` (`NPC_LABELS`) and `src/config/entities.js` | Existing Console NPC labels and spawn shortnames |
| Quick Chat | `src/utils/chat-text.js`, kit binds, link challenge, event triggers | Token translation and phrase matching |
| Telemetry copy | `src/services/ucord-service.js` | Verified event copy kept unchanged |

New shared layer:

- `src/services/game-intelligence/classifier.js`: normalized event schema and classification.
- `src/services/game-intelligence/catalog.js`: shared entity catalogue and weapon re-exports.
- `src/services/game-intelligence/rce-weapons.js` and `src/data/rce-weapons.json`: RCE weapon catalogue lookup (item IDs including negative IDs, shortnames, display names and aliases) with structured unresolved records.
- `scripts/build-rce-weapons.mjs`: rebuilds `rce-weapons.json` from the CorrosionHour item list; rerun after a verified catalogue update.
- `src/services/game-intelligence/patterns.js`: supplied `[Kill]` / `[Downed]` / `[Death]` / `[Team]` / `[Connection]` / `[Auth]` / `[Chat]` patterns.
- `src/services/game-intelligence/index.js`: ingestion, store, dedupe, event bus.
- `src/services/game-intelligence/providers.js`: RCON, GPORTAL and Nitrado console adapters.
- `src/config/quick-chat-triggers.js`: supplied trigger keys, phrases and kits.
- `src/services/quick-chat-rewards.js`: combo state, safety checks and delivery.
- `src/db/migrations/096_koba_game_intelligence.sql`: event, entity observation and Quick Chat audit tables.
- `scripts/test-game-intelligence.js`: offline fixtures and Quick Chat tests.

## Phase 2. RCE research

### Verified capabilities (this project)

- Rust Console WebRCON sends chat in two frames: a Generic `[CHAT LOCAL] Name : text` line and a Chat JSON frame a few milliseconds later. Chat dedupe in `TelemetryRouter` handles the duplicate.
- Rust Console sends Quick Chat locale tokens in chat, for example `d11_quick_chat_i_need_phrase_format wood`. The supplied kit string file confirms the token and phrase table.
- Public chat has a 3-second limit. `global.say` returns `Please wait: 3 seconds before sending another message` and drops the message. `sendGameSay` retries after the wait.
- `playerlist` returns a JSON array or text table with names, IDs and positions; `serverinfo` returns player/queue counts.
- `entity.spawn` accepts Console shortnames and returns a spawned entity ID.
- Console kill lines captured by the existing parser use formats such as `<victim> was killed by <killer>`, `committed suicide`, and environment causes (`fall`, `drowned`). Chat frames and kit commands were confirmed on the live server.

### Supplied pattern shapes (NOT yet verified on live RCE)

The file `Killfeed_261216_014756.txt` defines these expected shapes:

```text
[Kill] {killer} [{k_id}] killed {victim} [{v_id}] with {weapon} from {dist}m
[Downed] {victim} [{v_id}] was downed by {killer} [{k_id}]
[Death] {victim} [{v_id}] died ({cause})
[Team] {player} [{p_id}] {action}
[Connection] {player} [{p_id}] joined from IP {ip}
[Auth] {player} [{p_id}] authorized on {entity}
[Chat] {player} [{p_id}]: {message}
```

These are parsed for forward compatibility. Every event from them is marked
`confidence: "pattern-unverified"`. They do not replace the existing line parser.
To verify them: capture live GPORTAL/Nitrado WebRCON output during a player kill,
a scientist kill, a downed player, a team change and a death, then compare with
`node scripts/rcon-listen.js --save capture.log` and the parser tests.

### Potentially available, not tested here

- GPORTAL and Nitrado console feeds through their provider panels. Adapters accept console lines and keep `provider`, but no provider credentials were tested.
- Numeric entity IDs from kill lines. `koba_entity_observations` keeps unresolved IDs for later mapping.
- Kill distance from an event line. Existing live kill lines did not supply distance; current feeds derive it from tracked positions. The supplied `from {dist}m` field stays null until confirmed.

### Unsupported or unavailable

- Rust PC combat log format is not used for RCE events.
- Steam IDs or item IDs in RCE kill lines are not assumed. Weapon IDs are filled only when the supplied token matches the RCE item catalogue by ID, shortname or alias.
- Player position, damage amount and killer/victim entity IDs are not present in existing RCE kill lines. They stay null; positions come from the separate player tracking cache.
- GPORTAL and Nitrado API keys are not connected in this install. Their provider rows stay `unverified`.
- No live capture today confirmed any `[Kill]`/`[Downed]`/`[Death]`/`[Team]`/`[Connection]`/`[Auth]`/`[Chat]` line.

## Phase 3. Architecture

Normalized event (stored in `koba_events`):

```json
{
  "schema_version": 1,
  "event_id": "deterministic-sha1",
  "guild_id": "guild",
  "server_id": "server",
  "platform": "rust_console",
  "provider": "rcon",
  "source": "rcon",
  "event_type": "kill",
  "classification": "pvp",
  "timestamp": "2026-12-16T11:00:00.000Z",
  "occurred_at": 1797418800000,
  "killer": { "player_id": null, "gamertag": "Alpha", "category": "player" },
  "victim": { "player_id": null, "gamertag": "Bravo", "category": "player" },
  "weapon": {
    "raw_identifier": "rifle.ak",
    "item_id": 1545779598,
    "shortname": "rifle.ak",
    "display_name": "Assault Rifle",
    "community_name": "Assault Rifle",
    "category": "weapon",
    "platform": "rust_console",
    "verification": "catalogue",
    "resolution_status": "resolved",
    "resolution_method": "shortname",
    "resolution_reason": null,
    "console_status": "confirmed"
  },
  "distance": 42.5,
  "cause": null,
  "team_kill": false,
  "confirmed_kill": true,
  "confidence": "parsed",
  "parser_version": "koba-rce-intelligence/2",
  "raw_event": "original console line",
  "metadata": {
    "raw_weapon": "rifle.ak",
    "weapon_lookup": {
      "raw": "rifle.ak",
      "resolution_status": "resolved",
      "resolution_method": "shortname",
      "event_source": "rcon",
      "parser_version": "koba-rce-intelligence/2",
      "parser_result": { "raw_weapon": "rifle.ak" },
      "catalogue_source": "https://www.corrosionhour.com/rust-item-list/"
    }
  }
}
```

Classification values: `pvp`, `pve`, `npc`, `teamkill`, `environmental`, `suicide`, `unknown`.
Non-combat events keep `session`, `team`, `auth`, `chat`, `raid_damage`, `world_event`, `admin`.
A downed event has `event_type: "downed"`, `classification: "unknown"` and `confirmed_kill: false`.

Unidentified entities:

- Bare numeric id -> `Unknown Entity` (`unknown_entity`), classification `unknown` for a kill.
- NPC-like but unknown name -> `Unknown NPC` (`unknown_npc`).
- The raw line is kept and the raw entity is stored in `koba_entity_observations` with `resolved = 0`.

Deduplication and ordering:

- `event_id` is a SHA-1 of server, event type, timestamp and raw line.
- `INSERT OR IGNORE` drops a repeated event. A duplicate is not republished on the bus.
- Events are stored with their server timestamp even when they arrive out of order.

Shared API:

- `ingestConsoleLine({ line, guildId, serverId, provider, now })`
- `ingestParsedEvent({ server, event })`
- `ingestProviderLine(providerId, line, context)`
- `classifyEvent(parsedEvent, context)`
- `subscribeGameEvents(listener)` for event consumers
- `listGameEvents(guildId, { classification, eventType, limit })`
- Read repository: `src/db/repositories/game-intelligence.js`

Consumer status:

- **AstroBot / KOBA Bot**: connected. The router sends every non-chat event and deduped chat events to the shared service. Existing killfeed/stats use the same parsed event; the new service stores and distributes it once.
- **RIVALS, KOBA Pulse, KOBA Dashboard**: not present in this workspace. They can consume `koba_events` or subscribe to `subscribeGameEvents`; no separate parser is needed.

Killfeed configuration (`settings.intelligence`, `/config` -> Killfeed):

- `pvp.enabled`, `pvp.channelId`, `pvp.color`, `pvp.teamKills` (`show` / `hide`), `pvp.suicides`.
- `pve.enabled`, `pve.channelId`, `pve.color`, `pve.categories` (empty = all), `pve.environmental`, `pve.environmentalChannelId`.
- Existing `killfeed.enabled`, `channels.killfeed`, `channels.pveFeed` and `killfeed.showNpc` still work. Empty new channels fall back to the existing channels.
- PvP and PvE switches are checked separately in `killfeedAllowedByIntelligence()`. `killfeedChannelCandidates()` uses the new channel first, then the existing fallback.

## Quick Chat intelligence

Detection (`detectQuickChat`):

1. Exact internal key match, with or without `[QC]`.
2. Otherwise exact translated phrase match; Quick Chat tokens are translated by `quickChatPhrase()`.
3. Anything else is ordinary chat and never activates a reward.

Combo rules:

- Primer: `d11_quick_chat_combat_slot_6` / `Out of ammo`, 15-second default window.
- State is keyed by guild, server and player. Another player's primer cannot unlock a combo.
- Each guild passes its own combo timeout and duplicate window to the shared engine. A settings change or a message in another guild never rebuilds the engine or clears active combo windows.
- A second supported trigger inside the window uses its `comboKit` and clears the window.
- After the window the trigger uses its direct kit.
- `I need Water` has two direct options (`FREEKIT2`, `ELITEKIT6`). `intelligence.quickChat.waterDirectKit` selects exactly one.

Safety before delivery:

1. Player name and live chat session.
2. Linked Discord identity (`getLinkByGamertag`).
3. Configured kit in `misc.kits`; an unconfigured kit returns `handled: false` so the legacy kit bind can still run.
4. Duplicate trigger window (`intelligence.quickChat.duplicateWindowSeconds`, default 5 s).
5. `executeKitClaim()` reuses the normal role, Combat Lock, per-player and server cooldowns, and delivery check.
6. Audit rows in `quick_chat_reward_log` record `requested`, then `accepted`, `delivery-unconfirmed` or `failed` with the reason.

Separate modules:

- Kill parsing never calls Quick Chat detection.
- Quick Chat chat events are stored as `event_type: "chat"`, never as kills.
- Quick Chat rewards are handled in `TelemetryRouter.handleChat` before the legacy kit bind.
- Quick Chat trigger phrases and the primer are reserved: custom event join/leave triggers cannot reuse them.
- A trigger whose kit is not configured writes a failed audit row (`kit not configured`) and lets the legacy kit bind path run.
- Queued or unconfirmed kit deliveries are audited as `delivery-unconfirmed`. The claim message is sent only when the server confirms delivery.
- Known limit: Rust Console sends Quick Chat as chat text or a locale token, so a player can type the same text by hand. Per-kit cooldowns limit repeated rewards; the console does not prove the text came from the wheel.

### Supplied Quick Chat list count

The attached JSON contains **24 trigger entries** (8 I need, 8 I have, 8 activities), **22 combo mappings** (all except I need Wood and I need Stones), and **25 direct kit options** (24 single kits plus the two-option water entry which selects one). The specification prose says 23 triggers / 46 assignments; the implementation follows the attached list and its keys. Verify the list with the server owner if needed.

## Phase 6. Tests

Run:

```bash
node --experimental-sqlite scripts/test-game-intelligence.js
npm run check
npm run smoke
```

Covered offline with console fixtures:
- RCE weapon catalogue: every entry resolves by shortname, display name and item ID (including negative IDs); aliases, case, whitespace and suffix variants; [Combat]/[Kill] tagged path through `parseLine()`; unresolved raw token storage and `listUnresolvedWeaponEvents()`; readable killfeed output and safe unknown fallback.

- Kill with weapon/distance, kill without weapon, kill without distance, downed, death cause, team, connection, auth, chat.
- PvP, PvE scientist/animal/vehicle, unknown entity, team kill, suicide, environmental death.
- Duplicate raw event, out-of-order event, raw event retention, unresolved entity observation.
- GPORTAL and Nitrado adapter parsing independently (same fixture, distinct provider and event id).
- Quick Chat: every trigger by key and phrase, direct kit, combo kit, primer per player, 15-second boundary, water exclusive option, duplicate protection, unknown phrase, missing identity, missing kit, audit states.
- Quick Chat and kill events stay separate; PvP/PvE switches and channels are independent.

Results at implementation time: 74/74 Game Intelligence tests, structure check OK, 744/744 existing smoke checks.

### RCE weapon catalogue status

- 133 catalogue entries derived from the CorrosionHour item list: 82 weapon/skin base entries, 16 skins, 13 explosives, 12 turrets/traps and 10 launcher ammunition entries.
- 16 entries have explicit Rust Console Edition doc or patch-note confirmation. The other 117 are shared CorrosionHour reference entries and are tagged `platform: "shared_reference"`, `verification: "reference_catalogue"`; some may be PC-only until a real RCE capture confirms them.
- Unresolved weapons keep the raw token, event source, parser version, parser result, lookup attempt and failure reason in `metadata.weapon_lookup`; they are also listed by `listUnresolvedWeaponEvents()` and logged as warnings.
- Catalogue extension does not require parser edits: add the verified entry/alias to `src/data/rce-weapons.json` (or update the source data and rerun `scripts/build-rce-weapons.mjs`).

### Not verified yet

- Live GPORTAL and Nitrado console captures.
- Live RCE events matching the supplied `[Kill]`/`[Downed]`/`[Death]` pattern shapes.
- In-game visual result of a Quick Chat combo reward and the new killfeed filters on a live server with players online.
