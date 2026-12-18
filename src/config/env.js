import 'dotenv/config';

/**
 * Reads and validates process.env once at boot.
 * Everything the process needs is exposed here so no module reads env directly.
 */

function str(name, fallback = '') {
  const value = process.env[name];
  return value === undefined || value.trim() === '' ? fallback : value.trim();
}

function int(name, fallback) {
  const value = Number.parseInt(str(name, ''), 10);
  return Number.isFinite(value) ? value : fallback;
}

function bool(name, fallback = false) {
  const value = str(name, '').toLowerCase();
  if (value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value);
}

function list(name) {
  return str(name, '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

// Developer servers: the original single id plus any extra ids in the list.
// The first one stays the main home for platform tools.
const devGuildIds = [...new Set([str('DISCORD_DEV_GUILD_ID'), ...list('DISCORD_DEV_GUILD_IDS')].filter(Boolean))];

export const env = Object.freeze({
  nodeEnv: str('NODE_ENV', 'development'),

  discord: Object.freeze({
    token: str('DISCORD_TOKEN'),
    clientId: str('DISCORD_CLIENT_ID'),
    devGuildId: devGuildIds[0] ?? '',
    devGuildIds,
    developerIds: list('DEVELOPER_IDS'),
    officialGuildId: str('OFFICIAL_GUILD_ID'),
    developerLogChannelId: str('DEVELOPER_LOG_CHANNEL_ID'),
  }),

  databasePath: str('DATABASE_PATH', './data/astrobot.db'),

  // Days to keep high-volume history rows. 0 keeps everything.
  retentionDays: int('RETENTION_DAYS', 180),

  // Used to encrypt RCON passwords at rest (AES-256-GCM). Without it, secrets are
  // stored with a `plain:` prefix and the boot log warns loudly.
  encryptionKey: str('BOT_ENCRYPTION_KEY'),

  // Optional Discord webhook. The unit posts here when the bot stops.
  alertWebhookUrl: str('ALERT_WEBHOOK_URL'),

  // Optional fallback Cash App $cashtag. The bot owner sets the tag in
  // /vip-store, so normal use needs no env value. This is used only when that
  // setting is empty.
  cashAppTag: str('CASHAPP_TAG'),

  runtime: Object.freeze({
    enableBackgroundJobs: bool('ENABLE_BACKGROUND_JOBS', true),
    // When true, guilds must be approved with /dev guild approve before use.
    enforceGuildApproval: bool('ENFORCE_GUILD_APPROVAL', false),
  }),

  rcon: Object.freeze({
    reconnectMs: int('RCON_RECONNECT_MS', 15000),
  }),

  stats: Object.freeze({
    // How often the player/queue loop runs. The loop still respects Discord's
    // two-renames-per-ten-minutes limit per channel.
    channelsIntervalMs: Math.max(5, int('STATS_CHANNELS_INTERVAL_SECONDS', 60)) * 1000,
  }),

  branding: Object.freeze({
    // Public https image used as the embed footer icon. Empty falls back to the
    // bot avatar, so uploading the logo as the application icon is enough.
    logoUrl: str('BRAND_LOGO_URL'),
    copyright: str('BRAND_COPYRIGHT', `© ${new Date().getFullYear()} AstroBot. All rights Reserved.`),
  }),

  economy: Object.freeze({
    playtimeIntervalMs: int('PLAYTIME_COIN_INTERVAL_MS', 600000),
    playtimeReward: int('PLAYTIME_COIN_REWARD', 25),
    nitroBoosterMultiplier: int('NITRO_BOOSTER_MULTIPLIER', 2),
    deathPenaltyPercent: int('DEATH_PENALTY_PERCENT', 10),
  }),
});

/** Fails fast with an actionable message instead of a stack trace deep in login. */
export function assertRuntimeEnv() {
  const missing = [];
  if (!env.discord.token) missing.push('DISCORD_TOKEN');
  if (!env.discord.clientId) missing.push('DISCORD_CLIENT_ID');

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(', ')}. ` +
        'Copy .env.example to .env and fill them in.',
    );
  }

  if (env.discord.developerIds.length === 0) {
    // /dev is intentionally unusable without an explicit allowlist.
    console.warn('[env] DEVELOPER_IDS is empty - /dev commands will be inaccessible.');
  }

  if (!env.alertWebhookUrl) {
    // The systemd unit only posts a message when this is set, so say so at boot.
    console.warn('[env] ALERT_WEBHOOK_URL is empty - a stopped bot will not post a message.');
  }

  // Lockout guard: with approval enforced and no developer, no guild could ever
  // be approved, so refuse to start instead of running a dead bot.
  if (env.runtime.enforceGuildApproval && env.discord.developerIds.length === 0) {
    throw new Error(
      'ENFORCE_GUILD_APPROVAL is enabled but DEVELOPER_IDS is empty, so no one could run /dev guild approve. ' +
        'Set DEVELOPER_IDS, or set ENFORCE_GUILD_APPROVAL=false.',
    );
  }
}
