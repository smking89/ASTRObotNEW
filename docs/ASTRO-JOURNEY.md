# Astro Journey

Astro Journey is the Event Passport, season and mission system. It runs on Rust Console flow only.
It needs no plugins.

## Data and compatibility

- Migration `107_astro_journey.sql` adds `journey_*` tables. Tables use `IF NOT EXISTS`, so a
  second migration pass is safe.
- Journey points are separate from coins. A mission award does not change the coin wallet.
- The legacy `/community` Passport section and the `passport_progress` table are unchanged.
- The bot reuses existing player links, teams, custom events, the badge service, the scheduler
  and panel components.

## Commands

| Command | Access | Purpose |
| --- | --- | --- |
| `/passport` | player | Event Passport card, 7 stamp pages and season archive |
| `/journey` | player | Season level, journey points, milestones, rewards and retry |
| `/missions` | player | Mission cards by category with progress and state |
| `/season` | player | Season window and goals. **Manage Season** needs admin |
| `/seasonleaderboard` | player | Seasonal ranking |
| `/dev superadmin` | developer | Superadmin hub (replaces the old top-level shortcut) |

The old `/owner` and `/superadmin-panel` top-level commands were removed to keep the command
tree at or below Discord's 100 top-level command limit. The owner and superadmin panels still
exist behind `/admin-panel` and `/dev superadmin`.

## Verified event engine

Supported journey event types:

- `event_join` — verified join to an official event
- `event_win` — verified event winner
- `rally_join` — verified join to a vehicle rally
- `rally_win` — verified vehicle rally winner
- `treasure_claim` — verified treasure hunt winner
- `hot_zone_kill` — kill inside an active hot zone
- `boss_kill` — boss kill in a boss event

Custom events call `recordJourneyEvent` in `src/services/custom-event-service.js` on join and
finish. Hot-zone kills and boss kills call it in the kill handler.

Each event has a unique `event_id` primary key. A repeated id is refused, so progress and
rewards never double-count. Progress is applied only when all checks pass:

- the server has Astro Journey enabled
- the event type is supported
- the event is marked `verified` (or left unmarked from a trusted source)
- the source is a verified source
- the completion time is valid and not in the future
- the player identity is linked and the gamertag belongs to that player
- an active season covers the completion time

`journey_event_mission_log` also blocks the same mission from counting one event twice.

### Unsupported event types

The engine marks these as unsupported and refuses them in the builder and normalizer:

- `hot_zone_enter` — zone entry and exit are not tracked
- `hot_zone_hold` — zone occupancy over time is not tracked
- `hot_zone_defend` — defence proof needs entry, exit and occupancy records
- `tournament_placement` below 1st — event records verify the winner only

### GPORTAL and Nitrado

The console adapters exist, but no verified GPORTAL or Nitrado feed is connected. Both providers
report status `unverified` and `journeyReady: false`. Their events are rejected and give no
progress. `/season` shows a short provider status note. A provider must be confirmed before its
events can count.

## Seasons, missions and schedules

- Seasons start as drafts. Publish activates a season if its start date has passed, or schedules
  it for a future start. Only one active or scheduled season can cover a date range.
- `tickJourneySeasons` starts scheduled seasons and ends expired seasons. It runs from the
  community maintenance loop.
- Ending a season archives passports. Stamps, completions, claims and event rows stay in the
  database. Archiving is a second explicit step.
- Missions support daily, weekly, season and limited-time schedules. Daily and weekly missions
  use period keys, so progress resets at the reset time. Expiry does not erase past stamps or
  completion rows.
- Mission types include event completion, sequence missions, team objectives, treasure claims
  and rally missions. Catch-up missions scan earlier verified events in the same season.
- Dynamic missions are generated once per season and event type. A repeat call creates none.
- Team missions count one shared team progress record and give stamps and points to each current
  team member once.
- Missions with progress cannot be deleted. Disable the mission to keep the history.

## Rewards and delivery

- Milestone rewards unlock by season level. Community rewards unlock when a shared goal is
  reached. Each contributor receives one claim per milestone.
- Reward types include role, badge, title, profile frame, cosmetic and announced text. Claims
  use `INSERT OR IGNORE` with a stable reward key, so a repeated grant is refused.
- Role and badge delivery failures stay in the claim with the error and attempt count. The
  maintenance loop retries claims after `retryMinutes`. The player **Retry rewards** button and
  the admin **Retry claims** button force a retry.
- Already delivered claims are never paid again.

## Player data shared by all views

The passport, journey, mission, season and leaderboard panels call the same service functions.
They read the same passport, stamps, completions and claims, so Discord views and the archive
show the same records. Manual corrections update the same records and add an audit entry with
the actor, reason, old value and new value.

## Admin builder

Open `/season` and press **Manage Season**. Only admins or restricted roles can use it. The
builder has these tabs:

- **Seasons** — create draft, edit name, dates, levels, points, theme, art and description;
  publish, pause, resume, end and archive seasons; edit reset and retry settings; enable or
  disable Astro Journey
- **Missions** — create, edit category, description, target and points, duplicate,
  enable/disable, delete; set verified event type, rarity, schedule, card art, requirement
  text, dates, server scope and team mode; create and edit sequence missions by mission title
- **Rewards** — add, edit and delete milestone rewards; retry failed claims. Pending claims
  use the edited reward details
- **Community** — create, edit title, objective, target, reward, description, servers and
  dates; enable/disable and delete community milestones
- **Corrections** — adjust one player's mission progress with a required reason
- **Audit** — view recent Astro Journey admin actions

All actions write to `journey_audit_log`. Admin actions have rate limits.

## Reset script

`npm run reset:journey -- --yes` clears all `journey_*` tables. It saves a backup under
`data/backups/reset-journey-*.db` first. Stop the bot first. Legacy `passport_progress` and
community data stay unchanged.

## Known limits

- No web dashboard exists in this repository. Journey views are Discord panels only.
- The card and stamp images use the bot's canvas renderer. If an avatar URL cannot be read, the
  renderer uses initials.
- Hot-zone occupancy, zone entry and placement lower than 1st stay unavailable until verified
  data exists.
- GPORTAL and Nitrado stay unverified until a confirmed feed is connected.
