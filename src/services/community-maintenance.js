import { createLogger } from '../core/logger.js';
import { expireContracts } from './contract-service.js';
import { expireEventRequests } from './event-queue-service.js';
import { tickWarMap } from './war-map-service.js';
import { tickAdaptiveDirector } from './adaptive-director-service.js';
import { deliverJourneyRewards, tickJourneySeasons } from './journey-service.js';

const log = createLogger('community');

/** Runs every minute: expires escrowed jobs, pays war-map holds and runs the director. */
export async function tickCommunityFeatures({ client = null, rconManager = null, now = Date.now(), onlineCount = null } = {}) {
  let contractsExpired = 0;
  let requestsExpired = 0;
  let warMap = { updated: 0, paid: 0 };
  try {
    contractsExpired = expireContracts({ now });
  } catch (error) {
    log.warn(`Contract expiry failed: ${error.message}`);
  }
  try {
    requestsExpired = expireEventRequests({ now });
  } catch (error) {
    log.warn(`Event request expiry failed: ${error.message}`);
  }
  try {
    warMap = tickWarMap({ now });
  } catch (error) {
    log.warn(`War map tick failed: ${error.message}`);
  }
  let director = { checked: 0, started: [] };
  try {
    director = await tickAdaptiveDirector({ client, rconManager, now, onlineCount });
  } catch (error) {
    log.warn(`Adaptive director tick failed: ${error.message}`);
  }
  let journey = { started: [], ended: [], rewards: null };
  try {
    const seasons = tickJourneySeasons({ now });
    const rewards = await deliverJourneyRewards({ client, now, limit: 25 });
    journey = { ...seasons, rewards };
  } catch (error) {
    log.warn(`Astro Journey tick failed: ${error.message}`);
  }
  return { contractsExpired, requestsExpired, warMap, director, journey };
}

/** Background loop for the 60-second community maintenance tick. */
export function startCommunityLoop({ client = null, rconManager = null, intervalMs = 60_000 } = {}) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await tickCommunityFeatures({ client, rconManager, now: Date.now() });
    } catch (error) {
      log.warn(`Community tick failed: ${error.message}`);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  const first = setTimeout(tick, 12_000);
  first.unref?.();
  return () => {
    clearInterval(timer);
    clearTimeout(first);
  };
}
