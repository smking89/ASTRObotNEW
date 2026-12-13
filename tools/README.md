# Console item catalog tools

Three scripts. Each one is standalone; none of them runs on the bot.

```
tools/scrape-items.mjs     -> tools/out/master_items.json
tools/rcon-scan.mjs        -> tools/out/console_catalog.json
tools/build-catalog.mjs    -> tools/out/index.html
```

## 1. Where your RCON details go

Open `tools/rcon-scan.mjs`. The block at the top holds the details:

```js
const CONFIG = {
  host: '45.137.246.107',
  port: 28316,
  password: 'x1HpUrmp',
  gamertag: '', // <-- PUT YOUR IN-GAME GAMERTAG HERE
  ...
};
```

Put your **exact in-game gamertag** in `gamertag`, then save. You can also use
environment variables instead, and they win over the file:

```bash
RCON_GAMERTAG="YourName" node tools/rcon-scan.mjs
```

Keep this file out of git if you add the password by hand.

## 2. Build the baseline

```bash
node tools/scrape-items.mjs --from-catalog
```

This uses the item list the bot already has, so it needs no web access. Without
the flag, the script reads the Corrosion Hour table and merges it into that
baseline (readable names, ids, stack sizes and icon links stay):

```bash
node tools/scrape-items.mjs
```

Icons: the baseline reuses the icon links the bot already stores. To fill gaps
from a mirror, add `--cdn-base`:

```bash
node tools/scrape-items.mjs --cdn-base https://raw.githubusercontent.com/USER/REPO/main/icons
```

To keep the icons yourself (this dodges hotlink protection and makes the page
work offline), add `--download-icons`:

```bash
node tools/scrape-items.mjs --cdn-base <mirror> --download-icons
```

The scraper waits 200 ms between requests (5 per second) and retries a failed
request three times.

## 3. Scan the server

Load into the server, stand in a safe place, and make the character empty.
The scan gives items to that character and runs `inventory.clearall` on it every
24 items. **Wear nothing and carry nothing you want to keep.**

The scan runs a **preflight** first. It checks four things and gives nothing
beyond one test item:

1. RCON is connected.
2. `playerlist` shows your gamertag online.
3. `inventory.giveto "<gamertag>" rifle.ak 1` comes back as accepted.
4. `inventory.clearall "<gamertag>"` answers.

If any check fails, the scan stops and nothing is scanned. If all four pass,
the scan still waits for `--yes`. This stops a typo in the gamertag from
marking 1,333 items as refused.

```bash
node tools/rcon-scan.mjs                    # preflight, then stop
node tools/rcon-scan.mjs --yes --limit 20   # preflight, then 20 items
node tools/rcon-scan.mjs --yes              # preflight, then the full scan
```

- `--probe` connects to RCON and asks for `serverinfo`, then stops. Use it to
  check the details before you load in.
- `--skip-preflight` jumps straight to the scan. Use it only after a preflight
  already passed in the same session.
- `--dry-run` prints commands and connects to nothing.
- It saves progress after every 24 items, so a drop loses at most one batch.
- Run it again to continue. Items already saved are skipped.
- `--retry-refused` re-tests items that came back refused.
- Six timeouts in a row stop the scan and save the file.

Each reply becomes one status:

- `confirmed` - the console said the item was given.
- `refused` - the console named an invalid or unknown item.
- `unknown` - a reply we could not read, or no reply. Not shown in the page.

## 4. Build the page

```bash
node tools/build-catalog.mjs
```

This writes `tools/out/index.html` with confirmed items only: icon, display
name, shortname, item ID, description and stacksize. It has a search box and
click-to-sort columns. Click a shortname to copy it.

Extra flags:

- `--include-unknown` also shows items without a readable reply.
- `--all` shows the whole baseline (a preview before the scan).

## 5. Put the page online for free

The page is one static file. Any of these works without a server:

- **Cloudflare Pages**: create a project, drag the `tools/out` folder in. Free,
  fast, gives you `something.pages.dev`.
- **Netlify Drop**: open `app.netlify.com/drop`, drag `tools/out` in. No account
  needed to try it.
- **GitHub Pages**: push `tools/out` to a repo, then Settings > Pages > deploy
  from branch, folder `/root` or `/docs`. Use the folder name the page lives in.

Put `index.html` and `icons/` in the same folder, so the images load. If you
skip `--download-icons`, the page loads icons from the original URLs. Some sites
block that (hotlink protection) and show the `?` tile instead. Downloading the
icons is the safe choice.

## 6. Notes

- The scan gives real items. Run it on a test character, and not during a wipe.
- Five commands per second is the default. If replies start to time out, lower
  it: `--rate 3`.
- Rule of thumb for time: 1,331 items at 5 per second is about 5 minutes, plus
  the clear pauses.
