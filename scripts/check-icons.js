import { checkIconFreshness, iconFreshnessIssues } from '../src/services/icon-freshness.js';

/**
 * Icon freshness check.
 *
 *   npm run icons:check             # compare live app emoji PNGs with local SVG art
 *   npm run icons:check -- --offline # only check data/app-emojis.json
 *   npm run icons:check -- --json    # machine-readable output
 */

const args = process.argv.slice(2);
const offline = args.includes('--offline');
const json = args.includes('--json');
const token = process.env.DISCORD_TOKEN;
const appId = process.env.DISCORD_CLIENT_ID || process.env.CLIENT_ID;

const result = await checkIconFreshness({ token, appId, offline });

if (json) {
  console.log(JSON.stringify(result, null, 2));
} else if (result.ok) {
  if (offline) {
    console.log(`Icon map OK: ${result.total} icons mapped in data/app-emojis.json. Run with live access to verify images.`);
  } else {
    console.log(`Icon freshness OK: ${result.fresh}/${result.total} app emoji match the local SVG art.`);
  }
  if (result.extraLive.length > 0) {
    console.log(`Unused live app emoji: ${result.extraLive.join(', ')}`);
  }
} else {
  console.error('Icon freshness check failed:');
  for (const issue of iconFreshnessIssues(result)) console.error(`- ${issue}`);
  if (result.extraLive.length > 0) {
    console.error(`- Unused live app emoji: ${result.extraLive.join(', ')}`);
  }
}

process.exitCode = result.ok ? 0 : 1;
