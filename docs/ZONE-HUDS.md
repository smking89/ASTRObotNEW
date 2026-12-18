# Custom Zone HUD Builder

KOBA Custom Zone HUDs design native Rust Console Custom Zone entry messages
and assign them to Custom Zones that already exist on your server. The feature
uses only the existing WebRCON connection, the existing `zones.*` command queue
and the native `zones.editcustomzone` settings. It never uses Rust PC plugins,
Oxide, uMod, Carbon or CUI.

Open it with `/zonehud`, from the Admin Panel → **Custom Zone HUDs**, or from the
deployed staff panel card **Open Custom Zone HUDs**.

## What the editor can change

| Element | Settings |
| --- | --- |
| Header | On/off, text, text colour, background highlight colour, preview font size, bold |
| Badge | On/off, text, text colour, background colour, bold |
| Description | Text, text colour, bold, preview font size |
| Sections | Up to 4 lines in `Label: text` form (labels: Overview, Requirements, Rewards, Instructions, Status or any short label), label colour |
| Accent | On/off colour separator `\|` between parts, accent colour |
| Zone chat | `showchatmessage` on/off (on by default when a HUD is assigned) |

Buttons in the editor:

- **Header**, **Badge**, **Body**: open modals for the text and switches.
- **Colours**: opens the colour view with an element picker, palette choices,
  **Custom HEX**, and an accent separator switch.
- **New**, **Duplicate**, **Preview**, **Delete** (delete is blocked while the
  HUD is assigned to a zone).
- **Zones & Assign**: opens the live zone list and assignment table.
- **Refresh**: reads the live server again.

HUD designs are saved independently from zones, so one design can be assigned
to many zones and each zone can have a different design.

## Colour picker

Every element has its own colour setting:

- Header text
- Header background
- Badge text
- Badge background
- Description text
- Section labels
- Accent separators

Pick an element, then pick a palette colour or press **Custom HEX** and enter
`#RRGGBB` (or a known colour name). The palette includes White `#FFFFFF`,
Black `#000000`, Green `#22C55E`, Yellow `#FACC15`, Red `#EF4444`, Blue
`#3B82F6`, Purple `#A855F7` and extra Console-friendly colours. Changing one
element changes only that element.

## Live preview

The editor and preview button send a PNG image generated with the saved text,
bold flags, colours, highlight boxes, badge and sections. The image includes
the note **"Dashboard preview only - in-game look may differ"** and the panel
says clearly that it is an approximation, not a capture of the game.

- Header and body font size change the preview only. Rust Console has no
  verified size tag for Custom Zone messages, so no size tag is sent.
- Header alignment is not supported by native Custom Zone messages.
- The preview updates as soon as a setting is saved.

## Native message format and limits

Only these tags are confirmed for Rust Console Custom Zone messages and only
these are emitted:

| Tag | Use |
| --- | --- |
| `<b>...</b>` | Bold text |
| `<color=#RRGGBB>...</color>` | Text colour |
| `<mark=#RRGGBB>...</mark>` | Highlighted background |

Example generated message (actual text comes from the saved HUD):

```text
<mark=#22c55e><color=#ffffff><b>TARGETS</b></color></mark> <mark=#22c55e><color=#ffffff><b> 2/3 </b></color></mark> <color=#facc15><b>Overview:</b></color> <color=#ffffff>Dynamic targets.</color>
```

Limits and validation:

- **100 characters maximum**, including formatting tags. This limit was
  verified against the live Rust Console server: `zones.customzoneinfo`
  truncates the enter message at exactly 100 characters.
- Long designs can be saved, but **Assign/Reapply is refused** when the
  generated message is over 100 characters. The panel shows the exact count
  and how many characters to remove.
- Plain ASCII printable text only. Quotes, backslashes, square brackets,
  angle brackets outside tags and non-ASCII characters are refused with a
  specific reason.
- Unknown or nested-wrong tags (for example `<size=...>`, `<align=...>`,
  HTML or PC CUI tags) are refused with the exact unsupported tag.
- Quotes are kept out of saved text and replaced safely when a zone name or
  message is wrapped in native command quotes.

Native commands sent for a zone assignment:

```text
zones.editcustomzone "Zone Name" "showchatmessage" "1"
zones.editcustomzone "Zone Name" "entermessage" "<generated message>"
```

`showchatmessage` is `1` unless the HUD explicitly turns zone chat off.
KOBA never sends `zones.createcustomzone` or `zones.deletecustomzone` for HUD
work.

## Choosing an existing zone

**Zones & Assign** calls `zones.listcustomzones` through the existing zone
command queue and shows a dropdown of the real zone names on the connected
server. More than 25 zones are split into pages. When the Discord guild has
more than one Rust server, a server picker at the top of the panel selects
which server's HUD designs, assignments and live zones are shown. Pick a HUD
design, pick a zone from the dropdown, then press **Assign HUD**:

1. KOBA checks that the zone still exists in the live list.
2. KOBA reads the current zone settings with `zones.customzoneinfo "Name"`.
3. If the zone has a different HUD assignment or a non-empty message that KOBA
   did not save, KOBA asks for confirmation before overwriting it.
4. KOBA sends `showchatmessage` and `entermessage` on the existing zone.
5. KOBA reads `zones.customzoneinfo "Name"` again and compares the stored enter
   message and chat setting with the generated HUD.
6. Only after that read-back matches does the assignment become **Active**.

If the zone was deleted outside KOBA, KOBA does not recreate it. The
assignment becomes **Invalid (zone missing)** and a later Assign shows the
exact reason. If the zone's message was changed outside KOBA, a sync marks the
assignment **Needs reapply**; pressing **Reapply HUD** sends the saved design
again. Sync checks every assignment on the selected server; there is no cap,
and an assignment is never marked synced unless its server was checked.

### Assignment table

The editor and assign views show:

`Zone | Assigned HUD | Status | Actions`

Statuses:

| Status | Meaning |
| --- | --- |
| Active | Server read-back matches the saved HUD |
| Pending | Saved, waiting for the first apply or confirmation |
| Needs reapply | Zone exists, but its server message differs from the saved HUD |
| Invalid (zone missing) | Zone no longer exists on the server; KOBA does not recreate it |
| Error | The last apply failed or the server did not store the message; the exact reason is shown |

Actions:

- **Assign HUD**: save the assignment and apply the generated message.
- **Reapply HUD**: reapply the saved design after editing it or after the zone
  changed outside KOBA.
- **Replace HUD**: a different HUD is already assigned to the chosen zone;
  overwrite confirmation is required.
- **Remove assignment**: deletes only KOBA's assignment row. The zone and its
  current message stay in game and KOBA no longer manages them.
- Editing the HUD then pressing **Reapply HUD** updates the server message.
- A zone can have only one assigned HUD at a time.

## Safety and reliability

- Uses the existing WebRCON connection and guild zone queue; no new RCON
  connection or zone manager.
- Refuses to apply when Rust is not connected.
- Validates message length, characters, quotes, brackets and tag nesting
  before any command is sent.
- Retries transient connection failures (socket closed, timeout, reconnect)
  with short backoff. Permanent console refusals are reported exactly and are
  not retried or marked active.
- Logs create, update, duplicate, delete, assign, reapply, replace, unassign,
  invalid, failed apply and sync status-change actions in `zone_hud_events`.
- A HUD design assigned to any zone on the same server cannot be deleted;
  remove its assignments first.
- `/clearzones` protects zones with a HUD assignment on the connection's
  server: a named protected zone is refused, and prefix/full deletes skip
  protected zones and report which ones were kept. Remove the assignment in
  `/zonehud` first to delete that zone.
- **Never claims success before the server confirms it.** If the server stores
  a different or shorter message, the apply fails with the exact mismatch. If
  a new assignment fails, it is not saved as active. If a replace fails, the
  old assignment is never marked Error. It stays active when the old message
  is still on the server. It becomes stale if the server zone changed or a
  restore was not confirmed. If the chat flag changed before the enter message
  failed, KOBA sends the old `showchatmessage` value back, reads the zone again
  to confirm it, and only then says it was restored. If the restore cannot be
  confirmed, the error says so and the old assignment becomes stale.
- Calls to apply or sync are refused when the given connection belongs to a
  different Rust server than the requested server scope.

## Persistent storage

Migration `097_zone_huds.sql` adds the HUD tables. Migration
`098_zone_hud_server_scope.sql` adds `server_id` to templates, assignments and
events, adds the stored `generated_message` column to templates, and backfills
single-server guilds. Migration `099_zone_hud_legacy_scope.sql` moves any
remaining legacy HUD rows to the guild's first Rust server. Old templates with
an empty generated message are filled at bot startup and when they are read.

- `zone_hud_templates`: HUD id, `guild_id` + `server_id`, name, header/badge/
  body settings, colours, formatting flags, sections JSON, stored native
  `generated_message`, creator and timestamps. The generated message is
  rebuilt and stored on create and update, and copied on duplicate.
- `zone_hud_assignments`: assignment id, `guild_id` + `server_id`, exact
  native zone name, HUD template id, last applied message, last command,
  status, last error, last synced timestamp and last applied timestamp. The
  zone name is unique per guild and server, so conflicting assignments are
  prevented, and the same zone name can exist on two different servers.
- `zone_hud_events`: audit log of HUD and assignment actions, scoped by
  `guild_id` + `server_id`.

Templates, assignments and events are scoped to the guild's Rust server,
using the selected server's own WebRCON connection and zone queue. Rows survive
bot restarts, WebRCON disconnects and server reconnects.

## Not supported natively

Rust Console Custom Zone enter messages do not support:

- Per-player dynamic content.
- Live countdown timers or continuously updating values.
- Arbitrary screen positioning.
- Custom images.
- Interactive buttons.

The builder does not pretend these work. Font size and header alignment are
preview-only/unsupported as noted above. Only the three verified rich-text
tags are emitted.

## Live verification (2026-12-18)

Checked read-only first: 33 existing Custom Zones on server **Astro 3X**,
including `Targets` with a 100-character enter message that `customzoneinfo`
shows cut at exactly 100 characters.

Then tested on two temporary zones `kobahudlive1` and `kobahudlive2` created for
this check and deleted afterwards:

- Created two HUD templates and applied one to each temp zone.
- Live console confirmed `Show Chat Message [True]` and the exact generated
  `Enter Message [...]` for both zones, with different messages.
- Edited HUD 1: sync marked zone 1 `stale`; **Reapply HUD** confirmed the new
  77-character message on the server.
- Closed and reopened WebRCON: saved assignments remained and both synced
  `active`.
- Removed the assignment for zone 1: KOBA's row was deleted, the zone still
  existed, and its last message stayed in game. KOBA no longer managed it.
- Removed all test rows and deleted both temporary zones. `Targets` info was
  byte-for-byte unchanged before and after.

Not verified: an actual player entering a zone and seeing the notification on
their screen. No player was in game during this check. The dashboard preview
stays marked as an approximation until that visual check is done on a live
server.

## Tests

- `npm run check` — structure, migrations, command loader, panel limits,
  command deploy and feature catalogue.
- `npm run smoke` — 774 runtime checks, including `scripts/test-zone-hud.js`
  and focused tests in `scripts/test-zone-hud-apply.js` that import
  `zone-hud-apply.js` directly for failed replace and sync:
  template CRUD/duplicate/delete guard and stored generated message,
  independent colour changes, message tags/validation/100-character limit/
  escaping, no-create/no-delete command guard, preview PNG exact-colour
  pixels, apply/read-back/confirmation/retry/refusal/truncation mismatch,
  failed replace keeping the old assignment active or stale and verifying the
  `showchatmessage` restore, mismatched connection refusal, external zone
  deletion (invalid, no recreate), sync stale/active/invalid with all 27
  assignments checked, remove assignment, generated message backfill,
  reconnect persistence, server-scoped templates/assignments/panel picker/
  stable component tokens/`/clearzones` protection, panel/component editor
  flow, real zone dropdown with pagination, and `/clearzones` protection.

## Acceptance checklist

| # | Test | Status |
| --- | --- | --- |
| 1 | Connect through existing WebRCON | Passed live (Astro 3X) |
| 2 | Retrieve existing Custom Zones | Passed live (`zones.listcustomzones`, 33 zones) |
| 3 | Create a HUD template | Passed live + smoke |
| 4 | Change header and description text | Passed smoke + live edit |
| 5 | Change each element's colours independently | Passed smoke |
| 6 | Preview the HUD | Passed smoke PNG pixel checks; visually approximate by design |
| 7 | Select an existing zone from the dropdown | Passed smoke with live list; live apply used real zone |
| 8 | Assign the HUD to that zone | Passed live on temp zones |
| 9 | Confirm server accepts `entermessage` | Passed live via `zones.customzoneinfo` read-back |
| 10 | Enter zone in game and see notification | **Not verified** — needs a real player in game |
| 11 | Enter another zone and see its HUD instead | Server confirmed different messages per temp zone live; **in-game visual not verified** |
| 12 | Edit HUD and reapply | Passed live (stale → reapply → active) |
| 13 | Remove assignment, KOBA no longer manages zone | Passed live (row removed, zone/message kept) |
| 14 | Disconnect/reconnect, assignments remain | Passed live and smoke |
