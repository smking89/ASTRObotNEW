import { getDb } from '../src/db/index.js';
import { ensureGuild } from '../src/db/repositories/guilds.js';
import { upsertLink } from '../src/db/repositories/links.js';
import { createTeam, addMember } from '../src/db/repositories/teams.js';
import { balances } from '../src/services/economy-service.js';
import {
  JOURNEY_MISSION_TYPES,
  JOURNEY_PAGES,
  addJourneyReward,
  adminAdjustMissionProgress,
  applyCatchUpProgress,
  archiveJourneySeason,
  createJourneyCommunity,
  createJourneyMission,
  createJourneySeason,
  deleteJourneyMission,
  deliverJourneyRewards,
  duplicateJourneyMission,
  endJourneySeason,
  generateDynamicMissions,
  getActiveJourneySeason,
  getJourneyMission,
  getJourneyPassport,
  getJourneySeason,
  getJourneySettings,
  getJourneyStreak,
  ingestJourneyProviderLine,
  journeyLeaderboard,
  journeyMissionBoard,
  journeyProviderStatus,
  journeySeasonArchive,
  journeySummary,
  listJourneyAudit,
  listJourneyCommunity,
  listJourneyMissions,
  listJourneyRewards,
  listJourneyRewardClaims,
  listJourneySeasons,
  listJourneyStamps,
  normalizeJourneyEvent,
  publishJourneySeason,
  recordJourneyEvent,
  supportedJourneyEvents,
  supportedJourneyMissionTypes,
  tickJourneySeasons,
  updateJourneyMission,
  updateJourneySeason,
} from '../src/services/journey-service.js';
import { renderMissionCard, renderPassportCard, renderStampArt, renderStampPage } from '../src/services/journey-render.js';
import passportPanel from '../src/panels/passport.js';
import journeyPanel from '../src/panels/journey.js';
import missionsPanel from '../src/panels/missions.js';
import seasonPanel from '../src/panels/season.js';
import seasonLeaderboardPanel from '../src/panels/seasonleaderboard.js';
import journeyAdminPanel from '../src/panels/journey-admin.js';
import journeyComponent from '../src/components/journey.js';
import navComponent from '../src/components/navigation.js';
import { ValidationError } from '../src/core/errors.js';
import { payloadLimitIssues } from '../src/ui/limits.js';
import { parseCustomId } from '../src/ui/components.js';

const GUILD = '930000000000000301';
const ADMIN = '330000000000000301';
const PLAYER = '330000000000000302';
const PLAYER2 = '330000000000000303';
const ROLE = '330000000000000399';
const NOW = Math.floor(Date.now() / 60_000) * 60_000;
const DAY = 86_400_000;

function makeCtx({ userId = PLAYER, grants = new Set(['player']), client = null } = {}) {
  return {
    guildId: GUILD,
    userId,
    grants,
    guild: null,
    member: { displayName: 'Journey Player' },
    user: { id: userId, username: 'journeyplayer' },
    client,
    isComponent: false,
    isModal: false,
    fields: null,
    panelCalls: [],
    modalCalls: [],
    option(name) {
      if (this.isModal && this.fields) return this.fields[name] ?? null;
      return null;
    },
    async panel(id, params) {
      this.panelCalls.push({ id, params });
      return { id, params };
    },
    async modal(builder) {
      this.modalCalls.push(builder);
      return { modal: true };
    },
    async reply() {},
    async edit() {},
    async update() {},
    async defer() {},
    async deferUpdate() {},
    async followUp() {},
  };
}

function png(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length > 100 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
}

function refreshButtonId(payload) {
  for (const rowItem of payload.components ?? []) {
    const json = typeof rowItem.toJSON === 'function' ? rowItem.toJSON() : rowItem;
    for (const component of json.components ?? []) {
      if (String(component.custom_id ?? '').startsWith('ab:nav:refresh:')) return component.custom_id;
    }
  }
  return null;
}

export async function testJourney() {
  let checks = 0;
  const ok = (condition, message) => {
    if (!condition) throw new Error(message);
    checks += 1;
  };
  const okAsync = async (message, work) => {
    try {
      await work();
    } catch (error) {
      throw new Error(`${message}: ${error.message}`);
    }
    checks += 1;
  };

  ensureGuild({ id: GUILD, name: 'Journey Test' });
  upsertLink({ guildId: GUILD, userId: PLAYER, platform: 'xbox', gamertag: 'JourneyPlayer' });
  upsertLink({ guildId: GUILD, userId: PLAYER2, platform: 'playstation', gamertag: 'JourneyTwo' });
  let walletBefore = 0;

  /* 1. Create and publish a season. */
  const draft = createJourneySeason({
    guildId: GUILD,
    name: 'Astro Dawn',
    theme: 'First Light',
    description: 'Season one of the Astro Journey test.',
    startAt: NOW - DAY,
    endAt: NOW + 30 * DAY,
    totalLevels: 5,
    pointsPerLevel: 100,
    actorId: ADMIN,
    now: NOW,
  });
  ok(draft.status === 'draft' && draft.seasonNumber === 1 && draft.totalLevels === 5, 'season create did not store a draft season');
  const published = publishJourneySeason({ guildId: GUILD, seasonId: draft.id, actorId: ADMIN, now: NOW });
  ok(published.status === 'active' && published.publishedAt === NOW, 'season publish did not activate the season');
  ok(getActiveJourneySeason(GUILD, NOW)?.id === draft.id, 'active season lookup failed');
  let secondBlocked = false;
  try {
    const clash = createJourneySeason({
      guildId: GUILD,
      name: 'Clash Season',
      seasonNumber: 9,
      startAt: NOW,
      endAt: NOW + 10 * DAY,
      actorId: ADMIN,
      now: NOW,
    });
    publishJourneySeason({ guildId: GUILD, seasonId: clash.id, actorId: ADMIN, now: NOW });
  } catch {
    secondBlocked = true;
  }
  ok(secondBlocked, 'two overlapping seasons were allowed to be active');
  ok(listJourneySeasons(GUILD).length >= 1, 'season list failed');

  /* 2. Create and edit missions; builder rules and unsupported types. */
  const eventMission = createJourneyMission({
    guildId: GUILD,
    seasonId: draft.id,
    title: 'First Steps',
    description: 'Join two official events.',
    category: 'event',
    missionType: 'event_complete',
    target: 2,
    points: 150,
    rarity: 'silver',
    schedule: 'season',
    actorId: ADMIN,
    now: NOW,
  });
  ok(eventMission.eventType === 'event_join' && eventMission.target === 2, 'event mission did not inherit the verified event type');
  const edited = updateJourneyMission({
    guildId: GUILD,
    missionId: eventMission.id,
    patch: { description: 'Join two official server events.', requirementText: 'Join 2 verified official events' },
    actorId: ADMIN,
    now: NOW,
  });
  ok(edited.description.includes('official server events') && edited.version === undefined, 'mission edit failed');
  let unsupportedBlocked = false;
  try {
    createJourneyMission({
      guildId: GUILD,
      seasonId: draft.id,
      title: 'Hold The Zone',
      category: 'hot_zone',
      missionType: 'hot_zone_hold',
      target: 10,
      points: 100,
      actorId: ADMIN,
      now: NOW,
    });
  } catch (error) {
    unsupportedBlocked = error instanceof ValidationError && /not tracked|occupancy/i.test(error.message);
  }
  ok(unsupportedBlocked, 'unsupported hot-zone hold mission was accepted');
  ok(JOURNEY_MISSION_TYPES.hot_zone_enter.supported === false && JOURNEY_MISSION_TYPES.hot_zone_defend.supported === false, 'unsupported hot-zone mission types must stay disabled');
  ok(!supportedJourneyMissionTypes().some((entry) => entry.id === 'hot_zone_hold'), 'builder list exposed an unsupported mission type');
  let placementBlocked = false;
  try {
    createJourneyMission({
      guildId: GUILD,
      seasonId: draft.id,
      title: 'Second Place',
      category: 'championship',
      missionType: 'tournament_placement',
      minPlacement: 2,
      target: 1,
      points: 100,
      actorId: ADMIN,
      now: NOW,
    });
  } catch {
    placementBlocked = true;
  }
  ok(placementBlocked, 'unverified tournament placement was accepted');

  const treasureMission = createJourneyMission({
    guildId: GUILD,
    seasonId: draft.id,
    title: 'Treasure Seeker',
    category: 'treasure',
    missionType: 'treasure_claim',
    target: 1,
    points: 60,
    rarity: 'gold',
    actorId: ADMIN,
    now: NOW,
  });
  const sequenceMission = createJourneyMission({
    guildId: GUILD,
    seasonId: draft.id,
    title: 'Opening Chain',
    category: 'championship',
    missionType: 'mission_sequence',
    sequence: [eventMission.id, treasureMission.id],
    target: 2,
    points: 200,
    rarity: 'holographic',
    actorId: ADMIN,
    now: NOW,
  });
  ok(sequenceMission.sequence.length === 2 && sequenceMission.eventType === null, 'sequence mission was not saved');
  const dailyMission = createJourneyMission({
    guildId: GUILD,
    seasonId: draft.id,
    title: 'Daily Event',
    category: 'special_event',
    missionType: 'event_complete',
    target: 1,
    points: 10,
    schedule: 'daily',
    rarity: 'bronze',
    actorId: ADMIN,
    now: NOW,
  });
  const copy = duplicateJourneyMission({ guildId: GUILD, missionId: eventMission.id, actorId: ADMIN, now: NOW });
  ok(copy.enabled === false && copy.title.includes('copy'), 'mission duplicate did not create a disabled copy');
  const removedCopy = deleteJourneyMission({ guildId: GUILD, missionId: copy.id, actorId: ADMIN, now: NOW });
  ok(removedCopy.id === copy.id && !getJourneyMission(GUILD, copy.id), 'safe mission delete failed');
  const childMission = createJourneyMission({
    guildId: GUILD,
    seasonId: draft.id,
    title: 'Linked Child',
    category: 'event',
    missionType: 'event_complete',
    target: 1,
    points: 10,
    actorId: ADMIN,
    now: NOW,
  });
  const parentMission = createJourneyMission({
    guildId: GUILD,
    seasonId: draft.id,
    title: 'Linked Sequence',
    category: 'special_event',
    missionType: 'mission_sequence',
    sequence: [childMission.id],
    target: 1,
    points: 20,
    actorId: ADMIN,
    now: NOW,
  });
  let linkedDeleteBlocked = false;
  try {
    deleteJourneyMission({ guildId: GUILD, missionId: childMission.id, actorId: ADMIN, now: NOW });
  } catch (error) {
    linkedDeleteBlocked = error instanceof ValidationError && /sequence/i.test(error.message);
  }
  ok(linkedDeleteBlocked && Boolean(getJourneyMission(GUILD, childMission.id)), 'mission used by a sequence was deleted');
  const removedParent = deleteJourneyMission({ guildId: GUILD, missionId: parentMission.id, actorId: ADMIN, now: NOW });
  const removedChild = deleteJourneyMission({ guildId: GUILD, missionId: childMission.id, actorId: ADMIN, now: NOW });
  ok(removedParent.id === parentMission.id && removedChild.id === childMission.id, 'linked sequence cleanup failed');

  const team = createTeam({ guildId: GUILD, name: 'Journey Team', tag: 'JRN', ownerId: PLAYER });
  addMember(team.id, GUILD, PLAYER2, 'member');
  const teamMission = createJourneyMission({
    guildId: GUILD,
    seasonId: draft.id,
    title: 'Team Push',
    category: 'team',
    missionType: 'team_objective',
    eventType: 'event_join',
    target: 2,
    points: 70,
    rarity: 'platinum',
    actorId: ADMIN,
    now: NOW,
  });
  ok(teamMission.teamMode === true, 'team objective mission did not set team mode');

  /* 3. Issue a player passport. */
  const summaryBefore = journeySummary({ guildId: GUILD, userId: PLAYER, now: NOW });
  const passport = summaryBefore.passport;
  ok(passport && /^AJ-01-[A-F0-9]{8}$/.test(passport.passportNo), `passport was not issued: ${JSON.stringify(passport)}`);
  ok(passport.level === 1 && passport.points === 0, 'new passport did not start at level 1 with 0 points');
  ok(summaryBefore.link?.gamertag === 'JourneyPlayer' && summaryBefore.level.totalLevels === 5, 'passport summary is missing identity or season levels');

  /* Rewards for the failure and retry test. */
  const roleReward = addJourneyReward({
    guildId: GUILD,
    seasonId: draft.id,
    level: 2,
    name: 'Season Role',
    rewardType: 'role',
    rewardValue: ROLE,
    actorId: ADMIN,
    now: NOW,
  });
  const frameReward = addJourneyReward({
    guildId: GUILD,
    seasonId: draft.id,
    level: 2,
    name: 'Astro Frame',
    rewardType: 'profile_frame',
    rewardValue: 'frame-astro',
    actorId: ADMIN,
    now: NOW,
  });
  ok(listJourneyRewards(GUILD, draft.id).length === 2 && roleReward.level === 2 && frameReward.rewardType === 'profile_frame', 'milestone rewards were not saved');

  /* 4-7. Verified event, progress, stamp, progression. */
  walletBefore = balances(GUILD, PLAYER).wallet;
  const firstEvent = recordJourneyEvent(
    {
      eventId: 'journey-evt-1',
      guildId: GUILD,
      eventType: 'event_join',
      playerId: PLAYER,
      eventStartAt: NOW,
      eventCompletedAt: NOW,
      source: 'custom_event',
    },
    { now: NOW },
  );
  ok(firstEvent.recorded && firstEvent.applied && firstEvent.seasonId === draft.id, `verified event was not stored or applied: ${JSON.stringify(firstEvent)}`);
  ok(!firstEvent.stamps.some((stamp) => stamp.missionId === eventMission.id), 'mission completed too early');
  let board = journeyMissionBoard({ guildId: GUILD, userId: PLAYER, now: NOW });
  ok(board.missions.find((entry) => entry.id === eventMission.id)?.progress === 1, 'mission progress did not update after one event');

  const secondEvent = recordJourneyEvent(
    {
      eventId: 'journey-evt-2',
      guildId: GUILD,
      eventType: 'event_join',
      playerId: PLAYER,
      eventStartAt: NOW + 1000,
      eventCompletedAt: NOW + 1000,
      source: 'custom_event',
    },
    { now: NOW + 1000 },
  );
  ok(secondEvent.recorded && secondEvent.stamps.some((stamp) => stamp.missionId === eventMission.id), 'mission completion did not award a stamp');
  ok(secondEvent.stamps.some((stamp) => stamp.missionId === teamMission.id), 'team mission did not award stamps to team members');
  const stampsAfter = listJourneyStamps({ guildId: GUILD, userId: PLAYER, seasonId: draft.id });
  ok(stampsAfter.some((stamp) => stamp.missionId === eventMission.id && stamp.rarity === 'silver'), 'passport stamp is missing mission rarity');
  board = journeyMissionBoard({ guildId: GUILD, userId: PLAYER, now: NOW + 1000 });
  const completedMission = board.missions.find((entry) => entry.id === eventMission.id);
  ok(completedMission?.status === 'completed' && completedMission.progress === 2, 'mission did not show as completed');
  let playerPassport = getJourneyPassport(GUILD, draft.id, PLAYER);
  ok(playerPassport.points === 230 && playerPassport.level === 3, `season progression did not advance: ${JSON.stringify(playerPassport)}`);
  ok(balances(GUILD, PLAYER).wallet === walletBefore, 'journey points changed the coin wallet');
  ok(listJourneyStamps({ guildId: GUILD, userId: PLAYER, seasonId: draft.id }).length >= 1, 'stamps are not stored permanently');

  /* 9. Reject duplicate and 10. unverified events. */
  const duplicate = recordJourneyEvent(
    {
      eventId: 'journey-evt-2',
      guildId: GUILD,
      eventType: 'event_join',
      playerId: PLAYER,
      eventCompletedAt: NOW + 1000,
      source: 'custom_event',
    },
    { now: NOW + 1000 },
  );
  ok(duplicate.duplicate === true && duplicate.recorded === false, 'duplicate event id was not rejected');
  const duplicateStampCount = listJourneyStamps({ guildId: GUILD, userId: PLAYER, seasonId: draft.id }).length;
  const afterDuplicateBoard = journeyMissionBoard({ guildId: GUILD, userId: PLAYER, now: NOW + 1000 });
  ok(afterDuplicateBoard.missions.find((entry) => entry.id === eventMission.id).progress === 2, 'duplicate event changed mission progress');
  ok(duplicateStampCount === listJourneyStamps({ guildId: GUILD, userId: PLAYER, seasonId: draft.id }).length, 'duplicate event changed stamps');

  const unverified = recordJourneyEvent({
    eventId: 'journey-evt-unverified',
    guildId: GUILD,
    eventType: 'event_join',
    playerId: PLAYER,
    verificationStatus: 'pending',
    eventCompletedAt: NOW,
    source: 'custom_event',
  });
  ok(unverified.rejected && /not verified/i.test(unverified.reason), 'unverified event was accepted');
  const mismatch = recordJourneyEvent(
    {
      eventId: 'journey-evt-mismatch',
      guildId: GUILD,
      eventType: 'event_join',
      playerId: PLAYER2,
      gamertag: 'JourneyPlayer',
      eventCompletedAt: NOW,
      source: 'rcon',
    },
    { now: NOW },
  );
  ok(mismatch.rejected && /another player/i.test(mismatch.reason), 'ownership check did not reject a mismatched gamertag');
  const missingLink = recordJourneyEvent(
    {
      eventId: 'journey-evt-unlinked',
      guildId: GUILD,
      eventType: 'event_join',
      gamertag: 'NotLinkedTag',
      eventCompletedAt: NOW,
      source: 'rcon',
    },
    { now: NOW },
  );
  ok(missingLink.rejected && /not linked/i.test(missingLink.reason), 'unlinked gamertag was accepted from the console source');
  const normalizedBadType = normalizeJourneyEvent({ guildId: GUILD, eventType: 'hot_zone_hold', playerId: PLAYER, source: 'custom_event' });
  ok(!normalizedBadType.ok && /unsupported/i.test(normalizedBadType.reason), 'normalizer accepted an unsupported event type');

  /* 11. Reward delivery failure and retry. */
  const claims = listJourneyRewardClaims(GUILD, { seasonId: draft.id, userId: PLAYER });
  ok(claims.length === 2 && claims.every((claim) => claim.status === 'pending'), 'milestone claims were not created idempotently');
  const addedRoles = [];
  const failingClient = {
    guilds: {
      cache: new Map([[GUILD, { members: { cache: new Map(), fetch: async () => ({ roles: { cache: new Map(), add: async () => { throw new Error('missing permissions'); } } }) } }]]),
    },
  };
  const firstDelivery = await deliverJourneyRewards({ guildId: GUILD, userId: PLAYER, client: failingClient, now: NOW + 1000 });
  ok(firstDelivery.attempted === 2 && firstDelivery.delivered === 1 && firstDelivery.failed === 1, `reward delivery result is wrong: ${JSON.stringify(firstDelivery)}`);
  let afterFail = listJourneyRewardClaims(GUILD, { seasonId: draft.id, userId: PLAYER });
  const failedRole = afterFail.find((claim) => claim.rewardId === roleReward.id);
  const deliveredFrame = afterFail.find((claim) => claim.rewardId === frameReward.id);
  ok(failedRole.status === 'failed' && failedRole.lastError.includes('missing permissions') && failedRole.attempts === 1, 'failed role delivery was not preserved');
  ok(deliveredFrame.status === 'delivered' && deliveredFrame.deliveredAt, 'cosmetic reward was not delivered');
  const workingClient = {
    guilds: {
      cache: new Map([
        [
          GUILD,
          {
            members: {
              cache: new Map(),
              fetch: async () => ({ roles: { cache: new Map(), add: async (roleId) => addedRoles.push(roleId) } }),
            },
          },
        ],
      ]),
    },
  };
  const retry = await deliverJourneyRewards({ guildId: GUILD, userId: PLAYER, client: workingClient, now: NOW + 10 * 60_000 });
  ok(retry.attempted === 1 && retry.delivered === 1 && addedRoles.includes(ROLE), 'failed reward retry did not deliver the role');
  const repeatRetry = await deliverJourneyRewards({ guildId: GUILD, userId: PLAYER, client: workingClient, now: NOW + 20 * 60_000, force: true });
  ok(repeatRetry.attempted === 0 && addedRoles.length === 1, 'reward retry paid the role twice');
  afterFail = listJourneyRewardClaims(GUILD, { seasonId: draft.id, userId: PLAYER });
  ok(afterFail.every((claim) => claim.status === 'delivered'), 'claims did not finish delivered');

  /* Treasure, sequence, team, daily schedule, community. */
  const treasureEvent = recordJourneyEvent(
    {
      eventId: 'journey-evt-treasure',
      guildId: GUILD,
      eventType: 'treasure_claim',
      playerId: PLAYER,
      eventCompletedAt: NOW + 2000,
      source: 'custom_event',
    },
    { now: NOW + 2000 },
  );
  ok(treasureEvent.stamps.some((stamp) => stamp.missionId === treasureMission.id), 'treasure mission did not award a stamp');
  ok(treasureEvent.stamps.some((stamp) => stamp.missionId === sequenceMission.id), 'mission sequence did not complete');
  const teamStampsForPlayer2 = listJourneyStamps({ guildId: GUILD, userId: PLAYER2, seasonId: draft.id });
  ok(teamStampsForPlayer2.some((stamp) => stamp.missionId === teamMission.id), 'team mission did not reward the other team member');
  playerPassport = getJourneyPassport(GUILD, draft.id, PLAYER);
  ok(playerPassport.level >= 3 && playerPassport.points >= 490, `sequence points/levels are wrong: ${JSON.stringify(playerPassport)}`);

  recordJourneyEvent(
    {
      eventId: 'journey-evt-daily-1',
      guildId: GUILD,
      eventType: 'event_join',
      playerId: PLAYER,
      eventCompletedAt: NOW + 3000,
      source: 'custom_event',
    },
    { now: NOW + 3000 },
  );
  recordJourneyEvent(
    {
      eventId: 'journey-evt-daily-2',
      guildId: GUILD,
      eventType: 'event_join',
      playerId: PLAYER,
      eventCompletedAt: NOW + DAY + 3000,
      source: 'custom_event',
    },
    { now: NOW + DAY + 3000 },
  );
  const dailyStamps = listJourneyStamps({ guildId: GUILD, userId: PLAYER, seasonId: draft.id }).filter((stamp) => stamp.missionId === dailyMission.id);
  ok(dailyStamps.length === 2, `daily mission did not refresh on the next reset: ${dailyStamps.length}`);
  const streak = getJourneyStreak(GUILD, draft.id, PLAYER, 'daily');
  ok(streak.current >= 2 && streak.best >= 2, 'daily mission streak did not grow');
  let deleteBlocked = false;
  try {
    deleteJourneyMission({ guildId: GUILD, missionId: eventMission.id, actorId: ADMIN, now: NOW });
  } catch (error) {
    deleteBlocked = error instanceof ValidationError && /Disable it instead/i.test(error.message);
  }
  ok(deleteBlocked, 'mission with progress was deleted');

  const community = createJourneyCommunity({
    guildId: GUILD,
    seasonId: draft.id,
    title: 'Treasure Rush',
    eventType: 'treasure_claim',
    target: 2,
    rewardType: 'title',
    rewardName: 'Treasure Patron',
    rewardValue: 'Treasure Patron',
    actorId: ADMIN,
    now: NOW,
  });
  let communityUnsupported = false;
  try {
    createJourneyCommunity({
      guildId: GUILD,
      seasonId: draft.id,
      title: 'Hold Minutes',
      eventType: 'hot_zone_hold',
      target: 100,
      actorId: ADMIN,
      now: NOW,
    });
  } catch {
    communityUnsupported = true;
  }
  ok(communityUnsupported, 'community milestone accepted an unverified objective');
  recordJourneyEvent(
    {
      eventId: 'journey-evt-community-1',
      guildId: GUILD,
      eventType: 'treasure_claim',
      playerId: PLAYER2,
      eventCompletedAt: NOW + 4000,
      source: 'custom_event',
    },
    { now: NOW + 4000 },
  );
  let communityRow = listJourneyCommunity(GUILD, { seasonId: draft.id }).find((row) => row.id === community.id);
  ok(communityRow.current === 1 && !communityRow.reached, 'community progress did not count the first event');
  recordJourneyEvent(
    {
      eventId: 'journey-evt-community-1',
      guildId: GUILD,
      eventType: 'treasure_claim',
      playerId: PLAYER2,
      eventCompletedAt: NOW + 4000,
      source: 'custom_event',
    },
    { now: NOW + 4000 },
  );
  communityRow = listJourneyCommunity(GUILD, { seasonId: draft.id }).find((row) => row.id === community.id);
  ok(communityRow.current === 1, 'duplicate event added to the community milestone');
  recordJourneyEvent(
    {
      eventId: 'journey-evt-community-2',
      guildId: GUILD,
      eventType: 'treasure_claim',
      playerId: PLAYER,
      eventCompletedAt: NOW + 5000,
      source: 'custom_event',
    },
    { now: NOW + 5000 },
  );
  communityRow = listJourneyCommunity(GUILD, { seasonId: draft.id }).find((row) => row.id === community.id);
  ok(communityRow.current >= 2 && communityRow.reached && communityRow.contributors >= 2, 'community milestone did not complete');
  await deliverJourneyRewards({ guildId: GUILD, userId: PLAYER2, now: NOW + 6000, force: true });
  const communityClaims = listJourneyRewardClaims(GUILD, { seasonId: draft.id, userId: PLAYER2 }).filter((claim) => claim.source === 'community');
  ok(communityClaims.length === 1 && communityClaims[0].status === 'delivered' && communityClaims[0].rewardName === 'Treasure Patron', 'community reward was not awarded once');

  /* 14. Shared data across service, panels and leaderboard. */
  const leaderboard = journeyLeaderboard(GUILD, { seasonId: draft.id, now: NOW + 6000 });
  ok(leaderboard.entries.length >= 2 && leaderboard.entries[0].userId === PLAYER, `leaderboard rank is wrong: ${JSON.stringify(leaderboard.entries)}`);
  const playerCtx = makeCtx({ userId: PLAYER });
  for (const [name, panel, params] of [
    ['passport', passportPanel, {}],
    ['passport page 2', passportPanel, { page: 2 }],
    ['journey', journeyPanel, {}],
    ['missions', missionsPanel, { mission: eventMission.id }],
    ['season', seasonPanel, {}],
    ['leaderboard', seasonLeaderboardPanel, { season: draft.id }],
  ]) {
    const payload = await panel.render({ ctx: playerCtx, params });
    const issues = payloadLimitIssues(payload, name);
    ok(issues.length === 0, `${name} panel payload issue: ${issues.join(', ')}`);
    if (name === 'passport') {
      ok(payload.files?.length === 1 && JSON.stringify(payload.embeds).includes(passport.passportNo), 'passport panel does not show the shared passport record');
    }
    if (name === 'journey') ok(JSON.stringify(payload.embeds).includes('Level'), 'journey panel does not show level progression');
    if (name === 'missions') ok(payload.files?.length === 1 && JSON.stringify(payload.embeds).includes('First Steps'), 'missions panel does not show the selected card');
    if (name === 'season') ok(JSON.stringify(payload.embeds).includes('Astro Dawn'), 'season panel does not show the season');
    if (name === 'leaderboard') ok(JSON.stringify(payload.embeds).includes(PLAYER), 'leaderboard panel does not show the ranked player');
  }
  const card = await renderPassportCard({
    season: draft,
    passport,
    user: { displayName: 'Journey Player', username: 'journeyplayer' },
    gamertag: 'JourneyPlayer',
    platform: 'xbox',
    level: summaryBefore.level,
    completions: 1,
    stamps: 2,
  });
  ok(png(card), 'passport card renderer did not return a PNG');
  ok(png(renderMissionCard({ mission: eventMission, progress: 2, required: 2, status: 'completed', seasonName: 'Astro Dawn' })), 'mission card renderer did not return a PNG');
  ok(png(renderStampPage({ title: 'Event stamps', stamps: stampsAfter })), 'stamp page renderer did not return a PNG');
  ok(png(renderStampArt({ rarity: 'holographic', category: 'event', name: 'First Steps' })), 'stamp art renderer did not return a PNG');

  /* GPORTAL and Nitrado adapters stay honest until verified. */
  const providers = journeyProviderStatus();
  ok(providers.find((entry) => entry.id === 'gportal')?.journeyReady === false && providers.find((entry) => entry.id === 'nitrado')?.journeyReady === false, 'unverified providers were reported as ready');
  for (const provider of ['gportal', 'nitrado']) {
    const rejected = normalizeJourneyEvent({ guildId: GUILD, eventType: 'event_join', playerId: PLAYER, eventCompletedAt: NOW, source: provider });
    ok(!rejected.ok && /not verified/i.test(rejected.reason), `${provider} event was accepted while the adapter is unverified`);
    const line = ingestJourneyProviderLine(provider, 'Player joined', { event: { guildId: GUILD, eventType: 'event_join', playerId: PLAYER, eventCompletedAt: NOW } });
    ok(line.recorded === false && /not verified/i.test(line.reason ?? ''), `${provider} line ingestion did not reject an unverified provider`);
  }

  /* 15. Admin permissions, manual correction audit and builder UI. */
  let nonAdminBlocked = false;
  const rivalCtx = makeCtx({ userId: PLAYER, grants: new Set(['player']) });
  try {
    await journeyComponent.execute({ ...rivalCtx, args: ['newseason'], isModal: false });
  } catch (error) {
    nonAdminBlocked = error instanceof ValidationError && /administrators/i.test(error.message);
  }
  ok(nonAdminBlocked, 'non-admin accessed the season builder');

  const adminCtx = makeCtx({ userId: ADMIN, grants: new Set(['player', 'admin', 'restricted']) });
  for (const [view, params] of [
    ['seasons', {}],
    ['missions', { season: draft.id }],
    ['rewards', { season: draft.id }],
    ['community', { season: draft.id }],
    ['audit', {}],
    ['corrections', { season: draft.id }],
  ]) {
    const payload = await journeyAdminPanel.render({ ctx: adminCtx, params: { view, ...params } });
    const issues = payloadLimitIssues(payload, `journey admin ${view}`);
    ok(issues.length === 0, `journey admin ${view} payload issue: ${issues.join(', ')}`);
  }
  const blockedPanel = await journeyAdminPanel.render({ ctx: rivalCtx, params: { view: 'seasons' } });
  ok(JSON.stringify(blockedPanel.embeds).includes('administrators'), 'admin panel did not block non-admins');
  const firstReward = listJourneyRewards(GUILD, draft.id)[0];
  const refreshCases = [
    { view: 'seasons', params: { view: 'seasons', season: draft.id }, expected: { view: 'seasons', season: draft.id } },
    {
      view: 'missions',
      params: { view: 'missions', season: draft.id, mission: sequenceMission.id },
      expected: { view: 'missions', season: draft.id, mission: sequenceMission.id },
    },
    {
      view: 'rewards',
      params: { view: 'rewards', season: draft.id, reward: firstReward.id },
      expected: { view: 'rewards', season: draft.id, reward: firstReward.id },
    },
    {
      view: 'community',
      params: { view: 'community', season: draft.id, milestone: community.id },
      expected: { view: 'community', season: draft.id, milestone: community.id },
    },
    { view: 'audit', params: { view: 'audit' }, expected: { view: 'audit', season: draft.id } },
    {
      view: 'corrections',
      params: { view: 'corrections', season: draft.id, mission: sequenceMission.id, user: PLAYER },
      expected: { view: 'corrections', mission: sequenceMission.id, user: PLAYER },
    },
  ];
  for (const testCase of refreshCases) {
    const rendered = await journeyAdminPanel.render({ ctx: adminCtx, params: testCase.params });
    const rawId = refreshButtonId(rendered);
    const parsed = parseCustomId(rawId);
    ok(parsed?.handler === 'nav' && parsed.args[0] === 'refresh' && parsed.args[1] === 'journey-admin', `${testCase.view} refresh button id is not valid`);
    let result = null;
    await navComponent.execute({
      ...adminCtx,
      args: parsed.args,
      panel: (id, params) => {
        result = { id, params };
        return result;
      },
    });
    ok(
      result?.id === 'journey-admin' && JSON.stringify(result.params) === JSON.stringify(testCase.expected),
      `${testCase.view} refresh lost state: ${JSON.stringify(result?.params)}`,
    );
    if (testCase.view === 'corrections') {
      const resolved = await journeyAdminPanel.render({ ctx: adminCtx, params: result.params });
      const text = JSON.stringify(resolved.embeds);
      ok(text.includes(sequenceMission.title) && text.includes(PLAYER) && text.includes('Astro Dawn'), 'corrections refresh lost the selected mission or player');
    }
  }

  await journeyComponent.execute({ ...adminCtx, args: ['newmission', draft.id], isModal: false });
  ok(adminCtx.modalCalls.length === 1, 'New Mission did not open the builder modal');
  const modalCtx = {
    ...makeCtx({ userId: ADMIN, grants: new Set(['player', 'admin', 'restricted']) }),
    isModal: true,
    fields: {
      title: 'Builder Mission',
      category: 'rally',
      missiontype: 'rally_participate',
      target: '1',
      points: '45',
    },
  };
  await journeyComponent.execute({ ...modalCtx, args: ['newmission', draft.id] });
  const createdMission = listJourneyMissions(GUILD, { seasonId: draft.id }).find((mission) => mission.title === 'Builder Mission');
  ok(createdMission && createdMission.category === 'rally' && createdMission.eventType === 'rally_join' && createdMission.points === 45, 'mission builder did not create the mission');

  const correctionMission = createJourneyMission({
    guildId: GUILD,
    seasonId: draft.id,
    title: 'Corrected Mission',
    category: 'event',
    missionType: 'event_complete',
    target: 3,
    points: 30,
    actorId: ADMIN,
    now: NOW,
  });
  await journeyComponent.execute({
    ...modalCtx,
    args: ['editmission', draft.id, createdMission.id],
    fields: { title: 'Builder Mission', description: 'Edited description', category: 'event', target: '2', points: '55' },
  });
  let editedMission = getJourneyMission(GUILD, createdMission.id);
  ok(
    editedMission.category === 'event' && editedMission.target === 2 && editedMission.points === 55 && editedMission.description === 'Edited description',
    'mission edit did not save category, target, points and description',
  );

  await journeyComponent.execute({
    ...modalCtx,
    args: ['newsequence', draft.id],
    fields: { title: 'Builder Sequence', category: 'special_event', points: '75', sequence: 'Builder Mission, Corrected Mission' },
  });
  const builtSequence = listJourneyMissions(GUILD, { seasonId: draft.id }).find((mission) => mission.title === 'Builder Sequence');
  ok(
    builtSequence?.missionType === 'mission_sequence' &&
      builtSequence.sequence.length === 2 &&
      builtSequence.sequence.includes(createdMission.id) &&
      builtSequence.sequence.includes(correctionMission.id) &&
      builtSequence.target === 2,
    `sequence builder did not create the sequence: ${JSON.stringify(builtSequence)}`,
  );
  await journeyComponent.execute({
    ...modalCtx,
    args: ['editsequence', draft.id, builtSequence.id],
    fields: { title: 'Builder Sequence', category: 'special_event', points: '80', sequence: 'Corrected Mission' },
  });
  editedMission = getJourneyMission(GUILD, builtSequence.id);
  ok(
    editedMission.sequence.length === 1 &&
      editedMission.sequence[0] === correctionMission.id &&
      editedMission.target === 1 &&
      editedMission.points === 80,
    'sequence edit did not save the new mission order and target',
  );

  const editableReward = addJourneyReward({
    guildId: GUILD,
    seasonId: draft.id,
    level: 1,
    name: 'Editable Reward',
    rewardType: 'cosmetic',
    rewardValue: 'old-key',
    actorId: ADMIN,
    now: NOW,
  });
  await journeyComponent.execute({
    ...modalCtx,
    args: ['editreward', draft.id, editableReward.id],
    fields: { level: '2', name: 'Edited Reward', type: 'cosmetic', value: 'new-key', description: 'New reward text' },
  });
  const editedReward = listJourneyRewards(GUILD, draft.id).find((reward) => reward.id === editableReward.id);
  ok(
    editedReward?.level === 2 &&
      editedReward.name === 'Edited Reward' &&
      editedReward.rewardValue === 'new-key' &&
      editedReward.description === 'New reward text',
    'reward editor did not save the reward changes',
  );

  await journeyComponent.execute({
    ...modalCtx,
    args: ['editcommunity', draft.id, community.id],
    fields: {
      title: 'Edited Treasure Rush',
      objective: 'event_join',
      target: '4',
      reward: 'title:Edited Patron',
      description: 'Updated community text',
    },
  });
  let editedCommunity = listJourneyCommunity(GUILD, { seasonId: draft.id }).find((row) => row.id === community.id);
  ok(
    editedCommunity.title === 'Edited Treasure Rush' &&
      editedCommunity.eventType === 'event_join' &&
      editedCommunity.target === 4 &&
      editedCommunity.rewardName === 'Edited Patron' &&
      editedCommunity.description === 'Updated community text',
    'community editor did not save title, objective, target, reward and description',
  );
  await journeyComponent.execute({
    ...modalCtx,
    args: ['communitylimits', draft.id, community.id],
    fields: { servers: '111, 222', start: '2027-01-01', expiry: '2027-02-01' },
  });
  editedCommunity = listJourneyCommunity(GUILD, { seasonId: draft.id }).find((row) => row.id === community.id);
  ok(
    editedCommunity.serverScope.join(',') === '111,222' &&
      new Date(editedCommunity.availableFrom).toISOString().slice(0, 10) === '2027-01-01' &&
      new Date(editedCommunity.expiresAt).toISOString().slice(0, 10) === '2027-02-01',
    'community limits editor did not save servers and dates',
  );

  const deleteMission = createJourneyMission({
    guildId: GUILD,
    seasonId: draft.id,
    title: 'Delete Check Mission',
    category: 'event',
    missionType: 'event_complete',
    target: 1,
    points: 5,
    actorId: ADMIN,
    now: NOW,
  });
  const deleteCtx = makeCtx({ userId: ADMIN, grants: new Set(['player', 'admin', 'restricted']) });
  await journeyComponent.execute({ ...deleteCtx, args: ['deletemission', draft.id, deleteMission.id] });
  ok(
    deleteCtx.panelCalls.at(-1)?.params?.confirmDelete === deleteMission.id && Boolean(getJourneyMission(GUILD, deleteMission.id)),
    'mission delete did not ask for confirmation',
  );
  const missionConfirmPanel = await journeyAdminPanel.render({ ctx: adminCtx, params: deleteCtx.panelCalls.at(-1).params });
  const missionConfirmText = JSON.stringify(missionConfirmPanel.components);
  ok(missionConfirmText.includes('deletemissionconfirm') && missionConfirmText.includes('canceldelete'), 'mission delete confirm buttons are missing');
  await journeyComponent.execute({ ...deleteCtx, args: ['canceldelete', 'missions', draft.id, deleteMission.id] });
  ok(
    deleteCtx.panelCalls.at(-1)?.params?.mission === deleteMission.id &&
      !deleteCtx.panelCalls.at(-1)?.params?.confirmDelete &&
      Boolean(getJourneyMission(GUILD, deleteMission.id)),
    'mission delete cancel did not keep the mission',
  );
  await journeyComponent.execute({ ...deleteCtx, args: ['deletemissionconfirm', draft.id, deleteMission.id] });
  ok(!getJourneyMission(GUILD, deleteMission.id), 'confirmed mission delete did not remove the mission');

  const deleteReward = addJourneyReward({
    guildId: GUILD,
    seasonId: draft.id,
    level: 1,
    name: 'Delete Check Reward',
    rewardType: 'cosmetic',
    rewardValue: 'delete-key',
    actorId: ADMIN,
    now: NOW,
  });
  await journeyComponent.execute({ ...deleteCtx, args: ['deletereward', draft.id, deleteReward.id] });
  ok(
    deleteCtx.panelCalls.at(-1)?.params?.confirmDelete === deleteReward.id &&
      listJourneyRewards(GUILD, draft.id).some((entry) => entry.id === deleteReward.id),
    'reward delete did not ask for confirmation',
  );
  const rewardConfirmPanel = await journeyAdminPanel.render({ ctx: adminCtx, params: deleteCtx.panelCalls.at(-1).params });
  const rewardConfirmText = JSON.stringify(rewardConfirmPanel.components);
  ok(rewardConfirmText.includes('deleterewardconfirm') && rewardConfirmText.includes('canceldelete'), 'reward delete confirm buttons are missing');
  await journeyComponent.execute({ ...deleteCtx, args: ['deleterewardconfirm', draft.id, deleteReward.id] });
  ok(
    !listJourneyRewards(GUILD, draft.id).some((entry) => entry.id === deleteReward.id) &&
      /stay on record/.test(deleteCtx.panelCalls.at(-1)?.params?.notice ?? ''),
    'confirmed reward delete did not remove the reward or show the claim notice',
  );

  const deleteCommunity = createJourneyCommunity({
    guildId: GUILD,
    seasonId: draft.id,
    title: 'Delete Check Community',
    eventType: 'rally_join',
    target: 5,
    rewardType: 'cosmetic',
    rewardName: 'Delete Patron',
    actorId: ADMIN,
    now: NOW,
  });
  await journeyComponent.execute({ ...deleteCtx, args: ['deletecommunity', draft.id, deleteCommunity.id] });
  ok(
    deleteCtx.panelCalls.at(-1)?.params?.confirmDelete === deleteCommunity.id &&
      listJourneyCommunity(GUILD, { seasonId: draft.id }).some((entry) => entry.id === deleteCommunity.id),
    'community delete did not ask for confirmation',
  );
  const communityConfirmPanel = await journeyAdminPanel.render({ ctx: adminCtx, params: deleteCtx.panelCalls.at(-1).params });
  const communityConfirmText = JSON.stringify(communityConfirmPanel.components);
  ok(communityConfirmText.includes('deletecommunityconfirm') && communityConfirmText.includes('canceldelete'), 'community delete confirm buttons are missing');
  await journeyComponent.execute({ ...deleteCtx, args: ['deletecommunityconfirm', draft.id, deleteCommunity.id] });
  ok(!listJourneyCommunity(GUILD, { seasonId: draft.id }).some((entry) => entry.id === deleteCommunity.id), 'confirmed community delete did not remove the milestone');

  const settingsBeforeToggle = getJourneySettings(GUILD);
  await journeyComponent.execute({ ...adminCtx, args: ['togglesettings'] });
  const settingsAfterToggle = getJourneySettings(GUILD);
  ok(settingsAfterToggle.enabled === !settingsBeforeToggle.enabled, 'journey settings toggle did not change enabled state');
  await journeyComponent.execute({ ...adminCtx, args: ['togglesettings'] });
  ok(getJourneySettings(GUILD).enabled === settingsBeforeToggle.enabled, 'journey settings toggle did not restore enabled state');

  let reasonRequired = false;
  try {
    adminAdjustMissionProgress({ guildId: GUILD, actorId: ADMIN, userId: PLAYER, missionId: correctionMission.id, value: 2, reason: '', now: NOW });
  } catch {
    reasonRequired = true;
  }
  ok(reasonRequired, 'manual correction without a reason was accepted');
  const corrected = adminAdjustMissionProgress({
    guildId: GUILD,
    actorId: ADMIN,
    userId: PLAYER,
    missionId: correctionMission.id,
    value: 2,
    reason: 'Console log confirmed two missed joins',
    now: NOW + 7000,
  });
  ok(corrected.previous === 0 && corrected.value === 2, 'manual correction did not set the progress');
  const audit = listJourneyAudit(GUILD, { limit: 50 }).find((entry) => entry.action === 'mission_progress_corrected' && entry.targetId === `${correctionMission.id}:${PLAYER}`);
  ok(audit?.actorId === ADMIN && audit.reason.includes('Console log') && audit.before.progress === 0 && audit.after.progress === 2 && audit.createdAt === NOW + 7000, 'manual correction audit is incomplete');

  /* 12-13. End, archive and retrieve previous seasonal achievements. */
  const endEvent = recordJourneyEvent(
    {
      eventId: 'journey-evt-before-end',
      guildId: GUILD,
      eventType: 'event_join',
      playerId: PLAYER,
      eventCompletedAt: NOW + 8000,
      source: 'custom_event',
    },
    { now: NOW + 8000 },
  );
  ok(endEvent.recorded, 'event before season end failed');
  const ended = endJourneySeason({ guildId: GUILD, seasonId: draft.id, actorId: ADMIN, now: NOW + 10 * DAY });
  ok(ended.status === 'ended' && ended.endedAt === NOW + 10 * DAY, 'season end failed');
  const archivedPassport = getJourneyPassport(GUILD, draft.id, PLAYER);
  ok(archivedPassport.status === 'archived' && archivedPassport.archivedAt === NOW + 10 * DAY, 'passport was not archived with the season');
  const afterEnd = recordJourneyEvent(
    {
      eventId: 'journey-evt-after-end',
      guildId: GUILD,
      eventType: 'event_join',
      playerId: PLAYER,
      eventCompletedAt: NOW + 10 * DAY + 1000,
      source: 'custom_event',
    },
    { now: NOW + 10 * DAY + 1000 },
  );
  ok(afterEnd.recorded && afterEnd.applied === false, 'ended season still accepted new progression');
  const archived = archiveJourneySeason({ guildId: GUILD, seasonId: draft.id, actorId: ADMIN, now: NOW + 11 * DAY });
  ok(archived.status === 'archived', 'season archive failed');
  const archive = journeySeasonArchive({ guildId: GUILD, userId: PLAYER, now: NOW + 11 * DAY });
  ok(archive.some((entry) => entry.season.id === draft.id && entry.passport?.status === 'archived' && entry.stamps.length >= 4), 'season archive lost the passport or stamps');
  const archivePayload = await passportPanel.render({ ctx: playerCtx, params: { season: draft.id, page: 2 } });
  ok(payloadLimitIssues(archivePayload).length === 0 && JSON.stringify(archivePayload.embeds).includes('Astro Dawn'), 'archived passport page did not render');

  /* Next season: scheduled activation, catch-up and dynamic missions. */
  const nextStart = NOW + 20 * DAY;
  const next = createJourneySeason({
    guildId: GUILD,
    name: 'Astro Horizon',
    seasonNumber: 2,
    startAt: nextStart,
    endAt: nextStart + 30 * DAY,
    totalLevels: 10,
    pointsPerLevel: 200,
    actorId: ADMIN,
    now: NOW + 12 * DAY,
  });
  publishJourneySeason({ guildId: GUILD, seasonId: next.id, actorId: ADMIN, now: NOW + 12 * DAY });
  ok(listJourneySeasons(GUILD).find((entry) => entry.id === next.id)?.status === 'scheduled', 'future season did not schedule');
  const tick = tickJourneySeasons({ now: nextStart + 1000 });
  ok(tick.started.includes(next.id) && getActiveJourneySeason(GUILD, nextStart + 1000)?.id === next.id, 'scheduled season did not activate');
  recordJourneyEvent(
    {
      eventId: 'journey-evt-catchup',
      guildId: GUILD,
      eventType: 'event_join',
      playerId: PLAYER,
      eventCompletedAt: nextStart + 2000,
      source: 'custom_event',
    },
    { now: nextStart + 2000 },
  );
  const catchUpMission = createJourneyMission({
    guildId: GUILD,
    seasonId: next.id,
    title: 'Catch-Up Joins',
    category: 'special_event',
    missionType: 'event_complete',
    target: 1,
    points: 25,
    catchUp: true,
    actorId: ADMIN,
    now: nextStart + 3000,
  });
  const catchUp = applyCatchUpProgress({ guildId: GUILD, userId: PLAYER, seasonId: next.id, now: nextStart + 4000 });
  ok(catchUp.applied >= 1, 'catch-up mission did not count earlier verified events');
  const nextBoard = journeyMissionBoard({ guildId: GUILD, userId: PLAYER, seasonId: next.id, now: nextStart + 4000 });
  ok(nextBoard.missions.find((entry) => entry.id === catchUpMission.id)?.status === 'completed', 'catch-up mission was not completed');
  const dynamic = generateDynamicMissions({ guildId: GUILD, seasonId: next.id, eventTypes: ['rally_join'], actorId: ADMIN, now: nextStart + 5000 });
  ok(dynamic.length === 1 && generateDynamicMissions({ guildId: GUILD, seasonId: next.id, eventTypes: ['rally_join'], actorId: ADMIN, now: nextStart + 6000 }).length === 0, 'dynamic missions were duplicated');
  const oldStamps = listJourneyStamps({ guildId: GUILD, userId: PLAYER, seasonId: draft.id }).length;
  ok(oldStamps >= 4 && listJourneyStamps({ guildId: GUILD, userId: PLAYER, seasonId: next.id }).length >= 1, 'historical stamps were lost after a new season');
  ok(supportedJourneyEvents().length >= 7 && JOURNEY_PAGES.length === 7, 'event catalogue or passport pages are incomplete');

  /* Season editing updates dates, levels, theme, art and description; overlap is refused. */
  const editCtx = {
    ...makeCtx({ userId: ADMIN, grants: new Set(['player', 'admin', 'restricted']) }),
    isModal: true,
    fields: {
      name: 'Astro Horizon Edited',
      start: new Date(nextStart - 2 * DAY).toISOString().slice(0, 10),
      end: new Date(nextStart + 40 * DAY).toISOString().slice(0, 10),
      levels: '12',
      pointsperlevel: '250',
    },
  };
  await journeyComponent.execute({ ...editCtx, args: ['editseason', next.id] });
  let editedNext = getJourneySeason(GUILD, next.id);
  ok(
    editedNext.name === 'Astro Horizon Edited' &&
      editedNext.totalLevels === 12 &&
      editedNext.pointsPerLevel === 250 &&
      new Date(editedNext.startAt).toISOString().slice(0, 10) === new Date(nextStart - 2 * DAY).toISOString().slice(0, 10) &&
      new Date(editedNext.endAt).toISOString().slice(0, 10) === new Date(nextStart + 40 * DAY).toISOString().slice(0, 10),
    `season edit did not save dates or levels: ${JSON.stringify(editedNext)}`,
  );
  await journeyComponent.execute({
    ...editCtx,
    args: ['editseasondetails', next.id],
    fields: { theme: 'New Theme', artwork: 'https://example.com/season.png', description: 'Updated season description.' },
  });
  editedNext = getJourneySeason(GUILD, next.id);
  ok(
    editedNext.theme === 'New Theme' &&
      editedNext.artworkUrl === 'https://example.com/season.png' &&
      editedNext.description === 'Updated season description.' &&
      editedNext.totalLevels === 12,
    'season theme, art and description edit failed or reset other fields',
  );
  const later = createJourneySeason({
    guildId: GUILD,
    name: 'Later Season',
    seasonNumber: 3,
    startAt: editedNext.endAt + 10 * DAY,
    endAt: editedNext.endAt + 20 * DAY,
    actorId: ADMIN,
    now: nextStart + 7000,
  });
  publishJourneySeason({ guildId: GUILD, seasonId: later.id, actorId: ADMIN, now: nextStart + 7000 });
  let overlapEditBlocked = false;
  try {
    updateJourneySeason({
      guildId: GUILD,
      seasonId: next.id,
      patch: { endAt: editedNext.endAt + 15 * DAY },
      actorId: ADMIN,
      now: nextStart + 8000,
    });
  } catch (error) {
    overlapEditBlocked = error instanceof ValidationError && /already covers these dates/i.test(error.message);
  }
  ok(overlapEditBlocked, 'season edit allowed overlapping active and scheduled seasons');
  const editedPanel = await journeyAdminPanel.render({ ctx: adminCtx, params: { view: 'seasons', season: next.id } });
  ok(
    payloadLimitIssues(editedPanel, 'journey admin after season edit').length === 0 &&
      JSON.stringify(editedPanel.components).includes('editseasondetails'),
    'season admin panel is missing the Theme & Art control or has a payload issue',
  );
  ok(getDb().prepare('SELECT COUNT(*) AS count FROM journey_events WHERE guild_id = ?').get(GUILD).count >= 6, 'verified event records were not kept for traceability');

  return checks;
}
