const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Deploys commands to each guild in turn, with a short gap.
 *
 * A queue keeps a restart from firing one request burst per guild at the same
 * time. A slow or rate-limited deploy holds the queue, so Discord sees one
 * guild at a time and the rest wait their turn.
 */
export async function deployToGuilds({ targets, deploy, gapMs = 200, wait = sleep }) {
  const results = [];
  const failures = [];

  for (const [index, guildId] of targets.entries()) {
    if (index > 0 && gapMs > 0) await wait(gapMs);
    try {
      results.push({ guildId, result: await deploy(guildId) });
    } catch (error) {
      failures.push({ guildId, message: error?.message ?? String(error) });
    }
  }

  return { results, failures };
}
