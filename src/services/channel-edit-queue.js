/**
 * One rename at a time per channel.
 *
 * Two loops can ask for the same channel name in the same minute. Running both
 * spends two API calls and can trip the channel rate limit. This queue keeps a
 * single chain per channel and drops a request when the name is already set.
 */

const chains = new Map();

export function queueChannelRename(channel, name) {
  const previous = chains.get(channel.id) ?? Promise.resolve();
  const next = previous
    .catch(() => null)
    .then(async () => {
      if (channel.name === name) return false;
      await channel.setName(name);
      return true;
    });

  chains.set(channel.id, next);
  next
    .catch(() => null)
    .finally(() => {
      if (chains.get(channel.id) === next) chains.delete(channel.id);
    });
  return next;
}
