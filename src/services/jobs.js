import { env } from '../config/env.js';
import { createLogger } from '../core/logger.js';
import { RconManager } from './rcon/manager.js';
import { startScheduler } from './scheduler-service.js';
import { startPlaytimeLoop } from './playtime-service.js';
import { startStatsChannelsLoop } from './stats-channels.js';
import { startBoothWatch } from './booth-watch.js';
import { startArenaWatch } from './arena-watch.js';
import { startQrBroadcastLoop } from './qr-broadcast-service.js';
import { runOrpCycle } from './orp-zones.js';
import { checkPreviewHealth } from './preview-health.js';
import { startPositionTracker } from './position-tracker.js';
import { startQueueWatchdog } from './queue-watchdog.js';
import { startEventSchedulerLoop } from './event-scheduler.js';
import { startCommunityLoop } from './community-maintenance.js';
import { startLiveMapLoop } from './live-map-service.js';
import { startNodeSpawnerLoop } from './node-spawner-service.js';
import { startRaidAlertLoops } from './raid-alert-service.js';
import { startMintedVoteLoop } from './minted-vote-service.js';
import { sweepChallenges } from './games/challenge.js';
import { runShopMaintenance } from './shop-maintenance.js';
import { checkAllCirculation } from './circulation-service.js';
import { announceServerOnline, tickWipes } from './wipe-service.js';
import { refreshLeaderboards } from './leaderboard-feed.js';
import { expireWars } from './war-feed.js';
import { createDueAutoEvents, tickAutoEvents } from './auto-event-service.js';
import { refreshCompetitionBoards } from './competition-feed.js';
import { runLeaderboardPayouts } from './leaderboard-payouts.js';
import { startGlobalKillfeedLoop } from './global-killfeed-service.js';
import { startCrashLoop } from './crash-loop.js';
import { startLoginStreakLoop } from './login-streak-service.js';
import { latestStatus, recordStatus } from '../db/repositories/status.js';
import { handleServerStatusAutomation } from './ucord-automations.js';
import { getDb } from '../db/index.js';
import { getGuildSettings, invalidateSettingsCache } from '../db/repositories/guilds.js';
import { sweepExpiredSigns } from './zones/neon-signs.js';
import { stopZoneQueues } from './zones/zone-queue.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { startOnboardingLoop } from './onboarding-service.js';
import { startGameBroadcastLoop } from './game-broadcast.js';
import { startSpawnPointLoop } from './spawn-points.js';
import { startTheBoothLoop } from './the-booth-service.js';
import { startSignRebuildLoop } from './sign-rebuild-watch.js';
import { settleExpiredAuctions } from './marketplace-service.js';
import { closeExpiredPolls } from './poll-service.js';
import { sweepAnnouncementRetries } from './announcement-service.js';
import { runRetention } from './retention-service.js';
import { runGiftDrops } from './event-service.js';
import { runAutoBounties } from './auto-bounty-service.js';
import { settleShopAuctions } from './shop-auction-service.js';
import { flushAnalytics, trackPopulationSample } from './analytics-tracker.js';
import { runDropOffAlerts } from './analytics-alerts.js';
import { grantPartnerRoles } from './partner-board.js';
import { tickVipPurchases, tickVipRestocks } from './vip-store-service.js';
import { refreshPanelCards } from './panel-deploy.js';
import { reloadIcons } from '../ui/icons.js';
import { pruneAllGuildIcons } from './icon-prune.js';
import { checkIconFreshness, iconFreshnessIssues } from './icon-freshness.js';
import { sendStaffAlert } from './staff-alerts.js';
import { processDueAdminScopeTempbans } from './admin-scope.js';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const log = createLogger('jobs');

/**
 * Starts every background loop the bot needs. Returns a controller so index.js
 * can shut everything down cleanly on SIGINT/SIGTERM.
 */
export function startJobs(client) {
  if (!env.runtime.enableBackgroundJobs) {
    log.info('Background jobs disabled by ENABLE_BACKGROUND_JOBS.');
    return { rconManager: null, scheduler: null, stop: async () => {} };
  }

  const rconManager = new RconManager({ client }).start();

  // Expired signs: the sweep runs at boot as soon as a server answers, then
  // every minute. A guild that is offline keeps its rows for the next attempt.
  const expireSigns = async () => {
    try {
      const result = await sweepExpiredSigns({
        rconManager,
        onExpired: async (entry) => {
          const channelId = getGuildSettings(entry.guildId)?.signs?.notifyChannelId;
          if (!channelId) return;
          const guild = await client.guilds.fetch(entry.guildId).catch(() => null);
          const channel = await guild?.channels?.fetch(channelId).catch(() => null);
          if (!channel?.isTextBased?.()) return;
          await channel
            .send({
              embeds: [
                buildEmbed({
                  description: `🧹 Sign **${entry.name}** (\`${entry.text}\`) expired and its zones were removed.`,
                  color: COLORS.neutral,
                }),
              ],
              allowedMentions: { parse: [] },
            })
            .catch(() => null);
        },
      });
      if (result.removed.length > 0) log.info(`Expired signs removed: ${result.removed.length}.`);
    } catch (error) {
      log.warn('Sign expiration sweep failed', error);
    }
  };

  // A shutdown drops every socket. Those disconnects are not incidents, so the
  // listeners stay quiet once `stopping` is set.
  let stopping = false;

  rconManager.on('connected', (connection) => {
    // Read the old state before the new row: a first boot has no history and
    // must not look like a reconnect.
    const previous = latestStatus(connection.serverId);
    recordStatus({ guildId: connection.guildId, serverId: connection.serverId, status: 'online', players: rconManager.onlineCount(connection.serverId) });
    if (previous?.status === 'offline') {
      handleServerStatusAutomation({
        guildId: connection.guildId,
        serverId: connection.serverId,
        serverLabel: connection.label,
        status: 'online',
        at: Date.now(),
        client,
      }).catch((error) => log.warn(`Reconnect alert failed for ${connection.serverId}`, error));
    }
    announceServerOnline({ connection, client }).catch((error) =>
      log.warn(`Back-online wipe announcement failed for ${connection.serverId}`, error),
    );
    expireSigns();
  });
  rconManager.on('disconnected', (connection) => {
    recordStatus({ guildId: connection.guildId, serverId: connection.serverId, status: 'offline', players: 0 });
    if (stopping) return;
    handleServerStatusAutomation({
      guildId: connection.guildId,
      serverId: connection.serverId,
      serverLabel: connection.label,
      status: 'offline',
      at: Date.now(),
      client,
    }).catch((error) => log.warn(`Disconnect alert failed for ${connection.serverId}`, error));
  });
  // Analytics: usage counts flush once a minute, population samples every five.
  const analyticsFlush = setInterval(() => {
    try {
      flushAnalytics();
    } catch (error) {
      log.warn('Analytics flush failed', error);
    }
  }, 60_000);
  analyticsFlush.unref?.();

  const samplePopulation = () => {
    try {
      const rows = getDb()
        .prepare('SELECT guild_id, SUM(players) AS players, SUM(queue) AS queue FROM server_live_stats WHERE updated_at >= ? GROUP BY guild_id')
        .all(Date.now() - 10 * 60_000);
      for (const row of rows) {
        // Linked means the person is on the server right now with a link. A
        // link count of all time would invent a linked player who is offline.
        const links = getDb()
          .prepare('SELECT COUNT(DISTINCT user_id) AS n FROM player_sessions WHERE guild_id = ? AND ended_at IS NULL AND user_id IS NOT NULL')
          .get(row.guild_id)?.n;
        const players = Number(row.players) || 0;
        const linked = Math.min(Number(links) || 0, players);
        trackPopulationSample({
          guildId: row.guild_id,
          players,
          queue: Number(row.queue) || 0,
          linked,
          unlinked: Math.max(0, players - linked),
        });
      }
    } catch (error) {
      log.warn('Analytics population sample failed', error);
    }
  };
  const dropOffLoop = setInterval(() => {
    runDropOffAlerts({ client }).catch((error) => log.warn('Drop-off alert failed', error));
  }, 3_600_000);
  dropOffLoop.unref?.();
  const firstDropOff = setTimeout(() => {
    runDropOffAlerts({ client }).catch((error) => log.warn('Drop-off alert failed', error));
  }, 90_000);
  firstDropOff.unref?.();

  // When the icon map changes (new or restyled emoji), rewrite every card once
  // so old messages stop showing plain emoji or stale ids.
  const iconMapPath = fileURLToPath(new URL('../../data/icon-emojis.json', import.meta.url));
  const appIconPath = fileURLToPath(new URL('../../data/app-emojis.json', import.meta.url));
  let lastIconHash = null;
  const readIconFiles = () => {
    const parts = [];
    for (const file of [iconMapPath, appIconPath]) {
      try {
        parts.push(fs.readFileSync(file));
      } catch {
        // A missing map renders labels without icons.
      }
    }
    return Buffer.concat(parts);
  };
  const refreshCardsForIcons = async () => {
    try {
      const hash = crypto.createHash('sha1').update(readIconFiles()).digest('hex');
      if (hash === lastIconHash) return;
      lastIconHash = hash;
      // Read the new ids into memory before any card is rewritten.
      reloadIcons();
      for (const guild of client.guilds.cache.values()) {
        await refreshPanelCards({ guild }).catch(() => 0);
      }
    } catch {
      // No map yet: panels render labels without icons.
    }
  };
  const iconCardLoop = setInterval(() => {
    pruneAllGuildIcons(client)
      .catch(() => 0)
      .finally(() => refreshCardsForIcons().catch(() => {}));
  }, 30 * 60_000);
  iconCardLoop.unref?.();
  const firstIconRefresh = setTimeout(() => {
    pruneAllGuildIcons(client)
      .catch(() => 0)
      .finally(() => refreshCardsForIcons().catch(() => {}));
  }, 45_000);
  firstIconRefresh.unref?.();

  // Compare the uploaded app emoji with the local SVG art. Staff get one alert
  // in #bot-logs for each new set of stale or missing icons.
  let iconFreshnessHash = null;
  let iconFreshnessRunning = false;
  const checkIconFreshnessNow = async () => {
    if (iconFreshnessRunning || !env.discord.token || !env.discord.clientId) return;
    iconFreshnessRunning = true;
    try {
      const result = await checkIconFreshness({ token: env.discord.token, appId: env.discord.clientId });
      if (result.ok) {
        iconFreshnessHash = null;
        return;
      }
      const issues = iconFreshnessIssues(result);
      const hash = crypto.createHash('sha1').update(issues.join('\n')).digest('hex');
      if (hash === iconFreshnessHash) return;
      log.warn(`Icon freshness check found ${issues.length} issue(s).`);
      const alerted = await sendStaffAlert(client, {
        kind: 'iconFreshness',
        description: issues.slice(0, 10).map((line) => `• ${line}`).join('\n'),
        color: COLORS.warning,
        fields: [{ name: 'Icons', value: `${result.fresh}/${result.total} fresh`, inline: true }],
      });
      if (alerted) iconFreshnessHash = hash;
    } catch (error) {
      log.warn(`Icon freshness check failed: ${error.message}`);
    } finally {
      iconFreshnessRunning = false;
    }
  };
  const iconFreshnessLoop = setInterval(() => {
    checkIconFreshnessNow().catch(() => {});
  }, 30 * 60_000);
  iconFreshnessLoop.unref?.();
  const firstIconFreshness = setTimeout(() => {
    checkIconFreshnessNow().catch(() => {});
  }, 75_000);
  firstIconFreshness.unref?.();

  const partnerRoleLoop = setInterval(() => {
    grantPartnerRoles(client).catch((error) => log.warn('Partner role sweep failed', error));
  }, 15 * 60_000);
  partnerRoleLoop.unref?.();
  const firstPartnerRoles = setTimeout(() => {
    grantPartnerRoles(client).catch((error) => log.warn('Partner role sweep failed', error));
  }, 60_000);
  firstPartnerRoles.unref?.();

  // VIP store roles: a DM reminder three days before the end, then remove the
  // role when the term runs out. Both steps are in the purchase log, so a
  // restart does not lose a pending reminder.
  const vipRenewalLoop = setInterval(() => {
    tickVipPurchases({ client }).catch((error) => log.warn('VIP role renewal tick failed', error));
  }, 15 * 60_000);
  vipRenewalLoop.unref?.();
  const firstVipRenewal = setTimeout(() => {
    tickVipPurchases({ client }).catch((error) => log.warn('VIP role renewal tick failed', error));
  }, 60_000);
  firstVipRenewal.unref?.();

  const vipRestockLoop = setInterval(() => {
    tickVipRestocks({ client }).catch((error) => log.warn('VIP restock tick failed', error));
  }, 15 * 60_000);
  vipRestockLoop.unref?.();
  const firstVipRestock = setTimeout(() => {
    tickVipRestocks({ client }).catch((error) => log.warn('VIP restock tick failed', error));
  }, 90_000);
  firstVipRestock.unref?.();

  const sampleLoop = setInterval(samplePopulation, 5 * 60_000);
  sampleLoop.unref?.();
  const firstSample = setTimeout(samplePopulation, 30_000);
  firstSample.unref?.();

  const scheduler = startScheduler(client, { rconManager });
  const stopGlobalKillfeed = startGlobalKillfeedLoop({ client, intervalMs: 5_000 });
  const stopCrashLoop = startCrashLoop();
  const stopPlaytime = startPlaytimeLoop(client);
  const stopStats = startStatsChannelsLoop(client, { rconManager, intervalMs: env.stats.channelsIntervalMs });
  const stopPositions = startPositionTracker({ rconManager });
  const stopQueueWatchdog = startQueueWatchdog(client, { rconManager });
  const stopCustomEvents = startEventSchedulerLoop({ client, rconManager, intervalMs: 60_000 });
  const stopCommunityFeatures = startCommunityLoop({ client, rconManager, intervalMs: 60_000 });
  const stopLiveMaps = startLiveMapLoop({ client });
  const stopNodeSpawners = startNodeSpawnerLoop({ rconManager });
  const stopRaidAlerts = startRaidAlertLoops({ client, rconManager });
  const stopMintedVotes = startMintedVoteLoop({ client });
  const stopOnboarding = startOnboardingLoop(client, { rconManager });
  const stopGameBroadcast = startGameBroadcastLoop({ rconManager });
  const stopSpawnPoints = startSpawnPointLoop({ rconManager, client });
  const stopSignRebuild = startSignRebuildLoop({ rconManager });
  const stopBoothWatch = startBoothWatch({ rconManager });
  const stopArenaWatch = startArenaWatch({ rconManager });
  const stopQrBroadcasts = startQrBroadcastLoop({ rconManager });
  const stopTheBooth = startTheBoothLoop({ rconManager, client });

  const marketLoop = setInterval(() => {
    settleExpiredAuctions(client).catch((error) => log.warn('Marketplace auction settlement failed', error));
  }, 30_000);
  marketLoop.unref?.();

  const challengeSweeper = setInterval(() => {
    const expired = sweepChallenges();
    if (expired > 0) log.info(`Refunded ${expired} expired challenge(s).`);
  }, 60_000);
  challengeSweeper.unref?.();

  // Poll automation: expire polls on time, refresh their message and post the
  // final tally without waiting for an admin to press End.
  const pollSweeper = setInterval(() => {
    closeExpiredPolls(client).catch((error) => log.warn('Poll automation failed', error));
  }, 60_000);
  pollSweeper.unref?.();

  const firstPollSweep = setTimeout(() => {
    closeExpiredPolls(client).catch((error) => log.warn('Poll automation failed', error));
  }, 15_000);
  firstPollSweep.unref?.();

  // Announcement delivery retries: only the Discord/RCON side that failed is
  // retried, with the backoff stored on the delivery row.
  const deliverySweeper = setInterval(() => {
    sweepAnnouncementRetries({ client, rconManager }).catch((error) => log.warn('Announcement retry failed', error));
  }, 30_000);
  deliverySweeper.unref?.();

  const firstDeliverySweep = setTimeout(() => {
    sweepAnnouncementRetries({ client, rconManager }).catch((error) => log.warn('Announcement retry failed', error));
  }, 20_000);
  firstDeliverySweep.unref?.();

  // Admin Scope temp-bans: check every 60 seconds and unban expired players,
  // then save the console config so the unban survives a restart.
  let adminScopeTempbanSweepRunning = false;
  const sweepAdminScopeTempbans = () => {
    if (adminScopeTempbanSweepRunning) return;
    adminScopeTempbanSweepRunning = true;
    processDueAdminScopeTempbans({ rconManager, client })
      .catch((error) => log.warn('Admin Scope temp-ban sweep failed', error))
      .finally(() => {
        adminScopeTempbanSweepRunning = false;
      });
  };
  const adminScopeTempbanLoop = setInterval(sweepAdminScopeTempbans, 60_000);
  adminScopeTempbanLoop.unref?.();
  const firstAdminScopeTempbanSweep = setTimeout(sweepAdminScopeTempbans, 15_000);
  firstAdminScopeTempbanSweep.unref?.();

  const shopSweep = setInterval(() => {
    runShopMaintenance({ client }).catch((error) => log.warn('Shop maintenance failed', error));
  }, 6 * 3_600_000);
  shopSweep.unref?.();

  // First sweep runs shortly after boot so retention and stalled timers are
  // handled without waiting six hours.
  const firstShopSweep = setTimeout(() => {
    runShopMaintenance({ client }).catch((error) => log.warn('Shop maintenance failed', error));
  }, 60_000);
  firstShopSweep.unref?.();

  // Economy volume alerts: a cheap aggregate per guild, checked every two
  // minutes so a mint or payout spree reaches staff without waiting on a sweep.
  const circulationLoop = setInterval(() => {
    checkAllCirculation({ client }).catch((error) => log.warn('Circulation check failed', error));
  }, 2 * 60_000);
  circulationLoop.unref?.();

  const firstCirculationCheck = setTimeout(() => {
    checkAllCirculation({ client }).catch((error) => log.warn('Circulation check failed', error));
  }, 45_000);
  firstCirculationCheck.unref?.();

  const wipeLoop = setInterval(() => {
    tickWipes({ client, rconManager }).catch((error) => log.warn('Wipe tick failed', error));
  }, 60_000);
  wipeLoop.unref?.();

  // Keep the picture leaderboard in each guild's leaderboard channel current.
  const leaderboardLoop = setInterval(() => {
    refreshLeaderboards({ client }).catch((error) => log.warn('Leaderboard refresh failed', error));
  }, 60_000);
  leaderboardLoop.unref?.();

  const firstLeaderboardRefresh = setTimeout(() => {
    refreshLeaderboards({ client }).catch((error) => log.warn('Leaderboard refresh failed', error));
  }, 20_000);
  firstLeaderboardRefresh.unref?.();

  // Wars end by themselves after seven days: close them and post the score.
  const warExpiryLoop = setInterval(() => {
    expireWars(client).catch((error) => log.warn('War expiry failed', error));
  }, 15 * 60_000);
  warExpiryLoop.unref?.();

  const firstWarExpiry = setTimeout(() => {
    expireWars(client).catch((error) => log.warn('War expiry failed', error));
  }, 90_000);
  firstWarExpiry.unref?.();

  // Automatic kill race: open the join card on its weekly slot, close it on
  // time. A tick every minute keeps the join window and the result exact.
  const autoEventLoop = setInterval(() => {
    createDueAutoEvents({ client }).catch((error) => log.warn('Auto event start failed', error));
    tickAutoEvents({ client }).catch((error) => log.warn('Auto event tick failed', error));
  }, 60_000);
  autoEventLoop.unref?.();

  const firstAutoEventTick = setTimeout(() => {
    createDueAutoEvents({ client }).catch((error) => log.warn('Auto event start failed', error));
    tickAutoEvents({ client }).catch((error) => log.warn('Auto event tick failed', error));
  }, 25_000);
  firstAutoEventTick.unref?.();

  // The competitions channel gets one leaders card per day, edited in place.
  const competitionLoop = setInterval(() => {
    refreshCompetitionBoards(client).catch((error) => log.warn('Competition board failed', error));
  }, 24 * 3_600_000);
  competitionLoop.unref?.();

  const firstCompetitionBoard = setTimeout(() => {
    refreshCompetitionBoards(client).catch((error) => log.warn('Competition board failed', error));
  }, 5 * 60_000);
  firstCompetitionBoard.unref?.();

  // Prize periods: start baselines on first sight, settle once a period elapses.
  const payoutLoop = setInterval(() => {
    runLeaderboardPayouts({ client }).catch((error) => log.warn('Leaderboard payouts failed', error));
  }, 60_000);
  payoutLoop.unref?.();

  const firstPayoutTick = setTimeout(() => {
    runLeaderboardPayouts({ client }).catch((error) => log.warn('Leaderboard payouts failed', error));
  }, 30_000);
  firstPayoutTick.unref?.();

  const firstWipeTick = setTimeout(() => {
    tickWipes({ client, rconManager }).catch((error) => log.warn('Wipe tick failed', error));
  }, 20_000);
  firstWipeTick.unref?.();

  // Snapshot connected player counts so the status panel has live samples
  // even when no connect/disconnect event fires.
  // Events: the automatic gift drop checks every minute; the service decides
  // whether each guild is due.
  const giftLoop = setInterval(() => {
    runGiftDrops({ client, rconManager }).catch((error) => log.warn('Gift drop failed', error));
  }, 60_000);
  giftLoop.unref?.();

  // Skip night: ask each server for `env.time` every 15 s. The service opens
  // voting at night and sends `env.time` when the votes pass.
  const nightLoop = setInterval(() => {
    rconManager.nightSkip.tick().catch((error) => log.warn('Night skip tick failed', error));
  }, 15_000);
  nightLoop.unref?.();

  // Auction-style shop: close due auctions and deliver to the winner. One run
  // at a time: settlement can take longer than the interval when a console is
  // slow, and two runs must never deliver the same auction.
  let settlingAuctions = false;
  const auctionLoop = setInterval(() => {
    if (settlingAuctions) return;
    settlingAuctions = true;
    settleShopAuctions({ client })
      .catch((error) => log.warn('Shop auction settlement failed', error))
      .finally(() => {
        settlingAuctions = false;
      });
  }, 60_000);
  auctionLoop.unref?.();

  // Automatic bounty: the service decides when each guild is due.
  const bountyLoop = setInterval(() => {
    runAutoBounties({ client, rconManager }).catch((error) => log.warn('Auto bounty failed', error));
  }, 60_000);
  bountyLoop.unref?.();

  // ORP domes: one pass a minute moves each dome online -> pending -> protected
  // and deletes a dome that stayed offline past its limit.
  const orpLoop = setInterval(() => {
    runOrpCycle({ rconManager }).catch((error) => log.warn('ORP check failed', error));
  }, 60_000);
  orpLoop.unref?.();
  log.info('ORP checks every 60s.');

  // Neon sign expiration: player signs clean themselves up so the map does not
  // fill with zone dots. 0 disables player expiry, handled by the stored value.
  const signSweep = setInterval(expireSigns, 60_000);
  signSweep.unref?.();
  const firstSignSweep = setTimeout(expireSigns, 10_000);
  firstSignSweep.unref?.();

  // Preview health: one check a day, plus one soon after boot. It only reads
  // the preview channel and tells staff when a card, image or link is missing.
  const previewHealthLoop = setInterval(() => {
    checkPreviewHealth({ client }).catch((error) => log.warn('Preview health check failed', error));
  }, 24 * 3_600_000);
  previewHealthLoop.unref?.();
  const firstPreviewHealth = setTimeout(() => {
    checkPreviewHealth({ client }).catch((error) => log.warn('Preview health check failed', error));
  }, 90_000);
  firstPreviewHealth.unref?.();

  // Retention: drop history rows older than RETENTION_DAYS once a day.
  const retentionLoop = setInterval(() => {
    runRetention();
  }, 24 * 3_600_000);
  retentionLoop.unref?.();

  const firstRetention = setTimeout(() => {
    runRetention();
  }, 5 * 60_000);
  firstRetention.unref?.();

  // Login streak: a day counts from real session time, so a short sweep is
  // enough. It only fetches a member when a milestone is reached.
  const stopLoginStreak = startLoginStreakLoop(client);

  const statusLoop = setInterval(() => {
    for (const connection of rconManager.connections.values()) {
      if (!connection.connected) continue;
      recordStatus({
        guildId: connection.guildId,
        serverId: connection.serverId,
        status: 'online',
        players: rconManager.onlineCount(connection.serverId),
      });
    }
  }, 5 * 60_000);
  statusLoop.unref?.();

  // Another process can write guild_settings directly. Reload the in-memory settings
  // cache when the newest write timestamp changes so edits apply without a restart.
  let settingsStamp = '';
  const settingsWatch = setInterval(() => {
    const rows = getDb()
      .prepare('SELECT guild_id, MAX(updated_at) AS stamp FROM guild_settings GROUP BY guild_id')
      .all();
    const next = rows.map((row) => `${row.guild_id}:${row.stamp}`).join('|');
    if (settingsStamp && next !== settingsStamp) invalidateSettingsCache();
    settingsStamp = next;
  }, 30_000);
  settingsWatch.unref?.();

  log.info('Background jobs running.');

  return {
    rconManager,
    scheduler,
    stop: async () => {
      stopping = true;
      stopLoginStreak();
      clearInterval(challengeSweeper);
      clearInterval(pollSweeper);
      clearTimeout(firstPollSweep);
      clearInterval(deliverySweeper);
      clearTimeout(firstDeliverySweep);
      clearInterval(adminScopeTempbanLoop);
      clearTimeout(firstAdminScopeTempbanSweep);
      clearInterval(shopSweep);
      clearTimeout(firstShopSweep);
      clearInterval(wipeLoop);
      clearTimeout(firstWipeTick);
      clearInterval(leaderboardLoop);
      clearTimeout(firstLeaderboardRefresh);
      clearInterval(payoutLoop);
      clearTimeout(firstPayoutTick);
      clearInterval(circulationLoop);
      clearTimeout(firstCirculationCheck);
      clearInterval(statusLoop);
      clearInterval(retentionLoop);
      clearTimeout(firstRetention);
      clearInterval(analyticsFlush);
      clearInterval(sampleLoop);
      clearTimeout(firstSample);
      clearInterval(dropOffLoop);
      clearTimeout(firstDropOff);
      clearInterval(partnerRoleLoop);
      clearTimeout(firstPartnerRoles);
      clearInterval(iconCardLoop);
      clearInterval(iconFreshnessLoop);
      clearTimeout(firstIconFreshness);
      clearInterval(previewHealthLoop);
      clearTimeout(firstPreviewHealth);
      clearTimeout(firstIconRefresh);
      flushAnalytics();
      clearInterval(giftLoop);
      clearInterval(nightLoop);
      clearInterval(bountyLoop);
      clearInterval(auctionLoop);
      clearInterval(settingsWatch);
      clearInterval(marketLoop);
      clearInterval(signSweep);
      clearTimeout(firstSignSweep);
      stopZoneQueues();
      stopOnboarding();
      stopGameBroadcast();
      stopSpawnPoints();
      stopSignRebuild();
      stopBoothWatch();
      stopArenaWatch();
      stopQrBroadcasts();
      stopPlaytime();
      stopStats();
      stopPositions();
      stopQueueWatchdog();
      stopCustomEvents();
      stopCommunityFeatures();
      stopLiveMaps();
      stopNodeSpawners();
      stopRaidAlerts();
      stopMintedVotes();
      stopGlobalKillfeed();
      stopCrashLoop();
      scheduler?.stop();
      rconManager?.shutdown();
      log.info('Background jobs stopped.');
    },
  };
}
