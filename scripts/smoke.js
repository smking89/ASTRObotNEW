import { ChannelType, Collection, MessageFlags, OverwriteType, PermissionFlagsBits } from 'discord.js';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join as pathJoin } from 'node:path';
import { initDatabase, getDb, closeDatabase } from '../src/db/index.js';
import { ensureGuild, getGuildSettings, patchGuildSetting } from '../src/db/repositories/guilds.js';
import { loadRegistry } from '../src/core/loader.js';
import { createSession, registerLoaded } from '../src/core/registry.js';
import gamePanel from '../src/components/game-panel.js';
import ticketPanel from '../src/components/ticket-panel.js';
import panelOpenDev from '../src/components/panel-open-dev.js';
import devPanel from '../src/components/dev-panel.js';
import wipeComponent from '../src/components/wipe.js';
import { resolveGrants, hasAccess, hasPermissionBits, hasOwnerAdminAccess, ACCESS } from '../src/core/permissions.js';
import { ValidationError } from '../src/core/errors.js';
import { colourHex, colourLabel, colourNames, colourWordFor, resolveColor } from '../src/config/colour-words.js';
import { parseHexColor } from '../src/utils/parse.js';
import { reportError } from '../src/core/reporter.js';
import { InteractionContext } from '../src/core/context.js';
import { isStandaloneCommand } from '../src/core/router.js';
import { assertManualMintAllowed, balances, claimDaily, credit, debit, depositToBank, mint, transfer } from '../src/services/economy-service.js';
import { awardXp, summary } from '../src/services/progression-service.js';
import {
  isEntityId,
  isNpc,
  isPlayerListReply,
  parseLine,
  parsePlayerList,
  parsePosition,
  parseRotationYaw,
  prettyWeapon,
} from '../src/services/rcon/parser.js';
import {
  buildKillfeedEmbed,
  cleanNpcName,
  dispatchKillfeed,
  formatKillfeed,
  gameChatKillText,
  npcDeathText,
  npcLabel,
  pickVerb,
  shownKillName,
} from '../src/services/rcon/killfeed.js';
import {
  buildPlaceholders,
  distanceLabel,
  GENERAL_PLACEHOLDERS,
  LEGACY_PLACEHOLDERS,
  PVE_PLACEHOLDERS,
  PVP_PLACEHOLDERS,
  usesPvePlaceholder,
} from '../src/services/rcon/placeholders.js';
import { buildGameBroadcastText, firstAdLastSent } from '../src/services/game-broadcast.js';
import { buildEntitySpawnCommand, entitySpawnSucceeded, findSpawnEntity, searchSpawnEntities, SPAWN_ENTITIES } from '../src/config/entities.js';
import { buildProtectCommands } from '../src/services/zones/protect-boxes.js';
import { everyMinutes, spawnAmount, spawnEntityAtStaff } from '../src/services/spawn-points.js';
import {
  buildEntitySignPlan,
  buildSignEditPlan,
  buildSignProtectPlan,
  clampSignSpacing,
  deriveSignYaw,
  directionYaw,
  parseSpawnedEntityId,
  signZoneName,
  renderSignPreview,
  MAX_PLAYER_SIGN_PIXELS,
  MAX_PLAYER_SIGNS,
  MAX_PLAYER_SPACING,
} from '../src/services/entity-signs.js';
import {
  mapChanged,
  parseMapCommandValue,
  parseServerMap,
  parseServerUptime,
  resolveServerMap,
  serverRestarted,
} from '../src/services/sign-rebuild-watch.js';
import { decodeFooterNote, encodeFooterNote, footerHas, footerStarts } from '../src/ui/embed-markers.js';
import { repairFooterText, visibleFooter } from '../src/services/footer-repair.js';
import { vipItemIdFromFooter } from '../src/services/vip-store-service.js';
import { TelemetryRouter } from '../src/services/rcon/telemetry.js';
import { postAdminAction, postAdminSpawn, postPlayerNote } from '../src/services/activity-feeds.js';
import { evaluateProtection, isSrpActive, withinZone } from '../src/services/rcon/protection.js';
import { startRound, hit, renderState } from '../src/services/games/blackjack.js';
import { rollDice } from '../src/services/games/dice.js';
import { spinSlots } from '../src/services/games/slots.js';
import { spinWheel } from '../src/services/games/wheel.js';
import { climb, startTower, cashOut } from '../src/services/games/tower.js';
import { startColorClash, playableIndexes } from '../src/services/games/colorclash.js';
import { openLootbox } from '../src/services/games/lootbox.js';
import { startDefuse, cutWire } from '../src/services/games/defuse.js';
import { startMinefield, revealMinefield } from '../src/services/games/minefield.js';
import { spinRecycler } from '../src/services/games/recycler.js';
import { fireRange, RANGE_WEAPONS } from '../src/services/games/range.js';
import { SCRATCH_THEMES, scratchCell, startScratch } from '../src/services/games/scratch.js';
import { MINES_TILES, cashOutMines, revealMine, startMines } from '../src/services/games/mines.js';
import { CRASH_MAX_MS, crashMultiplierAt, startCrash, tickCrash } from '../src/services/games/crash.js';
import { parseRouletteBet, spinRoulette } from '../src/services/games/roulette.js';
import { PLINKO_MULTIPLIERS, PLINKO_ROWS, dropPlinko } from '../src/services/games/plinko.js';
import { JACKPOT_ODDS, JACKPOT_SEED, awardJackpot, contributeJackpot, getJackpot, getJackpotHistory } from '../src/services/jackpot-service.js';
import { buyJackpotTicket, drawJackpot, getJackpotDrawHistory, getJackpotDrawState } from '../src/services/jackpot-raffle-service.js';
import { getGameConfig } from '../src/services/games/game-config.js';
import { awardGamePrize } from '../src/services/game-prize-service.js';
import { liveTotals, recordLiveStats } from '../src/services/server-live-service.js';
import { gradientColor, parseColor, parseColorList, rgbTuple } from '../src/services/zones/colors.js';
import { textToPixels } from '../src/services/zones/font-5x7.js';
import { buildSignCommands } from '../src/services/zones/neon-signs.js';
import {
  boothGeometry,
  buildBoothCommands,
  setBoothMessages,
  pointInBooth,
  parseBoothInfo,
  createBoxBooth,
  deleteBoxBooth,
  nudgeBoxBooth,
  boothDestination,
  buildReturnBoxCommands,
  parseMetres,
  snapToGrid,
  snapBoxBooth,
  placeReturnBoxHere,
  handleBoothReturn,
  sweepBooths,
  setBoothStyle,
  setBoothDestination,
  clearBoothDestination,
  handleBoothEntry,
  parseBoothMarker,
  boothOccupants,
  readBooths,
  boothsFilePath,
} from '../src/services/zones/box-booths.js';
import { boothDirectionOffset } from '../src/services/zones/box-booths.js';
import { filterZoneNames, matchZoneName, parseZoneList } from '../src/services/zones/zone-cleanup.js';
import {
  buildOrpStateCommands,
  buildOrpZoneCommands,
  isOrpTrigger,
  nextOrpState,
  orpConfig,
  orpSpacingError,
} from '../src/services/orp-zones.js';
import { consoleReplyFailed, createPendingBatch, destructiveCommands, runRconBatch, splitRconCommands, takePendingBatch } from '../src/services/rcon-batch.js';
import { buildDomeCommands } from '../src/services/zones/portal-domes.js';
import {
  arenaAtPosition,
  arenaChatAction,
  arenaMinutes,
  arenaPopupForDiscord,
  arenaPopupLine,
  arenaPopupText,
  arenaTimerSeconds,
  fillArenaPopup,
  formatArenaTimer,
  arenaZoneName,
  buildArenaStateCommands,
  buildArenaZoneCommands,
  cleanArenaName,
} from '../src/services/zones/arena-zones.js';
import { claimsStatsChannel, convertLegacyStatsName, isGlobalStats, statsChannelBase, statsChannelName, statsCounter } from '../src/services/stats-channels.js';
import { buildEmbed, setEmbedChannelLookup } from '../src/ui/embeds.js';
import { runWithIcons } from '../src/ui/icons.js';
import { structureIconFromName } from '../src/ui/structure-icons.js';
import {
  blackjackView,
  defuseView,
  lootboxView,
  minefieldView,
  rangeView,
  recyclerView,
  scratchView,
  colorClashView,
} from '../src/ui/game-views.js';
import { button, customId } from '../src/ui/components.js';
import { payloadLimitIssues } from '../src/ui/limits.js';

/** Raw Discord snowflakes in visible embed text. Mentions and URLs are fine. */
function rawIdLeaks(payload) {
  const json = (value) => (typeof value?.toJSON === 'function' ? value.toJSON() : value);
  const componentText = (payload.components ?? [])
    .map(json)
    .flatMap((row) => row.components ?? [])
    .flatMap((component) => [
      component.label,
      component.placeholder,
      ...(component.options ?? []).flatMap((option) => [option.label, option.description]),
    ])
    .join('\n');
  const text = (payload.embeds ?? [])
    .map(json)
    .map((embed) =>
      [
        embed.title,
        embed.description,
        embed.footer?.text,
        embed.author?.name,
        ...(embed.fields ?? []).flatMap((field) => [field.name, field.value]),
      ].join('\n'),
    )
    .join('\n')
    .concat('\n', componentText)
    .replaceAll(/https?:\/\/\S+/g, ' ')
    .replaceAll(/<@[!&]?\d+>/g, ' ')
    .replaceAll(/<#\d+>/g, ' ')
    // Custom emoji carry an id too, but Discord renders the image, not a number.
    .replaceAll(/<a?:\w+:\d+>/g, ' ');
  return text.match(/\b\d{17,20}\b/g) ?? [];
}
import { EMOJI_TO_ICON, ICON_ART } from '../src/ui/icon-art.js';
import { PUBLIC_PANELS } from '../src/components/panel-open.js';
import { createPost as createLfgPost, closePost, getPost as getLfgPost, isMember, joinPost, leavePost, listMembers, listOpenGlobal } from '../src/db/repositories/lfg.js';
import { createTemplate, deleteTemplate, getTemplate, listTemplates } from '../src/db/repositories/templates.js';
import {
  claimTemplateRollback,
  clearTemplateRollbackStart,
  getOpenTemplateRollback,
  getTemplateRollback,
  markTemplateRollbackUsed,
  releaseRollbackClaims,
  saveTemplateRollback,
} from '../src/db/repositories/template-rollbacks.js';
import {
  applyGuildTemplate,
  boldCategoryName,
  captureGuildTemplate,
  customerLayout,
  decodeTemplateSections,
  encodeTemplateSections,
  filterTemplateParts,
  planGuildTemplate,
  rollbackIsOpen,
  thinChannelName,
  undoTemplateRollback,
  undoState,
  wipeGuildStructure,
} from '../src/services/template-service.js';
import { PANEL_DEFINITIONS, deployTemplatePanels, planTemplatePanels, refreshPanelCards } from '../src/services/panel-deploy.js';
import {
  buildQrBroadcastCommand,
  buildQrLines,
  buildQrBroadcastLayout,
  clampQrFontSize,
  matrixToBlockRows,
  qrTextMarkup,
} from '../src/services/qr-code.js';
import {
  buildQrBroadcastPreset,
  buildQrZoneBanner,
  createQrBroadcast,
  deleteQrBroadcast,
  getQrBroadcast,
  getQrBroadcastByName,
  qrBroadcastLayout,
  qrBroadcastSummary,
  sweepQrBroadcasts,
  testQrBroadcast,
  toggleQrBroadcast,
} from '../src/services/qr-broadcast-service.js';
import { renderQrPreview } from '../src/services/qr-preview-image.js';
import { scanGuildLayout } from '../src/services/repair-service.js';
import {
  announceServerOnline,
  dueRefreshStage,
  dueStage,
  executeRefresh,
  executeWipe,
  nextRefreshAt,
  nextWipeAt,
  parseCountdowns,
  parseOptionalCountdowns,
  parseRefreshFrequency,
  parseRefreshTime,
  parseWeekday,
  parseWipeMessages,
  planWipe,
  renderWipeMessage,
  tickWipes,
} from '../src/services/wipe-service.js';
import { summarizeSessions } from '../src/services/analytics-service.js';
import { computeUptime } from '../src/services/status-service.js';
import { closeSession, listSessions, openSession } from '../src/db/repositories/sessions.js';
import { listStatusEvents, recordStatus } from '../src/db/repositories/status.js';
import { appealQueue, createCase, staffCaseStats, updateCase } from '../src/db/repositories/moderation.js';
import { closeTicket, createTicket, listTickets, rateTicket, updateTicket } from '../src/db/repositories/tickets.js';
import {
  archiveTicketChannel,
  assignBotOwnerRoles,
  ensureSupportStructure,
  isSupportPanelMessage,
  openTicketChannel,
} from '../src/services/ticket-service.js';
import { supportPayload } from '../src/panels/support.js';
import { SUPPORT } from '../src/config/support.js';
import { assertDevGuild, isDevGuild } from '../src/core/dev-guild.js';
import { env } from '../src/config/env.js';
import { createWipeProfile, deleteWipeProfile, getWipeProfile, listWipeProfiles } from '../src/db/repositories/wipes.js';
import { allRustItems, buildItemCommand, getRustItem, searchRustItems } from '../src/services/rust-items.js';
import {
  adjustStock,
  defaultStockValue,
  groupByCategory,
  isSoldOut,
  restockAt,
  restockCountdown,
  restockProduct,
  stockLabel,
  stockOf,
} from '../src/services/shop-stock.js';
import {
  listStockEvents,
  pruneStockEvents,
  recordPurchase,
  recordStockEvent,
  salesTotals,
  topSellers,
} from '../src/db/repositories/shop.js';
import { runShopMaintenance } from '../src/services/shop-maintenance.js';
import { maybeAlertLowStock } from '../src/services/shop-alerts.js';
import {
  bindMatches,
  buildKitCommand,
  claimKitFromChat,
  findKitByBind,
  kitCooldownMs,
  kitEditFailed,
  markServerClaim,
  renameKitInList,
  renameKitReferences,
  renameServerClaim,
  serverCooldownLeft,
  serverCooldownMs,
  DEFAULT_CLAIM_MESSAGE,
  DEFAULT_COOLDOWN_MESSAGE,
  stripChatColors,
  kitCooldownText,
  kitMessage,
  parseKitList,
} from '../src/services/kit-service.js';
import { getKitClaim, recordKitClaim } from '../src/db/repositories/kit-claims.js';
import { settingOptionDescription } from '../src/ui/settings-view.js';
import { killfeedChannelCandidates } from '../src/services/rcon/killfeed.js';
import { zoneReplyText } from '../src/services/zones/zone-queue.js';
import { autoPrice, priceMultipliers, quickSetupPreview } from '../src/services/shop-quick-setup.js';
import { existsSync as badgeExists, readFileSync as readBadgeFile, readdirSync } from 'node:fs';
import { openPanel } from '../src/core/panel-kit.js';
import { clanRankIcon, personalBadgeIcon, personalRank } from '../src/ui/rank-icons.js';
import { BADGE_ICON_KEYS, badgeIconPath } from '../src/ui/badge-assets.js';
import { TEMPLATE_PRESETS, getPresetTemplate } from '../src/config/server-templates.js';
import {
  addDraftCategory,
  addDraftChannel,
  addDraftOverwrite,
  addDraftRole,
  buildTemplatePayload,
  loadTemplateDraft,
  normalizeStructureName,
  parsePermissions,
  removeDraftEntry,
  removeDraftOverwrite,
  resetTemplateDraft,
  saveTemplateDraft,
  templateDraft,
} from '../src/services/template-builder.js';
import {
  addClanBadge,
  awardBadge,
  badgeDefinition,
  badgesFor,
  listClanBadges,
  removeClanBadge,
  revokeBadge,
  validateBadgeUpload,
} from '../src/services/badge-service.js';
import { clanRanks, createClanRank, deleteClanRank, updateClanRank } from '../src/services/clan-service.js';
import { getLink, upsertLink } from '../src/db/repositories/links.js';
import { findOnlinePlayer, linkOnlinePlayer, normalizeName } from '../src/services/link-service.js';
import { beginLinkChallenge, canonicalChatText, completeLinkFromChat } from '../src/services/link-challenge-service.js';
import { getHome, saveHome } from '../src/db/repositories/homes.js';
import { cachePositions, trackedPosition } from '../src/services/position-tracker.js';
import { getProgress } from '../src/db/repositories/battlepass.js';
import { CARD_BACKS } from '../src/services/games/cards.js';
import { cardBackPath } from '../src/services/blackjack-image.js';
import { getPref } from '../src/db/repositories/prefs.js';
import { recordKillStats, recordPveDeath, recordPveKill } from '../src/db/repositories/players.js';
import { deliverPurchase } from '../src/services/purchase-delivery-service.js';
import { recoverStaleSettlingAuctions, settleShopAuctions } from '../src/services/shop-auction-service.js';
import { testEventsTools } from './test-events-tools.js';
import { testCommunityFeatures } from './test-community-features.js';
import { testRaidAndNodes } from './test-raid-nodes.js';
import { testZoneHud } from './test-zone-hud.js';
import { testZoneHudApply } from './test-zone-hud-apply.js';
import { classifyDeliveryReply, sendDelivery } from '../src/services/rcon/delivery.js';
import { runtime } from '../src/core/runtime.js';
import { CONFIG_SECTIONS } from '../src/config/settings-schema.js';
import { assertFeatureEnabled, featureForCommand } from '../src/services/feature-service.js';
import { QUICK_SECTIONS } from '../src/panels/set.js';
import { getKillfeedEvent, recordKillfeedEvent } from '../src/db/repositories/killfeed.js';
import {
  GLOBAL_KILLFEED_INTERVAL_MS,
  processGlobalKillfeed,
  validateKillfeedEvent,
} from '../src/services/global-killfeed-service.js';
import { attachGuildSeat, guildPlan, seatSummary, setManualPlan, transferGuildSeat } from '../src/services/plan-service.js';
import { acceptChallenge, createChallenge, sweepChallenges } from '../src/services/games/challenge.js';
import {
  buyListing as buyMarketListing,
  createListing as createMarketplaceListing,
  marketDashboard,
} from '../src/services/marketplace-service.js';
import { getMembership, revokeMembership } from '../src/db/repositories/memberships.js';
import { issueLicense } from '../src/db/repositories/licenses.js';
import { activateUserLicense, revokeUserLicense, transferUserLicense } from '../src/services/license-service.js';
import { testUnifiedActions } from './test-unified-actions.js';
import { runAdminScopeSmoke } from './smoke-admin-scope.js';

/**
 * Runtime smoke test with no gateway connection and an in-memory database.
 * Covers the logic that the structural check cannot execute: economy, XP,
 * parsing, protection windows, every game engine and every panel render.
 */
initDatabase({ path: ':memory:' });
// Keep the smoke run out of the live kit cooldown file.
process.env.KIT_COOLDOWNS_FILE = pathJoin(tmpdir(), `astro-kit-cooldowns-smoke-${process.pid}.json`);
process.env.THE_BOOTH_FILE = pathJoin(tmpdir(), `astro-the-booth-smoke-${process.pid}.json`);

const GUILD = '100000000000000001';
const ALICE = '200000000000000001';
const BOB = '200000000000000002';
const CAROL = '200000000000000003';
const DAVE = '200000000000000004';
const ROLE = '300000000000000001';

let checks = 0;
const failures = [];

function ok(name, condition, detail = '') {
  checks += 1;
  if (!condition) failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

async function okAsync(name, work) {
  try {
    await work();
    checks += 1;
  } catch (error) {
    failures.push(`${name} — ${error.message}`);
  }
}

function makeTemplateGuild(name = 'Template Guild') {
  const roles = new Collection();
  const channels = new Collection();
  const sent = [];
  const everyone = {
    id: 'template-guild',
    name: '@everyone',
    managed: false,
    color: 0,
    hoist: false,
    mentionable: false,
    permissions: { bitfield: 0n },
    position: 0,
  };
  roles.set(everyone.id, everyone);

  const guild = {
    id: 'template-guild',
    name,
    client: { user: { id: 'bot' } },
    members: {
      me: { id: 'template-bot', permissions: { has: () => true } },
      fetch: async () => ({ id: 'template-bot', permissions: { has: () => true } }),
    },
    roles: {
      everyone,
      cache: roles,
      fetch: async () => roles,
      create: async (options) => {
        const role = {
          id: `role-${roles.size}`,
          name: options.name,
          managed: false,
          color: options.color ?? 0,
          hoist: options.hoist ?? false,
          mentionable: options.mentionable ?? false,
          permissions: {
            bitfield: Array.isArray(options.permissions)
              ? options.permissions.reduce((sum, bit) => sum | BigInt(bit), 0n)
              : BigInt(options.permissions ?? 0),
          },
          position: roles.size,
          edit: async (options) => {
            if (options.colors) role.color = options.colors.primaryColor;
            if (options.hoist !== undefined) role.hoist = options.hoist;
            if (options.mentionable !== undefined) role.mentionable = options.mentionable;
            if (options.permissions !== undefined) role.permissions.bitfield = BigInt(options.permissions);
            return role;
          },
        };
        roles.set(role.id, role);
        return role;
      },
    },
    channels: {
      cache: channels,
      fetch: async () => channels,
      create: async (options) => {
        const channel = {
          id: `channel-${channels.size}`,
          name: options.name,
          type: options.type,
          position: channels.size,
          parentId: options.parent ?? null,
          permissionOverwrites: {
            cache: new Map((options.permissionOverwrites ?? []).map((entry) => [String(entry.id), { ...entry }])),
            edit: async (id, permissions) => {
              const key = String(id);
              const current = channel.permissionOverwrites.cache.get(key) ?? {};
              channel.permissionOverwrites.cache.set(key, { ...current, ...permissions });
            },
            set: async (entries) => {
              channel.permissionOverwrites.cache = new Map((entries ?? []).map((entry) => [String(entry.id), { ...entry }]));
            },
          },
          setParent: async (id) => {
            channel.parentId = id;
          },
          delete: async () => {
            channels.delete(channel.id);
          },
          get children() {
            return { cache: new Map([...channels].filter(([, entry]) => entry.parentId === channel.id)) };
          },
          setName: async (next) => {
            channel.name = next;
          },
          messages: { fetch: async () => new Collection() },
          send: async (payload) => sent.push({ channelId: channel.id, channelName: channel.name, payload }),
          topic: options.topic ?? null,
          nsfw: options.nsfw ?? false,
          rateLimitPerUser: options.rateLimitPerUser ?? 0,
          bitrate: options.bitrate ?? 0,
          userLimit: options.userLimit ?? 0,
        };
        channels.set(channel.id, channel);
        return channel;
      },
    },
  };

  return { guild, roles, channels, sent };
}

function makeCtx() {
  const guild = {
    id: GUILD,
    name: 'Smoke Guild',
    ownerId: ALICE,
    channels: { fetch: async () => null },
    members: { fetch: async () => new Map() },
    roles: { cache: new Map() },
  };

  return {
    guildId: GUILD,
    userId: ALICE,
    guild,
    team: null,
    guildConfig: getGuildSettings(GUILD),
    client: { user: { id: 'bot' }, guilds: { fetch: async () => guild, cache: new Map() } },
    interaction: {
      user: { id: ALICE, username: 'smoke' },
      guildId: GUILD,
      replied: false,
      deferred: false,
      isMessageComponent: () => false,
      isModalSubmit: () => false,
      editReply: async () => null,
    },
    isComponent: false,
    isModal: false,
    deferred: false,
    replied: false,
    panelCalls: [],
    option(name) {
      if (this.isModal && this.fields) return this.fields.getTextInputValue?.(name) ?? null;
      return null;
    },
    async panel(id, params) {
      this.panelCalls.push({ id, params });
    },
    async reply() {},
    async edit() {},
    async update() {},
    async modal() {},
    async defer() {},
    async deferUpdate() {},
  };
}

async function pngPixels(buffer) {
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  const image = await loadImage(buffer);
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const data = context.getImageData(0, 0, image.width, image.height).data;
  return {
    width: image.width,
    height: image.height,
    data,
    pixel(x, y) {
      const i = (Math.floor(y) * image.width + Math.floor(x)) * 4;
      return [data[i], data[i + 1], data[i + 2], data[i + 3]];
    },
    countColor(r, g, b) {
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] === r && data[i + 1] === g && data[i + 2] === b) count += 1;
      }
      return count;
    },
    colorBox(r, g, b) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let count = 0;
      for (let y = 0; y < image.height; y += 1) {
        for (let x = 0; x < image.width; x += 1) {
          const i = (y * image.width + x) * 4;
          if (data[i] === r && data[i + 1] === g && data[i + 2] === b) {
            count += 1;
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
          }
        }
      }
      return count ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1, count } : null;
    },
  };
}

async function main() {
  ensureGuild({ id: GUILD, name: 'Smoke Guild' });
  const registry = registerLoaded(await loadRegistry());

  // --- permissions -------------------------------------------------------
  const plainMember = {
    id: BOB,
    guild: { id: GUILD, ownerId: ALICE },
    roles: { cache: new Map() },
    permissions: { has: () => false },
  };
  const plainGrants = resolveGrants({ member: plainMember, guildConfig: getGuildSettings(GUILD) });
  ok('plain member has player tier', plainGrants.has(ACCESS.PLAYER));
  ok('plain member cannot use restricted commands', !hasAccess(plainGrants, ACCESS.RESTRICTED));

  const ownerMember = { ...plainMember, id: ALICE };
  const ownerGrants = resolveGrants({ member: ownerMember, guildConfig: getGuildSettings(GUILD) });
  ok('owner gets restricted + developer-level ladder grants', hasAccess(ownerGrants, ACCESS.RESTRICTED) && ownerGrants.has(ACCESS.ADMIN));

  const restrictedOnlyGrants = new Set([ACCESS.PLAYER, ACCESS.TEAM, ACCESS.STAFF, ACCESS.RESTRICTED]);
  ok(
    'card style and kit Card Studio are owner/admin only',
    ['card-style', 'kit-panel', 'kit-branding'].every((name) => registry.commands.get(name)?.access === 'admin') &&
      ['card', 'kit', 'kbuilder'].every((id) => registry.components.get(id)?.access === 'admin') &&
      hasOwnerAdminAccess({ grants: ownerGrants }) &&
      hasOwnerAdminAccess({ grants: new Set([ACCESS.ADMIN]) }) &&
      hasOwnerAdminAccess({ grants: plainGrants, guild: { ownerId: ALICE }, userId: ALICE }) &&
      !hasOwnerAdminAccess({ grants: restrictedOnlyGrants }) &&
      !hasOwnerAdminAccess({ grants: plainGrants, guild: { ownerId: ALICE }, userId: BOB }),
  );
  await okAsync('card style and kit Card Studio panels reject non-admin grants', async () => {
    for (const panelId of ['card-style', 'kit-panel', 'kit-builder']) {
      let denied = false;
      try {
        await registry.panels.get(panelId).render({
          ctx: { guildId: GUILD, userId: BOB, grants: restrictedOnlyGrants, guild: { ownerId: ALICE } },
          params: {},
        });
      } catch {
        denied = true;
      }
      if (!denied) throw new Error(`${panelId} opened for a restricted-only member`);
    }
    const adminOpenCtx = makeCtx();
    adminOpenCtx.userId = BOB;
    adminOpenCtx.args = ['kit-panel'];
    adminOpenCtx.grants = restrictedOnlyGrants;
    let buttonDenied = false;
    try {
      await registry.components.get('openpanel-admin').execute(adminOpenCtx);
    } catch {
      buttonDenied = true;
    }
    if (!buttonDenied) throw new Error('kit-panel opened from the admin button for a restricted-only member');
  });

  // Discord sends a raw member (no .guild, roles as an array, permissions as a
  // bitfield string) when the member is not cached. It must not crash the router.
  const rawAdmin = { id: BOB, roles: [], permissions: String(PermissionFlagsBits.Administrator) };
  const rawGrants = resolveGrants({
    member: rawAdmin,
    guild: { id: GUILD, ownerId: ALICE },
    guildConfig: getGuildSettings(GUILD),
  });
  ok('raw API member resolves through the guild parameter', hasAccess(rawGrants, ACCESS.ADMIN));
  ok('raw permission bitfield string is checked', hasPermissionBits(rawAdmin, PermissionFlagsBits.Administrator));

  const rawOwnerGrants = resolveGrants({
    member: { id: ALICE, roles: [], permissions: '0' },
    guild: { id: GUILD, ownerId: ALICE },
    guildConfig: getGuildSettings(GUILD),
  });
  ok('raw API owner resolves through the guild parameter', hasAccess(rawOwnerGrants, ACCESS.ADMIN));

  // --- modal context -----------------------------------------------------
  const modalCtx = new InteractionContext({
    interaction: { isModalSubmit: () => true, user: { id: BOB } },
    grants: new Set([ACCESS.PLAYER]),
  });
  modalCtx.fields = { getTextInputValue: (field) => (field === 'guild' ? GUILD : null) };
  ok('modal options read from interaction.fields', modalCtx.option('guild') === GUILD);

  const optionalModalCtx = new InteractionContext({
    interaction: { isModalSubmit: () => true, user: { id: BOB } },
    grants: new Set([ACCESS.PLAYER]),
  });
  optionalModalCtx.fields = {
    fields: new Map([['guild', {}]]),
    getTextInputValue: (field) => (field === 'guild' ? GUILD : null),
  };
  ok('missing optional modal fields return null', optionalModalCtx.option('choice') === null);

  // --- error responses --------------------------------------------------
  const fakeInteraction = (capture) => ({
    isChatInputCommand: () => true,
    commandName: 'coins',
    customId: null,
    user: { tag: 'smoke#0001', id: BOB },
    guildId: GUILD,
    deferred: false,
    replied: false,
    reply: async (payload) => capture(payload),
  });

  let validationReply = null;
  await reportError(
    { isReady: () => false },
    new ValidationError('Insufficient funds — you need 5 more coins.'),
    fakeInteraction((payload) => { validationReply = payload; }),
  );
  ok(
    'validation errors reply with their specific message',
    validationReply?.content === 'Insufficient funds — you need 5 more coins.' &&
      validationReply?.flags === MessageFlags.Ephemeral,
  );

  let genericReply = null;
  await reportError(
    { isReady: () => false },
    new Error('boom'),
    fakeInteraction((payload) => { genericReply = payload; }),
  );
  ok('unexpected errors reply with the generic message', genericReply?.content === 'Something went wrong processing your request.');

  // --- economy -----------------------------------------------------------
  credit({ guildId: GUILD, userId: ALICE, amount: 1000, respectCap: true });
  debit({ guildId: GUILD, userId: ALICE, amount: 200 });
  const deposit = depositToBank(GUILD, ALICE, 300);
  ok('bank deposit moved funds', deposit.moved === 300);

  const afterDeposit = balances(GUILD, ALICE);
  ok('wallet/bank split is correct', afterDeposit.wallet === 500 && afterDeposit.bank === 300, JSON.stringify(afterDeposit));

  transfer({ guildId: GUILD, fromId: ALICE, toId: BOB, amount: 100 });
  ok('transfer debits sender', balances(GUILD, ALICE).wallet === 400);
  ok('transfer credits recipient', balances(GUILD, BOB).wallet === 100);

  let blocked = false;
  try {
    debit({ guildId: GUILD, userId: BOB, amount: 10_000 });
  } catch {
    blocked = true;
  }
  ok('overdraft is rejected', blocked);

  const daily = claimDaily(GUILD, ALICE);
  ok('daily bonus can be claimed', daily.claimed === true && daily.streak === 1);
  ok('daily bonus cannot be double-claimed', claimDaily(GUILD, ALICE).claimed === false);

  // --- account-owned licenses and seat add-ons ---------------------------
  await okAsync('a seat add-on is granted once per subscription', async () => {
    const seatUser = '200000000000000009';
    revokeMembership(seatUser);
    const product = { id: 'seat-smoke', seatAddon: true, seatDays: 30 };
    const first = await deliverPurchase({
      guildId: GUILD,
      userId: seatUser,
      product,
      transactionId: 'tx-seat-1',
      subscriptionRef: 'sub-seat-1',
    });
    const afterFirst = seatSummary(seatUser);
    const second = await deliverPurchase({
      guildId: GUILD,
      userId: seatUser,
      product,
      transactionId: 'tx-seat-2',
      subscriptionRef: 'sub-seat-1',
    });
    const afterRenewal = seatSummary(seatUser);
    await deliverPurchase({
      guildId: GUILD,
      userId: seatUser,
      product,
      transactionId: 'tx-seat-3',
      subscriptionRef: 'sub-seat-2',
    });
    const afterSecondAddon = seatSummary(seatUser);

    if (!first.includes('extra Discord server seat') || afterFirst.seatLimit !== 2) {
      throw new Error(`first grant failed: ${JSON.stringify(afterFirst)}`);
    }
    if (afterRenewal.seatLimit !== 2) {
      throw new Error(`renewal stacked seats: ${JSON.stringify(afterRenewal)}`);
    }
    if (afterSecondAddon.seatLimit !== 3) {
      throw new Error(`second subscription did not add a seat: ${JSON.stringify(afterSecondAddon)}`);
    }
    revokeMembership(seatUser);
  });

  await okAsync('license ownership moves with the Discord account', async () => {
    const owner = '200000000000000010';
    const newOwner = '200000000000000011';
    revokeMembership(owner);
    revokeMembership(newOwner);

    const issued = issueLicense({ key: 'AB-SMOKE-USER-0001', tier: 'enterprise', serverLimit: 5 });
    const activated = activateUserLicense({ key: issued.key, userId: owner });
    const ownerMembership = getMembership(owner);
    if (activated.guild_id !== null || ownerMembership?.tier !== 'max') {
      throw new Error(`activation did not grant an account-owned Max plan: ${JSON.stringify(ownerMembership)}`);
    }

    transferUserLicense({ licenseId: issued.id, newOwnerId: newOwner, actorId: owner });
    if (getMembership(owner)) throw new Error('old owner kept the transferred membership');
    if (getMembership(newOwner)?.tier !== 'max') throw new Error('new owner did not receive the Max plan');

    const sourceGuild = '100000000000000020';
    const targetGuild = '100000000000000021';
    ensureGuild({ id: sourceGuild, name: 'License source' });
    ensureGuild({ id: targetGuild, name: 'License target' });
    attachGuildSeat({ guildId: sourceGuild, userId: newOwner });
    const moved = transferGuildSeat({ guildId: targetGuild, userId: newOwner, fromGuildId: sourceGuild });
    if (moved.plan.id !== 'max' || moved.summary.used !== 1 || guildPlan(sourceGuild).id !== 'basic') {
      throw new Error(`license seat did not move with the account: ${JSON.stringify(moved)}`);
    }

    revokeUserLicense({ licenseId: issued.id, actorId: owner });
    if (getMembership(newOwner)) throw new Error('revoked license left a membership behind');
    if (guildPlan(targetGuild).id !== 'basic') throw new Error('revoked license left a server plan behind');

    let missingKeyError = null;
    try {
      activateUserLicense({ key: 'AB-NOT-A-REAL-KEY', userId: owner });
    } catch (error) {
      missingKeyError = error;
    }
    if (missingKeyError?.name !== 'ValidationError' || !/License not found/.test(missingKeyError.message)) {
      throw new Error(`missing license key did not give a clear user error: ${missingKeyError?.name} ${missingKeyError?.message}`);
    }
  });

  // --- game configuration ------------------------------------------------
  const gameConfig = getGameConfig(GUILD);
  ok(
    'casino config exposes defaults',
    gameConfig.enabled && gameConfig.minWager === 1 && gameConfig.maxWager === 100_000 && gameConfig.solo.blackjack,
    JSON.stringify(gameConfig),
  );

  // --- LFG membership -----------------------------------------------------
  const lfgPost = createLfgPost({
    guildId: GUILD,
    ownerId: ALICE,
    title: 'Smoke party',
    playersNeeded: 3,
  });
  ok('LFG owner is counted as the first member', isMember(lfgPost.id, ALICE) && listMembers(lfgPost.id).length === 1 && lfgPost.filled === 1);

  const joinedPost = joinPost(lfgPost.id, BOB);
  ok('LFG join tracks the member', isMember(lfgPost.id, BOB) && joinedPost.filled === 2 && listMembers(lfgPost.id).length === 2);

  let duplicateJoinBlocked = false;
  try {
    joinPost(lfgPost.id, BOB);
  } catch {
    duplicateJoinBlocked = true;
  }
  ok('LFG duplicate join is blocked', duplicateJoinBlocked);

  const leftPost = leavePost(lfgPost.id, BOB);
  ok('LFG leave updates capacity', !isMember(lfgPost.id, BOB) && leftPost.filled === 1 && listMembers(lfgPost.id).length === 1);
  closePost(lfgPost.id);

  // --- scoped economy and minted-currency governance ---------------------
  const GLOBAL_A = `${GUILD}8`;
  const GLOBAL_B = `${GUILD}9`;
  ensureGuild({ id: GLOBAL_A, name: 'Global A' });
  ensureGuild({ id: GLOBAL_B, name: 'Global B' });
  patchGuildSetting(GLOBAL_A, 'economy.scope', 'global', { actorId: ALICE });
  patchGuildSetting(GLOBAL_B, 'economy.scope', 'global', { actorId: ALICE });

  const globalBefore = balances(GLOBAL_A, CAROL).wallet;
  credit({ guildId: GLOBAL_A, userId: CAROL, amount: 75 });
  ok('global currency is shared across servers', balances(GLOBAL_B, CAROL).wallet === globalBefore + 75);

  patchGuildSetting(GLOBAL_A, 'economy.minted', true, { actorId: ALICE });
  let manualMintBlocked = false;
  try {
    mint({ guildId: GLOBAL_A, userId: CAROL, amount: 10, actorId: ALICE });
  } catch {
    manualMintBlocked = true;
  }
  ok('minted currency blocks manual minting', manualMintBlocked);

  let manualGiveBlocked = false;
  try {
    assertManualMintAllowed(GLOBAL_A);
  } catch {
    manualGiveBlocked = true;
  }
  ok('minted currency blocks manual /give', manualGiveBlocked);

  let disabledSourceBlocked = false;
  patchGuildSetting(GLOBAL_A, 'economy.mintSources.games', false, { actorId: ALICE });
  try {
    credit({ guildId: GLOBAL_A, userId: CAROL, amount: 10, kind: 'casino_win' });
  } catch {
    disabledSourceBlocked = true;
  }
  ok('minted currency respects disabled game sources', disabledSourceBlocked);
  patchGuildSetting(GLOBAL_A, 'economy.mintSources.games', true, { actorId: ALICE });
  ok('enabled game source can still mint', credit({ guildId: GLOBAL_A, userId: CAROL, amount: 10, kind: 'casino_win' }).credited === 10);

  // --- global LFG --------------------------------------------------------
  patchGuildSetting(GLOBAL_A, 'lfg.scope', 'global', { actorId: ALICE });
  const globalPost = createLfgPost({ guildId: GLOBAL_A, ownerId: CAROL, title: 'Global smoke party', playersNeeded: 4 });
  ok('global LFG lists opted-in server posts', listOpenGlobal({ limit: 50 }).some((post) => post.id === globalPost.id));
  patchGuildSetting(GLOBAL_A, 'lfg.enabled', false, { actorId: ALICE });
  ok('global LFG hides servers with LFG disabled', !listOpenGlobal({ limit: 50 }).some((post) => post.id === globalPost.id));
  patchGuildSetting(GLOBAL_A, 'lfg.enabled', true, { actorId: ALICE });
  closePost(globalPost.id);

  // --- config dropdowns and partnership handshake -----------------------
  ok('feature switches are grouped in a config section', CONFIG_SECTIONS.features.fields.some((field) => field.path === 'lfg.enabled'));
  ok(
    'Raid Alerts settings live in /config with cooldowns and poll intervals',
    (() => {
      const section = CONFIG_SECTIONS['raid-alerts'];
      const paths = new Set((section?.fields ?? []).map((field) => field.path));
      const defaults = getGuildSettings(GUILD)?.raidAlerts ?? {};
      return (
        section?.label === 'Raid Alerts' &&
        paths.has('channels.raids') &&
        [
          'rfCooldownMinutes',
          'radarCooldownMinutes',
          'panicCooldownMinutes',
          'kitCooldownMinutes',
          'lingerRadiusM',
          'lingerChecks',
          'rfPollSeconds',
          'positionPollSeconds',
        ].every((key) => paths.has(`raidAlerts.${key}`)) &&
        defaults.rfPollSeconds === 30 &&
        defaults.positionPollSeconds === 45
      );
    })(),
  );
  ok('rules and features have direct config subcommands', registry.commands.get('config').subcommands.has('rules') && registry.commands.get('config').subcommands.has('features'));

  const selectCtx = makeCtx();
  selectCtx.isComponent = true;
  selectCtx.args = ['choicesave', 'config', 'lfg', 'lfg.scope'];
  selectCtx.values = ['global'];
  await registry.components.get('cfg').execute(selectCtx);
  ok('config select saves a dropdown choice', getGuildSettings(GUILD).lfg.scope === 'global');
  patchGuildSetting(GUILD, 'lfg.scope', 'local', { actorId: ALICE });

  await okAsync('config editor handles Cancel before it looks up a setting', async () => {
    const cancelCtx = makeCtx();
    cancelCtx.isComponent = true;
    cancelCtx.args = ['cancel', 'config', 'onboarding'];
    await registry.components.get('cfg').execute(cancelCtx);
    const last = cancelCtx.panelCalls.at(-1);
    if (last?.id !== 'config' || last?.params?.section !== 'onboarding') {
      throw new Error(`cancel did not refresh the settings section: ${JSON.stringify(last)}`);
    }
  });

  await okAsync('config editor saves a channel picker choice', async () => {
    const channelId = '900000000000000099';
    const channel = { id: channelId, name: 'welcome', parent: null };
    const channelCtx = makeCtx();
    channelCtx.isComponent = true;
    channelCtx.args = ['channelsave', 'config', 'onboarding', 'onboarding.welcome.channelId'];
    channelCtx.values = [channelId];
    channelCtx.guild.channels.fetch = async (id) => (String(id) === channelId ? channel : null);
    await registry.components.get('cfg').execute(channelCtx);
    if (getGuildSettings(GUILD).onboarding.welcome.channelId !== channelId) {
      throw new Error('channel picker choice was not saved');
    }
    patchGuildSetting(GUILD, 'onboarding.welcome.channelId', null, { actorId: ALICE });
  });

  await okAsync('config editor saves and clears a role picker choice', async () => {
    const roleId = '900000000000000098';
    const roleCtx = makeCtx();
    roleCtx.isComponent = true;
    roleCtx.args = ['rolesave', 'config', 'onboarding', 'onboarding.borderwall.verifiedRoleId'];
    roleCtx.values = [roleId];
    await registry.components.get('cfg').execute(roleCtx);
    if (getGuildSettings(GUILD).onboarding.borderwall.verifiedRoleId !== roleId) {
      throw new Error('role picker choice was not saved');
    }
    const clearCtx = makeCtx();
    clearCtx.isComponent = true;
    clearCtx.args = ['roleclear', 'config', 'onboarding', 'onboarding.borderwall.verifiedRoleId'];
    clearCtx.values = [];
    await registry.components.get('cfg').execute(clearCtx);
    if (getGuildSettings(GUILD).onboarding.borderwall.verifiedRoleId !== null) {
      throw new Error('role picker choice was not cleared');
    }
  });

  const MIGRATE = `${GUILD}7`;
  ensureGuild({ id: MIGRATE, name: 'Migrate Guild' });
  credit({ guildId: MIGRATE, userId: DAVE, amount: 44 });
  const migrateCtx = makeCtx();
  migrateCtx.guildId = MIGRATE;
  migrateCtx.guildConfig = getGuildSettings(MIGRATE);
  migrateCtx.isComponent = true;
  migrateCtx.args = ['choicesave', 'config', 'shop', 'economy.scope'];
  migrateCtx.values = ['global'];
  await registry.components.get('cfg').execute(migrateCtx);
  ok(
    'switching to global moves existing local balances',
    balances(MIGRATE, DAVE).wallet === 44,
    JSON.stringify({ wallet: balances(MIGRATE, DAVE).wallet, scope: getGuildSettings(MIGRATE).economy.scope }),
  );

  const featureCtx = makeCtx();
  featureCtx.isComponent = true;
  featureCtx.args = ['field', 'config', 'features', 'lfg.enabled'];
  featureCtx.values = ['lfg.enabled'];
  const featureBefore = getGuildSettings(GUILD).lfg.enabled;
  await registry.components.get('cfg').execute(featureCtx);
  ok('feature dropdown toggles a switch', getGuildSettings(GUILD).lfg.enabled !== featureBefore);
  await registry.components.get('cfg').execute(featureCtx);

  ok('the legacy partner request command is gone', !registry.commands.has('partner'));

  // --- server templates ---------------------------------------------------
  const template = createTemplate({
    guildId: GUILD,
    name: 'Smoke layout',
    payload: { version: 1, roles: [], categories: [], channels: [] },
    createdBy: ALICE,
  });
  ok(
    'server templates save and load',
    Boolean(template) && listTemplates(GUILD).some((entry) => entry.id === template.id) && getTemplate(GUILD, template.id)?.name === 'Smoke layout',
  );
  ok('server templates delete by guild', deleteTemplate(GUILD, template.id) && !getTemplate(GUILD, template.id));

  const source = makeTemplateGuild('Source Guild');
  await source.guild.roles.create({ name: 'Member', permissions: 0 });
  const sourceCategory = await source.guild.channels.create({ name: 'General', type: ChannelType.GuildCategory });
  await source.guild.channels.create({
    name: 'welcome',
    type: ChannelType.GuildText,
    parent: sourceCategory.id,
    topic: 'Hello',
    permissionOverwrites: [
      { id: '1477153831178473544', type: OverwriteType.Member, allow: PermissionFlagsBits.ViewChannel, deny: 0n },
    ],
  });
  const captured = await captureGuildTemplate(source.guild);
  ok(
    'server template captures roles, categories and channels',
    captured.roles.length === 1 && captured.categories.length === 1 && captured.channels.length === 1,
    JSON.stringify({ roles: captured.roles.length, categories: captured.categories.length, channels: captured.channels.length }),
  );

  ok(
    'server template captures member overwrites',
    captured.channels[0]?.overwrites?.some((entry) => entry.type === 'member' && entry.userId === '1477153831178473544'),
    JSON.stringify(captured.channels[0]?.overwrites ?? []),
  );

  const destination = makeTemplateGuild('Destination Guild');
  const applied = await applyGuildTemplate(destination.guild, captured);
  ok(
    'server template applies missing structure',
    applied.rolesCreated === 1 && applied.categoriesCreated === 1 && applied.channelsCreated === 1 && applied.errors.length === 0,
    JSON.stringify(applied),
  );

  const appliedWelcome = [...destination.channels.values()].find(
    (channel) => normalizeStructureName(channel.name) === 'welcome' && channel.type === ChannelType.GuildText,
  );
  const appliedOrder = [...destination.channels.values()];
  ok(
    'server template keeps the copy channel order',
    appliedOrder.findIndex((channel) => channel.type === ChannelType.GuildCategory) <
      appliedOrder.findIndex((channel) => normalizeStructureName(channel.name) === 'welcome'),
    appliedOrder.map((channel) => channel.name).join(', '),
  );
  const memberOverwrite = appliedWelcome?.permissionOverwrites.cache.get('1477153831178473544');
  ok(
    'server template applies member overwrites',
    Boolean(memberOverwrite) &&
      (BigInt(memberOverwrite.allow ?? 0) & PermissionFlagsBits.ViewChannel) === PermissionFlagsBits.ViewChannel,
    JSON.stringify({ found: Boolean(memberOverwrite), allow: String(memberOverwrite?.allow ?? '') }),
  );

  // A member who left fails the edit, not a member fetch. The warning names the
  // saved member, and the rest of the layout still applies.
  await okAsync('a left member warns by name and needs no member fetch', async () => {
    const ghost = makeTemplateGuild('Ghost Guild');
    const createChannel = ghost.guild.channels.create;
    ghost.guild.channels.create = async (options) => {
      const channel = await createChannel(options);
      const edit = channel.permissionOverwrites.edit;
      channel.permissionOverwrites.edit = async (id, permissions, meta) => {
        if (String(id) === '1477153831178473544') {
          const error = new Error('Unknown Member');
          error.code = 10007;
          throw error;
        }
        return edit(id, permissions, meta);
      };
      return channel;
    };
    ghost.guild.members.fetch = async () => {
      throw new Error('a member fetch is not needed');
    };

    const ghostPayload = {
      ...captured,
      channels: captured.channels.map((entry) => ({
        ...entry,
        overwrites: (entry.overwrites ?? []).map((overwrite) =>
          overwrite.type === 'member' ? { ...overwrite, memberName: 'FormerPlayer' } : overwrite,
        ),
      })),
    };
    const ghostApply = await applyGuildTemplate(ghost.guild, ghostPayload);
    if (ghostApply.channelsCreated !== 1) throw new Error(`channel was lost: ${JSON.stringify(ghostApply)}`);
    if (!ghostApply.errors.some((line) => line.includes('FormerPlayer') && line.includes('no longer in the server'))) {
      throw new Error(JSON.stringify(ghostApply.errors));
    }
  });

  await okAsync('template undo copy is claimed once and reopened after a failed undo', async () => {
    const guildId = 'smoke-rollback-guild';
    const saved = saveTemplateRollback({ guildId, payload: captured, createdBy: 'smoke-admin' });
    if (!saved?.id) throw new Error('no undo copy was saved');

    const open = getOpenTemplateRollback(guildId);
    if (open?.id !== saved.id) throw new Error('the open copy is not the newest one');
    if (!rollbackIsOpen(open)) throw new Error('a new copy is not open');
    if (getOpenTemplateRollback('smoke-other-guild')) throw new Error('undo copy leaked to another guild');

    // The state owner is the only rule for what a copy may do.
    if (undoState(getTemplateRollback(guildId, saved.id)) !== 'open') throw new Error('a fresh copy is not open');
    if (!claimTemplateRollback(guildId, saved.id)) throw new Error('first undo claim was refused');
    if (claimTemplateRollback(guildId, saved.id)) throw new Error('a second undo claim was allowed');
    if (undoState(getTemplateRollback(guildId, saved.id)) !== 'running') throw new Error('a claim does not read as running');
    if (rollbackIsOpen(getTemplateRollback(guildId, saved.id))) throw new Error('a running undo reads as open');
    if (!getOpenTemplateRollback(guildId)) throw new Error('a running undo hides the copy');
    getDb()
      .prepare('UPDATE template_rollbacks SET started_at = ? WHERE id = ?')
      .run(Date.now() - 11 * 60_000, saved.id);
    if (undoState(getTemplateRollback(guildId, saved.id)) !== 'open') throw new Error('an old claim is not released');
    if (!claimTemplateRollback(guildId, saved.id)) throw new Error('an interrupted claim was not retaken');
    if (!clearTemplateRollbackStart(guildId, saved.id)) throw new Error('a failed undo claim was not cleared');
    if (!claimTemplateRollback(guildId, saved.id)) throw new Error('a cleared claim cannot be taken');
    if (releaseRollbackClaims() < 1) throw new Error('boot did not release the claim');
    if (getTemplateRollback(guildId, saved.id)?.started_at !== null) throw new Error('a claim survived the boot release');
    if (getOpenTemplateRollback(guildId)?.id !== saved.id) throw new Error('the released copy is not offered');

    // The confirmation page names the copy and never runs the undo itself.
    const panel = await (
      await import('../src/panels/templates.js')
    ).default.render({
      ctx: { guildId, guild: { id: guildId }, user: { id: 'smoke-admin' }, client: null },
      params: { undo: saved.id },
    });
    const panelText = JSON.stringify(panel);
    if (!panelText.includes('Confirm undo')) throw new Error('undo confirmation has no confirm button');
    if (!panelText.includes(saved.id)) throw new Error('undo confirmation does not name the copy');

    // A used copy reads as used, is refused, and is never offered again.
    if (!markTemplateRollbackUsed(guildId, saved.id)) throw new Error('a copy could not be closed');
    if (undoState(getTemplateRollback(guildId, saved.id)) !== 'used') throw new Error('a closed copy does not read as used');
    if (markTemplateRollbackUsed(guildId, saved.id)) throw new Error('a used copy was closed twice');
    if (getOpenTemplateRollback(guildId)) throw new Error('a used copy is still offered');

    // A used copy is refused before any channel is touched.
    markTemplateRollbackUsed(guildId, saved.id);
    let usedMessage = '';
    try {
      await undoTemplateRollback({ id: guildId }, saved.id);
    } catch (error) {
      usedMessage = error.message;
    }
    if (!/already used/.test(usedMessage)) throw new Error(`used copy: ${usedMessage || 'was accepted'}`);

    // An expired copy is refused too, even by an old button.
    const expired = saveTemplateRollback({ guildId, payload: captured });
    getDb().prepare('UPDATE template_rollbacks SET expires_at = ? WHERE id = ?').run(Date.now() - 1, expired.id);
    if (rollbackIsOpen(getTemplateRollback(guildId, expired.id))) throw new Error('expired copy still reads as open');
    if (getOpenTemplateRollback(guildId)) throw new Error('expired copy is still offered');
    let expiredMessage = '';
    try {
      await undoTemplateRollback({ id: guildId }, expired.id);
    } catch (error) {
      expiredMessage = error.message;
    }
    if (!/24-hour/.test(expiredMessage)) throw new Error(`expired copy: ${expiredMessage || 'was accepted'}`);

    // The restore path is the undo path with `allowExpired`: it claims the
    // copy, rebuilds, and closes it once.
    const restoreGuild = makeTemplateGuild('Restore Guild');
    restoreGuild.guild.id = guildId;
    // A wipe captures member roles, so the fake needs a member list.
    restoreGuild.guild.members.fetch = async () =>
      new Map([['template-bot', { id: 'template-bot', user: { bot: true }, roles: { cache: new Map() } }]]);
    const restored = await undoTemplateRollback(restoreGuild.guild, expired.id, { allowExpired: true });
    if (restored.undoClosed !== true) throw new Error('the restored copy stayed open');
    if (restored.channelsCreated !== 1) throw new Error(`restore created ${restored.channelsCreated} channels`);
    if (undoState(getTemplateRollback(guildId, expired.id)) !== 'used') throw new Error('the restored copy is not used');

    // An unknown id is refused, with no guild lookup.
    let missingMessage = '';
    try {
      await undoTemplateRollback({ id: guildId }, 'rbk-missing');
    } catch (error) {
      missingMessage = error.message;
    }
    if (!/gone/.test(missingMessage)) throw new Error(`missing copy: ${missingMessage || 'was accepted'}`);
  });

  await okAsync('a fresh official template creates the two support channels and both panels', async () => {
    const fresh = makeTemplateGuild('Fresh Official');
    const official = getPresetTemplate('astro-official');
    const result = await applyGuildTemplate(fresh.guild, official.payload);
    if (result.errors.length > 0) throw new Error(result.errors.join('; '));

    const channels = [...fresh.channels.values()];
    const player = channels.find(
      (channel) => normalizeStructureName(channel.name) === 'player-support' && channel.type === ChannelType.GuildText,
    );
    const owner = channels.find(
      (channel) => normalizeStructureName(channel.name) === 'bot-owner-support' && channel.type === ChannelType.GuildText,
    );
    const playerCategory = channels.find((channel) => channel.id === player?.parentId);
    const ownerCategory = channels.find((channel) => channel.id === owner?.parentId);
    if (!player || !owner || !playerCategory || !ownerCategory) throw new Error('support channels are missing');
    if (normalizeStructureName(playerCategory.name) !== 'support') throw new Error('player-support is outside the Support category');
    if (normalizeStructureName(ownerCategory.name) !== 'support') throw new Error('bot-owner-support is outside the Support category');

    const serverOwner = fresh.roles.find((role) => /Server Owner/i.test(role.name));
    if (!serverOwner) throw new Error('Server Owner role is missing');
    const playerRole = player.permissionOverwrites.cache.get(serverOwner.id);
    const ownerRole = owner.permissionOverwrites.cache.get(serverOwner.id);
    if (!playerRole || !ownerRole) throw new Error('support role overwrites are missing');
    const hasBit = (value, bit) => (BigInt(value ?? 0) & bit) === bit;
    if (!hasBit(playerRole.allow, PermissionFlagsBits.SendMessages)) throw new Error('player-support lacks staff write');
    if (!hasBit(ownerRole.allow, PermissionFlagsBits.ViewChannel)) throw new Error('bot-owner-support lacks owner view');
    const playerEveryone = player.permissionOverwrites.cache.get(fresh.guild.id);
    const ownerEveryone = owner.permissionOverwrites.cache.get(fresh.guild.id);
    if (!playerEveryone || !hasBit(playerEveryone.deny, PermissionFlagsBits.SendMessages)) {
      throw new Error('player-support is not read-only');
    }
    if (!ownerEveryone || !hasBit(ownerEveryone.deny, PermissionFlagsBits.ViewChannel)) {
      throw new Error('bot-owner-support is not private');
    }
    for (const channel of [player, owner]) {
      if (!channel.permissionOverwrites.cache.get('template-bot')) throw new Error(`bot access is missing on ${channel.name}`);
    }


    const playerPanel = fresh.sent.find((entry) => normalizeStructureName(entry.channelName) === 'player-support');
    const ownerPanel = fresh.sent.find((entry) => normalizeStructureName(entry.channelName) === 'bot-owner-support');
    if (!playerPanel || !ownerPanel) throw new Error('support panels were not posted');
    const labels = (payload) => payload.components.flatMap((row) => row.components).map((button) => button.data.label);
    if (JSON.stringify(labels(playerPanel.payload)) !== JSON.stringify(['Bug Report', 'Ban Appeal', 'Refund', 'Tech Help', 'OPEN TICKET'])) {
      throw new Error('player panel buttons are wrong');
    }
    if (labels(ownerPanel.payload).length !== 5) throw new Error('owner panel buttons are wrong');
  });

  await okAsync('template apply sets ticket staff roles', async () => {
    const guildId = '920000000000000312';
    ensureGuild({ id: guildId, name: 'Ticket Roles Guild' });
    const fresh = makeTemplateGuild('Ticket Roles');
    fresh.guild.id = guildId;
    const result = await applyGuildTemplate(fresh.guild, getPresetTemplate('astro-official').payload);
    if (result.errors.length > 0) throw new Error(result.errors.join('; '));
    const tickets = getGuildSettings(guildId).tickets;
    const roleId = (name) => fresh.roles.find((role) => role.name === name)?.id;
    // Official AstroBot roles belong only to the official guild; a customer
    // layout sets its normal Server Owner, Admin and Moderator roles.
    const expected = ['Server Owner', 'Server Admin', 'Server Moderator'].map(roleId);
    if (tickets?.staffRoleId !== roleId('Server Owner')) {
      throw new Error(`primary staff role is wrong: ${tickets?.staffRoleId}`);
    }
    if (tickets?.botOwnerRoleId !== roleId('Server Owner')) {
      throw new Error(`bot owner role is wrong: ${tickets?.botOwnerRoleId}`);
    }
    if (!expected.every((id) => tickets?.supportRoleIds?.includes(id))) {
      throw new Error(`ticket staff roles missing: ${JSON.stringify(tickets?.supportRoleIds)}`);
    }
  });

  await okAsync('an existing support channel gets the template support permissions', async () => {
    const existing = makeTemplateGuild('Existing Support');
    const category = await existing.guild.channels.create({ name: '🎫・Support', type: ChannelType.GuildCategory });
    const player = await existing.guild.channels.create({ name: 'player-support', type: ChannelType.GuildText, parent: category.id });
    const result = await applyGuildTemplate(existing.guild, getPresetTemplate('astro-official').payload);
    if (result.errors.length > 0) throw new Error(result.errors.join('; '));

    const serverOwner = existing.roles.find((role) => /Server Owner/i.test(role.name));
    if (!serverOwner) throw new Error('Server Owner role is missing');
    if (!player.permissionOverwrites.cache.get(serverOwner.id)) {
      throw new Error('existing support channel has no staff overwrite');
    }
    const everyone = player.permissionOverwrites.cache.get(existing.guild.roles.everyone.id);
    if (!everyone || !(BigInt(everyone.deny ?? 0) & PermissionFlagsBits.SendMessages)) {
      throw new Error('existing support channel is not read-only');
    }
    if (!player.permissionOverwrites.cache.get('template-bot')) throw new Error('existing support channel has no bot access');
  });

  await okAsync('plan roles ship to community servers and official staff roles stay home', async () => {
    const fresh = makeTemplateGuild('Community Server');
    const result = await applyGuildTemplate(fresh.guild, getPresetTemplate('astro-official').payload);
    if (result.errors.length > 0) throw new Error(result.errors.join('; '));

    const created = fresh.roles.map((role) => role.name);
    const planRoles = ['ASTRO PRO', 'VIP', 'Donator', 'Business', 'Creator'];
    const missing = planRoles.filter((name) => !created.includes(name));
    if (missing.length > 0) throw new Error(`plan roles missing: ${missing.join(', ')}`);

    const officialStaff = ['AstroBot Owner', 'AstroBot Administrator', 'AstroBot Moderator', 'Support Team'];
    const leaked = officialStaff.filter((name) => created.includes(name));
    if (leaked.length > 0) throw new Error(`official staff leaked: ${leaked.join(', ')}`);
  });

  // --- progression -------------------------------------------------------
  const xp = awardXp({ guildId: GUILD, userId: ALICE, xp: 500 });
  ok('XP levels the player', xp.level >= 3, `level ${xp.level}`);
  const progress = summary(GUILD, ALICE);
  ok('progression summary exposes level and battle pass', progress.level >= 3 && progress.pass !== null);

  // --- RCON parser + killfeed -------------------------------------------
  const kill = parseLine(
    'Alice[76561198000000000] was killed by Bob[76561198000000001] using AssaultRifle at (120.4, 3.0, -890.2)',
    { guildId: GUILD, serverId: 'srv1' },
  );
  ok('parser detects kills', kill?.kind === 'kill', JSON.stringify(kill));
  ok('parser splits victim name', kill?.victim?.name === 'Alice');
  ok('parser splits killer steam id', kill?.killer?.externalId === '76561198000000001');
  ok('parser normalises weapon', kill?.weapon === 'Assault Rifle', kill?.weapon);
  ok('parser extracts coordinates + grid', kill?.coordinates?.grid?.length >= 2);

  const suicide = parseLine('Alice[76561198000000000] committed suicide', { guildId: GUILD });
  ok('parser detects suicides', suicide?.kind === 'suicide');

  const fall = parseLine('xl HOMING lx was killed by fall!', { guildId: GUILD });
  ok('environment death is not a PvP kill', fall?.kind === 'environment' && fall.cause === 'Fall Damage' && fall.victim?.name === 'xl HOMING lx', JSON.stringify(fall));
  const drowned = parseLine('Bob was killed by drowned', { guildId: GUILD });
  ok('drowning is an environment death', drowned?.kind === 'environment' && drowned.cause === 'Drowning');
  const bear = parseLine('Alice was killed by bear', { guildId: GUILD });
  ok('animal kills stay NPC kills', bear?.kind === 'kill' && bear.npc === true);

  cachePositions({ guildId: GUILD, players: [{ name: 'Tracker', position: { x: 100, y: 40, z: 200 } }] });
  const tracked = trackedPosition(GUILD, 'tracker');
  ok('position cache returns a fresh point', tracked?.x === 100 && tracked?.z === 200);
  ok('position cache ignores unknown names', trackedPosition(GUILD, 'Nobody') === null);

  ok('PvE death uses animal wording', npcDeathText({ victim: { name: 'Alice' }, killer: { name: 'Bear' } }) === '**Alice** was mauled by a **Bear**');
  ok('PvE death names a scientist', npcDeathText({ victim: { name: 'Bob' }, killer: { name: 'Scientist' } }) === '**Bob** was taken out by a **Scientist**');
  ok(
    'player kills an NPC show a clean name',
    npcDeathText({ victim: { name: 'scientistnpc_1234 (Scientist)' }, killer: { name: 'Bob' } }) ===
      '**Bob** took out a **Scientist**' &&
      npcDeathText({ victim: { name: 'bear (Bear)' }, killer: { name: 'Bob' } }) === '**Bob** hunted a **Bear**' &&
      npcDeathText({ victim: { name: 'bradleyapc' }, killer: { name: 'Bob' } }) === '**Bob** destroyed **Bradley APC**',
  );
  ok(
    'setting picker shows names and values, never a type word or id',
    (() => {
      const channels = new Map([['1581189364069961848', { name: 'killfeed' }]]);
      const roles = new Map([['300000000000000001', { name: 'VIP' }]]);
      const ctx = { guild: { channels: { cache: channels }, roles: { cache: roles } } };
      return (
        settingOptionDescription({ ctx, field: { type: 'channel' }, value: '1581189364069961848' }) === '#killfeed' &&
        settingOptionDescription({ ctx, field: { type: 'role' }, value: '300000000000000001' }) === '@VIP' &&
        settingOptionDescription({ ctx, field: { type: 'number' }, value: 3 }) === '3' &&
        settingOptionDescription({ ctx, field: { type: 'json' }, value: [3, 5, 10, 15, 20] }) === '3, 5, 10, 15, 20' &&
        settingOptionDescription({ ctx, field: { type: 'boolean' }, value: true }) === 'On · click to switch' &&
        settingOptionDescription({ ctx, field: { type: 'channel' }, value: '1581189364069960000' }) === 'not in this server'
      );
    })(),
  );
  ok(
    'kit bind matches one chat word',
    findKitByBind([{ name: 'Starter', bind: '!starter' }, { name: 'VIP' }], '!STARTER')?.name === 'Starter' &&
      findKitByBind([{ name: 'Starter', bind: '!starter' }], '!star') === null &&
      findKitByBind([], '!starter') === null,
  );
  ok(
    'kit bind accepts a quick-chat phrase with or without its menu label',
    bindMatches('I need Wood - I Need', 'I need Wood') &&
      bindMatches('I need Wood', 'i need wood') &&
      bindMatches('I need Wood - I Need', 'I need Wood - I Need') &&
      bindMatches('I need Wood', 'd11_quick_chat_i_need_phrase_format wood') &&
      bindMatches('I need Wood - I Need', '[QC] d11_quick_chat_i_need_phrase_format wood') &&
      bindMatches('I need Metal Fragments', 'd11_quick_chat_i_need_phrase_format metal.refined') &&
      bindMatches('I need Stone', 'd11_quick_chat_i_need_phrase_format stones') &&
      bindMatches('I need Stones', 'd11_quick_chat_i_need_phrase_format stones') &&
      bindMatches('Clap', 'd11_quick_chat_clap_phrase_format') &&
      bindMatches('Wave', 'd11_quick_chat_emote_wave_phrase_format') &&
      findKitByBind([{ name: 'Freekit', bind: 'I need Wood' }], 'd11_quick_chat_i_need_phrase_format wood')?.name === 'Freekit' &&
      !bindMatches('I need Wood', 'd11_quick_chat_i_need_phrase_format scrap') &&
      !bindMatches('I need Wood', 'I need Scrap') &&
      !bindMatches('!starter', 'I need Wood'),
  );
  ok(
    'server cooldown is shared and expires',
    (() => {
      const kit = { name: 'Shared', serverCooldownMinutes: 30 };
      if (serverCooldownLeft('smoke-shared', kit, serverCooldownMs(kit), 1_000) !== 0) return false;
      markServerClaim('smoke-shared', kit, 1_000);
      return (
        serverCooldownLeft('smoke-shared', kit, serverCooldownMs(kit), 1_000) === 1_800_000 &&
        serverCooldownLeft('smoke-shared', kit, serverCooldownMs(kit), 1_801_000) === 0
      );
    })(),
  );
  ok(
    'server cooldown is saved to disk and read back',
    (() => {
      const kit = { name: 'Saved', serverCooldownMinutes: 15 };
      markServerClaim('smoke-saved', kit, 2_000_000);
      const rows = JSON.parse(fs.readFileSync(process.env.KIT_COOLDOWNS_FILE, 'utf8'))?.claims ?? {};
      return Number(rows['smoke-saved:saved']) === 2_000_000;
    })(),
  );
  ok(
    'kit rename keeps fields and refuses a name in use',
    (() => {
      const kits = [
        { name: 'vipkit', price: 100, roleId: 'r1', bind: '!vip' },
        { name: 'freekit', price: 0 },
      ];
      const renamed = renameKitInList(kits, 'VIPKIT', 'Vip Kit');
      const clash = (() => {
        try {
          renameKitInList(kits, 'vipkit', 'freekit');
          return false;
        } catch {
          return true;
        }
      })();
      const same = renameKitInList(kits, 'vipkit', ' vipkit ');
      return (
        renamed.name === 'Vip Kit' &&
        renamed.changed === true &&
        renamed.kits[0].price === 100 &&
        renamed.kits[0].roleId === 'r1' &&
        renamed.kits[1].name === 'freekit' &&
        kits[0].name === 'vipkit' &&
        clash &&
        same.changed === false
      );
    })(),
  );
  ok(
    'kit edit reply tells a refusal from a change',
    kitEditFailed('[KITMANAGER] The Kit with the name [freekit] already exist!') &&
      kitEditFailed('[KITMANAGER] The Kit with the name [zzz] does not exist!') &&
      kitEditFailed('[KITMANAGER] Cannot create kit. .') &&
      !kitEditFailed('[KITMANAGER] Kit renamed.') &&
      !kitEditFailed(''),
  );
  ok(
    'rename moves the shared cooldown to the new name',
    (() => {
      const oldKit = { name: 'Old Kit', serverCooldownMinutes: 30 };
      const newKit = { name: 'New Kit', serverCooldownMinutes: 30 };
      markServerClaim('smoke-rename', oldKit, 5_000_000);
      renameServerClaim('smoke-rename', 'Old Kit', 'New Kit');
      return (
        serverCooldownLeft('smoke-rename', newKit, serverCooldownMs(newKit), 5_000_000) === 1_800_000 &&
        serverCooldownLeft('smoke-rename', oldKit, serverCooldownMs(oldKit), 5_000_000) === 0
      );
    })(),
  );
  ok(
    'rename moves shop products and login rewards with the kit',
    (() => {
      patchGuildSetting(GUILD, 'shop.products', [{ id: 'p1', name: 'VIP box', kit: 'vipkit' }]);
      patchGuildSetting(GUILD, 'streak.login.milestones', [{ days: 7, kit: 'vipkit' }, { days: 14, kit: 'other' }]);
      patchGuildSetting(GUILD, 'streak.rewards', [{ day: 1, coins: 100, kit: 'vipkit' }, { day: 2, coins: 125, kit: null }]);
      renameKitReferences({ guildId: GUILD, from: 'VIPKIT', to: 'Vip Kit' });
      const settings = getGuildSettings(GUILD);
      return (
        settings.shop.products[0].kit === 'Vip Kit' &&
        settings.streak.login.milestones[0].kit === 'Vip Kit' &&
        settings.streak.login.milestones[1].kit === 'other' &&
        settings.streak.rewards[0].kit === 'Vip Kit' &&
        settings.streak.rewards[1].kit === null
      );
    })(),
  );
  ok(
    'kit cooldown text and placeholders',
    kitCooldownText(90_000) === '2 min' &&
      kitCooldownText(7_500_000) === '2 h 5 min' &&
      kitCooldownMs({ cooldownMinutes: 10 }) === 600_000 &&
      kitMessage('Kit {kit} ready in {time} for {user}', { kit: 'Starter', time: '5 min', user: '<@1>' }) ===
        'Kit Starter ready in 5 min for <@1>',
  );
  await okAsync('chat bind claim: no link, cooldown, delivery, refused kit', async () => {
    const BIND_GUILD = 'smoke-bind';
    const BIND_USER = '200000000000000901';
    const BIND_GAMER = 'BindSmokePlayer';
    const command = 'kit givetoplayer "{kit}" "{user}"';
    patchGuildSetting(
      BIND_GUILD,
      'misc.kits',
      [
        { name: 'bind-free', price: 0, rconCommand: command, roleId: null, bind: '!free' },
        { name: 'bind-cool', price: 0, rconCommand: command, roleId: null, bind: '!cool', cooldownMinutes: 10 },
        { name: 'bind-bad', price: 0, rconCommand: command, roleId: null, bind: '!bad', cooldownMinutes: 10 },
        { name: 'bind-role', price: 0, rconCommand: command, roleId: 'role-smoke', bind: '!role', cooldownMinutes: 10 },
      ],
      { actorId: ALICE },
    );
    upsertLink({ guildId: BIND_GUILD, userId: BIND_USER, platform: 'xbox', gamertag: BIND_GAMER });

    const sent = [];
    let consoleReply = 'Command executed';
    const fake = {
      connected: true,
      request: async (chatCommand) => {
        sent.push(chatCommand);
        return chatCommand.startsWith('say ') || chatCommand.startsWith('global.say ') ? '' : consoleReply;
      },
    };
    // A linked member with no roles: the role-gated kit must be refused.
    const memberWithoutRole = { roles: { cache: new Map() } };
    const fakeClient = {
      guilds: { cache: new Map([[BIND_GUILD, { members: { fetch: async () => memberWithoutRole } }]]) },
    };

    // 1. No link: a reply tells the player to link, and no kit is sent.
    sent.length = 0;
    const noLink = await claimKitFromChat({
      guildId: BIND_GUILD,
      gamertag: 'NoLinkSmokePlayer',
      message: '!free',
      connection: fake,
    });
    if (noLink?.reason !== 'no-link') throw new Error(`no-link case failed: ${JSON.stringify(noLink)}`);
    if (!sent.some((entry) => entry.startsWith('say NoLinkSmokePlayer: link') || entry.startsWith('global.say NoLinkSmokePlayer: link'))) throw new Error('no-link say is missing');
    if (sent.some((entry) => entry.startsWith('kit givetoplayer'))) throw new Error('a kit was sent to an unlinked player');

    // 2. Linked player: the kit is sent, the claim starts the cooldown.
    sent.length = 0;
    const startedAt = Date.now();
    const delivered = await claimKitFromChat({ guildId: BIND_GUILD, gamertag: BIND_GAMER, message: '!FREE', connection: fake });
    if (!delivered?.claimed || !delivered.result?.delivered) throw new Error(`delivery failed: ${JSON.stringify(delivered)}`);
    if (!sent.includes(`kit givetoplayer "bind-free" "${BIND_GAMER}"`)) throw new Error('delivery command is missing');
    if (!sent.some((entry) => entry.startsWith('<color=#A855F7>') || entry.startsWith('say <color=#A855F7>') || entry.startsWith('global.say <color=#A855F7>')) ||
        !sent.some((entry) => entry.includes('Kit bind-free is yours'))) {
      throw new Error('claim say is missing');
    }
    const freeClaim = getKitClaim(BIND_GUILD, BIND_USER, 'bind-free');
    if (!freeClaim || Number(freeClaim.last_claimed_at) < startedAt) throw new Error('delivery did not start the cooldown');

    // 3. Cooldown: no kit command, and the wait appears in the reply.
    recordKitClaim({ guildId: BIND_GUILD, userId: BIND_USER, kitKey: 'bind-cool' });
    sent.length = 0;
    const cooling = await claimKitFromChat({ guildId: BIND_GUILD, gamertag: BIND_GAMER, message: '!cool', connection: fake });
    if (cooling?.reason !== 'cooldown' || !(Number(cooling.left) > 0)) {
      throw new Error(`cooldown case failed: ${JSON.stringify(cooling)}`);
    }
    if (sent.some((entry) => entry.startsWith('kit givetoplayer'))) throw new Error('a kit was sent during cooldown');
    if (!sent.some((entry) => /is on cooldown/.test(entry) && /10 min/.test(entry))) throw new Error('cooldown say is missing');

    // 4. Refused kit: the console refuses it, so no cooldown starts.
    consoleReply = '[KITMANAGER] The Kit with the name [bind-bad] does not exist!';
    sent.length = 0;
    const badBefore = getKitClaim(BIND_GUILD, BIND_USER, 'bind-bad')?.last_claimed_at ?? 0;
    const refused = await claimKitFromChat({ guildId: BIND_GUILD, gamertag: BIND_GAMER, message: '!bad', connection: fake });
    if (refused?.reason !== 'refused' || refused.claimed) throw new Error(`refused case failed: ${JSON.stringify(refused)}`);
    if ((getKitClaim(BIND_GUILD, BIND_USER, 'bind-bad')?.last_claimed_at ?? 0) !== badBefore) {
      throw new Error('a refused kit started a cooldown');
    }

    // 5. Role-gated kit: a linked player without the role gets the role reply.
    sent.length = 0;
    const roleBefore = getKitClaim(BIND_GUILD, BIND_USER, 'bind-role')?.last_claimed_at ?? 0;
    const noRole = await claimKitFromChat({
      guildId: BIND_GUILD,
      gamertag: BIND_GAMER,
      message: '!role',
      connection: fake,
      client: fakeClient,
    });
    if (noRole?.reason !== 'no-role') throw new Error(`role case failed: ${JSON.stringify(noRole)}`);
    if (sent.some((entry) => entry.startsWith('kit givetoplayer'))) throw new Error('a role-gated kit was sent without the role');
    if (!sent.some((entry) => entry.includes('do not have the role for kit bind-role'))) throw new Error('role say is missing');
    if ((getKitClaim(BIND_GUILD, BIND_USER, 'bind-role')?.last_claimed_at ?? 0) !== roleBefore) {
      throw new Error('a role-gated refusal started a cooldown');
    }
  });

  ok(
    'NPC entity lines use the prefab species',
    npcLabel('patrolhelicopter (entity)') === 'Patrol Helicopter' &&
      npcLabel('bear (entity)') === 'Bear' &&
      npcLabel('scientist_1234 (entity)') === 'Scientist' &&
      npcDeathText({ killer: { name: 'patrolhelicopter (entity)' }, victim: { name: 'Zero0None0' } }) ===
        '**Zero0None0** was taken out by the **Patrol Helicopter**',
  );
  ok(
    'a bare entity id is an NPC',
    isEntityId('8307901') &&
      !isEntityId('Bob') &&
      parseLine('8307901 was killed by Zero0None0').npc === true &&
      parseLine('8307901 was killed by Zero0None0').entity === true &&
      npcDeathText({ killer: { name: 'Zero0None0' }, victim: { name: '8307901' } }) ===
        '**Zero0None0** killed an **NPC**' &&
      npcDeathText({ killer: { name: '8307901' }, victim: { name: 'Alice' } }) ===
        '**Alice** was killed by an **NPC**',
  );
  ok(
    'NPC detection reads prefab ids',
    isNpc('scientist_1234') &&
      isNpc('scientistnpc_2') &&
      isNpc('bradleyapc') &&
      isNpc('bear (Bear)') &&
      !isNpc('ChickenWing') &&
      !isNpc('Bob'),
  );
  ok(
    'every spawn-list NPC is read as an NPC and gets a clean name',
    [
      ['bear', 'Bear'],
      ['boar', 'Boar'],
      ['chicken', 'Chicken'],
      ['simpleshark', 'Shark'],
      ['stag', 'Stag'],
      ['wolf', 'Wolf'],
    ].every(
      ([shortname, label]) =>
        parseLine(`Alice was killed by ${shortname}`).npc === true && isNpc(shortname) && npcLabel(shortname) === label,
    ) &&
      npcLabel('scarecrow') === 'Scarecrow' &&
      npcLabel('tunneldweller') === 'Tunnel Dweller' &&
      npcLabel('underwaterdweller') === 'Underwater Dweller' &&
      npcLabel('polar bear') === 'Polar Bear' &&
      !isNpc('ChickenWing') &&
      npcDeathText({ victim: { name: 'Simpleshark' }, killer: { name: 'Alice' } }) === '**Alice** hunted a **Shark**',
  );
  ok(
    'NPC labels drop prefab ids',
    npcLabel('bear (Bear)') === 'Bear' &&
      npcLabel('scientistnpc_1234') === 'Scientist' &&
      npcLabel('1234') === 'an NPC' &&
      npcDeathText({ victim: { name: 'Alice' }, killer: { name: 'bear (Bear)' } }) === '**Alice** was mauled by a **Bear**',
  );
  ok(
    'entity sign plan makes unique dots in front of the player',
    (() => {
      const plan = buildEntitySignPlan({ text: 'HI', x: 0, y: 5, z: 0, yaw: 0, spacing: 2 });
      const keys = new Set(plan.pixels.map((point) => `${point.x},${point.y},${point.z}`));
      return (
        plan.text === 'HI' &&
        plan.pixels.length > 10 &&
        plan.pixels.every((point) => [point.x, point.y, point.z].every(Number.isFinite)) &&
        keys.size === plan.pixels.length
      );
    })(),
  );
  ok(
    'repeating spawns validate the timer and amount',
    everyMinutes(30) === 30 &&
      spawnAmount(3) === 3 &&
      (() => {
        try {
          everyMinutes(0);
          return false;
        } catch {
          return true;
        }
      })() &&
      (() => {
        try {
          spawnAmount(11);
          return false;
        } catch {
          return true;
        }
      })(),
  );
  ok(
    'protect box is one Box zone with building and damage off',
    (() => {
      const plan = buildProtectCommands({ name: 'base', x: 10, y: 5, z: 10, width: 30, height: 20, depth: 40 });
      return (
        plan.zoneName === 'protect_base' &&
        plan.commands[0] === 'zones.createcustomzone "protect_base" (10,15,10) 0 Box (30,20,40) 0 0 0 0 0' &&
        plan.commands.some((command) => command.includes('showchatmessage 0'))
      );
    })(),
  );
  ok(
    'entity spawn picks a shortname and builds one command',
    buildEntitySpawnCommand({ shortname: 'bear', x: 2000, y: 300, z: 2000 }) === 'entity.spawn bear 2000,300,2000' &&
      findSpawnEntity('Bear')?.shortname === 'bear' &&
      findSpawnEntity('simpleshark')?.name === 'Shark' &&
      findSpawnEntity('+bear') === null &&
      searchSpawnEntities('palm').length > 0,
  );
  ok(
    'spawn list matches the console entity guide',
    (() => {
      const count = (category) => SPAWN_ENTITIES.filter((entry) => entry.category === category).length;
      return (
        SPAWN_ENTITIES.length === 77 &&
        count('npc') === 6 &&
        count('crate') === 24 &&
        count('vehicle') === 18 &&
        count('interactable') === 12 &&
        count('world') === 17 &&
        findSpawnEntity('cargoshipdynamic1') === null &&
        findSpawnEntity('cargoshipdynamic2') !== null &&
        findSpawnEntity('magnetcrane.entity')?.name === 'Magnet Crane' &&
        findSpawnEntity('car_chassis_2module.entity')?.name === '2 Module Car (Empty)' &&
        findSpawnEntity('car_chassis_4module.entity')?.name === '4 Module Car (Empty)' &&
        findSpawnEntity('loot-barrel-1')?.name === 'Barrel 3'
      );
    })(),
  );
  ok(
    'a refused entity spawn is not counted as sent',
    entitySpawnSucceeded('server spawned bear[2480363] at (2000.00, 300.00, 2000.00)') === true &&
      entitySpawnSucceeded('Entity type not found') === false &&
      entitySpawnSucceeded("Couldn't spawn cargoshipdynamic1") === false &&
      entitySpawnSucceeded('') === false,
  );
  await okAsync('spawn panel offers category, entity, amount, spawn and repeat', async () => {
    const panel = (await import('../src/panels/spawn.js')).default;
    const view = await panel.render({ ctx: { guildId: 'smoke-spawn' }, params: {} });
    const parts = view.components.flatMap((element) => element.components);
    const ids = parts.map((part) => part.data?.custom_id ?? '');
    if (!ids.some((id) => id.includes('spawn:category')) || !ids.some((id) => id.includes('spawn:entity')) || !ids.some((id) => id.includes('spawn:amount'))) {
      throw new Error(`selects missing: ${ids.join(',')}`);
    }
    const go = parts.find((part) => part.data?.custom_id?.includes('spawn:go'));
    if (!go || !go.data.disabled) throw new Error('Spawn now must wait for an entity choice');
    if (!/Spawn an entity/.test(view.embeds[0].data.title)) throw new Error('panel title missing');

    // A pick must keep the other choices: amount on the entity, entity on amount.
    const picked = await panel.render({ ctx: { guildId: 'smoke-spawn' }, params: { entity: 'bear', amount: 5 } });
    const pickedIds = picked.components.flatMap((element) => element.components).map((part) => part.data?.custom_id ?? '');
    if (!pickedIds.some((id) => id.endsWith('spawn:category:npc:5:none:me'))) throw new Error('category pick lost the amount');
    if (!pickedIds.some((id) => id.endsWith('spawn:entity:npc:5:none:me'))) throw new Error('entity pick lost the amount');
    if (!pickedIds.some((id) => id.endsWith('spawn:amount:npc:5:bear:me'))) throw new Error('amount pick lost the entity');
  });

  await okAsync('the booth rolls a prize or a kill from config', async () => {
    const {
      activeTheBoothRound,
      boothOutcome,
      endTheBoothRound,
      enterTheBooth,
      normalizeTheBooth,
      pickLootKit,
      saveTheBooth,
      startTheBoothRound,
      theBoothProblems,
    } = await import('../src/services/the-booth-service.js');

    const clean = normalizeTheBooth({ guildId: GUILD, booths: ['red', 'red', ' blue '], killChance: 500, minPlayers: 0, roundMinutes: 0 });
    if (clean.booths.length !== 2 || clean.killChance !== 100 || clean.minPlayers !== 1 || clean.roundMinutes !== 1) {
      throw new Error(`config clean is wrong: ${JSON.stringify(clean)}`);
    }
    if (boothOutcome(0.2, 50) !== 'kill' || boothOutcome(0.9, 50) !== 'kit' || boothOutcome(0.5, 0) !== 'kit' || boothOutcome(0.9, 100) !== 'kill') {
      throw new Error('outcome roll is wrong');
    }
    if (pickLootKit(['a', 'b', 'c'], 0.9) !== 'c' || pickLootKit([], 0.5) !== null) throw new Error('loot pick is wrong');
    if (theBoothProblems(clean).length === 0) throw new Error('one booth must be refused');
    if (theBoothProblems({ ...clean, booths: ['red', 'blue'], lootKits: ['freekit'] }).length !== 0) {
      throw new Error('a ready config was refused');
    }

    await saveTheBooth(GUILD, {
      enabled: true,
      booths: ['red', 'blue'],
      lootKits: ['freekit'],
      minPlayers: 1,
      killChance: 100,
      roundMinutes: 5,
      roleId: null,
      fee: 0,
    });
    const gamertag = 'BoothRoller';
    upsertLink({ guildId: GUILD, userId: '200000000000000012', platform: 'xbox', gamertag });
    const commands = [];
    const fake = {
      connected: true,
      request: async (command) => {
        commands.push(command);
        if (command === 'playerlist') return JSON.stringify([{ displayname: gamertag }]);
        return 'server reply';
      },
    };
    const round = await startTheBoothRound({ guildId: GUILD, connection: fake });
    if (!activeTheBoothRound(GUILD) || round.booths.size !== 2) throw new Error('round did not start');
    const other = await enterTheBooth({ guildId: GUILD, connection: fake, boothName: 'green', gamertag });
    if (other.played) throw new Error('a booth outside the round must not roll');
    const kill = await enterTheBooth({ guildId: GUILD, connection: fake, boothName: 'red', gamertag, random: () => 0 });
    if (kill.action !== 'killed') throw new Error(`kill roll gave ${kill.action}`);
    if (!commands.some((command) => command === `global.killplayer "${gamertag}"`)) throw new Error('kill command missing');
    if (!commands.some((command) => command.includes('loot bag'))) throw new Error('loot cleanup command missing');
    const again = await enterTheBooth({ guildId: GUILD, connection: fake, boothName: 'blue', gamertag });
    if (again.played) throw new Error('a player must roll once per round');
    endTheBoothRound(GUILD);
    if (activeTheBoothRound(GUILD)) throw new Error('round did not stop');
  });

  await okAsync('the booth panel clamps select limits to its options', async () => {
    const previousFile = process.env.BOOTHS_FILE;
    const file = pathJoin(tmpdir(), `astro-the-booth-panel-smoke-${process.pid}.json`);
    process.env.BOOTHS_FILE = file;
    const previousKits = getGuildSettings(GUILD).misc.kits ?? [];
    try {
      fs.writeFileSync(
        file,
        JSON.stringify({
          booths: [
            { guildId: GUILD, name: 'red', color: '#ff0000' },
            { guildId: GUILD, name: 'blue', color: '#0000ff' },
          ],
        }),
      );
      patchGuildSetting(GUILD, 'misc.kits', [{ name: 'kit-a' }, { name: 'kit-b' }], { actorId: ALICE });
      const panel = (await import('../src/panels/the-booth.js')).default;
      const view = await panel.render({ ctx: { guildId: GUILD }, params: {} });
      const issues = payloadLimitIssues(view);
      if (issues.length > 0) throw new Error(issues.join('; '));
      const selects = view.components.flatMap((element) => element.toJSON().components).filter((part) => part.type === 3);
      if (selects.length !== 2 || selects.some((part) => part.max_values !== 2)) {
        throw new Error(`select max_values: ${selects.map((part) => part.max_values).join(',')}`);
      }
    } finally {
      patchGuildSetting(GUILD, 'misc.kits', previousKits, { actorId: ALICE });
      if (previousFile === undefined) delete process.env.BOOTHS_FILE;
      else process.env.BOOTHS_FILE = previousFile;
      fs.rmSync(file, { force: true });
    }
  });

  await okAsync('spawn panel can pick a linked member as the target', async () => {
    upsertLink({ guildId: 'smoke-spawn', userId: '200000000000000009', platform: 'xbox', gamertag: 'TargetPlayer' });
    const panel = (await import('../src/panels/spawn.js')).default;
    const view = await panel.render({ ctx: { guildId: 'smoke-spawn' }, params: { entity: 'bear' } });
    const parts = view.components.flatMap((element) => element.components);
    const target = parts.find((part) => part.data?.custom_id?.includes('spawn:target'));
    if (!target) throw new Error('no target select for a linked member');
    const values = target.options.map((option) => option.data.value);
    if (!values.includes('200000000000000009')) throw new Error(`target list missing: ${values.join(',')}`);
    const picked = await panel.render({
      ctx: { guildId: 'smoke-spawn' },
      params: { entity: 'bear', target: '200000000000000009' },
    });
    const ids = picked.components.flatMap((element) => element.components).map((part) => part.data?.custom_id ?? '');
    if (!ids.some((id) => id.endsWith('spawn:go:npc:1:bear:200000000000000009'))) {
      throw new Error('the target is lost from the spawn button');
    }
  });

  await okAsync('spawn uses the linked target position', async () => {
    const target = '200000000000000010';
    upsertLink({ guildId: 'smoke-spawn2', userId: target, platform: 'xbox', gamertag: 'TargetPlayer2' });
    const sent = [];
    const fake = {
      connected: true,
      request: async (command) => {
        sent.push(command);
        if (command === 'playerlist') return JSON.stringify([{ displayname: 'TargetPlayer2', posi: '(111,22,333)' }]);
        return 'server spawned bear[1] at (111.00, 22.00, 333.00)';
      },
    };
    const result = await spawnEntityAtStaff({
      guildId: 'smoke-spawn2',
      userId: '200000000000000011',
      connection: fake,
      shortname: 'bear',
      amount: 1,
      targetUserId: target,
    });
    if (result.spawned !== 1 || result.pose.position.x !== 111 || result.pose.gamertag !== 'TargetPlayer2') {
      throw new Error(`target spawn used ${JSON.stringify(result.pose)}`);
    }
    if (!sent.some((command) => command.includes('entity.spawn bear 111,22,333'))) {
      throw new Error(`spawn command used the wrong point: ${sent.join(' | ')}`);
    }
  });

  await okAsync('spawn panel switches entity list when the category changes', async () => {
    const panel = (await import('../src/panels/spawn.js')).default;
    const npc = await panel.render({ ctx: { guildId: 'smoke-spawn' }, params: { category: 'npc' } });
    const vehicle = await panel.render({ ctx: { guildId: 'smoke-spawn' }, params: { category: 'vehicle' } });
    const values = (view) =>
      view.components
        .flatMap((element) => element.components)
        .find((part) => part.data?.custom_id?.includes('spawn:entity'))
        ?.options.map((option) => option.data.value) ?? [];
    if (!values(npc).includes('bear') || values(npc).includes('minicopter.entity') || !values(vehicle).includes('minicopter.entity')) {
      throw new Error(`category lists are wrong: npc=${values(npc).slice(0, 3)} vehicle=${values(vehicle).slice(0, 3)}`);
    }
  });

  ok(
    'flip mirrors the sign and rotate turns it',
    (() => {
      const plain = buildEntitySignPlan({ text: 'HI', x: 0, y: 5, z: 0, yaw: 0, spacing: 2 });
      const flipped = buildEntitySignPlan({ text: 'HI', x: 0, y: 5, z: 0, yaw: 0, spacing: 2, flip: true });
      const turned = buildEntitySignPlan({ text: 'HI', x: 0, y: 5, z: 0, yaw: 0, spacing: 2, rotate: 90 });
      const zs = turned.pixels.map((point) => point.z);
      return (
        flipped.flip === true &&
        turned.rotate === 90 &&
        flipped.pixels.every((point, index) => point.x === -plain.pixels[index].x && point.y === plain.pixels[index].y) &&
        // A 90 degree turn puts the text along z instead of x.
        turned.pixels.every((point) => point.x === 2) &&
        Math.max(...zs) - Math.min(...zs) > 10
      );
    })(),
  );
  ok(
    'the sign rebuild loop rebuilds once and obeys the switch',
    (() => {
      const dir = fs.mkdtempSync(pathJoin(tmpdir(), 'sign-loop-'));
      const service = new URL('../src/services/entity-signs.js', import.meta.url).href;
      const watcher = new URL('../src/services/sign-rebuild-watch.js', import.meta.url).href;
      const guilds = new URL('../src/db/repositories/guilds.js', import.meta.url).href;
      const database = new URL('../src/db/index.js', import.meta.url).href;
      const script = `
        const wait = (ms) => new Promise((done) => setTimeout(done, ms));
        const { initDatabase } = await import(${JSON.stringify(database)});
        initDatabase();
        const { saveEntitySign } = await import(${JSON.stringify(service)});
        const { startSignRebuildLoop } = await import(${JSON.stringify(watcher)});
        const { patchGuildSetting } = await import(${JSON.stringify(guilds)});
        await saveEntitySign({ guildId: 'g1', name: 'test', text: 'I', shortname: 'stone-ore', spacing: 2, x: 0, y: 0, z: 0, ids: ['111'], pixels: [{ x: 1, y: 2, z: 3 }] });
        let uptime = 1000;
        const calls = [];
        const conn = { guildId: 'g1', connected: true, request: async (cmd) => {
          calls.push(cmd);
          if (cmd === 'serverinfo') return JSON.stringify({ Uptime: uptime });
          if (cmd.startsWith('entity.spawn')) return 'server spawned stone-ore[900001] at (1, 2, 3)';
          return '';
        } };
        const stop = startSignRebuildLoop({ rconManager: { connections: new Map([['g1', conn]]) }, intervalMs: 60 });
        const spawns = () => calls.filter((cmd) => cmd.startsWith('entity.spawn')).length;
        await wait(200);
        const firstTick = spawns();
        uptime = 10;
        await wait(250);
        const afterRestart = spawns();
        patchGuildSetting('g1', 'entitySigns.autoRebuild', false);
        uptime = 5;
        await wait(250);
        const afterSwitchOff = spawns();
        stop();
        console.log(JSON.stringify({ firstTick, afterRestart, afterSwitchOff }));
        process.exit(firstTick === 0 && afterRestart === 1 && afterSwitchOff === 1 ? 0 : 1);
      `;
      try {
        const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
          env: { ...process.env, DATABASE_PATH: pathJoin(dir, 'bot.db') },
          cwd: process.cwd(),
          encoding: 'utf8',
          timeout: 30_000,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        return out.trim().endsWith('{"firstTick":0,"afterRestart":1,"afterSwitchOff":1}');
      } catch {
        return false;
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    })(),
  );
  ok(
    'a sign preview shows the dots and their count',
    (() => {
      const preview = renderSignPreview({ text: 'HI', spacing: 2 });
      const lines = preview.grid.split('\n');
      const marked = lines.join('').split('').filter((spot) => spot === '#').length;
      return (
        lines.length === 7 &&
        preview.text === 'HI' &&
        preview.spacing === 2 &&
        preview.dots === marked &&
        preview.dots === 28 &&
        preview.columns === 11
      );
    })(),
  );
  ok(
    'a sign box covers the dots with a margin',
    (() => {
      const plan = buildSignProtectPlan({
        pixels: [{ x: 0, y: 10, z: 0 }, { x: 10, y: 20, z: 0 }],
        baseY: 5,
        name: 'WELCOME',
      });
      return (
        plan.size.x === 18 &&
        plan.size.y === 23 &&
        plan.size.z === 8 &&
        plan.center.x === 5 &&
        plan.center.z === 0 &&
        plan.baseY === 5 &&
        plan.name.startsWith('sign-WELCOME-') &&
        plan.name.length <= 20 &&
        signZoneName('A'.repeat(20)) !== signZoneName('B'.repeat(20))
      );
    })(),
  );
  ok(
    'server uptime is read and a restart is spotted',
    (() => {
      const reply = '{\n  "Hostname": "Astro 3X",\n  "EntityCount": 108432,\n  "Uptime": 167359,\n  "Map": "Procedural Map"\n}';
      return (
        parseServerUptime(reply) === 167359 &&
        parseServerUptime('no json here') === null &&
        serverRestarted({ previous: 90_000, current: 30 }) === true &&
        serverRestarted({ previous: 30, current: 90_000 }) === false &&
        // A server that was up for 100 s and comes back at 20 s did restart.
        serverRestarted({ previous: 100, current: 20 }) === true &&
        serverRestarted({ previous: 990, current: 1000 }) === false &&
        serverRestarted({ previous: null, current: 30 }) === false
      );
    })(),
  );
  ok(
    'a spawned entity id is read from the console reply',
    parseSpawnedEntityId('server spawned woodbox_deployed[2494616] at (2000.00, 300.00, 2000.00)') === '2494616' &&
      parseSpawnedEntityId('Entity type not found') === null,
  );
  ok(
    'the first in-game ad waits one minute, then uses the interval',
    (() => {
      const at = 1_000_000;
      const last = firstAdLastSent({ minutes: 30, at });
      return last === at - 29 * 60_000 && at + 60_000 - last === 30 * 60_000;
    })(),
  );
  ok(
    'in-game ad fills the plan and strips quotes',
    buildGameBroadcastText({ message: 'Powered by AstroBot', includePlan: true, planLabel: 'Pro' }) ===
      'Powered by AstroBot · Pro plan' &&
      buildGameBroadcastText({ message: 'Visit {server} · {plan}', planLabel: 'Max', serverName: 'Live' }) ===
        'Visit Live · Max' &&
      buildGameBroadcastText({ message: 'Say "hi"', planLabel: 'Basic' }) === "Say 'hi'" &&
      buildGameBroadcastText({ message: '{plan}', includePlan: true, planLabel: 'Pro' }) === 'Pro' &&
      buildGameBroadcastText({ message: '' }) === 'Powered by AstroBot',
  );
  ok(
    'game-feed and tailored placeholders fill',
    usesPvePlaceholder('{KillerPvEKills}') &&
      !usesPvePlaceholder('{KillerKills}') &&
      distanceLabel() === 'Mystery Box' &&
      distanceLabel(42.4) === '42m' &&
      (() => {
        const values = buildPlaceholders({
          guildId: GUILD,
          event: { killer: { name: 'K' }, victim: { name: 'V' } },
          identity: { killer: { teamTag: 'TAG', teamName: 'Team One' }, victim: {} },
        });
        return (
          values.KillerClanTag === '[TAG]' &&
          values.KillerClanName === 'Team One' &&
          values.VictimBadge === 'Stone' &&
          typeof values.Currency === 'string' &&
          values.Currency.length > 0
        );
      })(),
  );
  ok(
    'console NPC prefabs have clean names',
    npcLabel('tunneldweller') === 'Tunnel Dweller' &&
      npcLabel('npc_underwaterdweller') === 'Underwater Dweller' &&
      npcLabel('scientistnpc_heavy') === 'Heavy Scientist' &&
      npcLabel('scientistnpc_junkpile') === 'Scientist' &&
      npcLabel('scientistnpc_roam') === 'Scientist' &&
      npcLabel('scientistnpc_oilrig') === 'Oil Rig Scientist' &&
      npcLabel('scientistnpc_cargo') === 'Cargo Scientist' &&
      npcLabel('scarecrow') === 'Scarecrow' &&
      npcLabel('murderer') === 'Scarecrow' &&
      npcLabel('bradleyapc') === 'Bradley APC' &&
      npcLabel('patrolhelicopter') === 'Patrol Helicopter' &&
      npcLabel('polarbear') === 'Polar Bear' &&
      npcLabel('stag') === 'Stag' &&
      cleanNpcName('scientistnpc_1234 (Scientist)') === 'Scientist' &&
      cleanNpcName('bear[2480363]') === 'bear',
  );
  ok(
    'kill verbs follow the distance',
    pickVerb({ verbs: ['clapped'], longRangeVerbs: ['sniped'], closeRangeVerbs: ['jumped'] }, 150, () => 0) === 'sniped' &&
      pickVerb({ verbs: ['clapped'], longRangeVerbs: ['sniped'], closeRangeVerbs: ['jumped'] }, 2, () => 0) === 'jumped' &&
      pickVerb({ verbs: ['clapped'], longRangeVerbs: ['sniped'], closeRangeVerbs: ['jumped'] }, 30, () => 0) === 'clapped',
  );
  const verbLine = formatKillfeed(
    { guildId: GUILD, killer: { name: 'Bob' }, victim: { name: 'Alice' } },
    { settings: getGuildSettings(GUILD), layout: '{killer} {verb} {victim}' },
  );
  ok('layout fills the chosen kill verb', !verbLine.includes('{verb}') && verbLine.startsWith('Bob ') && verbLine.endsWith(' Alice'), verbLine);

  const join = parseLine('Bob joined the server', { guildId: GUILD });
  ok('parser detects joins', join?.kind === 'join' && join.player.name === 'Bob');
  ok(
    'parser classifies event spawns as PvE and keeps admin spawns admin',
    (() => {
      const spawns = [
        ['Cargo Ship spawned', 'Cargo Ship'],
        ['Patrol Helicopter spawned', 'Patrol Helicopter'],
        ['Bradley APC spawned', 'Bradley APC'],
        ['Supply Drop spawned at (120, 35, -440)', 'Supply Drop'],
        ['Meteor spawned', 'Meteor'],
        ['Chinook inbound', 'Chinook'],
        ['Cargo Ship spawning', 'Cargo Ship'],
      ];
      return (
        spawns.every(([line, subject]) => {
          const event = parseLine(line, { guildId: GUILD });
          return event?.kind === 'pve' && event.subject === subject;
        }) &&
        parseLine('ADMIN spawned cargo ship', { guildId: GUILD })?.kind === 'admin' &&
        parseLine('server spawned bear[2480363] at (1,2,3)', { guildId: GUILD })?.kind === 'admin'
      );
    })(),
  );
  ok(
    'parser keeps player names and note text from console note lines',
    (() => {
      const wrote = parseLine('Alice wrote a note: Meet at Outpost', { guildId: GUILD });
      const bracketed = parseLine('[NOTE] Bob: Trade at bandit', { guildId: GUILD });
      const byline = parseLine('Note by Carol: Hello there', { guildId: GUILD });
      const placed = parseLine('Dave placed a note saying: Keep out', { guildId: GUILD });
      const writtenBy = parseLine('Note written by Erin: Trade at Outpost', { guildId: GUILD });
      const dashLine = parseLine('[PLAYER NOTE] Faye - Hello there', { guildId: GUILD });
      return (
        wrote?.kind === 'note' && wrote.player.name === 'Alice' && wrote.message === 'Meet at Outpost' &&
        bracketed?.kind === 'note' && bracketed.player.name === 'Bob' && bracketed.message === 'Trade at bandit' &&
        byline?.kind === 'note' && byline.player.name === 'Carol' && byline.message === 'Hello there' &&
        placed?.kind === 'note' && placed.player.name === 'Dave' && placed.message === 'Keep out' &&
        writtenBy?.kind === 'note' && writtenBy.player.name === 'Erin' && writtenBy.message === 'Trade at Outpost' &&
        dashLine?.kind === 'note' && dashLine.player.name === 'Faye' && dashLine.message === 'Hello there'
      );
    })(),
  );
  await okAsync('activity feeds send staff spawns to admin-feed and player notes to note-feed', async () => {
    const adminSent = [];
    const noteSent = [];
    const adminChannel = { name: 'admin-feed', send: async (payload) => adminSent.push(payload) };
    const noteChannel = { name: 'note-feed', send: async (payload) => noteSent.push(payload) };
    const channels = new Map([
      ['c-admin', adminChannel],
      ['c-note', noteChannel],
    ]);
    const guild = { id: GUILD, channels: { cache: channels, fetch: async () => channels } };
    const client = { guilds: { cache: new Map([[GUILD, guild]]), fetch: async () => guild } };
    await postAdminSpawn({
      client,
      guildId: GUILD,
      actorId: '200000000000000777',
      actorName: 'Admin Bob',
      entityName: 'Bear',
      spawned: 2,
      amount: 2,
      position: { x: 1, y: 2, z: 3 },
      source: 'Repeating spawn',
      repeatName: 'bear-loop',
      repeatMinutes: 30,
      serverLabel: 'Astro 3X',
    });
    await postAdminAction({ client, guildId: GUILD, raw: 'ADMIN spawned helicopter', serverLabel: 'Astro 3X' });
    await postPlayerNote({ client, guildId: GUILD, playerName: 'Alice', message: 'Meet at Outpost', serverLabel: 'Astro 3X' });
    await postPlayerNote({
      client,
      guildId: GUILD,
      playerName: '**Alice**\n@everyone',
      message: '**bold** <@123>\n# Heading',
      serverLabel: 'Astro 3X',
    });
    const adminJson = JSON.stringify(adminSent);
    const noteJson = JSON.stringify(noteSent);
    const safeNote = noteSent[1]?.embeds?.[0]?.data?.description ?? '';
    if (
      adminSent.length !== 2 ||
      !adminJson.includes('Admin spawn') ||
      !adminJson.includes('Admin Bob') ||
      !adminJson.includes('2 × Bear') ||
      !adminJson.includes('Repeating spawn') ||
      !adminJson.includes('bear-loop') ||
      !adminJson.includes('every 30 min') ||
      !adminJson.includes('Admin action') ||
      noteSent.length !== 2 ||
      !noteJson.includes('Player note') ||
      !noteJson.includes('Alice') ||
      !noteJson.includes('Meet at Outpost') ||
      !safeNote.includes('**\\*\\*Alice\\*\\* @everyone** wrote in a note:') ||
      !safeNote.includes('\\*\\*bold\\*\\* <@123>') ||
      !safeNote.includes('\\# Heading') ||
      noteSent[1]?.allowedMentions?.parse?.length !== 0
    ) {
      throw new Error(`admin=${adminJson.slice(0, 300)} note=${noteJson.slice(0, 500)}`);
    }
  });
  await okAsync('event spawns reach the configured PvE telemetry feed', async () => {
    const guildId = `${GUILD}pve`;
    ensureGuild({ id: guildId, name: 'PvE Feed Smoke' });
    patchGuildSetting(guildId, 'telemetry.pveEvents', true);
    patchGuildSetting(guildId, 'channels.telemetry', 'pve-telemetry-smoke');
    const sent = [];
    const channel = {
      id: 'pve-telemetry-smoke',
      name: 'telemetry',
      isTextBased: () => true,
      send: async (payload) => {
        sent.push(payload);
        return { id: 'pve-message' };
      },
    };
    const guild = {
      id: guildId,
      channels: { cache: new Map([[channel.id, channel]]), fetch: async () => channel },
    };
    const client = {
      guilds: { cache: new Map([[guildId, guild]]), fetch: async () => guild },
      channels: { fetch: async () => channel },
    };
    const router = new TelemetryRouter({ client, rconManager: {} });
    const event = parseLine('Cargo Ship spawned', { guildId, serverId: 'pve-smoke' });
    await router.handle({ guildId, serverId: 'pve-smoke', label: 'Astro 3X' }, event);
    const embed = sent[0]?.embeds?.[0]?.data;
    if (
      event?.kind !== 'pve' ||
      sent.length !== 1 ||
      embed?.title !== 'PvE event' ||
      !String(embed?.description ?? '').includes('Cargo Ship')
    ) {
      throw new Error(JSON.stringify({ event, sent: sent.map((item) => item.embeds?.[0]?.data) }));
    }
  });

  {
    const { CONFIG_SECTIONS } = await import('../src/config/settings-schema.js');
    const section = CONFIG_SECTIONS['note-chat'];
    ok(
      'config has a Note Feed & Global Chat section with an opt-in toggle',
      Boolean(section) &&
        section.fields.some((field) => field.path === 'noteChat.globalChat' && field.type === 'boolean') &&
        section.fields.some((field) => field.path === 'channels.noteFeed' && field.type === 'channel') &&
        section.fields.some((field) => field.path === 'noteChat.cooldownSeconds' && field.type === 'number') &&
        section.fields.some((field) => field.path === 'noteChat.profanityFilter' && field.type === 'boolean') &&
        getGuildSettings(GUILD).noteChat.globalChat === false,
      JSON.stringify(section?.fields?.map((field) => field.path)),
    );
  }

  {
    const { buildNoteChatCommand, filterNoteMessage } = await import('../src/services/note-chat-service.js');
    const profanity = filterNoteMessage('you are a sh1t player', {});
    const clean = filterNoteMessage('Meet at Outpost', {});
    const custom = filterNoteMessage('buy my scam now', { blockedWords: ['scam'] });
    ok(
      'note profanity filter catches plain and leet blocked words',
      profanity.blocked &&
        profanity.matches.includes('shit') &&
        !clean.blocked &&
        clean.clean === 'Meet at Outpost' &&
        custom.blocked,
      JSON.stringify({ profanity, clean, custom }),
    );
    const command = buildNoteChatCommand({
      playerName: 'Alice"\n',
      message: 'hello "there"\n<size=99> global.say bad',
      layout: '<#FFD700>[CHAT] {player}:<#FFFFFF> {message}',
      maxLength: 80,
    });
    ok(
      'note global chat command sanitizes quotes, newlines and tags',
      command === "global.say <#FFD700>[CHAT] Alice:<#FFFFFF> hello there size=99 global.say bad" &&
        !command.includes('\n') &&
        !command.slice('global.say '.length).includes('"'),
      command,
    );
  }

  await okAsync('global note chat relay is opt-in, cooldown-limited and profanity-filtered', async () => {
    const { clearNoteChatCooldowns, relayNoteToGameChat } = await import('../src/services/note-chat-service.js');
    clearNoteChatCooldowns();
    const sent = [];
    const connection = {
      connected: true,
      request: async (command) => {
        sent.push(command);
        return 'Command executed';
      },
    };
    const base = { ...getGuildSettings(GUILD).noteChat };
    const disabled = await relayNoteToGameChat({
      guildId: 'note-test-a',
      playerName: 'Alice',
      message: 'Hello',
      connection,
      settings: { noteChat: { ...base, globalChat: false } },
      now: () => 1000,
    });
    const on = { ...base, globalChat: true, cooldownSeconds: 15, profanityFilter: true };
    const first = await relayNoteToGameChat({
      guildId: 'note-test-a',
      playerName: 'Alice',
      message: 'Meet at Outpost',
      connection,
      settings: { noteChat: on },
      now: () => 1000,
    });
    const cooldown = await relayNoteToGameChat({
      guildId: 'note-test-a',
      playerName: 'Alice',
      message: 'Again',
      connection,
      settings: { noteChat: on },
      now: () => 5000,
    });
    const other = await relayNoteToGameChat({
      guildId: 'note-test-a',
      playerName: 'Bob',
      message: 'Hello all',
      connection,
      settings: { noteChat: on },
      now: () => 5000,
    });
    const after = await relayNoteToGameChat({
      guildId: 'note-test-a',
      playerName: 'Alice',
      message: 'Back again',
      connection,
      settings: { noteChat: on },
      now: () => 17000,
    });
    const blocked = await relayNoteToGameChat({
      guildId: 'note-test-a',
      playerName: 'Carol',
      message: 'fuck this',
      connection,
      settings: { noteChat: on },
      now: () => 1000,
    });
    const offline = await relayNoteToGameChat({
      guildId: 'note-test-a',
      playerName: 'Dan',
      message: 'Hello',
      connection: { connected: false },
      settings: { noteChat: on },
      now: () => 1000,
    });
    if (
      disabled.reason !== 'disabled' ||
      !first.relayed ||
      first.command !== 'global.say <#FFD700>[CHAT] Alice:<#FFFFFF> Meet at Outpost' ||
      cooldown.reason !== 'cooldown' ||
      !other.relayed ||
      !after.relayed ||
      blocked.reason !== 'profanity' ||
      offline.reason !== 'offline' ||
      sent.length !== 3
    ) {
      throw new Error(JSON.stringify({ disabled, first, cooldown, other, after, blocked, offline, sent }));
    }
    return true;
  });

  await okAsync('telemetry posts every note to Discord and relays it when global chat is on', async () => {
    const { clearNoteChatCooldowns } = await import('../src/services/note-chat-service.js');
    const guildId = `${GUILD}note`;
    ensureGuild({ id: guildId, name: 'Note Chat Smoke' });
    patchGuildSetting(guildId, 'noteChat.globalChat', true);
    patchGuildSetting(guildId, 'noteChat.cooldownSeconds', 15);
    patchGuildSetting(guildId, 'noteChat.profanityFilter', true);
    clearNoteChatCooldowns();
    const noteSent = [];
    const commands = [];
    const noteChannel = { name: 'note-feed', send: async (payload) => noteSent.push(payload) };
    const channels = new Map([['c-note', noteChannel]]);
    const guild = { id: guildId, channels: { cache: channels, fetch: async () => channels } };
    const client = { guilds: { cache: new Map([[guildId, guild]]), fetch: async () => guild } };
    const connection = {
      serverId: 'note-server',
      label: 'Astro 3X',
      connected: true,
      request: async (command) => {
        commands.push(command);
        return 'ok';
      },
    };
    const router = new TelemetryRouter({ client, rconManager: { connectionFor: () => connection } });
    await router.handleNote(connection, { kind: 'note', guildId, player: { name: 'Alice' }, message: 'Meet at Outpost' });
    await router.handleNote(connection, { kind: 'note', guildId, player: { name: 'Alice' }, message: 'Too soon' });
    await router.handleNote(connection, { kind: 'note', guildId, player: { name: 'Bob' }, message: 'Buy my shit' });
    if (
      noteSent.length !== 3 ||
      commands.length !== 1 ||
      commands[0] !== 'global.say <#FFD700>[CHAT] Alice:<#FFFFFF> Meet at Outpost'
    ) {
      throw new Error(JSON.stringify({ noteSent: noteSent.length, commands }));
    }
    patchGuildSetting(guildId, 'noteChat.globalChat', false);
    await router.handleNote(connection, { kind: 'note', guildId, player: { name: 'Carol' }, message: 'Hello' });
    if (noteSent.length !== 4 || commands.length !== 1) {
      throw new Error(`off toggle notes=${noteSent.length} commands=${commands.length}`);
    }
    return true;
  });

  const damage = parseLine('Stone Wall took 250 damage from Alice[76561198000000000] at (10, 2, 30) owned by Bob', {
    guildId: GUILD,
  });
  ok('parser detects structure damage with owner', damage?.kind === 'damage' && damage.owner?.name === 'Bob', JSON.stringify(damage));

  const line = formatKillfeed(kill, {
    settings: getGuildSettings(GUILD),
    serverLabel: 'Smoke',
    identity: { killer: { teamTag: 'ABC' }, victim: {} },
  });
  ok(
    'killfeed layout interpolates names, clan tag, verb and weapon',
    line.includes('Bob') && line.includes('[ABC]') && line.includes('Assault Rifle') && !line.includes('{weapon}') && !line.includes('{verb}'),
    line,
  );
  ok(
    'killfeed drops the weapon clause when the console sends no weapon',
    (() => {
      const noWeapon = formatKillfeed(
        { guildId: GUILD, killer: { name: 'Bob' }, victim: { name: 'Alice' }, weapon: 'Unknown', coordinates: null },
        { settings: getGuildSettings(GUILD), layout: '{killer} {verb} {victim} using {weapon} · {distance}m' },
      );
      return !noWeapon.includes('using') && !noWeapon.includes('{weapon}') && !noWeapon.includes('Unknown') && !noWeapon.includes('·');
    })(),
  );
  ok('killfeed does not leave empty clan brackets', !line.includes('[]'));

  const bareKill = formatKillfeed(
    { guildId: GUILD, killer: { name: 'Bob' }, victim: { name: 'Alice' }, weapon: null, coordinates: null },
    { settings: getGuildSettings(GUILD), serverLabel: 'Smoke' },
  );
  ok(
    'killfeed hides missing weapon, distance and grid',
    !/Unknown|\?m|Grid --/.test(bareKill) && bareKill.includes('Bob') && bareKill.includes('Alice'),
    bareKill,
  );

  // --- Game-feed killfeed placeholders ------------------------------------
  const FEED_KILLER = '200000000000000101';
  const FEED_VICTIM = '200000000000000102';
  upsertLink({ guildId: GUILD, userId: FEED_KILLER, platform: 'xbox', gamertag: 'FeedKiller' });
  upsertLink({ guildId: GUILD, userId: FEED_VICTIM, platform: 'xbox', gamertag: 'FeedVictim' });
  credit({ guildId: GUILD, userId: FEED_KILLER, amount: 500 });
  credit({ guildId: GUILD, userId: FEED_VICTIM, amount: 1_000 });
  recordKillStats({ guildId: GUILD, killerId: FEED_KILLER, victimId: FEED_VICTIM });

  const feedKill = parseLine(
    'FeedVictim[76561198000000102] was killed by FeedKiller[76561198000000101] using AssaultRifle at (120.4, 3.0, -890.2)',
    { guildId: GUILD },
  );
  const feedIdentity = {
    killer: { userId: FEED_KILLER, gamertag: 'FeedKiller' },
    victim: { userId: FEED_VICTIM, gamertag: 'FeedVictim' },
  };
  const placeholderLine = formatKillfeed(feedKill, {
    settings: getGuildSettings(GUILD),
    identity: feedIdentity,
    layout:
      '{KillerPlayerName}|{VictimPlayerName}|{KillerKills}|{KillerDeaths}|{KillerKD}|{KillerCurrentStreak}|{KillerBestStreak}|{KillerStreak}|{KillerWallet}|{VictimWallet}|{Currency}|{Stolen}|{Distance}|{KillerPvPKills}|{KillerPvPDeaths}|{KillerPvPKD}|{VictimPvPKills}|{VictimPvPDeaths}|{VictimPvPKD}',
  });
  ok(
    'game-feed placeholders interpolate names, stats, wallets and ratios',
    placeholderLine === 'FeedKiller|FeedVictim|1|0|1.00|1|1|1|500|1,000|coins|0|Mystery Box|1|0|1.00|0|1|0.00',
    placeholderLine,
  );

  recordPveKill(GUILD, FEED_KILLER);
  recordPveKill(GUILD, FEED_KILLER);
  recordPveDeath(GUILD, FEED_KILLER);
  const pvePlaceholders = formatKillfeed(feedKill, {
    settings: getGuildSettings(GUILD),
    identity: feedIdentity,
    layout: '{KillerPvEKills}|{KillerPvEDeaths}|{KillerPvEKD}|{VictimPvEKills}|{VictimPvEDeaths}|{VictimPvEKD}|{KillerStreak}|{KillerBestStreak}',
  });
  ok('pve placeholders use their own kills and deaths', pvePlaceholders === '2|1|2.00|0|0|0.00|0|3', pvePlaceholders);

  const trackedPlaceholders = formatKillfeed(
    { ...feedKill, distance: 42.4, stolen: 100 },
    { settings: getGuildSettings(GUILD), identity: feedIdentity, layout: '{Distance}|{Stolen}' },
  );
  ok('tracked distance and stolen wallet render their values', trackedPlaceholders === '42m|100', trackedPlaceholders);
  ok(
    'unknown placeholders stay visible instead of vanishing',
    formatKillfeed(feedKill, { settings: getGuildSettings(GUILD), identity: feedIdentity, layout: '{NotAPlaceholder}' }) ===
      '{NotAPlaceholder}',
  );

  const { placeholdersPayload } = await import('../src/commands/placeholders.js');
  const placeholderPayload = placeholdersPayload();
  const placeholderEmbed = placeholderPayload.embeds[0].data ?? placeholderPayload.embeds[0];
  const placeholderField = (name) => placeholderEmbed.fields.find((field) => field.name === name)?.value ?? '';
  const placeholderText = JSON.stringify(placeholderPayload);
  ok(
    'placeholders command lists every killfeed token and the formatting notes',
    placeholderEmbed.title === 'Killfeed Placeholders' &&
      GENERAL_PLACEHOLDERS.every((token) => placeholderField('General Placeholders').includes(token)) &&
      PVP_PLACEHOLDERS.every((token) => placeholderField('PvP Stat Placeholders').includes(token)) &&
      PVE_PLACEHOLDERS.every((token) => placeholderField('PvE Stat Placeholders').includes(token)) &&
      LEGACY_PLACEHOLDERS.every((token) => placeholderField('Legacy and Game Feed Tokens').includes(token)) &&
      placeholderText.includes('rounded to 2 decimals') &&
      placeholderText.includes('Mystery Box') &&
      placeholderText.includes('{KillerPlayerName} killed {VictimPlayerName} from {Distance}'),
    placeholderText.slice(0, 300),
  );

  getDb()
    .prepare('UPDATE players SET xp = 1234, level = 25, rival_wins = 7 WHERE guild_id = ? AND user_id = ?')
    .run(GUILD, FEED_KILLER);
  const statPlaceholders = formatKillfeed(feedKill, {
    settings: getGuildSettings(GUILD),
    identity: {
      killer: { ...feedIdentity.killer, teamTag: 'ABC', teamName: 'Astro Clan' },
      victim: { ...feedIdentity.victim, teamTag: 'XYZ', teamName: 'Rivals' },
    },
    layout:
      '{KillerXP}|{KillerLevel}|{KillerRank}|{KillerRankIcon}|{KillerRivalPoints}|{KillerClanTag}|{KillerTeamTag}|{KillerTeamName}|{VictimRank}|{VictimClanTag}|{VictimTeamName}',
  });
  ok(
    'xp, rank, rival points and clan/team tags render',
    statPlaceholders === '1,234|25|Silver|silver|7|[ABC]|ABC|Astro Clan|Stone|[XYZ]|Rivals',
    statPlaceholders,
  );

  patchGuildSetting(GUILD, 'killfeed.embed', true, { actorId: ALICE });
  patchGuildSetting(GUILD, 'channels.killfeed', 'killfeed-embed', { actorId: ALICE });
  const embedFeed = [];
  await dispatchKillfeed({
    client: {
      channels: {
        fetch: async (id) => ({ id, isTextBased: () => true, send: async (payload) => embedFeed.push(payload) }),
      },
    },
    event: feedKill,
    serverLabel: 'Embed',
  });
  ok(
    'killfeed embeds attach the killer rank badge icon',
    embedFeed[0]?.embeds?.[0]?.data?.thumbnail?.url === 'attachment://silver.png' &&
      embedFeed[0]?.files?.[0]?.name === 'silver.png',
    JSON.stringify({ embed: embedFeed[0]?.embeds?.[0]?.data, files: embedFeed[0]?.files?.map((file) => file.name) }),
  );
  patchGuildSetting(GUILD, 'killfeed.embed', false, { actorId: ALICE });

  const storedKillId = recordKillfeedEvent({
    guildId: GUILD,
    serverId: 'server-smoke',
    serverLabel: 'Smoke',
    event: kill,
  });
  patchGuildSetting(GUILD, 'channels.globalKillfeed', 'global-killfeed-smoke');
  patchGuildSetting(GUILD, 'killfeed.globalEnabled', true);
  const globalSent = [];
  const globalClient = {
    channels: {
      fetch: async (id) => ({
        id,
        isTextBased: () => true,
        send: async (payload) => globalSent.push(payload),
      }),
    },
  };
  const globalResult = await processGlobalKillfeed({ client: globalClient });
  const storedKill = getKillfeedEvent(storedKillId);
  ok(
    'local kills are stored and published by the 5-second global feed',
    GLOBAL_KILLFEED_INTERVAL_MS === 5_000 &&
      globalResult.posted === 1 &&
      globalSent[0]?.content?.includes('Smoke') &&
      storedKill?.status === 'posted',
    JSON.stringify({ globalResult, storedKill }),
  );
  ok(
    'global killfeed rejects malformed and stale rows',
    Boolean(validateKillfeedEvent({ ...storedKill, killer_name: '' })) &&
      Boolean(validateKillfeedEvent({ ...storedKill, occurred_at: Date.now() - 25 * 60 * 60 * 1000 })),
  );

  // The killfeed is formatted after stats are written, so the same kill shows
  // the new PvP totals and the wallet amount it is about to take.
  patchGuildSetting(GUILD, 'channels.killfeed', 'killfeed-placeholder', { actorId: ALICE });
  patchGuildSetting(
    GUILD,
    'killfeed.layout',
    '{KillerPlayerName} eliminated {VictimPlayerName} · {KillerPvPKills} PvP kills · {VictimPvPDeaths} PvP deaths · {Stolen} stolen · {Distance}',
    { actorId: ALICE },
  );
  const placeholderFeed = [];
  const placeholderRouter = new TelemetryRouter({
    client: {
      channels: {
        fetch: async (id) => ({ id, isTextBased: () => true, send: async (payload) => placeholderFeed.push(payload) }),
      },
      guilds: { cache: new Map() },
    },
    rconManager: {},
  });
  await placeholderRouter.handleKill({ serverId: 'placeholder-server', label: 'Placeholder' }, feedKill);
  ok(
    'telemetry fills placeholders after recording the kill',
    placeholderFeed[0]?.content?.includes('FeedKiller') &&
      placeholderFeed[0]?.content?.includes('FeedVictim') &&
      !placeholderFeed[0]?.content?.includes('{verb}') &&
      placeholderFeed[0]?.content?.includes('2 PvP kills') &&
      placeholderFeed[0]?.content?.includes('2 PvP deaths') &&
      placeholderFeed[0]?.content?.includes('100 stolen') &&
      placeholderFeed[0]?.content?.includes('Mystery Box'),
    placeholderFeed[0]?.content,
  );

  const telemetry = new TelemetryRouter({
    client: { channels: { fetch: async () => null }, guilds: { cache: new Map() } },
    rconManager: {},
  });
  await telemetry.handleKill(
    { serverId: 'telemetry-smoke', label: 'Telemetry' },
    {
      ...kill,
      killer: { name: 'TelemetryKiller' },
      victim: { name: 'TelemetryVictim' },
      coordinates: null,
    },
  );
  const telemetryRow = getDb()
    .prepare('SELECT * FROM killfeed_events WHERE server_id = ? ORDER BY created_at DESC LIMIT 1')
    .get('telemetry-smoke');
  ok(
    'telemetry persists every local kill before display filters',
    telemetryRow?.killer_name === 'TelemetryKiller' && telemetryRow?.status === 'pending',
    JSON.stringify(telemetryRow),
  );

  // --- protection --------------------------------------------------------
  ok('circle zones contain a point', withinZone({ type: 'circle', x: 0, z: 0, radius: 50 }, { x: 10, z: 10 }));
  ok('circle zones reject outside points', !withinZone({ type: 'circle', x: 0, z: 0, radius: 50 }, { x: 90, z: 10 }));

  const srpSettings = {
    orp: { srpEnabled: true, srpWindows: [{ days: [new Date().getUTCDay()], startHour: 0, endHour: 24 }], zorpEnabled: true, zorpDamageReduction: 75 },
  };
  ok('SRP window is evaluated', isSrpActive(srpSettings, new Date()));

  const zorp = evaluateProtection({
    settings: srpSettings,
    team: { id: 't1' },
    onlineMembers: 0,
    zone: { type: 'circle', x: 0, z: 0, radius: 100 },
    damage: 200,
    point: { x: 5, z: 5 },
  });
  ok('ZORP reduces damage while offline', zorp.reductionPercent === 75 && zorp.appliedDamage === 50, JSON.stringify(zorp));

  // --- games -------------------------------------------------------------
  const shoe = [];
  const bj = startRound({ wager: 100, shoe });
  ok('blackjack deals two cards each', bj.player.length === 2 && bj.dealer.length === 2);
  if (bj.status === 'player') hit(bj);
  const bjView = renderState(bj);
  ok('blackjack renders totals', typeof bjView.playerTotal === 'number' && bjView.dealerTotal !== undefined);

  const dice = rollDice({ wager: 50, choice: 'seven' });
  ok('dice produces a valid total', dice.total >= 2 && dice.total <= 12);
  ok('dice payout follows the seven multiplier', dice.won === (dice.total === 7));

  const slots = spinSlots({ wager: 25 });
  ok('slots spin three reels', slots.reels.length === 3);

  const wheel = spinWheel({ wager: 25 });
  ok('wheel returns a known segment', typeof wheel.multiplier === 'number' && wheel.segment.length > 0);

  const tower = startTower({ wager: 100 });
  climb(tower);
  if (tower.status === 'climbing' && tower.floor > 0) cashOut(tower);
  ok('tower advances or ends deterministically', tower.floor >= 0 && ['climbing', 'fell', 'cashed_out', 'summit'].includes(tower.status));

  const clash = startColorClash({ wager: 100 });
  ok('clash deals seven cards', clash.player.length === 7 && clash.bot.length === 7);
  ok('clash exposes playable cards', Array.isArray(playableIndexes(clash)));

  const mines = startMines({ wager: 100, mines: 3 });
  ok(
    'mines starts with a 20-tile board and three mines',
    MINES_TILES === 20 && mines.minePositions.length === 3 && mines.status === 'playing',
  );
  const safeTile = [...Array(MINES_TILES).keys()].find((index) => !mines.minePositions.includes(index));
  revealMine(mines, safeTile);
  ok('mines raises the multiplier after a safe reveal', mines.safeRevealed === 1 && mines.multiplier > 1);
  cashOutMines(mines);
  ok('mines cash-out locks a payout', mines.status === 'cashed_out' && mines.payout > 0);

  const crash = startCrash({ wager: 100 });
  ok('crash starts at 1x with a valid crash point', crash.status === 'running' && crash.multiplier === 1 && crash.crashPoint >= 1);
  ok('crash multiplier rises over time', crashMultiplierAt(5_000) > 1);
  tickCrash(crash, crash.startedAt + CRASH_MAX_MS);
  ok('crash ends by crash or timeout', crash.status === 'crashed', crash.status);

  ok(
    'roulette parses outside, dozen and straight-number bets',
    parseRouletteBet('red').type === 'red' &&
      parseRouletteBet('dozen2').value === 2 &&
      parseRouletteBet('17').value === 17,
  );
  const roulette = spinRoulette({ wager: 100, bet: 'red' });
  ok(
    'roulette returns a valid European wheel result',
    roulette.number >= 0 && roulette.number <= 36 && ['red', 'black', 'green'].includes(roulette.color) && typeof roulette.won === 'boolean',
  );

  const plinko = dropPlinko({ wager: 100 });
  ok(
    'plinko follows an eight-row path into a known bucket',
    PLINKO_ROWS === 8 && plinko.path.length === 8 && plinko.bucket >= 0 && plinko.bucket < PLINKO_MULTIPLIERS.length && PLINKO_MULTIPLIERS.includes(plinko.multiplier),
  );

  const jackpot = getJackpot(GUILD);
  const contributedJackpot = contributeJackpot({ guildId: GUILD, wager: 1_000, game: 'slots' });
  ok('progressive jackpot accrues a two-percent rake', contributedJackpot.balance === jackpot.balance + 20);
  const jackpotWin = awardJackpot({ guildId: GUILD, userId: ALICE, game: 'slots' });
  ok(
    'progressive jackpot pays out and reseeds',
    jackpotWin?.amount === contributedJackpot.balance && getJackpot(GUILD).balance === JACKPOT_SEED,
  );
  const jackpotHistory = getJackpotHistory(GUILD, 5);
  ok(
    'jackpot history records the winner, game and amount',
    JACKPOT_ODDS.slots > 2_500 &&
      jackpotHistory[0]?.userId === ALICE &&
      jackpotHistory[0]?.game === 'slots' &&
      jackpotHistory[0]?.amount === jackpotWin?.amount,
  );

  const milestoneMessages = [];
  const milestoneClient = {
    channels: {
      fetch: async (id) => ({
        id,
        send: async (payload) => milestoneMessages.push(payload),
      }),
    },
  };
  patchGuildSetting(GUILD, 'games.jackpot.milestoneThreshold', 2_510, { actorId: ALICE });
  patchGuildSetting(GUILD, 'games.jackpot.milestoneChannelId', '900000000000000010', { actorId: ALICE });
  const milestoneContribution = contributeJackpot({
    guildId: GUILD,
    wager: 1_000,
    game: 'slots',
    client: milestoneClient,
  });
  const milestoneAnnouncement = await milestoneContribution.milestoneAnnouncement;
  ok(
    'jackpot milestone announces when the pool crosses the threshold',
    milestoneContribution.milestone?.threshold === 2_510 &&
      milestoneAnnouncement?.announced === true &&
      milestoneMessages.length === 1,
  );
  const aboveMilestone = contributeJackpot({
    guildId: GUILD,
    wager: 1_000,
    game: 'slots',
    client: milestoneClient,
  });
  ok('jackpot milestone does not repeat while above the threshold', !aboveMilestone.milestone);

  credit({ guildId: GUILD, userId: ALICE, amount: 1_000 });
  credit({ guildId: GUILD, userId: BOB, amount: 1_000 });
  credit({ guildId: GUILD, userId: CAROL, amount: 1_000 });
  buyJackpotTicket({ guildId: GUILD, userId: ALICE, tierId: 'gold' });
  buyJackpotTicket({ guildId: GUILD, userId: BOB, tierId: 'silver' });
  buyJackpotTicket({ guildId: GUILD, userId: CAROL, tierId: 'bronze' });
  const raffleState = getJackpotDrawState(GUILD, ALICE);
  ok(
    'jackpot raffle ticket tiers add configured entries and pool',
    raffleState.balance === 850 &&
      raffleState.tickets === 3 &&
      raffleState.entries === 11 &&
      raffleState.participants === 3 &&
      raffleState.userEntries === 7,
    JSON.stringify(raffleState),
  );

  const raffleDraw = drawJackpot({ guildId: GUILD, actorId: ALICE });
  const raffleHistory = getJackpotDrawHistory(GUILD, 1)[0];
  ok(
    'jackpot raffle draws three unique winners and pays pool shares',
    raffleDraw.winners.length === 3 &&
      new Set(raffleDraw.winners.map((winner) => winner.userId)).size === 3 &&
      raffleDraw.winners.reduce((sum, winner) => sum + winner.amount, 0) === 850 &&
      raffleDraw.remaining === 0 &&
      raffleHistory?.winners.length === 3,
    JSON.stringify({ raffleDraw, raffleHistory }),
  );

  const plainEmbed = buildEmbed({ title: 'Brand check', description: 'No default author' }).toJSON();
  ok('embeds omit the default ASTROBOT author', !plainEmbed.author && plainEmbed.title === 'Brand check');

  const pools = structuredClone(getGameConfig(GUILD).prizePools);
  pools.blackjack = { enabled: true, prizes: [321, 654] };
  patchGuildSetting(GUILD, 'games.prizePools', pools, { actorId: ALICE });
  const prizeBefore = balances(GUILD, ALICE).wallet;
  const gamePrize = awardGamePrize({ guildId: GUILD, userId: ALICE, game: 'blackjack', won: true });
  ok(
    'game prize pools award a random configured amount',
    Boolean(gamePrize) &&
      [321, 654].includes(gamePrize.amount) &&
      balances(GUILD, ALICE).wallet === prizeBefore + gamePrize.amount,
    JSON.stringify(gamePrize),
  );
  ok(
    'game prize pools stay optional per game',
    awardGamePrize({ guildId: GUILD, userId: ALICE, game: 'dice', won: true }) === null,
  );
  pools.blackjack = { enabled: false, prizes: [] };
  patchGuildSetting(GUILD, 'games.prizePools', pools, { actorId: ALICE });

  await okAsync('new casino games produce valid state and card views', async () => {
    const loot = openLootbox({ wager: 100 });
    const defuse = startDefuse({ wager: 100 });
    cutWire(defuse, defuse.bombIndex);
    const field = startMinefield({ wager: 100 });
    revealMinefield(field, 0);
    const recycler = spinRecycler({ wager: 100 });
    const range = fireRange({ wager: 100, weapon: 'rifle' });
    const scratchTheme = SCRATCH_THEMES['scratch-radiation'];
    const scratch = startScratch({ wager: 100, themeId: scratchTheme.id });

    if (loot.game !== 'lootbox' || !loot.loot?.label) throw new Error('lootbox result is incomplete');
    if (defuse.status !== 'exploded') throw new Error(`defuse did not resolve: ${defuse.status}`);
    if (!['playing', 'blown'].includes(field.status)) throw new Error(`minefield did not resolve: ${field.status}`);
    if (recycler.reels.length !== 3 || recycler.game !== 'recycler') throw new Error('recycler result is incomplete');
    if (range.game !== 'range' || range.shots.length !== 5) throw new Error('range result is incomplete');
    if (!Object.keys(RANGE_WEAPONS).includes(range.weapon)) throw new Error('range weapon is invalid');
    if (scratch.grid.length !== 9 || scratch.grid.filter((symbol) => symbol === scratchTheme.target).length !== 3) {
      throw new Error('scratch card does not contain exactly three targets');
    }

    const [firstTarget, secondTarget, thirdTarget] = scratch.targetPositions;
    scratchCell(scratch, firstTarget);
    scratchCell(scratch, secondTarget);
    const junkIndex = scratch.grid.findIndex(
      (symbol, index) => symbol !== scratchTheme.target && !scratch.revealed[index],
    );
    scratchCell(scratch, junkIndex);
    scratchCell(scratch, thirdTarget);
    if (
      scratch.status !== 'matched' ||
      scratch.clickCount !== 4 ||
      scratch.multiplier !== scratchTheme.multipliers[1] ||
      scratch.payout !== 700 ||
      !scratch.won
    ) {
      throw new Error(`scratch card did not settle correctly: ${JSON.stringify(scratch)}`);
    }

    for (const theme of Object.values(SCRATCH_THEMES)) {
      const card = startScratch({ wager: 100, themeId: theme.id });
      if (card.grid.filter((symbol) => symbol === theme.target).length !== 3 || card.revealed.length !== 9) {
        throw new Error(`scratch theme ${theme.id} generated an invalid card`);
      }
    }

    const payloads = [
      lootboxView(loot),
      defuseView(defuse, 'smoke-defuse'),
      minefieldView(field, 'smoke-minefield'),
      recyclerView(recycler),
      rangeView(range),
      scratchView(scratch, 'smoke-scratch'),
    ];
    for (const payload of payloads) {
      if (!payload.embeds?.length) throw new Error('new game view has no embed');
      if ((payload.components ?? []).length > 5) throw new Error('new game view exceeds five action rows');
    }

    const blackjack = await blackjackView(startRound({ wager: 100 }), 'smoke-blackjack');
    if (!blackjack.files?.length || blackjack.embeds[0].data.image?.url !== 'attachment://blackjack-board.png') {
      throw new Error('blackjack did not render its playing-card board');
    }

    const clash = startColorClash({ wager: 100 });
    clash.turn = 'player';
    clash.status = 'playing';
    clash.activeColor = 'red';
    clash.discard = [{ color: 'red', value: '9', wild: false }];
    clash.player = [{ color: 'red', value: '5', wild: false }];
    const clashPayload = await colorClashView(clash, 'smoke-clash');
    const selectId = String(clashPayload.components?.[0]?.components?.[0]?.data?.custom_id ?? '');
    if (!selectId.includes(':card:')) throw new Error('Color Clash did not expose a card selector');
    if (!clashPayload.files?.length || clashPayload.embeds[0].data.image?.url !== 'attachment://colorclash-board.png') {
      throw new Error('Color Clash did not render its card board');
    }

    clash.pendingWildIndex = 0;
    clash.player = [{ color: 'wild', value: 'wild', wild: true }];
    const wildPayload = await colorClashView(clash, 'smoke-clash-wild');
    const colorButtons = wildPayload.components?.[0]?.components ?? [];
    if (colorButtons.length !== 5 || !String(colorButtons[0].data.custom_id).includes(':color-red:')) {
      throw new Error('Color Clash did not expose wild-color controls');
    }
  });

  await okAsync('scratch card buttons reveal cells and pay out through the game router', async () => {
    const sessionId = 'smoke-scratch-router';
    const theme = SCRATCH_THEMES['scratch-voltage'];
    const state = startScratch({ wager: 100, themeId: theme.id });
    createSession(sessionId, { userId: ALICE, guildId: GUILD, game: theme.id, state, wager: 100, settled: false });

    const ctxFor = (index) => ({
      args: ['scratch', `scratch${index}`, sessionId],
      userId: ALICE,
      guildId: GUILD,
      update: (payload) => payload,
    });

    for (const index of state.targetPositions.slice(0, 2)) await gamePanel.execute(ctxFor(index));
    if (state.targetsFound !== 2 || state.status !== 'playing') {
      throw new Error(`scratch router did not reveal targets: ${state.status}/${state.targetsFound}`);
    }

    const before = balances(GUILD, ALICE).wallet;
    await gamePanel.execute(ctxFor(state.targetPositions[2]));
    if (state.status !== 'matched' || state.clickCount !== 3 || state.payout !== 1_000) {
      throw new Error(`scratch router did not settle correctly: ${state.status}/${state.clickCount}/${state.payout}`);
    }
    if (balances(GUILD, ALICE).wallet !== before + state.payout) {
      throw new Error('scratch payout was not credited by the game router');
    }
  });

  const statsNow = Date.now();
  recordLiveStats({ serverId: 'smoke-live-a', guildId: GUILD, players: 6, queue: 2, updatedAt: statsNow });
  recordLiveStats({ serverId: 'smoke-live-b', guildId: GUILD, players: 4, queue: 1, updatedAt: statsNow });
  recordLiveStats({ serverId: 'smoke-live-stale', guildId: GUILD, players: 99, queue: 99, updatedAt: statsNow - 300_000 });
  const totals = liveTotals({ guildId: GUILD, now: statsNow, staleMs: 60_000 });
  ok(
    'global player/queue totals come from fresh database snapshots',
    totals.players === 10 && totals.queue === 3,
    JSON.stringify(totals),
  );
  ok(
    'live stats line uses the player count and queue count without emoji',
    statsCounter(totals.players, totals.queue) === '10-online-3-queue' &&
      statsCounter(7, 2) === '7-online-2-queue' &&
      statsCounter(-1, 0) === '0-online-0-queue' &&
      !/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\s]/u.test(statsCounter(10, 3)),
    statsCounter(totals.players, totals.queue),
  );
  ok(
    'stats channel name carries the counts in a plain Discord-safe format',
    statsChannelName(10, 3) === '10-online-3-queue' &&
      statsChannelName(0, 0) === '0-online-0-queue' &&
      /^\d+-online-\d+-queue$/.test(statsChannelName(10, 3)) &&
      !/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\s]/u.test(statsChannelName(10, 3)),
  );
  ok(
    'a bare stats channel takes its scope from a styled category name',
    isGlobalStats({ name: '0-online-0-queue', parent: { name: '𝐆𝐋𝐎𝐁𝐀𝐋-𝐒𝐓𝐀𝐓𝐔𝐒' } }) === true &&
      isGlobalStats({ name: '0-online-0-queue', parent: { name: '𝐑𝐔𝐒𝐓-𝐒𝐄𝐑𝐕𝐄𝐑' } }) === false &&
      isGlobalStats({ name: '12-online-3-queue', parent: { name: 'GLOBAL-STATUS' } }) === true &&
      isGlobalStats({ name: '12-online-3-queue', parent: { name: 'RUST-SERVER' } }) === false &&
      isGlobalStats({ name: '5-online-1-queue・global-players-queue' }) === true,
  );
  ok(
    'a counts-only channel stays claimed from its stored row',
    claimsStatsChannel({ id: 'stats-a', name: '🌐10｜⏰3', parent: { name: 'COMMUNITY' } }, 'regional', { scope: 'regional' }) === true &&
      claimsStatsChannel({ id: 'stats-a', name: '🌐10｜⏰3', parent: { name: 'COMMUNITY' } }, 'global', { scope: 'regional' }) === false &&
      claimsStatsChannel({ id: 'stats-b', name: '🌐4｜⏰0', parent: { name: 'RUST' } }, 'regional') === true &&
      claimsStatsChannel({ id: 'stats-c', name: '🌐4｜⏰0', parent: { name: 'COMMUNITY' } }, 'regional') === false &&
      claimsStatsChannel({ id: 'stats-d', name: '4-online-0-queue', parent: { name: 'RUST' } }, 'regional') === true,
  );
  ok(
    'the stats loop never claims a player channel that only looks like a counter',
    claimsStatsChannel({ name: '🌐5｜⏰2', parent: { name: 'COMMUNITY' } }, 'regional') === false &&
      claimsStatsChannel({ name: '5-online-2-queue・general', parent: { name: 'COMMUNITY' } }, 'regional') === false &&
      claimsStatsChannel({ name: '5-online-2-queue・players-queue', parent: { name: 'RUST' } }, 'regional') === true &&
      claimsStatsChannel({ name: '5-online-2-queue・global-players-queue', parent: { name: 'STATUS' } }, 'global') === true &&
      claimsStatsChannel({ name: '0-online-0-queue', parent: { name: 'GLOBAL-STATUS' } }, 'global') === true &&
      claimsStatsChannel({ name: '0-online-0-queue', parent: { name: 'RUST-SERVER' } }, 'regional') === true &&
      claimsStatsChannel({ name: '0-online-0-queue', parent: { name: 'COMMUNITY' } }, 'global') === false &&
      claimsStatsChannel({ name: '0-online-0-queue', parent: { name: 'COMMUNITY' } }, 'regional') === false,
  );
  ok(
    'a stats channel label is stripped from old and new names',
    statsChannelBase('10-online-3-queue・players-queue') === 'players-queue' &&
      statsChannelBase('🌐10｜⏰3') === '' &&
      statsChannelBase('🌐 10 | ⏰️ 3') === '' &&
      statsChannelBase('🌐-12-|-⏰️-3') === '' &&
      statsChannelBase('🌐-12--⏰-3') === '' &&
      statsChannelBase('🌐-12｜⏰-3') === '' &&
      statsChannelBase('🌐 2 | ⏰️ 1・global-players-queue') === 'global-players-queue' &&
      statsChannelBase('🌐2｜⏰1・global-players-queue') === 'global-players-queue' &&
      statsChannelBase('12-online-3-queue') === '' &&
      statsChannelBase('<:astro_status:123>・12-online-3-queue・players-queue') === 'players-queue' &&
      statsChannelBase('<:astro_status:123>・12-online-3-queue') === '' &&
      statsChannelBase('astro_status1583456783630868632・12-online-3-queue・players-queue') === 'players-queue' &&
      isGlobalStats({ name: '<:astro_live:123>・global-players-queue' }) === true &&
      convertLegacyStatsName('🌐10｜⏰3') === '10-online-3-queue' &&
      convertLegacyStatsName('🌐 10 | ⏰️ 3') === '10-online-3-queue' &&
      convertLegacyStatsName('12-online-3-queue') === null &&
      convertLegacyStatsName('👥・players-queue') === null,
  );
  await okAsync('the live stats loop runs serverinfo, locks the queue channel and updates its title', async () => {
    const { startStatsChannelsLoop } = await import('../src/services/stats-channels.js');
    const {
      getStatsChannelName,
      saveStatsChannelName,
      saveStatsRenameAt,
      pruneStaleStatsChannels,
    } = await import('../src/db/repositories/player-stats.js');
    const guildId = '920000000000000201';
    const channelId = '920000000000000202';
    const staleId = '920000000000000299';
    saveStatsChannelName({ channelId: staleId, guildId, scope: 'regional', base: 'old-queue' });
    saveStatsRenameAt(staleId, Date.now());
    recordLiveStats({ serverId: 'smoke-queue-loop', guildId, players: 12, queue: 3, updatedAt: Date.now() });
    const overwrites = new Map();
    const bit = (name, current, value) => {
      const mask = PermissionFlagsBits[name];
      if (!mask) return current;
      return value ? current | mask : current & ~mask;
    };
    const channel = {
      id: channelId,
      name: 'players-queue',
      guildId,
      guild: { id: guildId, roles: { everyone: { id: guildId } } },
      parent: { name: 'Server', permissionOverwrites: { cache: new Map() } },
      client: { user: { id: 'bot' } },
      isTextBased: () => true,
      messages: { fetch: async () => new Collection() },
      setName: async (name) => {
        channel.name = name;
      },
      permissionOverwrites: {
        cache: overwrites,
        edit: async (id, permissions) => {
          const current = overwrites.get(String(id)) ?? { allow: 0n, deny: 0n };
          let allow = BigInt(current.allow ?? 0);
          let deny = BigInt(current.deny ?? 0);
          for (const [name, value] of Object.entries(permissions ?? {})) {
            allow = bit(name, allow, value);
            deny = bit(name, deny, !value);
          }
          overwrites.set(String(id), { allow, deny });
        },
      },
    };
    const guild = { id: guildId, channels: { cache: new Map([[channelId, channel]]) } };
    const client = { guilds: { cache: new Map([[guildId, guild]]) } };
    let polls = 0;
    const rconManager = {
      pollServerInfo: async () => {
        polls += 1;
      },
      serverInfo: () => ({ players: 12, queue: 3, at: Date.now() }),
    };
    const expectedTitle = statsChannelName(12, 3);
    const stop = startStatsChannelsLoop(client, { rconManager, intervalMs: 60_000 });
    try {
      for (let i = 0; i < 60 && channel.name !== expectedTitle; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    } finally {
      stop();
    }
    const everyone = overwrites.get(guildId);
    const saved = getStatsChannelName(channelId);
    const readOnly = Boolean(everyone) && (BigInt(everyone.deny) & PermissionFlagsBits.SendMessages) === PermissionFlagsBits.SendMessages;
    if (polls < 1) throw new Error('stats loop did not run serverinfo');
    if (channel.name !== expectedTitle) throw new Error(`stats title stayed ${channel.name}`);
    if (/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\s]/u.test(channel.name)) {
      throw new Error(`stats title is not plain Discord-safe text: ${channel.name}`);
    }
    if (!saved || saved.base !== 'players-queue') throw new Error(`saved base is ${saved?.base}`);
    if (!readOnly) throw new Error('stats channel was not locked to view only');
    if (getStatsChannelName(staleId)) throw new Error('stale stats row was not removed by the loop');
    if (getStatsChannelName(channelId)?.scope !== 'regional') throw new Error('active stats row was removed');
    saveStatsChannelName({ channelId: '920000000000000298', guildId, scope: 'global', base: 'dead-queue' });
    if (pruneStaleStatsChannels(guildId, new Set([channelId])) !== 1) {
      throw new Error('pruneStaleStatsChannels did not remove one stale row');
    }
    if (pruneStaleStatsChannels(guildId, new Set()) !== 0) {
      throw new Error('pruneStaleStatsChannels wiped rows with an empty channel cache');
    }
  });
  ok(
    'a live queue channel in the Server category is claimed by the regional loop',
    claimsStatsChannel({ name: '🌐 4 | ⏰️ 1', parent: { name: 'Server' } }, 'regional') === true &&
      claimsStatsChannel({ name: '🌐 4 | ⏰️ 1', parent: { name: 'Server' } }, 'global') === false &&
      isGlobalStats({ name: '🌐 0 | ⏰️ 0', parent: { name: 'GLOBAL-STATUS' } }) === true &&
      claimsStatsChannel({ name: 'players-queue', parent: { name: 'Server' } }, 'regional') === true &&
      claimsStatsChannel({ name: 'global-players-queue', parent: { name: 'Server' } }, 'global') === true &&
      claimsStatsChannel({ name: '👥・𝗉𝗅𝖺𝗒𝖾𝗋𝗌-𝗊𝗎𝖾𝗎𝖾', parent: { name: '🎮・𝐒𝐄𝐑𝐕𝐄𝐑' } }, 'regional') === true &&
      claimsStatsChannel({ name: '👥・𝗀𝗅𝗈𝖻𝖺𝗅-𝗉𝗅𝖺𝗒𝖾𝗋𝗌-𝗊𝗎𝖾𝗎𝖾', parent: { name: '🎮・𝐒𝐄𝐑𝐕𝐄𝐑' } }, 'global') === true,
  );

  // --- panels ------------------------------------------------------------

  // --- rust item catalog -------------------------------------------------
  const catalog = allRustItems();
  ok('Rust item catalog loads', catalog.length >= 1300, `loaded ${catalog.length}`);
  ok(
    'catalog has no duplicate shortnames',
    new Set(catalog.map((item) => item.shortname)).size === catalog.length,
    'duplicate shortname found',
  );
  ok(
    'catalog names are readable',
    catalog.every((item) => !item.name.startsWith('#') && item.name.trim().length > 0),
    'a localisation key is used as a display name',
  );

  const rifle = getRustItem('rifle.ak');
  ok('catalog resolves shortnames', rifle?.name === 'Assault Rifle', JSON.stringify(rifle));
  ok('catalog carries item images', String(rifle?.image ?? '').startsWith('https://'), rifle?.image ?? 'none');
  ok('catalog search matches display names', searchRustItems('assault rifle')[0]?.shortname === 'rifle.ak');
  ok('catalog search ignores case and partial words', searchRustItems('ASSAULT RIF')[0]?.shortname === 'rifle.ak');

  const deliveryCommand = buildItemCommand({ gamertag: 'Bob "The Builder"', shortname: 'rifle.ak', quantity: 2 });
  ok(
    'item delivery command quotes player and shortname',
    deliveryCommand === 'inventory.giveto "Bob The Builder" "rifle.ak" 2',
    deliveryCommand,
  );

  const kitCommand = buildKitCommand({ kitName: 'Starter Kit', gamertag: 'AliceXbox' });
  ok(
    'kit delivery uses the documented givetoplayer order',
    kitCommand === 'kit givetoplayer "Starter Kit" "AliceXbox"',
    kitCommand,
  );
  ok(
    'kit list parser drops the header and duplicate names',
    parseKitList('[KITMANAGER] Kit list\ntest\nfreekit\nFreekit\n').join(',') === 'test,freekit',
  );

  ok(
    'stock helpers handle limited and unlimited products',
    stockOf({ stock: 3 }) === 3 &&
      stockOf({}) === null &&
      isSoldOut({ stock: 0 }) &&
      !isSoldOut({}) &&
      stockLabel({ stock: 3 }) === '3 left' &&
      stockLabel({}) === 'unlimited',
  );

  const categoryGroups = groupByCategory([{ id: 'a', category: 'Weapons' }, { id: 'b' }, { id: 'c', category: 'Weapons' }]);
  ok(
    'products group by category',
    categoryGroups.length === 2 &&
      categoryGroups[0].category === 'Weapons' &&
      categoryGroups[0].entries.length === 2 &&
      categoryGroups[1].category === 'General',
    JSON.stringify(categoryGroups.map((group) => group.category)),
  );

  const quickBase = quickSetupPreview({ tier: 'mid', currency: 'coins', roleId: null, tier3: false, explosives: false });
  const quickFull = quickSetupPreview({ tier: 'mid', currency: 'coins', roleId: null, tier3: true, explosives: true });
  ok(
    'quick setup hides Tier 3 and explosives by default',
    !quickBase.products.some((product) => product.shortname === 'rifle.ak') &&
      !quickBase.products.some((product) => product.category === 'Explosives'),
    JSON.stringify({ base: quickBase.products.length, full: quickFull.products.length }),
  );
  ok(
    'quick setup builds the full catalog shop when enabled',
    quickBase.categories.length >= 10 &&
      quickBase.products.length >= 900 &&
      quickFull.products.length > quickBase.products.length,
    JSON.stringify({ base: quickBase.products.length, full: quickFull.products.length }),
  );
  ok(
    'quick setup keeps every catalog item priced and categorised',
    quickBase.products.every((product) => product.category && product.price > 0),
    quickBase.products.filter((product) => !product.category || product.price <= 0).map((product) => product.shortname).join(', '),
  );
  ok(
    'quick setup resolves real catalog items with images',
    quickFull.products.every((product) => product.shortname && product.name && product.image),
    quickFull.products.filter((product) => !product.image).map((product) => product.shortname).join(', '),
  );
  ok(
    'quick setup includes weapons, ammo and explosives categories',
    ['Weapons', 'Ammo', 'Explosives'].every((category) =>
      quickFull.categories.some((entry) => entry.category === category),
    ),
    JSON.stringify(quickFull.categories.map((entry) => entry.category)),
  );

  const quickCheap = quickSetupPreview({ tier: 'cheap', roleId: null, tier3: false, explosives: false });
  const quickExpensive = quickSetupPreview({ tier: 'expensive', roleId: null, tier3: false, explosives: false });
  ok(
    'price tiers scale the generated prices',
    quickCheap.products[0].price < quickBase.products[0].price &&
      quickExpensive.products[0].price > quickBase.products[0].price,
    JSON.stringify([quickCheap.products[0].price, quickBase.products[0].price, quickExpensive.products[0].price]),
  );
  ok(
    'quick setup covers the whole Rust item catalog when enabled',
    quickFull.products.length >= 1000 && quickFull.products.some((product) => product.shortname === 'rifle.ak'),
    `${quickFull.products.length}`,
  );

  ok(
    'auto pricing values scarce high-tier items above resources',
    autoPrice(getRustItem('rifle.ak'), 'Weapons') > autoPrice(getRustItem('wood'), 'Resources'),
    JSON.stringify([autoPrice(getRustItem('rifle.ak'), 'Weapons'), autoPrice(getRustItem('wood'), 'Resources')]),
  );
  ok(
    'price multipliers default from settings',
    priceMultipliers(getGuildSettings(GUILD)).mid === 1,
    JSON.stringify(priceMultipliers(getGuildSettings(GUILD))),
  );
  ok(
    'clan ranks use icon style v1 and personal ranks use style v2',
    clanRankIcon('leader') === 'leader' &&
      clanRankIcon('unknown') === 'member' &&
      personalRank(5).key === 'stone' &&
      personalRank(100).key === 'elite' &&
      personalBadgeIcon('hunter') === 'hunter',
  );

  ok(
    'every rank and badge icon ships as a real PNG',
    BADGE_ICON_KEYS.every((key) => {
      const file = badgeIconPath(key);
      return badgeExists(file) && readBadgeFile(file).subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    }),
    `${BADGE_ICON_KEYS.length} icons`,
  );

  await okAsync('clan leaders can create, edit and delete ranks', async () => {
    const created = createClanRank(GUILD, { label: 'Warlord', icon: 'raider' }, { actorId: ALICE });
    if (created.key !== 'warlord') throw new Error(JSON.stringify(created));

    updateClanRank(GUILD, 'warlord', { label: 'Warlord Prime', icon: 'veteran' }, { actorId: ALICE });
    const edited = clanRanks(GUILD).find((rank) => rank.key === 'warlord');
    if (edited?.label !== 'Warlord Prime' || edited?.icon !== 'veteran') throw new Error(JSON.stringify(edited));

    deleteClanRank(GUILD, 'warlord', { actorId: ALICE });
    if (clanRanks(GUILD).some((rank) => rank.key === 'warlord')) throw new Error('rank was not deleted');
    if (!clanRanks(GUILD).some((rank) => rank.key === 'leader')) throw new Error('default ranks were lost');

    let blocked = false;
    try {
      deleteClanRank(GUILD, 'leader', { actorId: ALICE });
    } catch {
      blocked = true;
    }
    if (!blocked) throw new Error('the leader rank was deleted');
  });

  await okAsync('staff can award and revoke badges', async () => {
    const definition = badgeDefinition(GUILD, 'hunter');
    if (!definition) throw new Error('built-in badge missing');

    awardBadge({ guildId: GUILD, userId: ALICE, badgeId: definition.id, awardedBy: BOB });
    if (!badgesFor(GUILD, ALICE).some((badge) => badge.badge_id === 'hunter')) throw new Error('badge was not awarded');

    revokeBadge({ guildId: GUILD, userId: ALICE, badgeId: definition.id });
    if (badgesFor(GUILD, ALICE).some((badge) => badge.badge_id === 'hunter')) throw new Error('badge was not revoked');
  });

  ok(
    'badge uploads reject non-images and oversized files',
    (() => {
      const rejects = (input) => {
        try {
          validateBadgeUpload(input);
          return false;
        } catch {
          return true;
        }
      };
      return (
        rejects({ contentType: 'text/plain', size: 100 }) &&
        rejects({ contentType: 'image/png', size: 5_000_000 }) &&
        !rejects({ contentType: 'image/png', size: 1000 })
      );
    })(),
  );

  await okAsync('clan badge icons upload, list and delete', async () => {
    const guildId = `${GUILD}9`;
    const badge = addClanBadge({
      guildId,
      label: 'Test emblem',
      buffer: readBadgeFile(badgeIconPath('gold')),
      contentType: 'image/png',
      actorId: ALICE,
    });
    if (!badgeExists(badge.file)) throw new Error('badge file missing');
    if (!listClanBadges(guildId).some((entry) => entry.id === badge.id)) throw new Error('badge not listed');

    removeClanBadge(guildId, badge.id, { actorId: ALICE });
    if (listClanBadges(guildId).some((entry) => entry.id === badge.id)) throw new Error('badge not deleted');
  });

  ok(
    'built-in templates ship complete roles, categories and channels',
    TEMPLATE_PRESETS.length >= 2 &&
      new Set(TEMPLATE_PRESETS.map((entry) => entry.id)).size === TEMPLATE_PRESETS.length &&
      new Set(TEMPLATE_PRESETS.map((entry) => entry.name)).size === TEMPLATE_PRESETS.length &&
      TEMPLATE_PRESETS.every((entry) => {
        const payload = entry.payload;
        const categories = new Set(payload.categories.map((category) => category.name.toLowerCase()));
        return (
          entry.id.startsWith('preset:') &&
          payload.roles.length > 0 &&
          payload.categories.length > 0 &&
          payload.channels.length > 0 &&
          payload.roles.every((item) => item.name && /^\d+$/.test(item.permissions)) &&
          payload.channels.every(
            (channel) =>
              channel.name &&
              [0, 2, 5, 15].includes(channel.type) &&
              categories.has(String(channel.parentName ?? '').toLowerCase()),
          )
        );
      }),
  );

  ok(
    'every built-in template includes the essential roles, categories, channels and panels',
    TEMPLATE_PRESETS.every((entry) => {
      const payload = entry.payload;
      const roleNames = (payload.roles ?? []).map((item) => String(item.name ?? ''));
      const categoryNames = (payload.categories ?? []).map((item) => String(item.name ?? ''));
      const channelNames = (payload.channels ?? []).map((item) => String(item.name ?? ''));
      const hasRole = (pattern) => roleNames.some((name) => pattern.test(name));
      const hasCategory = (pattern) => categoryNames.some((name) => pattern.test(name));
      const hasChannel = (pattern) => channelNames.some((name) => pattern.test(name));
      const panelTypes = new Set(planTemplatePanels(payload).map((panel) => panel.type));
      const supportCategory = categoryNames.find(
        (name) => /\bsupport\b/i.test(name) && !/open|closed/i.test(name),
      );
      const supportChannel = (payload.channels ?? []).find(
        (channel) => channel.type === 0 && /^(?!.*bot.owner).*\b(support|tickets?)\b/i.test(String(channel.name ?? '')),
      );
      const overwriteNames = (entry) =>
        (entry?.overwrites ?? []).map((overwrite) => String(overwrite.name ?? ''));
      const supportRoleNames = (payload.roles ?? [])
        .map((role) => String(role.name ?? ''))
        .filter((name) => /\b(owner|admin|moderator|mod|staff|support team|support|manager|producer)\b/i.test(name));
      const supportOverwrites = new Set(overwriteNames(supportChannel));
      const hasStaffOverwrite = supportRoleNames.some((name) => supportOverwrites.has(name));
      const botOwnerChannel = (payload.channels ?? []).find((channel) =>
        /bot.owner.support/i.test(String(channel.name ?? '')),
      );
      const ownerRoleNames = (payload.roles ?? [])
        .map((role) => String(role.name ?? ''))
        .filter((name) => /\bowner\b/i.test(name));
      const ownerOverwrites = new Set(overwriteNames(botOwnerChannel));
      const hasOwnerOverwrite =
        !botOwnerChannel || ownerRoleNames.some((name) => ownerOverwrites.has(name));
      const supportParent = (payload.categories ?? []).find(
        (category) => String(category.name) === supportChannel?.parentName,
      );

      const channelByName = (pattern) =>
        (payload.channels ?? []).find((channel) => channel.type === 0 && pattern.test(String(channel.name ?? '')));
      const parentNameOf = (pattern) => String(channelByName(pattern)?.parentName ?? '');
      const localQueue = channelByName(/^(?!.*global).*players?[- .]?queue/i);
      const globalQueue = channelByName(/global.*players?[- .]?queue/i);
      const killfeeds = (payload.channels ?? []).filter(
        (channel) => channel.type === 0 && normalizeStructureName(channel.name) === 'killfeed',
      );
      const localKillfeed = killfeeds.find((channel) => channel.configKey === 'killfeed');
      const globalKillfeed = killfeeds.find((channel) => channel.configKey === 'global-killfeed');
      const staffPanel = channelByName(/astrobot.staff|staff.panel/i);

      return (
        roleNames.length >= 4 &&
        hasRole(/\b(admin|administrator)s?\b/i) &&
        hasRole(/\b(moderator|mod)s?\b/i) &&
        hasRole(/\b(staff|support team|support|manager|producer)\b/i) &&
        hasRole(/\bmember\b/i) &&
        categoryNames.length === 4 &&
        categoryNames.length === new Set(categoryNames).size &&
        hasCategory(/\bserver\b/i) &&
        hasCategory(/\bglobal\b/i) &&
        hasCategory(/\bsupport\b/i) &&
        hasCategory(/\bstaff\b|moderation|management|team|operations/i) &&
        channelNames.length >= 6 &&
        channelNames.length <= 12 &&
        hasChannel(/welcome|start.here|introductions?/i) &&
        hasChannel(/players?[- .]?queue|live.?queue/i) &&
        hasChannel(/bot.?updates?|changelog|release.?notes/i) &&
        hasChannel(/\b(general|talk)\b|general.chat|main.chat|community.chat/i) &&
        hasChannel(/\b(support|tickets?)\b/i) &&
        hasChannel(/astrobot.panel|control.panel/i) &&
        hasChannel(/astrobot.staff|staff.panel/i) &&
        Boolean(supportChannel) &&
        /\bsupport\b/i.test(String(supportParent?.name ?? '')) &&
        /\bserver\b/i.test(String(localQueue?.parentName ?? '')) &&
        /\bglobal\b/i.test(String(globalQueue?.parentName ?? '')) &&
        /\bserver\b/i.test(String(localKillfeed?.parentName ?? '')) &&
        /\bglobal\b/i.test(String(globalKillfeed?.parentName ?? '')) &&
        /\bsupport\b/i.test(String(botOwnerChannel?.parentName ?? 'support')) &&
        /\bstaff\b/i.test(String(staffPanel?.parentName ?? '')) &&
        killfeeds.length === 2 &&
        hasStaffOverwrite &&
        hasOwnerOverwrite &&
        !hasChannel(/\bshop\b/i) &&
        !hasChannel(/\blfg\b|looking.for.group/i) &&
        !hasChannel(/\bevents?\b|event.?hub/i) &&
        !hasChannel(/staff.chat|team.chat|management.chat|mod.chat|moderator.chat|admin.chat/i) &&
        !hasChannel(/staff.logs|mod.logs|moderation.logs|admin.logs|network.logs|bot.logs|audit|security.logs/i) &&
        ['support', 'hub', 'staff-hub', 'admin-hub', 'owner-hub'].every((type) => panelTypes.has(type)) &&
        !['lfg', 'events', 'rewards', 'teams'].some((type) => panelTypes.has(type))
      );
    }),
  );

  ok(
    'every template posts Staff, Admin and Owner cards in the staff panel channel',
    (() => {
      const preset = getPresetTemplate('minimal');
      const find = (type) => preset.payload.panels.find((entry) => entry.type === type);
      const official = getPresetTemplate('astro-official').payload.panels.find((entry) => entry.type === 'astro-dev');
      return (
        normalizeStructureName(find('staff-hub')?.channelName) === 'astrobot-staff' &&
        normalizeStructureName(find('admin-hub')?.channelName) === 'astrobot-staff' &&
        normalizeStructureName(find('owner-hub')?.channelName) === 'astrobot-staff' &&
        normalizeStructureName(find('hub')?.channelName) === 'astrobot-panel' &&
        normalizeStructureName(official?.channelName) === 'astrobot-staff'
      );
    })(),
  );

  ok(
    'admin, owner and Astro dev template cards open their panels',
    (() => {
      const cardId = (type) => {
        const payload = PANEL_DEFINITIONS[type].payload();
        const component = payload.components?.[0]?.components?.[0];
        const json = typeof component?.toJSON === 'function' ? component.toJSON() : component;
        return String(json?.custom_id ?? '');
      };
      return (
        cardId('admin-hub') === 'ab:openpanel-admin:admin-hub' &&
        cardId('owner-hub') === 'ab:openpanel-admin:owner-hub' &&
        cardId('astro-dev') === 'ab:openpanel-astro:astro-dev'
      );
    })(),
  );

  ok('read-only template channels block posts and threads', () => {
    const official = getPresetTemplate('astro-official').payload;
    const panel = official.channels.find((channel) => /astrobot.panel|control.panel/i.test(channel.name));
    const queue = official.channels.find((channel) => /^(?!.*global).*players?[- .]?queue/i.test(channel.name));
    const globalQueue = official.channels.find((channel) => /global-players-queue/i.test(channel.name));
    const isReadOnly = (channel) => {
      const everyone = channel?.overwrites?.find((entry) => entry.name === '@everyone');
      if (!everyone) return false;
      const deny = BigInt(everyone.deny ?? 0);
      return (deny & PermissionFlagsBits.SendMessages) === PermissionFlagsBits.SendMessages;
    };
    return isReadOnly(panel) && isReadOnly(queue) && isReadOnly(globalQueue);
  });

  ok(
    'every template ships staff tiers and kit roles, and the official layout exists',
    (() => {
      const required = ['server owner', 'server admin', 'server moderator', 'freekit', 'elitekit1', 'elitekit44'];
      const official = getPresetTemplate('astro-official');
      return (
        official?.name === 'AstroBot Official' &&
        getPresetTemplate('preset-astro-official')?.id === 'preset:astro-official' &&
        TEMPLATE_PRESETS.every((entry) => {
          const names = new Set((entry.payload.roles ?? []).map((role) => String(role.name ?? '').toLowerCase()));
          return required.every((name) => names.has(name));
        })
      );
    })(),
  );

  ok(
    'template sections filter what an apply creates and keep parents for channels',
    (() => {
      const preset = getPresetTemplate('minimal');
      const channelsOnly = filterTemplateParts(preset.payload, ['channels']);
      const rolesOnly = filterTemplateParts(preset.payload, ['roles']);
      return (
        channelsOnly.roles.length === 0 &&
        channelsOnly.categories.length === preset.payload.categories.length &&
        channelsOnly.channels.length === preset.payload.channels.length &&
        channelsOnly.panels.length === 0 &&
        rolesOnly.channels.length === 0 &&
        decodeTemplateSections(encodeTemplateSections(['roles', 'channels'])).join(',') === 'roles,channels'
      );
    })(),
  );

  await okAsync('confirmed apply wipes channels, categories and removable roles first', async () => {
    const deleted = [];
    const guild = {
      id: 'wipe-guild',
      members: { me: { roles: { highest: { position: 5 } } } },
      channels: {
        fetch: async () =>
          new Collection([
            ['c1', { id: 'c1', name: 'general', type: ChannelType.GuildText, delete: async () => deleted.push('channel') }],
            ['cat', { id: 'cat', name: 'Info', type: ChannelType.GuildCategory, delete: async () => deleted.push('category') }],
          ]),
      },
      roles: {
        fetch: async () =>
          new Collection([
            ['r1', { id: 'r1', name: 'Member', position: 1, managed: false, delete: async () => deleted.push('role') }],
            ['r2', { id: 'r2', name: 'AstroBot', position: 5, managed: false, delete: async () => deleted.push('bot-role') }],
            ['r3', { id: 'r3', name: 'Integration', position: 2, managed: true, delete: async () => deleted.push('managed') }],
          ]),
      },
    };

    const result = await wipeGuildStructure(guild);
    if (result.channelsDeleted !== 2) throw new Error(`channels ${result.channelsDeleted}`);
    if (result.rolesDeleted !== 1) throw new Error(`roles ${result.rolesDeleted}`);
    if (deleted.includes('bot-role') || deleted.includes('managed')) throw new Error('a protected role was deleted');
  });

  ok(
    'built-in template ids resolve with and without the preset prefix',
    Boolean(getPresetTemplate('preset:rust-community')) &&
      getPresetTemplate('rust-community')?.name === 'Rust Console Community' &&
      getPresetTemplate('preset-rust-community')?.name === 'Rust Console Community' &&
      getPresetTemplate('preset-astrobot-network')?.name === 'Network Lite' &&
      getPresetTemplate('missing') === null,
  );

  ok(
    'network lite uses the panel-first layout and drops feed channels',
    (() => {
      const preset = getPresetTemplate('astrobot-network');
      if (!preset) return false;
      const channels = preset.payload.channels;
      const byName = (name) => channels.find((channel) => normalizeStructureName(channel.name) === name);
      const kept = ['welcome', 'general-chat', 'player-support', 'players-queue', 'global-players-queue', 'astrobot-panel', 'astrobot-staff', 'bot-updates', 'bot-owner-support'];
      const dropped = ['raid-alerts', 'pve-feed', 'leaderboard', 'account-activity', 'challenges', 'referrals', 'wars', 'rivals', 'vip-chat', 'admin-feed', 'staff-commands', 'talk'];
      const killfeeds = channels.filter((channel) => normalizeStructureName(channel.name) === 'killfeed');
      return (
        preset.name === 'Network Lite' &&
        preset.payload.categories.length === 4 &&
        byName('global-players-queue')?.parentName?.includes('Global') &&
        byName('player-support')?.parentName?.includes('Support') &&
        kept.every((name) => Boolean(byName(name))) &&
        dropped.every((name) => !byName(name)) &&
        killfeeds.length === 2 &&
        killfeeds.every((channel) => !/^[^\p{L}\p{N}]/u.test(channel.name) && !/global|local/i.test(channel.name)) &&
        channels.length <= 11
      );
    })(),
  );

  ok(
    'the lean and community layouts ship only the panel-first channels',
    (() => {
      const lean = getPresetTemplate('rust-server-lean');
      const hub = getPresetTemplate('community-hub');
      if (!lean || !hub) return false;
      const names = (preset) => preset.payload.channels.map((channel) => normalizeStructureName(channel.name));
      const leanNames = names(lean);
      const hubNames = names(hub);
      const required = ['welcome', 'general-chat', 'players-queue', 'astrobot-panel', 'astrobot-staff', 'player-support', 'bot-updates'];
      return (
        lean.name === 'Rust Server Lean' &&
        hub.name === 'Community Hub' &&
        required.every((name) => leanNames.includes(name)) &&
        required.every((name) => hubNames.includes(name)) &&
        [lean, hub].every((preset) => {
          const killfeeds = preset.payload.channels.filter((channel) => normalizeStructureName(channel.name) === 'killfeed');
          return (
            killfeeds.length === 2 &&
            killfeeds.every((channel) => !/^[^\p{L}\p{N}]/u.test(channel.name) && !/global|local/i.test(channel.name))
          );
        }) &&
        ['clips', 'suggestions', 'rewards', 'clan-recruitment', 'shop', 'events', 'lfg'].every((name) => !hubNames.includes(name)) &&
        lean.payload.categories.length === 4 &&
        hub.payload.categories.length === 4
      );
    })(),
  );

  ok(
    'official library ships all six server-owner and creator layouts',
    ['rust-standard', 'rust-professional', 'rust-network', 'gaming-streamer', 'content-creator', 'brand-community'].every(
      (id) => Boolean(getPresetTemplate(id)),
    ) && TEMPLATE_PRESETS.length >= 9,
  );

  await okAsync('owners can build and save a template in the bot', async () => {
    const guildId = `${GUILD}5`;
    resetTemplateDraft(guildId, ALICE);

    addDraftCategory(guildId, ALICE, { name: 'Test Category' });
    addDraftRole(guildId, ALICE, { name: 'Test Role', color: '#8b5cf6', permissions: 'kick_members', hoist: 'yes' });
    addDraftChannel(guildId, ALICE, { name: 'test-chat', type: 'text', category: 'Test Category' });
    addDraftChannel(guildId, ALICE, { name: 'Test VC', type: 'voice', category: 'Test Category' });

    const draft = templateDraft(guildId, ALICE);
    if (draft.roles[0].permissions !== '2' || !draft.roles[0].hoist) throw new Error(JSON.stringify(draft.roles[0]));

    const payload = buildTemplatePayload(draft);
    if (payload.categories.length !== 1 || payload.channels.length !== 2) throw new Error(JSON.stringify(payload));
    if (payload.channels[0].parentName !== 'Test Category') throw new Error('channel category was not linked');

    const saved = saveTemplateDraft({ guildId, userId: ALICE, actorId: ALICE, name: 'Owner Built', description: 'Built in Discord' });
    if (!listTemplates(guildId).some((template) => template.id === saved.id)) throw new Error('template was not saved');
    deleteTemplate(guildId, saved.id);
  });

  await okAsync('saved templates can be reopened, edited and saved in place', async () => {
    const guildId = `${GUILD}6`;
    resetTemplateDraft(guildId, ALICE);
    addDraftCategory(guildId, ALICE, { name: 'Edit Cat' });
    addDraftChannel(guildId, ALICE, { name: 'edit-chat', type: 'text', category: 'Edit Cat' });
    const first = saveTemplateDraft({ guildId, userId: ALICE, actorId: ALICE, name: 'Editable' });

    const draft = loadTemplateDraft(guildId, ALICE, first);
    if (draft.editingId !== first.id) throw new Error('draft was not linked to the saved template');

    addDraftRole(guildId, ALICE, { name: 'Edit Role', permissions: 'ViewChannel' });
    addDraftOverwrite(guildId, ALICE, {
      targetType: 'channel',
      target: 'edit-chat',
      role: 'Edit Role',
      allow: 'ViewChannel',
      deny: 'SendMessages',
    });

    const removed = removeDraftOverwrite(guildId, ALICE, 'channel', 0, 0);
    if (removed.name !== 'Edit Role') throw new Error('overwrite was not removed');
    addDraftOverwrite(guildId, ALICE, {
      targetType: 'category',
      target: 'Edit Cat',
      role: 'Edit Role',
      allow: 'ViewChannel',
      deny: 'SendMessages',
    });

    const updated = saveTemplateDraft({ guildId, userId: ALICE, actorId: ALICE, name: 'Editable v2' });
    if (updated.id !== first.id) throw new Error('editing created a second template');

    const stored = getTemplate(guildId, first.id);
    if (stored.name !== 'Editable v2') throw new Error('name was not updated');
    if (stored.payload.roles?.[0]?.name !== 'Edit Role') throw new Error('role was not saved');
    if (stored.payload.categories?.[0]?.overwrites?.[0]?.deny !== String(PermissionFlagsBits.SendMessages)) {
      throw new Error('category overwrite was not saved');
    }
    deleteTemplate(guildId, first.id);
  });

  ok(
    'template preview separates new structure from what already exists',
    (() => {
      const guild = { channels: { cache: new Collection() }, roles: { cache: new Collection() } };
      guild.roles.cache.set('role-1', { name: 'Member' });
      guild.channels.cache.set('cat-1', { id: 'cat-1', name: 'Info', type: ChannelType.GuildCategory });
      guild.channels.cache.set('chan-1', { id: 'chan-1', name: 'welcome', type: ChannelType.GuildText, parentId: 'cat-1' });

      const plan = planGuildTemplate(guild, {
        roles: [{ name: 'Member' }, { name: 'Admin' }],
        categories: [{ name: 'Info' }, { name: 'Staff' }],
        channels: [
          { name: 'welcome', type: ChannelType.GuildText, parentName: 'Info' },
          { name: 'rules', type: ChannelType.GuildText, parentName: 'Info' },
        ],
      });

      return (
        plan.roles.length === 1 &&
        plan.categories.length === 1 &&
        plan.channels.length === 1 &&
        plan.existing.roles === 1 &&
        plan.existing.categories === 1 &&
        plan.existing.channels === 1
      );
    })(),
  );

  let smokeDetail = '';
  ok(
    'every template panel card keeps embed text free of custom emoji ids',
    (() => {
      const offenders = [];
      for (const [type, definition] of Object.entries(PANEL_DEFINITIONS)) {
        const payload = definition.payload();
        const text = (payload.embeds ?? [])
          .map((embed) => (typeof embed.toJSON === 'function' ? embed.toJSON() : embed))
          .map((embed) =>
            [embed.author?.name, embed.title, embed.description, embed.footer?.text, ...(embed.fields ?? []).flatMap((field) => [field.name, field.value])].join('\n'),
          )
          .join('\n');
        if (/<a?:[A-Za-z0-9_]+:\d+>/.test(text)) offenders.push(`${type}:custom emoji id`);
      }
      smokeDetail = offenders.join(' ');
      return offenders.length === 0;
    })(),
    smokeDetail,
  );

  ok(
    'every emoji in panels maps to an SVG icon',
    (() => {
      const emojiRe = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/gu;
      const offenders = [];
      for (const file of readdirSync('src/panels')) {
        if (!file.endsWith('.js')) continue;
        const text = readBadgeFile(`src/panels/${file}`, 'utf8');
        for (const emoji of new Set(text.match(emojiRe) ?? [])) {
          if (!EMOJI_TO_ICON[emoji]) offenders.push(`${file}:${emoji}`);
        }
      }
      smokeDetail = offenders.join(' ');
      return offenders.length === 0;
    })(),
    smokeDetail,
  );

  await okAsync('every staff panel button targets a panel the staff gate allows', async () => {
    const { STAFF_PANELS } = await import('../src/components/panel-open-admin.js');
    const panels = new Set();
    const buttons = [];
    for (const file of readdirSync('src/panels')) {
      if (!file.endsWith('.js')) continue;
      const text = readBadgeFile(`src/panels/${file}`, 'utf8');
      for (const match of text.matchAll(/\bid: '([a-z0-9-]+)'/g)) panels.add(match[1]);
      for (const match of text.matchAll(/customId\(\s*'openpanel-admin',\s*'([a-z0-9-]+)'/g)) {
        buttons.push([file, match[1]]);
      }
    }
    const offenders = buttons.filter(([, id]) => !STAFF_PANELS.has(id) || !panels.has(id));
    if (offenders.length) throw new Error(offenders.map(([file, id]) => `${file}:${id}`).join(' '));
  });

  ok(
    'built-in templates avoid emojis, keep bold categories, thin channels and two killfeed boards',
    (() => {
      const emoji = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/u;
      const bold = /[\u{1D400}-\u{1D433}]/u;
      const thin = /[\u{1D5A0}-\u{1D607}]/u;
      return (
        TEMPLATE_PRESETS.every((preset) => {
          const categories = preset.payload?.categories ?? [];
          const channels = preset.payload?.channels ?? [];
          return (
            categories.length > 0 &&
            channels.length > 0 &&
            categories.every((entry) => !emoji.test(String(entry.name ?? ''))) &&
            channels.every((entry) => !emoji.test(String(entry.name ?? ''))) &&
            channels.filter((entry) => normalizeStructureName(entry.name) === 'killfeed').length === 2 &&
            channels
              .filter((entry) => normalizeStructureName(entry.name) === 'killfeed')
              .every((entry) => !/global|local/i.test(entry.name))
          );
        }) &&
        bold.test(boldCategoryName('Server Status')) &&
        thin.test(thinChannelName('🎮・General Chat')) &&
        thinChannelName('🎮・General Chat').includes('🎮・') &&
        normalizeStructureName(boldCategoryName('🎮・Server')) === 'server' &&
        normalizeStructureName(thinChannelName('👋・welcome')) === 'welcome' &&
        TEMPLATE_PRESETS.every((preset) => (preset.payload?.categories ?? []).length === 4) &&
        TEMPLATE_PRESETS.every((preset) => (preset.payload?.channels ?? []).length <= 12) &&
        (getPresetTemplate('astro-official')?.payload.channels ?? []).some(
          (entry) => normalizeStructureName(entry.name) === 'bot-previews' &&
            (entry.overwrites ?? []).some((overwrite) => overwrite.name === '@everyone' && BigInt(overwrite.deny ?? 0) !== 0n),
        ) &&
        !(getPresetTemplate('rust-community')?.payload.channels ?? []).some(
          (entry) => normalizeStructureName(entry.name) === 'bot-previews',
        )
      );
    })(),
  );

  await okAsync('template apply keeps categories bold and channels thin with clean names', async () => {
    const fresh = makeTemplateGuild('Styled Layout');
    const result = await applyGuildTemplate(fresh.guild, getPresetTemplate('minimal').payload);
    if (result.errors.length > 0) throw new Error(result.errors.join('; '));
    const category = [...fresh.channels.values()].find(
      (channel) => channel.type === ChannelType.GuildCategory && normalizeStructureName(channel.name) === 'server',
    );
    const welcome = [...fresh.channels.values()].find(
      (channel) => channel.type === ChannelType.GuildText && normalizeStructureName(channel.name) === 'welcome',
    );
    const emoji = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/u;
    if (
      !category ||
      emoji.test(category.name) ||
      !/[\u{1D400}-\u{1D433}]/u.test(category.name) ||
      structureIconFromName(category.name) ||
      /^astro_/i.test(category.name)
    ) {
      throw new Error(`category is not clean bold text: ${category?.name}`);
    }
    if (
      !welcome ||
      emoji.test(welcome.name) ||
      !/[\u{1D5A0}-\u{1D607}]/u.test(welcome.name) ||
      structureIconFromName(welcome.name) ||
      /^astro_/i.test(welcome.name)
    ) {
      throw new Error(`text channel is not clean thin text: ${welcome?.name}`);
    }
    const killfeeds = [...fresh.channels.values()].filter(
      (channel) => channel.type === ChannelType.GuildText && normalizeStructureName(channel.name) === 'killfeed',
    );
    if (killfeeds.length !== 2) throw new Error(`expected 2 killfeed channels, got ${killfeeds.length}`);
    if (
      !killfeeds.every(
        (channel) =>
          !emoji.test(channel.name) &&
          !structureIconFromName(channel.name) &&
          !/^[^\p{L}\p{N}]/u.test(channel.name) &&
          !/global|local/i.test(channel.name),
      )
    ) {
      throw new Error(`bad killfeed channel names: ${killfeeds.map((channel) => channel.name).join(', ')}`);
    }
  });

  await okAsync('template reapply finds a renamed players-queue channel', async () => {
    const { saveStatsChannelName } = await import('../src/db/repositories/player-stats.js');
    const fresh = makeTemplateGuild('Queue Reapply');
    const first = await applyGuildTemplate(fresh.guild, getPresetTemplate('minimal').payload);
    if (first.errors.length > 0) throw new Error(first.errors.join('; '));
    const before = [...fresh.channels.values()].length;
    const queue = [...fresh.channels.values()].find(
      (channel) => channel.type === ChannelType.GuildText && normalizeStructureName(channel.name) === 'players-queue',
    );
    if (!queue) throw new Error('players-queue channel was not created');
    saveStatsChannelName({ channelId: queue.id, guildId: fresh.guild.id, scope: 'regional', base: 'players-queue' });
    queue.name = '🌐 12 | ⏰️ 3';
    // An existing queue channel with open posting permissions must be locked again.
    const everyoneId = String(fresh.guild.roles.everyone.id);
    queue.permissionOverwrites.cache.set(everyoneId, { allow: PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages, deny: 0n });
    const second = await applyGuildTemplate(fresh.guild, getPresetTemplate('minimal').payload);
    if (second.errors.length > 0) throw new Error(second.errors.join('; '));
    const locked = queue.permissionOverwrites.cache.get(everyoneId);
    if ((BigInt(locked?.deny ?? 0) & PermissionFlagsBits.SendMessages) !== PermissionFlagsBits.SendMessages) {
      throw new Error('reapply did not lock the existing players-queue channel to read-only');
    }
    const queues = [...fresh.channels.values()].filter(
      (channel) => channel.type === ChannelType.GuildText && normalizeStructureName(channel.name) === 'players-queue',
    );
    if (queues.length !== 0) throw new Error('reapply created a duplicate players-queue channel');
    if ([...fresh.channels.values()].length !== before) throw new Error('reapply changed the channel count');
    if (queue.name !== '🌐 12 | ⏰️ 3') throw new Error('reapply changed the live title');
  });

  await okAsync('template prune updates a live layout and removes extra channels and categories', async () => {
    const { planTemplatePrune } = await import('../src/services/template-service.js');
    const guildId = '920000000000000301';
    ensureGuild({ id: guildId, name: 'Prune Live Guild' });
    const fresh = makeTemplateGuild('Live Prune');
    fresh.guild.id = guildId;
    const payload = getPresetTemplate('minimal').payload;
    const oldInfo = await fresh.guild.channels.create({ name: '📢・𝐎𝐋𝐃 𝐈𝐍𝐅𝐎', type: ChannelType.GuildCategory });
    const oldServer = await fresh.guild.channels.create({ name: '🎮・𝐒𝐄𝐑𝐕𝐄𝐑', type: ChannelType.GuildCategory });
    const oldWelcome = await fresh.guild.channels.create({ name: '👋・𝗐𝖾𝗅𝖼𝗈𝗆𝖾', type: ChannelType.GuildText, parent: oldServer.id });
    const oldEmpty = await fresh.guild.channels.create({ name: '🗑️・old-empty', type: ChannelType.GuildCategory });
    const extra = await fresh.guild.channels.create({ name: 'old-extra', type: ChannelType.GuildText, parent: oldInfo.id });
    const keepSetting = await fresh.guild.channels.create({ name: 'killfeed', type: ChannelType.GuildText, parent: oldInfo.id });
    const system = await fresh.guild.channels.create({ name: 'system-rules', type: ChannelType.GuildText, parent: oldInfo.id });
    const queue = await fresh.guild.channels.create({ name: 'players-queue', type: ChannelType.GuildText, parent: oldInfo.id });
    const statsBoard = await fresh.guild.channels.create({ name: '🌐10｜⏰2', type: ChannelType.GuildText, parent: oldInfo.id });
    const ticketChannel = await fresh.guild.channels.create({ name: 'ticket-open', type: ChannelType.GuildText, parent: oldInfo.id });
    const previewBoard = await fresh.guild.channels.create({ name: '📸・bot-previews', type: ChannelType.GuildText, parent: oldInfo.id });
    const { saveStatsChannelName: savePruneStatsChannel } = await import('../src/db/repositories/player-stats.js');
    fresh.guild.systemChannelId = system.id;
    patchGuildSetting(guildId, 'channels.killfeed', keepSetting.id, { actorId: ALICE });
    savePruneStatsChannel({ channelId: statsBoard.id, guildId, scope: 'regional', base: 'players-queue' });
    createTicket({ guildId, channelId: ticketChannel.id, ownerId: ALICE, subject: 'Prune protection' });

    const planned = planTemplatePrune(fresh.guild, payload);
    if (!planned.channels.includes('old-extra')) throw new Error(`prune plan missed old-extra: ${planned.channels.join(', ')}`);
    if (!planned.categories.includes(oldEmpty.name)) throw new Error('prune plan missed the empty old category');
    if (
      planned.channels.includes('players-queue') ||
      planned.channels.includes('killfeed') ||
      planned.channels.includes(statsBoard.name) ||
      planned.channels.includes(ticketChannel.name) ||
      planned.channels.includes(previewBoard.name)
    ) {
      throw new Error(`prune plan included a protected channel: ${planned.channels.join(', ')}`);
    }

    const result = await applyGuildTemplate(fresh.guild, payload, { prune: true, actorId: ALICE });
    if (result.errors.length > 0) throw new Error(result.errors.join('; '));
    if (result.wiped) throw new Error('prune used wipe mode');
    if (result.prunedChannels !== 1) throw new Error(`prunedChannels=${result.prunedChannels}`);
    if (result.prunedCategories < 1) throw new Error(`prunedCategories=${result.prunedCategories}`);
    const left = [...fresh.channels.values()];
    if (left.some((channel) => channel.name === 'old-extra')) throw new Error('extra channel was not pruned');
    if (left.some((channel) => channel.name === oldEmpty.name)) throw new Error('empty old category was not pruned');
    const keptQueue = left.find((channel) => channel.id === queue.id);
    if (!keptQueue) throw new Error('matching players-queue was deleted');
    if (normalizeStructureName(keptQueue.parent?.name ?? left.find((channel) => channel.id === keptQueue.parentId)?.name) !== 'server') {
      throw new Error('matching players-queue was not moved to the new category');
    }
    if (!left.some((channel) => channel.id === keepSetting.id)) throw new Error('settings channel was pruned');
    if (!left.some((channel) => channel.id === system.id)) throw new Error('system channel was pruned');
    if (!left.some((channel) => channel.id === statsBoard.id)) throw new Error('stats channel was pruned');
    if (!left.some((channel) => channel.id === ticketChannel.id)) throw new Error('open ticket channel was pruned');
    if (!left.some((channel) => channel.id === previewBoard.id)) throw new Error('preview channel was pruned');
    if (!left.some((channel) => channel.id === oldInfo.id)) throw new Error('category with kept channels was deleted');
    const renamedServer = left.find((channel) => channel.id === oldServer.id);
    if (
      renamedServer?.name !== '𝐒𝐄𝐑𝐕𝐄𝐑' ||
      structureIconFromName(renamedServer?.name) ||
      /^astro_/i.test(renamedServer?.name ?? '')
    ) {
      throw new Error(`prune did not clean the category name: ${renamedServer?.name}`);
    }
    const renamedWelcome = left.find((channel) => channel.id === oldWelcome.id);
    if (
      renamedWelcome?.name !== '𝗐𝖾𝗅𝖼𝗈𝗆𝖾' ||
      structureIconFromName(renamedWelcome?.name) ||
      /^astro_/i.test(renamedWelcome?.name ?? '')
    ) {
      throw new Error(`prune did not clean the text channel name: ${renamedWelcome?.name}`);
    }
    if (!result.rollback?.id) throw new Error('prune did not save an undo copy');
  });

  await okAsync('channel cleanup strips old icon and emoji prefixes and converts legacy stats names', async () => {
    const { applyChannelCleanup, cleanChannelName, stripLegacyEmojiPrefix } = await import('../src/services/channel-cleanup.js');
    if (stripLegacyEmojiPrefix('🎟️・𝗉𝗅𝖺𝗒𝖾𝗋-𝗌𝗎𝗉𝗉𝗈𝗋𝗍') !== '𝗉𝗅𝖺𝗒𝖾𝗋-𝗌𝗎𝗉𝗉𝗈𝗋𝗍') throw new Error('prefix strip failed');
    if (stripLegacyEmojiPrefix('welcome') !== 'welcome') throw new Error('plain name changed');
    if (cleanChannelName('🌐10｜⏰3') !== '10-online-3-queue') throw new Error('legacy stats name was not converted');
    if (cleanChannelName('welcome') !== null) throw new Error('clean name was flagged');
    if (cleanChannelName('<:astro_server:1581593854224769045>・𝐒𝐄𝐑𝐕𝐄𝐑') !== '𝐒𝐄𝐑𝐕𝐄𝐑') {
      throw new Error('custom icon prefix was not removed');
    }
    if (cleanChannelName('astro_status1583456783630868632・welcome') !== 'welcome') {
      throw new Error('mangled icon prefix was not removed');
    }
    const make = (id, name, type = ChannelType.GuildText) => {
      const channel = { id, name, type, setName: async (next) => { channel.name = next; } };
      return channel;
    };
    const category = make('clean-cat', '🎫・𝐒𝐔𝐏𝐏𝐎𝐑𝐓', ChannelType.GuildCategory);
    const support = make('clean-support', '🎟️・𝗉𝗅𝖺𝗒𝖾𝗋-𝗌𝗎𝗉𝗉𝗈𝗋𝗍');
    const stats = make('clean-stats', '🌐10｜⏰3');
    const plain = make('clean-plain', 'welcome');
    const voice = make('clean-voice', '🎮・lobby', ChannelType.GuildVoice);
    const guild = {
      channels: {
        cache: new Map([[category.id, category], [support.id, support], [stats.id, stats], [plain.id, plain], [voice.id, voice]]),
      },
    };
    const dry = await applyChannelCleanup(guild);
    if (dry.planned.length !== 4 || dry.renamed !== 0 || !support.name.startsWith('🎟')) {
      throw new Error('dry run changed channels or missed a prefix');
    }
    const result = await applyChannelCleanup(guild, { apply: true });
    if (result.renamed !== 4 || result.errors.length > 0) throw new Error(JSON.stringify(result.errors));
    if (
      category.name !== '𝐒𝐔𝐏𝐏𝐎𝐑𝐓' ||
      support.name !== '𝗉𝗅𝖺𝗒𝖾𝗋-𝗌𝗎𝗉𝗉𝗈𝗋𝗍' ||
      stats.name !== '10-online-3-queue' ||
      plain.name !== 'welcome' ||
      voice.name !== 'lobby' ||
      structureIconFromName(category.name) ||
      structureIconFromName(voice.name)
    ) {
      throw new Error('cleanup left a wrong or prefixed name');
    }
  });

  await okAsync('killfeed channels share the same display name and link live settings', async () => {
    const guildId = '920000000000000311';
    ensureGuild({ id: guildId, name: 'Killfeed Template Guild' });
    const fresh = makeTemplateGuild('Killfeed Template');
    fresh.guild.id = guildId;
    const result = await applyGuildTemplate(fresh.guild, getPresetTemplate('astrobot-network').payload);
    if (result.errors.length > 0) throw new Error(result.errors.join('; '));
    const killfeeds = [...fresh.channels.values()].filter(
      (channel) => channel.type === ChannelType.GuildText && normalizeStructureName(channel.name) === 'killfeed',
    );
    if (killfeeds.length !== 2) throw new Error(`expected 2 killfeed channels, got ${killfeeds.length}`);
    if (
      !killfeeds.every(
        (channel) =>
          !structureIconFromName(channel.name) &&
          !/^[^\p{L}\p{N}]/u.test(channel.name) &&
          normalizeStructureName(channel.name) === 'killfeed' &&
          !/global|local/i.test(channel.name),
      )
    ) {
      throw new Error(`bad killfeed names: ${killfeeds.map((channel) => channel.name).join(', ')}`);
    }
    const settings = getGuildSettings(guildId);
    const ids = new Set(killfeeds.map((channel) => channel.id));
    if (!ids.has(settings.channels?.killfeed) || !ids.has(settings.channels?.globalKillfeed)) {
      throw new Error(`killfeed settings not linked: ${JSON.stringify(settings.channels)}`);
    }
    if (settings.channels.killfeed === settings.channels.globalKillfeed) {
      throw new Error('local and global killfeed use the same channel');
    }
    const captured = await captureGuildTemplate(fresh.guild);
    const capturedKillfeeds = captured.channels.filter(
      (channel) => normalizeStructureName(channel.name) === 'killfeed',
    );
    if (
      capturedKillfeeds.length !== 2 ||
      new Set(capturedKillfeeds.map((channel) => channel.configKey)).size !== 2
    ) {
      throw new Error(`capture lost the two killfeed roles: ${JSON.stringify(capturedKillfeeds)}`);
    }
    await fresh.guild.channels.create({
      name: '💀・killfeed',
      type: ChannelType.GuildText,
      parent: killfeeds[0].parentId,
    });
    const { planTemplatePrune } = await import('../src/services/template-service.js');
    const prunePlan = planTemplatePrune(fresh.guild, getPresetTemplate('astrobot-network').payload);
    if (!prunePlan.channels.some((name) => normalizeStructureName(name) === 'killfeed')) {
      throw new Error(`prune kept a third killfeed channel: ${JSON.stringify(prunePlan.channels)}`);
    }
  });

  await okAsync('every preset ships a read-only bot-updates channel', async () => {
    const { TEMPLATE_PRESETS } = await import('../src/config/server-templates.js');
    const { UPDATE_CHANNEL } = await import('../src/services/changelog-service.js');
    for (const preset of TEMPLATE_PRESETS) {
      const channel = (preset.payload?.channels ?? []).find(
        (entry) => normalizeStructureName(entry.name) === UPDATE_CHANNEL,
      );
      if (!channel) throw new Error(`${preset.name}: no ${UPDATE_CHANNEL}`);
      const everyone = (channel.overwrites ?? []).find((entry) => entry.name === '@everyone');
      if (!everyone || BigInt(everyone.deny ?? 0) === 0n) throw new Error(`${preset.name}: channel is not read-only`);
    }
  });

  await okAsync('preview uploads accept images only and cover all panel previews', async () => {
    const { PREVIEW_PANELS, isPreviewImage } = await import('../src/services/preview-service.js');
    if (PREVIEW_PANELS.length !== 12) throw new Error(`expected 12 panels, got ${PREVIEW_PANELS.length}`);
    const required = ['hub', 'player-panel', 'support', 'staff-hub', 'admin-hub', 'owner-hub', 'admin-scope', 'zonehud', 'game-setup'];
    if (!required.every((type) => PREVIEW_PANELS.some((entry) => entry.type === type))) {
      throw new Error(`missing preview entries: ${required.filter((type) => !PREVIEW_PANELS.some((entry) => entry.type === type)).join(', ')}`);
    }
    if (PREVIEW_PANELS.some((entry) => entry.type === 'astro-dev')) {
      throw new Error('developer panel must not be in the public preview list');
    }
    if (PREVIEW_PANELS.find((entry) => entry.type === 'staff-hub')?.handler !== 'openpanel-admin') {
      throw new Error('staff preview buttons use the wrong gated handler');
    }
    if (PREVIEW_PANELS.find((entry) => entry.type === 'game-setup')?.handler !== 'openpanel-admin') {
      throw new Error('game setup preview button uses the wrong gated handler');
    }
    if (PREVIEW_PANELS.find((entry) => entry.type === 'admin-scope')?.handler !== 'openpanel-admin') {
      throw new Error('Admin Scope preview button uses the wrong gated handler');
    }
    const playerMenu = PREVIEW_PANELS.find((entry) => entry.type === 'player-panel');
    if (!playerMenu?.label.includes('/player-panel') || !playerMenu.description.includes('not the full `/commands` list')) {
      throw new Error('the player panel preview must name /player-panel and not /commands');
    }
    if (isPreviewImage({ contentType: 'application/pdf', name: 'doc.pdf', size: 1000 })) throw new Error('accepted a PDF');
    if (isPreviewImage({ contentType: 'image/png', size: 9 * 1024 * 1024 })) throw new Error('accepted a 9 MB image');
    if (!isPreviewImage({ contentType: 'image/png', size: 100 * 1024 })) throw new Error('rejected a PNG');
    if (!isPreviewImage({ contentType: '', name: 'Screenshot_2026.png', size: 100 * 1024 })) {
      throw new Error('rejected a screenshot without a content type');
    }
    if (!isPreviewImage({ contentType: 'application/octet-stream', name: 'clip.jpeg', size: 100 * 1024 })) {
      throw new Error('rejected an octet-stream screenshot with an image extension');
    }
    const { upsertPreview } = await import('../src/services/preview-service.js');
    const sentPreview = [];
    const previewChannel = {
      id: 'preview-test-channel',
      messages: { fetch: async () => new Map() },
      send: async (payload) => {
        sentPreview.push(payload);
        return {
          id: `preview-msg-${sentPreview.length}`,
          channelId: 'preview-test-channel',
          embeds: [],
          pin: async () => null,
        };
      },
    };
    await upsertPreview({
      guild: { id: 'preview-test-guild', channels: { cache: new Map([[previewChannel.id, previewChannel]]) } },
      type: 'hub',
      image: {
        name: 'clip.jpeg',
        contentType: 'application/octet-stream',
        size: 100,
        url: 'data:image/jpeg;base64,/9j/4AAQ',
      },
      channel: previewChannel,
    });
    if (sentPreview[0]?.files?.[0]?.name !== 'preview.jpg') {
      throw new Error(`fallback preview used wrong file name: ${sentPreview[0]?.files?.[0]?.name}`);
    }
    const { InteractionContext } = await import('../src/core/context.js');
    const attachment = { id: 'att-1', url: 'https://cdn.discordapp.com/x.png', contentType: 'image/png', size: 1000 };
    const ctx = new InteractionContext({
      interaction: {
        options: {
          get: () => ({ name: 'image', type: 11, value: 'att-1' }),
          getAttachment: () => attachment,
        },
      },
      client: {},
    });
    if (ctx.option('image') !== attachment) throw new Error('attachment option did not resolve to the Attachment object');
    const plain = new InteractionContext({
      interaction: {
        options: {
          get: () => ({ name: 'panel', type: 3, value: 'hub' }),
        },
      },
      client: {},
    });
    if (plain.option('panel') !== 'hub') throw new Error('string option changed');
  });

  await okAsync('/deploy-panels answers before it scans channels', async () => {
    const command = (await import('../src/commands/deploy-panels.js')).default;
    const order = [];
    const ctx = {
      guildId: GUILD,
      guild: { channels: { cache: new Map() } },
      option: () => false,
      defer: async () => order.push('defer'),
      reply: async () => order.push('reply'),
    };
    await command.execute(ctx);
    if (order[0] !== 'defer' || order[1] !== 'reply') throw new Error(order.join(','));
  });

  await okAsync('install updates an existing role once, then stays put', async () => {
    const { applyGuildTemplate, planGuildTemplate } = await import('../src/services/template-service.js');
    const { getPresetTemplate } = await import('../src/config/server-templates.js');
    const { CORE_ROLES } = await import('../src/config/role-catalog.js');
    const fresh = makeTemplateGuild('Role update guild');
    const owner = CORE_ROLES.find((role) => role.name === 'Server Owner');
    const existing = {
      id: 'role-existing-owner',
      name: 'Server Owner',
      managed: false,
      color: 0xff4500,
      hoist: false,
      mentionable: false,
      permissions: { bitfield: 0n },
      position: 5,
      edit: async (options) => {
        if (options.colors) existing.color = options.colors.primaryColor;
        if (options.hoist !== undefined) existing.hoist = options.hoist;
        if (options.mentionable !== undefined) existing.mentionable = options.mentionable;
        if (options.permissions !== undefined) existing.permissions.bitfield = BigInt(options.permissions);
        return existing;
      },
    };
    fresh.guild.roles.cache.set(existing.id, existing);
    const preset = getPresetTemplate('minimal').payload;
    const planned = planGuildTemplate(fresh.guild, preset);
    if (!planned.roleUpdates.includes('Server Owner')) throw new Error('preview does not warn about the role update');
    const first = await applyGuildTemplate(fresh.guild, preset, { parts: ['roles'] });
    if (first.rolesUpdated < 1) throw new Error('existing role was not updated');
    if (existing.color !== owner.color) throw new Error(`color stayed ${existing.color}`);
    const second = await applyGuildTemplate(fresh.guild, preset, { parts: ['roles'] });
    if (second.rolesUpdated !== 0) throw new Error(`second install changed ${second.rolesUpdated} role(s)`);
  });

  await okAsync('one preset per id and no duplicate role names', async () => {
    const { TEMPLATE_PRESETS } = await import('../src/config/server-templates.js');
    const ids = new Set();
    const names = new Set();
    for (const preset of TEMPLATE_PRESETS) {
      if (ids.has(preset.id)) throw new Error(`duplicate preset id ${preset.id}`);
      if (names.has(preset.name)) throw new Error(`duplicate preset name ${preset.name}`);
      ids.add(preset.id);
      names.add(preset.name);
      const roles = (preset.payload?.roles ?? []).map((role) => String(role.name ?? '').toLowerCase());
      if (new Set(roles).size !== roles.length) throw new Error(`${preset.name} has duplicate roles`);
    }
  });

  await okAsync('every hub and game uses its own valid SVG icon', async () => {
    const { HUB_SETS } = await import('../src/config/panel-hub.js');
    const { GAME_CATALOG, MULTIPLAYER_CATALOG } = await import('../src/panels/play.js');
    for (const [hub, set] of Object.entries(HUB_SETS)) {
      const icons = set.destinations.map((entry) => entry.icon);
      if (icons.some((key) => !ICON_ART[key])) throw new Error(`${hub} has a missing icon key`);
      if (new Set(icons).size !== icons.length) throw new Error(`${hub} repeats an icon key`);
    }
    const gameIcons = [...GAME_CATALOG, ...MULTIPLAYER_CATALOG].map((game) => game.icon);
    if (gameIcons.some((key) => !ICON_ART[key])) throw new Error('a game has a missing icon key');
    if (new Set(gameIcons).size !== gameIcons.length) throw new Error('two games share an icon key');
  });

  await okAsync('Game Setup selects use each game SVG icon', async () => {
    const { default: gameSetup } = await import('../src/panels/game-setup.js');
    const { GAME_CATALOG, MULTIPLAYER_CATALOG } = await import('../src/panels/play.js');
    const payload = await gameSetup.render({ ctx: { guildId: 'smoke-game-setup' } });
    const rows = payload.components.map((component) => component.toJSON());
    const selects = rows.flatMap((rowData) => rowData.components).filter((item) => item.type === 3);
    if (selects.length !== 2) throw new Error(`expected 2 Game Setup selects, got ${selects.length}`);
    const catalogs = [GAME_CATALOG, MULTIPLAYER_CATALOG];
    for (let index = 0; index < catalogs.length; index += 1) {
      const options = selects[index].options;
      if (options.length !== catalogs[index].length) throw new Error('Game Setup select has the wrong option count');
      for (let optionIndex = 0; optionIndex < options.length; optionIndex += 1) {
        const option = options[optionIndex];
        const game = catalogs[index][optionIndex];
        if (option.emoji?.name !== `astro_${game.icon}` || !option.emoji?.id) {
          throw new Error(`Game Setup option ${game.label} does not use its uploaded SVG icon`);
        }
      }
    }
    const buttons = rows.flatMap((rowData) => rowData.components).filter((item) => item.type === 2);
    const jackpot = buttons.find((buttonData) => buttonData.label === 'Jackpot');
    if (jackpot?.emoji?.name !== 'astro_jackpot' || !jackpot?.emoji?.id) {
      throw new Error('Game Setup Jackpot button does not use its uploaded SVG icon');
    }
  });

  await okAsync('every button uses an explicit icon key', async () => {
    const files = fs.readdirSync('src', { recursive: true }).filter((entry) => String(entry).endsWith('.js'));
    const findCalls = (source, name) => {
      const calls = [];
      const needle = `${name}(`;
      let index = 0;
      while ((index = source.indexOf(needle, index)) !== -1) {
        if (/[A-Za-z0-9_$]/.test(source[index - 1] ?? '')) {
          index += needle.length;
          continue;
        }
        let cursor = index + needle.length;
        let depth = 1;
        let quote = null;
        let escaped = false;
        while (cursor < source.length && depth > 0) {
          const char = source[cursor];
          const next = source[cursor + 1];
          if (quote) {
            if (escaped) escaped = false;
            else if (char === '\\') escaped = true;
            else if (char === quote) quote = null;
            cursor += 1;
            continue;
          }
          if (char === '/' && next === '/') {
            while (cursor < source.length && source[cursor] !== '\n') cursor += 1;
            continue;
          }
          if (char === '/' && next === '*') {
            cursor = source.indexOf('*/', cursor + 2);
            if (cursor === -1) break;
            cursor += 2;
            continue;
          }
          if (char === "'" || char === '"' || char === '`') {
            quote = char;
            cursor += 1;
            continue;
          }
          if (char === '(') depth += 1;
          else if (char === ')') depth -= 1;
          cursor += 1;
        }
        if (depth === 0) calls.push(source.slice(index, cursor));
        index = cursor;
      }
      return calls;
    };
    for (const file of files) {
      const source = fs.readFileSync(pathJoin('src', String(file)), 'utf8');
      for (const name of ['button', 'linkButton']) {
        for (const call of findCalls(source, name)) {
          const raw = /emoji:\s*'([^']+)'/.exec(call);
          if (raw) throw new Error(`${file}: ${name} still uses raw emoji ${raw[1]}`);
        }
      }
    }
  });

  await okAsync('staff icon command renders a sheet and flags missing uploads', async () => {
    const { default: iconsCommand } = await import('../src/commands/icons.js');
    if (iconsCommand.access !== 'staff') throw new Error('icon command must be staff only');
    if (iconsCommand.data.toJSON().name !== 'icons') throw new Error('icon command has the wrong name');
    const { renderIconSheet } = await import('../src/services/icon-sheet.js');
    const sheet = await renderIconSheet();
    if (sheet.count !== Object.keys(ICON_ART).length) throw new Error('icon sheet misses icon keys');
    if (sheet.missing.length > 0) throw new Error(`missing app icon uploads: ${sheet.missing.join(', ')}`);
    if (sheet.buffer[0] !== 0x89 || sheet.buffer.subarray(1, 4).toString() !== 'PNG') {
      throw new Error('icon sheet is not a PNG image');
    }
    const empty = await renderIconSheet({ ids: {} });
    if (empty.missing.length !== empty.count || empty.uploaded !== 0) {
      throw new Error('icon sheet did not flag missing uploads');
    }
    const staleSheet = await renderIconSheet({ stale: ['hub'] });
    if (staleSheet.stale.length !== 1 || staleSheet.stale[0] !== 'hub' || staleSheet.fresh !== sheet.count - 1) {
      throw new Error('icon sheet did not flag a stale upload');
    }
  });

  await okAsync('panels never fall back to unicode emoji icons', async () => {
    const { iconFromMap, mapEmojiToIcons, entryEmoji } = await import('../src/ui/icons.js');
    const emoji = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/u;
    if (iconFromMap('hub', {}, null) !== '') throw new Error('missing upload returned an icon');
    if (iconFromMap('hub', { hub: '123' }, null) !== '<:astro_hub:123>') throw new Error('icon map lookup failed');
    const stripped = mapEmojiToIcons('🎟️ Ticket and ⚙️ settings', () => '');
    if (stripped !== 'Ticket and settings' || emoji.test(stripped)) {
      throw new Error(`missing icon text was not cleaned: ${stripped}`);
    }
    if (!/^<:astro_hub:\d+>$/.test(entryEmoji({ icon: 'hub', emoji: '✨' }))) {
      throw new Error('entryEmoji did not use the uploaded icon');
    }
    if (entryEmoji({ icon: 'missing', emoji: '✨' }) !== '' || entryEmoji({ label: 'No icon' }) !== '') {
      throw new Error('entryEmoji fell back to unicode emoji');
    }
  });

  await okAsync('preview generator includes Game Setup and open menus', async () => {
    const script = fs.readFileSync('scripts/render-previews.js', 'utf8');
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
    if (!script.includes("'game-setup':")) throw new Error('preview generator misses Game Setup');
    if (!script.includes('class="menu"') || !script.includes('opt-ico')) {
      throw new Error('preview generator does not show open menu options');
    }
    if (!script.includes('getRustItem') || !script.includes("selected: 'ammo_556'")) {
      throw new Error('shop preview does not use the selected Rust item image');
    }
    const { getRustItem } = await import('../src/services/rust-items.js');
    const ammo = getRustItem('ammo.rifle');
    if (ammo?.name !== '5.56 Rifle Ammo' || !String(ammo.image).endsWith('rust-ammo-rifle.png')) {
      throw new Error(`Rust catalog image mismatch: ${ammo?.name} -> ${ammo?.image}`);
    }
    if (!pkg.scripts?.previews || !pkg.scripts?.['previews:upload']) {
      throw new Error('preview generator npm scripts are missing');
    }
    if (!pkg.scripts?.['channels:clean'] || !fs.readFileSync('scripts/package.sh', 'utf8').includes('--desktop')) {
      throw new Error('channel cleanup or desktop package option is missing');
    }
  });

  await okAsync('every app icon is white line art with no red tint', async () => {
    const { createCanvas, loadImage } = await import('@napi-rs/canvas');
    const keys = Object.keys(ICON_ART);
    if (keys.length < 51) throw new Error(`expected at least 51 icons, got ${keys.length}`);
    const appMap = JSON.parse(fs.readFileSync('data/app-emojis.json', 'utf8'));
    if (Object.keys(appMap).length !== keys.length) throw new Error(`app emoji map is not ${keys.length} entries`);
    const missing = keys.filter((key) => !appMap[key]);
    if (missing.length > 0) throw new Error(`app emoji map misses ${missing.join(', ')}`);
    for (const key of keys) {
      const mapped = EMOJI_TO_ICON[ICON_ART[key].fallback];
      if (mapped !== key) throw new Error(`${key} fallback maps to ${mapped ?? 'nothing'}`);
    }
    for (const key of keys) {
      const art = ICON_ART[key];
      if (!art?.body || !art?.fallback) throw new Error(`${key} has no body or fallback`);
      if (/#(ff3b5c|e74c3c|c0392b|ff0000)/i.test(art.body) || /crimson/i.test(art.body)) throw new Error(`${key} uses red`);
      if (/rgba?\(\s*255\s*,\s*59\s*,\s*92/i.test(art.body)) throw new Error(`${key} uses the crimson tint`);
      if (/fill="#(?!fff|ffffff)/i.test(art.body)) throw new Error(`${key} uses a non-white fill`);

      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${art.body}</svg>`;
      const canvas = createCanvas(32, 32);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(await loadImage(Buffer.from(svg)), 0, 0, 32, 32);
      const pixels = ctx.getImageData(0, 0, 32, 32).data;
      let painted = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] < 24) continue;
        painted += 1;
        const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
        if (r < 200 || g < 200 || b < 200) throw new Error(`${key} has a colored pixel (${r},${g},${b})`);
      }
      if (painted === 0) throw new Error(`${key} drew nothing at 32 px`);
    }
  });

  await okAsync('icon freshness check finds fresh, stale, missing and mismatched icons', async () => {
    const { checkIconFreshness } = await import('../src/services/icon-freshness.js');
    const { iconPng } = await import('../src/ui/icon-render.js');
    const keys = ['hub', 'check'];
    const ids = { hub: '1001', check: '1002' };
    const pngs = { hub: await iconPng('hub'), check: await iconPng('check') };
    const makeFetch = ({ stale = false, missing = false } = {}) => async (url) => {
      const link = String(url);
      if (link.includes('/applications/')) {
        const items = keys
          .filter((key) => !(missing && key === 'hub'))
          .map((key) => ({ id: ids[key], name: `astro_${key}` }));
        return new Response(JSON.stringify({ items }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      const match = link.match(/emojis\/(\d+)\.png/);
      const key = match ? keys.find((item) => ids[item] === match[1]) : null;
      if (!key) return new Response('missing', { status: 404 });
      const bytes = stale && key === 'hub' ? Buffer.from('different png') : pngs[key];
      return new Response(bytes, { status: 200, headers: { 'Content-Type': 'image/png' } });
    };
    const fresh = await checkIconFreshness({ token: 't', appId: 'a', ids, iconKeys: keys, fetchImpl: makeFetch() });
    if (!fresh.ok || fresh.fresh !== 2 || fresh.stale.length > 0) throw new Error('fresh icons were not reported fresh');
    const stale = await checkIconFreshness({ token: 't', appId: 'a', ids, iconKeys: keys, fetchImpl: makeFetch({ stale: true }) });
    if (stale.ok || stale.stale[0] !== 'hub' || stale.fresh !== 1) throw new Error('stale icon was not reported stale');
    const missing = await checkIconFreshness({ token: 't', appId: 'a', ids, iconKeys: keys, fetchImpl: makeFetch({ missing: true }) });
    if (missing.ok || missing.missingLive[0] !== 'hub') throw new Error('missing live icon was not reported');
    const local = await checkIconFreshness({ ids: { hub: '1001' }, iconKeys: keys, offline: true });
    if (local.ok || local.missingInMap[0] !== 'check') throw new Error('missing map id was not reported');
    const { iconFreshnessIssues } = await import('../src/services/icon-freshness.js');
    if (!iconFreshnessIssues(stale).some((line) => line.includes('--stale'))) {
      throw new Error('stale issue does not name the --stale upload option');
    }
    if (!fs.readFileSync('scripts/upload-app-icons.js', 'utf8').includes('--stale')) {
      throw new Error('icon upload script does not support --stale');
    }
  });

  await okAsync('the profile card answers with a private profile', async () => {
    const { playerProfile } = await import('../src/services/player-profile-service.js');
    const profileComponent = (await import('../src/components/player-profile.js')).default;
    const empty = playerProfile(GUILD, 'profile-smoke-user');
    if (empty.linked !== false || empty.level !== 0) throw new Error('unlinked profile is wrong');

    const calls = [];
    const ctx = {
      guildId: GUILD,
      userId: 'profile-smoke-user',
      guild: { name: 'Smoke' },
      grants: new Set(['player']),
      args: ['mine'],
      reply: async (body) => calls.push(body),
    };
    await profileComponent.execute(ctx);
    if (calls[0]?.flags !== MessageFlags.Ephemeral) throw new Error('profile reply is not private');
    const fields = calls[0]?.embeds?.[0]?.data?.fields ?? calls[0]?.embeds?.[0]?.fields ?? [];
    if (!fields.some((field) => field.name === 'Gamertag' && /No linked account/.test(field.value))) {
      throw new Error('unlinked text is missing');
    }
  });

  const panelContext = ({ ephemeral }) => {
    const calls = [];
    const ctx = {
      isComponent: true,
      isModal: false,
      deferred: false,
      replied: false,
      interaction: {
        message: { flags: { has: () => ephemeral } },
        update: async (body) => calls.push(['update', body]),
      },
      reply: async (body) => calls.push(['reply', body]),
      update: async (body) => calls.push(['update', body]),
      edit: async (body) => calls.push(['edit', body]),
    };
    return { ctx, calls };
  };

  await okAsync('a click on a posted card replies privately and keeps the card', async () => {
    const { ctx, calls } = panelContext({ ephemeral: false });
    await openPanel(ctx, 'hub');
    const [kind, body] = calls[0] ?? [];
    if (kind !== 'reply') throw new Error(`expected a private reply, got ${kind ?? 'no response'}`);
    if (body?.flags !== MessageFlags.Ephemeral) throw new Error('the reply is not ephemeral');
  });

  await okAsync('a click inside a private panel updates it in place', async () => {
    const { ctx, calls } = panelContext({ ephemeral: true });
    await openPanel(ctx, 'hub');
    const [kind] = calls[0] ?? [];
    if (kind !== 'update') throw new Error(`expected an in-place update, got ${kind ?? 'no response'}`);
  });

  ok(
    'the wiki card opens the player hub with its button',
    (() => {
      const payload = PANEL_DEFINITIONS.wiki.payload();
      const buttons = (payload.components ?? []).flatMap((row) => row.components ?? []);
      const raw = (component) => component?.data?.custom_id ?? component?.customId ?? null;
      return (
        buttons.length === 1 &&
        raw(buttons[0]) === customId('openpanel', 'hub') &&
        PUBLIC_PANELS.has('hub')
      );
    })(),
  );

  ok(
    'template panels cover every panel mapped to a template channel',
    (() => {
      const plan = planTemplatePanels({
        panels: [
          { type: 'shop', channelName: 'store' },
          { type: 'tickets', channelName: 'support' },
        ],
        channels: [
          { name: 'store' },
          { name: 'support' },
          { name: 'lfg' },
          { name: 'games' },
          { name: 'clans' },
          { name: 'daily-rewards' },
          { name: 'kits' },
          { name: 'battle-pass' },
          { name: 'leaderboards' },
          { name: 'bounties' },
        ],
      });
      const types = new Set(plan.map((entry) => entry.type));
      const falseMatches = planTemplatePanels({
        channels: [{ name: 'how-to-play' }, { name: 'players-queue' }, { name: 'supporter-recognition' }],
      });
      return (
        types.size === 10 &&
        types.has('support') &&
        !types.has('tickets') &&
        falseMatches.length === 0 &&
        plan.find((entry) => entry.type === 'shop')?.channelName === 'store'
      );
    })(),
  );

  ok(
    'panel deploy fills referral, challenge and war channels',
    (() => {
      const plan = planTemplatePanels({
        channels: [{ name: 'referrals' }, { name: 'challenges' }, { name: 'wars' }],
      });
      const byType = new Map(plan.map((entry) => [entry.type, entry.channelName]));
      return (
        Boolean(PANEL_DEFINITIONS.referral) &&
        Boolean(PANEL_DEFINITIONS.challenges) &&
        byType.get('referral') === 'referrals' &&
        byType.get('challenges') === 'challenges' &&
        byType.get('teams') === 'wars'
      );
    })(),
  );

  await okAsync('panel refresh covers remembered cards outside channel rules', async () => {
    const guildId = `${GUILD}refresh`;
    ensureGuild({ id: guildId, name: 'Refresh Guild' });
    const { savePostedPanel } = await import('../src/db/repositories/posted-panels.js');
    const messages = new Map();
    const makeMessage = (type, id) => {
      const message = {
        id,
        author: { id: 'bot' },
        embeds: [{ footer: { text: PANEL_DEFINITIONS[type].marker } }],
        components: [{ type: 1 }],
        edit: async () => {
          edited.add(type);
        },
      };
      messages.set(id, message);
      return message;
    };
    const edited = new Set();
    makeMessage('staff-hub', 'msg-staff');
    makeMessage('astro-dev', 'msg-astro');
    makeMessage('zonehud', 'msg-zone');
    const channel = {
      id: 'chan-staff',
      name: 'astrobot-staff',
      type: ChannelType.GuildText,
      guildId,
      client: { user: { id: 'bot' } },
      messages: {
        fetch: async (arg) => (typeof arg === 'string' ? messages.get(arg) : [...messages.values()]),
      },
    };
    const guild = { id: guildId, channels: { cache: new Map([['chan-staff', channel]]) } };
    savePostedPanel({ guildId, marker: PANEL_DEFINITIONS['astro-dev'].marker, channelId: 'chan-staff', messageId: 'msg-astro' });
    savePostedPanel({ guildId, marker: PANEL_DEFINITIONS.zonehud.marker, channelId: 'chan-staff', messageId: 'msg-zone' });
    const refreshed = await refreshPanelCards({ guild });
    if (!(refreshed >= 3 && edited.has('staff-hub') && edited.has('astro-dev') && edited.has('zonehud'))) {
      throw new Error(`only refreshed ${[...edited].join(', ') || 'none'}`);
    }
  });

  ok('every deployed panel card opens a public panel', () => {
    const opened = [];
    for (const definition of Object.values(PANEL_DEFINITIONS)) {
      for (const actionRow of definition.payload().components ?? []) {
        for (const component of actionRow.components ?? []) {
          const json = component?.toJSON ? component.toJSON() : component;
          const id = String(json?.custom_id ?? '');
          if (id.startsWith('ab:openpanel:')) opened.push(id.split(':')[2]);
        }
      }
    }
    return opened.length > 0 && opened.every((id) => PUBLIC_PANELS.has(id));
  });

  await okAsync('war feed posts once per war to the chosen channel', async () => {
    const { postWarFeed } = await import('../src/services/war-feed.js');
    const guildId = `${GUILD}9`;
    const sent = [];
    const wars = { id: '1', name: 'wars', isTextBased: () => true, send: async (payload) => { sent.push(payload); return { id: 'm1' }; } };
    const general = { id: '2', name: 'general', isTextBased: () => true, send: async () => { throw new Error('missing access'); } };
    const guild = { channels: { cache: new Map([['1', wars], ['2', general]]) } };
    const team = { name: 'Astro', tag: 'AST' };
    const opponent = { name: 'Raiders', tag: 'RDR' };

    await postWarFeed({ guildId, guild, team, opponent });
    await postWarFeed({ guildId, guild, team, opponent, ended: true });
    const start = sent[0]?.embeds?.[0]?.data ?? {};
    const end = sent[1]?.embeds?.[0]?.data ?? {};

    // A configured channel wins, and a broken setting is not replaced by #wars.
    patchGuildSetting(guildId, 'clan.warChannelId', '2');
    const broken = await postWarFeed({ guildId, guild, team, opponent });
    patchGuildSetting(guildId, 'clan.warChannelId', '999');
    const missing = await postWarFeed({ guildId, guild, team, opponent });
    const nowhere = await postWarFeed({ guildId: `${GUILD}7`, guild: { channels: { cache: new Map() } }, team, opponent });

    return (
      sent.length === 2 &&
      String(start.title).includes('War declared') &&
      String(start.description).includes('Astro') &&
      String(start.description).includes('Raiders') &&
      String(end.title).includes('War ended') &&
      String(end.description).includes('ended the war') &&
      broken === null &&
      missing === null &&
      nowhere === null
    );
  });

  await okAsync('a war ends after seven days and the repository refuses a second one', async () => {
    const { activeWarFor, createTeam, createWar, getWar, WAR_LENGTH_MS } = await import('../src/db/repositories/teams.js');
    const guildId = `${GUILD}3`;
    const team = createTeam({ guildId, name: 'War Clock', tag: 'WC', ownerId: `${GUILD}1` });
    const rival = createTeam({ guildId, name: 'War Rival', tag: 'WR', ownerId: `${GUILD}2` });
    const war = createWar({ guildId, teamId: team.id, opponentTeamId: rival.id });

    let refused = null;
    try {
      createWar({ guildId, teamId: rival.id, opponentTeamId: team.id });
    } catch (error) {
      refused = error;
    }

    // An old war is over: the read closes it instead of blocking a new one.
    getDb()
      .prepare('UPDATE team_wars SET started_at = ? WHERE id = ?')
      .run(Date.now() - WAR_LENGTH_MS - 60_000, war.id);
    const afterExpiry = activeWarFor(team.id);
    const stored = getWar(war.id);

    return (
      refused instanceof ValidationError &&
      /already at war/i.test(refused.message) &&
      afterExpiry === null &&
      stored.status === 'ended' &&
      Boolean(stored.ended_at)
    );
  });

  await okAsync('a kill scores the active war and an old war is posted once', async () => {
    const { activeWarFor, createTeam, createWar, getWar, scoreWarKill, WAR_LENGTH_MS } = await import('../src/db/repositories/teams.js');
    const { expireWars } = await import('../src/services/war-feed.js');
    const guildId = `${GUILD}2`;
    const team = createTeam({ guildId, name: 'Score Team', tag: 'ST', ownerId: `${GUILD}1` });
    const rival = createTeam({ guildId, name: 'Score Rival', tag: 'SR', ownerId: `${GUILD}2` });
    const war = createWar({ guildId, teamId: team.id, opponentTeamId: rival.id });

    // A team outside this war cannot score in it.
    const outsider = createTeam({ guildId, name: 'Score Outsider', tag: 'SO', ownerId: `${GUILD}3` });
    const outsiderScore = scoreWarKill(outsider.id, rival.id);
    scoreWarKill(team.id, rival.id);
    scoreWarKill(rival.id, team.id);
    scoreWarKill(rival.id, team.id);
    const scored = getWar(war.id);

    // Make the war old, then let the sweep post and close it once.
    getDb()
      .prepare('UPDATE team_wars SET started_at = ? WHERE id = ?')
      .run(Date.now() - WAR_LENGTH_MS - 60_000, war.id);
    const sent = [];
    const channel = {
      id: 'wars-channel',
      name: 'wars',
      isTextBased: () => true,
      send: async (payload) => {
        sent.push(payload);
        return { id: `war-${sent.length}` };
      },
    };
    const client = {
      guilds: { cache: new Map([[guildId, { id: guildId, channels: { cache: new Map([['wars-channel', channel]]) } }]]) },
    };
    // A read must not close the war: the sweep owns the close and the card.
    const readAfterExpiry = activeWarFor(team.id);
    const statusAfterRead = getWar(war.id).status;
    const closed = await expireWars(client);
    const closedAgain = await expireWars(client);
    const expired = getWar(war.id);
    const message = sent[0]?.embeds?.[0]?.data ?? {};

    return (
      outsiderScore === null &&
      scored.score === '1-2' &&
      readAfterExpiry === null &&
      statusAfterRead === 'active' &&
      closed === 1 &&
      closedAgain === 0 &&
      sent.length === 1 &&
      String(message.description).includes('1-2') &&
      expired.status === 'ended' &&
      activeWarFor(team.id) === null
    );
  });

  await okAsync('zones match a point and a safe zone can be removed', async () => {
    const { addZone, removeZone, safeZoneAt, zonesAt } = await import('../src/services/zone-service.js');
    const guildId = `${GUILD}w1`;
    const circle = addZone({ guildId, name: 'Spawn', mode: 'safe', shape: { type: 'circle', x: 100, z: 100, radius: 50 } });
    const inside = zonesAt(guildId, { x: 120, z: 110 }).length === 1;
    const outside = zonesAt(guildId, { x: 500, z: 500 }).length === 0;
    const safe = safeZoneAt(guildId, { x: 100, z: 100 })?.id === circle.id;
    const box = addZone({
      guildId,
      name: 'Monument',
      mode: 'pvp',
      shape: { type: 'box', x: 5, z: 5, width: 10, depth: 10, height: 20, rotation: 0 },
    });
    const inBox = zonesAt(guildId, { x: 5, z: 5 }).length === 1;
    const outsideBox = zonesAt(guildId, { x: 20, z: 5 }).length === 0;
    const rotatedBox = addZone({
      guildId,
      name: 'Rotated box',
      mode: 'pvp',
      shape: { type: 'box', x: 30, z: 30, width: 20, depth: 2, height: 10, rotation: 90 },
    });
    const inRotatedBox = zonesAt(guildId, { x: 30, z: 38 }).some((zone) => zone.id === rotatedBox.id);
    const outsideRotatedBox = zonesAt(guildId, { x: 38, z: 30 }).length === 0;
    let polygonRejected = false;
    try {
      addZone({
        guildId,
        name: 'Legacy polygon',
        mode: 'pvp',
        shape: { type: 'polygon', points: [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }] },
      });
    } catch {
      polygonRejected = true;
    }
    const removed = removeZone(guildId, circle.id) && zonesAt(guildId, { x: 100, z: 100 }).length === 0;
    const stillBox = zonesAt(guildId, { x: 5, z: 5 }).some((zone) => zone.id === box.id);

    return inside && outside && safe && inBox && outsideBox && inRotatedBox && outsideRotatedBox && polygonRejected && removed && stillBox;
  });

  await okAsync('an auto event pays the top killer and writes a competition win', async () => {
    const { closeAutoEvent, createAutoEvent, getAutoEvent, joinAutoEvent, recordAutoEventKill, tickAutoEvents } = await import(
      '../src/services/auto-event-service.js'
    );
    const { getAccount } = await import('../src/db/repositories/players.js');
    const { PLAN_CATALOG } = await import('../src/config/plans.js');
    const guildId = `${GUILD}w2`;
    const event = createAutoEvent({ guildId, prize: 500, joinMinutes: 1, minutes: 1 });
    const loserId = `${GUILD}w3`;
    const winnerId = `${GUILD}w4`;

    joinAutoEvent({ eventId: event.id, userId: winnerId });
    joinAutoEvent({ eventId: event.id, userId: loserId });
    recordAutoEventKill(guildId, winnerId);
    recordAutoEventKill(guildId, winnerId);
    recordAutoEventKill(guildId, loserId);
    const stranger = recordAutoEventKill(guildId, `${GUILD}w5`);

    const closed = await tickAutoEvents({ client: null, now: Number(event.ends_at) + 1_000 });
    const stored = getAutoEvent(event.id);
    const winner = getAccount(guildId, winnerId);
    const again = await tickAutoEvents({ client: null, now: Number(event.ends_at) + 5_000 });
    // A second close of the same row must not pay or count again.
    const doubleClose = await closeAutoEvent(stored, { now: Number(event.ends_at) + 6_000 });
    const afterDouble = getAccount(guildId, winnerId);
    const planOk =
      PLAN_CATALOG.basic.features.autoEvents === false &&
      PLAN_CATALOG.basic.features.zones === false &&
      PLAN_CATALOG.pro.features.autoEvents === true &&
      PLAN_CATALOG.pro.features.zones === true &&
      PLAN_CATALOG.max.features.zones === true;

    return (
      closed === 1 &&
      stored.status === 'done' &&
      stored.winner_id === winnerId &&
      stranger === null &&
      Number(winner.competition_wins) === 1 &&
      Number(afterDouble.competition_wins) === 1 &&
      doubleClose === null &&
      again === 0 &&
      planOk
    );
  });

  await okAsync('the competition card lists the players with wins', async () => {
    const { refreshCompetitionBoards } = await import('../src/services/competition-feed.js');
    const { addPlayerStat } = await import('../src/db/repositories/players.js');
    const guildId = `${GUILD}4`;
    addPlayerStat(guildId, `${GUILD}8`, 'competition_wins', 3);

    const sent = [];
    const channel = {
      id: 'competitions-channel',
      name: 'competitions',
      type: ChannelType.GuildText,
      isTextBased: () => true,
      messages: { fetch: async () => new Collection() },
      send: async (payload) => {
        sent.push(payload);
        return { id: 'competition-card' };
      },
    };
    const client = {
      guilds: {
        cache: new Map([[guildId, { id: guildId, channels: { cache: new Map([['competitions-channel', channel]]) } }]]),
      },
    };

    const posted = await refreshCompetitionBoards(client, { limit: 5 });
    const description = String(sent[0]?.embeds?.[0]?.data?.description ?? '');
    return (
      posted === 1 &&
      description.includes(`${GUILD}8`) &&
      description.includes('3') &&
      footerHas(sent[0]?.embeds?.[0]?.data?.footer?.text, 'competitions')
    );
  });

  ok('customer layouts drop official channels and the AstroBot name', () => {
    const layout = customerLayout({
      categories: [{ name: 'AstroBot Operations' }, { name: 'Information' }],
      channels: [
        { name: 'add-astrobot', type: 0, parentName: 'Information' },
        { name: 'bot-updates', type: 0, parentName: 'AstroBot Operations' },
        { name: 'bot-previews', type: 0, parentName: 'AstroBot Operations' },
        { name: 'astrobot-panel', type: 0, parentName: 'AstroBot Operations' },
        { name: 'rules', type: 0, parentName: 'Information' },
      ],
      panels: [
        { type: 'hub', channelName: 'astrobot-panel' },
        { type: 'bot-previews', channelName: 'general' },
        { type: 'invite', channelName: 'add-astrobot' },
      ],
    });

    const names = layout.channels.map((entry) => entry.name);
    const panels = layout.panels.map((entry) => `${entry.type}:${entry.channelName}`);
    return (
      names.length === 2 &&
      names.includes('control-panel') &&
      names.includes('rules') &&
      !names.includes('add-astrobot') &&
      !names.includes('bot-updates') &&
      !names.includes('bot-previews') &&
      layout.categories.length === 2 &&
      layout.categories.some((entry) => entry.name === 'Server Operations') &&
      panels.length === 1 &&
      panels[0] === 'hub:control-panel'
    );
  });

  await okAsync('team panel refuses a second war for the same team', async () => {
    const { createTeam, createWar, activeWarFor } = await import('../src/db/repositories/teams.js');
    const panel = (await import('../src/components/team-panel.js')).default;
    const guildId = `${GUILD}5`;
    const leaderId = `${GUILD}6`;
    const team = createTeam({ guildId, name: 'Astro Wolves', tag: 'AW', ownerId: leaderId });
    const rival = createTeam({ guildId, name: 'Rust Raiders', tag: 'RR', ownerId: `${GUILD}4` });
    createWar({ guildId, teamId: team.id, opponentTeamId: rival.id });

    const ctx = {
      args: ['war'],
      guildId,
      userId: leaderId,
      guild: { id: guildId, channels: { cache: new Map() } },
      isModal: true,
      option: (name) => (name === 'opponent' ? 'RR' : null),
      modal: () => {
        throw new Error('the war modal must not open for a second war');
      },
      panel: async () => {
        throw new Error('a second war must not be declared');
      },
    };

    let refused = null;
    try {
      await panel.execute(ctx);
    } catch (error) {
      refused = error;
    }

    const wars = activeWarFor(team.id);
    return refused instanceof ValidationError && /already at war/i.test(refused.message) && Boolean(wars);
  });

  ok('closed ticket list filters by owner before the limit', () => {
    const guildId = `${GUILD}8`;
    for (let index = 0; index < 20; index += 1) {
      const ticket = createTicket({
        guildId,
        ownerId: index % 2 === 0 ? ALICE : BOB,
        subject: `closed ticket ${index}`,
        category: 'bug',
      });
      closeTicket(ticket.id, { closedBy: ALICE });
    }
    const alice = listTickets(guildId, { status: 'closed', limit: 15, ownerId: ALICE });
    return alice.length === 10 && alice.every((ticket) => ticket.owner_id === ALICE);
  });

  await okAsync('admins without the bot owner role cannot open /support closed', async () => {
    const guildId = `${GUILD}closed-admin`;
    ensureGuild({ id: guildId, name: 'Closed Ticket Admin Guild' });
    patchGuildSetting(guildId, 'tickets', {
      ...(getGuildSettings(guildId).tickets ?? {}),
      botOwnerRoleId: 'closed-owner-role',
      supportRoleIds: [],
    });
    const adminCtx = makeCtx();
    adminCtx.guildId = guildId;
    adminCtx.userId = 'closed-admin-user';
    adminCtx.args = ['closed'];
    adminCtx.member = {
      id: adminCtx.userId,
      permissions: {
        has: (bit) => bit === PermissionFlagsBits.Administrator || bit === PermissionFlagsBits.ManageGuild,
      },
      roles: { cache: new Map([['closed-admin-role', {}]]) },
    };
    let refused = null;
    try {
      await ticketPanel.execute(adminCtx);
    } catch (error) {
      refused = error;
    }
    if (!(refused instanceof ValidationError) || !/only bot owners can/i.test(refused.message)) {
      throw new Error(`admin was not refused correctly: ${refused?.message ?? 'no error'}`);
    }

    const ownerCtx = makeCtx();
    ownerCtx.guildId = guildId;
    ownerCtx.userId = 'closed-owner-user';
    ownerCtx.args = ['closed'];
    ownerCtx.member = {
      id: ownerCtx.userId,
      permissions: { has: () => false },
      roles: { cache: new Map([['closed-owner-role', {}]]) },
    };
    let replyPayload = null;
    ownerCtx.reply = async (payload) => {
      replyPayload = payload;
    };
    await ticketPanel.execute(ownerCtx);
    if (!replyPayload) throw new Error('bot owner could not open the closed-ticket list');
  });

  await okAsync('support setup assigns Bot Owner to the server owner and setup user', async () => {
    const role = { id: 'role-bot-owner' };
    const member = (id) => {
      const cache = new Map();
      return { id, roles: { cache, add: async (roleId) => cache.set(roleId, role) } };
    };
    const owner = member('owner');
    const actor = member('actor');
    const bot = member('bot');
    const guild = {
      ownerId: 'owner',
      members: {
        me: bot,
        fetch: async (id) => ({ owner, actor, bot })[id] ?? null,
      },
    };

    const first = await assignBotOwnerRoles(guild, role, { actorId: 'actor' });
    if (!first.ownerAssigned || !first.actorAssigned || !first.ownerHasRole || !first.actorHasRole) {
      throw new Error(JSON.stringify(first));
    }
    if (bot.roles.cache.has(role.id)) throw new Error('the bot received the human role');

    const second = await assignBotOwnerRoles(guild, role, { actorId: 'actor' });
    if (second.ownerAssigned || second.actorAssigned || !second.ownerHasRole || !second.actorHasRole) {
      throw new Error(JSON.stringify(second));
    }
  });

  await okAsync('/support-setup reuses a styled support category', async () => {
    const fake = makeTemplateGuild('Styled Support');
    const styled = await fake.guild.channels.create({ name: '🎫・𝐒𝐔𝐏𝐏𝐎𝐑𝐓', type: ChannelType.GuildCategory });
    const setup = await ensureSupportStructure(fake.guild);
    if (setup.categories.support.channel.id !== styled.id) {
      throw new Error('a second support category was created');
    }
    const supportCategories = [...fake.channels.values()].filter(
      (channel) => channel.type === ChannelType.GuildCategory && /support/i.test(channel.name.normalize('NFKD')),
    );
    if (supportCategories.length !== 1) throw new Error(`expected 1 support category, got ${supportCategories.length}`);
  });

  await okAsync('tickets live under Support and a closed ticket stays private there', async () => {
    const fake = makeTemplateGuild('Closed Archive');
    const setup = await ensureSupportStructure(fake.guild);
    const categories = [...fake.channels.values()].filter((channel) => channel.type === ChannelType.GuildCategory);
    if (categories.length !== 1) throw new Error(`expected 1 category, got ${categories.length}`);
    const labels = (payload) => payload.components.flatMap((row) => row.components).map((button) => button.data.label);
    if (labels(supportPayload({ audience: 'player' })).includes('Closed Tickets')) {
      throw new Error('the player panel still shows a closed-ticket button');
    }

    const ticket = { id: 'closed-archive-ticket', owner_id: 'ticket-creator', subject: 'Closed archive' };
    const channel = await fake.guild.channels.create({
      name: 'bug-creator',
      type: ChannelType.GuildText,
      parent: setup.categories.support.channel.id,
    });
    // The mock keeps the raw allow/deny arrays; Discord.js turns them into a bitfield.
    const denyBits = (value) =>
      Array.isArray(value) ? value.reduce((sum, bit) => sum | BigInt(bit), 0n) : BigInt(value ?? 0);
    await archiveTicketChannel({
      guild: fake.guild,
      channel,
      ticket,
      closedBy: 'staff-member',
      settings: getGuildSettings(fake.guild.id),
    });
    const creator = channel.permissionOverwrites.cache.get(ticket.owner_id);
    if (creator && !(denyBits(creator.deny) & PermissionFlagsBits.ViewChannel)) {
      throw new Error('the ticket creator can still see the closed ticket');
    }
    // The Support category lets Staff view the channel, so only the channel
    // deny makes the closed ticket private. Check both sides of that rule.
    const categoryStaff = setup.categories.support.channel.permissionOverwrites.cache.get(setup.roles.staff.role.id);
    if (!categoryStaff) throw new Error('the support category does not grant staff view');
    const staffEntry = channel.permissionOverwrites.cache.get(setup.roles.staff.role.id);
    if (!staffEntry || !(denyBits(staffEntry.deny) & PermissionFlagsBits.ViewChannel)) {
      throw new Error('staff can still see the closed ticket');
    }
    if (!channel.permissionOverwrites.cache.get(setup.roles.botOwner.role.id)) {
      throw new Error('a bot owner cannot see the closed ticket');
    }
    if (!channel.name.startsWith('closed-')) throw new Error(`the closed ticket was not renamed: ${channel.name}`);
    if (channel.parentId !== setup.categories.support.channel.id) {
      throw new Error('the closed ticket left the support category');
    }
  });

  await okAsync('/support-setup moves the old ticket categories into Support', async () => {
    const fake = makeTemplateGuild('Old Ticket Layout');
    const open = await fake.guild.channels.create({ name: SUPPORT.legacyOpenCategory, type: ChannelType.GuildCategory });
    const closed = await fake.guild.channels.create({ name: SUPPORT.legacyClosedCategory, type: ChannelType.GuildCategory });
    const openTicket = await fake.guild.channels.create({ name: 'bug-old', type: ChannelType.GuildText, parent: open.id });
    const closedTicket = await fake.guild.channels.create({ name: 'closed-old', type: ChannelType.GuildText, parent: closed.id });

    const setup = await ensureSupportStructure(fake.guild);
    if (setup.retiredCategories.length !== 2) throw new Error(`retired ${setup.retiredCategories.length}`);
    if (setup.keptCategories.length !== 0) throw new Error(`kept ${setup.keptCategories.join(', ')}`);
    if (openTicket.parentId !== setup.categories.support.channel.id) throw new Error('the open ticket did not move');
    if (closedTicket.parentId !== setup.categories.support.channel.id) throw new Error('the closed ticket did not move');
    if (fake.channels.has(open.id) || fake.channels.has(closed.id)) throw new Error('an old ticket category is still there');
  });

  await okAsync('/support-setup keeps an old category it cannot empty', async () => {
    const fake = makeTemplateGuild('Stuck Ticket Layout');
    const open = await fake.guild.channels.create({ name: SUPPORT.legacyOpenCategory, type: ChannelType.GuildCategory });
    const child = await fake.guild.channels.create({ name: 'stuck', type: ChannelType.GuildText, parent: open.id });
    child.setParent = async () => {
      throw new Error('missing permissions');
    };

    const setup = await ensureSupportStructure(fake.guild);
    if (setup.keptCategories.length !== 1) throw new Error(`kept ${setup.keptCategories.length}`);
    if (!fake.channels.has(open.id)) throw new Error('the category was deleted while it held a channel');
  });

  await okAsync('player support button opens the bug ticket modal', async () => {
    const ctx = makeCtx();
    ctx.guildId = `${GUILD}9`;
    ctx.userId = '200000000000000099';
    ctx.args = ['open', 'bug'];
    ctx.isModal = false;
    ctx.modal = (payload) => payload;
    const payload = await ticketPanel.execute(ctx);
    if (!String(payload.data.custom_id).includes('ticket:open:bug')) throw new Error('wrong modal id');
    if (payload.data.title !== 'Bug Report') throw new Error(`wrong title ${payload.data.title}`);
    const fields = payload.components.flatMap((row) => row.components);
    if (fields.length !== 3) throw new Error(`wrong field count ${fields.length}`);
  });

  await okAsync('a ticket without a support category creates a text channel, not a thread', async () => {
    const guild = makeTemplateGuild('No Category Ticket');
    const member = { id: 'ticket-no-category-user', user: { username: 'NoCategory' } };
    const ticket = { id: 'ticket-no-category', owner_id: member.id, subject: 'No category' };
    const channel = await openTicketChannel({
      guild: guild.guild,
      member,
      ticket,
      meta: { label: 'Bug report', title: 'Bug Report', emoji: '❗' },
      answers: { server: 'Astro 3X', gamertag: 'NoCategory', details: 'No category test' },
      settings: { tickets: {}, channels: {} },
    });
    if (!channel) throw new Error('no ticket channel was created');
    if (channel.type !== ChannelType.GuildText) throw new Error(`wrong channel type ${channel.type}`);
    if ([...guild.channels.values()].some((entry) => entry.type === ChannelType.PrivateThread)) {
      throw new Error('a thread was created');
    }
  });

  await okAsync('ticket modal submit creates a private ticket channel', async () => {
    const guildId = 'ticket-button-guild';
    const guild = makeTemplateGuild('Ticket Button Guild');
    guild.guild.id = guildId;
    guild.guild.roles.everyone.id = guildId;
    patchGuildSetting(guildId, 'tickets', {
      ...(getGuildSettings(guildId).tickets ?? {}),
      staffRoleId: 'ticket-button-staff',
      supportRoleIds: ['ticket-button-staff'],
    });

    const ctx = makeCtx();
    ctx.guildId = guildId;
    ctx.userId = '200000000000000098';
    ctx.guild = guild.guild;
    ctx.member = { id: ctx.userId, user: { username: 'TicketUser' }, roles: { cache: new Map() } };
    ctx.args = ['open', 'bug'];
    ctx.isModal = true;
    ctx.option = (name) => ({ server: 'Astro 3X', gamertag: 'TicketUser', details: 'Button test' })[name];
    ctx.reply = async (payload) => {
      ctx.replyPayload = payload;
    };

    await ticketPanel.execute(ctx);
    const channel = [...guild.channels.values()].find(
      (entry) => entry.type === ChannelType.GuildText && entry.name.includes('ticketuser'),
    );
    if (!channel) throw new Error('ticket channel was not created');
    const description = String(ctx.replyPayload?.embeds?.[0]?.data?.description ?? '');
    if (!description.includes(channel.id)) throw new Error('reply has no channel link');
    const card = guild.sent.find((entry) => entry.channelId === channel.id);
    if (!card) throw new Error('ticket card was not sent');
    const close = card.payload.components
      .flatMap((row) => row.components)
      .find((button) => String(button.data.custom_id).includes('ticket:close:'));
    if (!close) throw new Error('ticket card has no close button');
  });

  ok('support panel exposes the player categories but no closed-ticket option', () => {
    const player = supportPayload({ audience: 'player' });
    const owner = supportPayload({ audience: 'owner' });
    const labels = (payload) => payload.components.flatMap((entry) => entry.components.map((component) => component.data.label));
    const playerLabels = labels(player);
    const ownerLabels = labels(owner);
    const embed = player.embeds[0].data;
    const options = embed.fields?.[0]?.value ?? '';
    const embedText = [embed.title, embed.description, ...(embed.fields ?? []).map((field) => `${field.name}\n${field.value}`)].join('\n');
    const buttons = player.components.flatMap((entry) => entry.components);
    return (
      JSON.stringify(playerLabels) ===
        JSON.stringify(['Bug Report', 'Ban Appeal', 'Refund', 'Tech Help', 'OPEN TICKET']) &&
      JSON.stringify(ownerLabels) === JSON.stringify(['Bug Report', 'Ban Appeal', 'Refund', 'Tech Help', 'Bot Help']) &&
      options.includes('Bug Report') &&
      options.includes('OPEN TICKET') &&
      !options.includes('Closed Tickets') &&
      String(embed.footer?.text ?? '').includes('can see your ticket.') &&
      /🎫 OPEN TICKET/.test(options) &&
      /⚠️/.test(options) &&
      !/<a?:[A-Za-z0-9_]+:\d+>/.test(embedText) &&
      buttons.every((component) => component.data.emoji?.id && component.data.emoji.name.startsWith('astro_'))
    );
  });

  ok('support panel lookup finds the card by footer or ticket buttons', () => {
    const player = supportPayload({ audience: 'player' });
    const footer = String(player.embeds[0].data.footer?.text ?? '');
    const byFooter = { embeds: [{ footer: { text: footer } }], components: [] };
    const byButtons = {
      embeds: [{ footer: { text: 'an older footer' } }],
      components: [{ components: [{ customId: 'ticket:open:bug' }] }],
    };
    const plain = { embeds: [{ footer: { text: 'nothing here' } }], components: [] };
    return isSupportPanelMessage(byFooter) && isSupportPanelMessage(byButtons) && !isSupportPanelMessage(plain);
  });

  ok('developer panel is limited to the developer server', () => {
    const devGuild = env.discord.devGuildId;
    if (!devGuild) return false;
    let rejected = false;
    let accepted = true;
    try {
      assertDevGuild({ guildId: '100000000000000999' });
    } catch {
      rejected = true;
    }
    try {
      assertDevGuild({ guildId: devGuild });
    } catch {
      accepted = false;
    }
    return isDevGuild(devGuild) && !isDevGuild('100000000000000999') && rejected && accepted;
  });

  await okAsync('developer panel handlers reject another guild', async () => {
    for (const handler of [panelOpenDev, devPanel]) {
      let rejected = false;
      try {
        await handler.execute({ guildId: '100000000000000999', grants: new Set(['developer']), args: ['dev'] });
      } catch {
        rejected = true;
      }
      if (!rejected) throw new Error(`${handler.id} opened outside the developer server`);
    }
  });

  await okAsync('template panel deployment posts buttons that open the panel', async () => {
    const sent = [];
    const channel = {
      id: 'panel-games',
      name: 'games',
      type: ChannelType.GuildText,
      messages: { fetch: async () => new Collection() },
      send: async (payload) => sent.push(payload),
    };
    const guild = { channels: { cache: new Collection([['panel-games', channel]]) } };
    const result = await deployTemplatePanels({
      guild,
      template: { panels: [{ type: 'games', channelName: 'games' }] },
    });
    if (result.posted !== 1 || sent.length !== 1) throw new Error(`posted ${result.posted}, sent ${sent.length}`);
    const entry = sent[0]?.components?.[0]?.components?.[0];
    if (!String(entry?.data?.custom_id ?? '').includes('openpanel')) throw new Error('panel has no entry button');
  });

  await okAsync('layout scan reports missing roles, categories, channels and panels', async () => {
    const channels = new Collection();
    const roles = new Collection();
    const info = { id: 'cat-info', name: 'Info', type: ChannelType.GuildCategory };
    channels.set('cat-info', info);
    channels.set('c-welcome', { id: 'c-welcome', name: 'welcome', type: ChannelType.GuildText, parentId: 'cat-info' });
    channels.set('c-shop', {
      id: 'c-shop',
      name: 'shop',
      type: ChannelType.GuildText,
      parentId: null,
      messages: {
        fetch: async () =>
          new Collection([
            ['m1', { embeds: [{ footer: { text: 'AstroBot panel · shop' } }], components: new Collection([['row', {}]]) }],
          ]),
      },
    });
    roles.set('r-member', { name: 'Member' });
    const guild = {
      id: 'scan-guild',
      channels: { cache: channels, fetch: async () => channels },
      roles: { cache: roles, fetch: async () => roles },
    };

    const scan = await scanGuildLayout(guild, {
      payload: {
        roles: [{ name: 'Member' }, { name: 'Admin' }],
        categories: [{ name: 'Info' }, { name: 'Staff' }],
        channels: [
          { name: 'welcome', type: ChannelType.GuildText, parentName: 'Info' },
          { name: 'rules', type: ChannelType.GuildText, parentName: 'Info' },
        ],
        panels: [{ type: 'shop', channelName: 'shop' }],
      },
    });

    if (scan.roles.join() !== 'Admin') throw new Error(`roles ${scan.roles.join()}`);
    if (scan.categories.join() !== 'Staff') throw new Error(`categories ${scan.categories.join()}`);
    if (scan.channels.map((entry) => entry.name).join() !== 'rules') throw new Error('channels were not scanned');
    if (scan.panels.length !== 0) throw new Error(`existing panel flagged: ${scan.panels.length}`);
    if (scan.missing !== 3) throw new Error(`missing ${scan.missing}`);
  });

  ok(
    'wipe countdown stages announce once and in order',
    (() => {
      const now = 1_700_000_000_000;
      const base = { next_wipe_at: now + 45 * 60_000, countdowns: '60,30,10', announced_stages: '' };
      const first = dueStage(base, now);
      const second = dueStage({ ...base, announced_stages: '60' }, now + 16 * 60_000);
      const last = dueStage({ ...base, announced_stages: '60,30' }, now + 36 * 60_000);
      return first === 60 && second === 30 && last === 10 && parseCountdowns('10, 60, 30, 60').join(',') === '60,30,10';
    })(),
  );

  ok(
    'wipe plan applies the next map rotation entry and restart command',
    (() => {
      const plan = planWipe({
        auto_restart: 1,
        rotate_map: 1,
        rotation_index: 1,
        restart_command: 'restart 120',
        map_rotation: JSON.stringify([{ seed: 111, worldsize: 3000 }, { seed: 222 }]),
      });
      return plan.commands.join('|') === 'server.seed 222|restart 120' && plan.nextIndex === 0 && plan.map.seed === 222;
    })(),
  );

  await okAsync('wipe profiles are scoped per guild and server', async () => {
    const guildA = `${GUILD}7`;
    const guildB = `${GUILD}8`;
    const first = createWipeProfile({
      guildId: guildA,
      serverId: 'srv-a',
      name: 'A wipe',
      intervalHours: 24,
      nextWipeAt: nextWipeAt(Date.now(), 24),
    });
    createWipeProfile({
      guildId: guildB,
      serverId: 'srv-b',
      name: 'B wipe',
      intervalHours: 48,
      nextWipeAt: nextWipeAt(Date.now(), 48),
    });

    const listA = listWipeProfiles(guildA);
    if (listA.length !== 1 || listA[0].name !== 'A wipe') throw new Error('guild scoping failed');
    deleteWipeProfile(first.id);
    if (listWipeProfiles(guildA).length !== 0) throw new Error('delete failed');
  });

  await okAsync('an imported wipe date advances after a wipe', async () => {
    const now = Date.now();
    const d1 = now + 86_400_000;
    const d2 = now + 2 * 86_400_000;
    const profile = createWipeProfile({
      guildId: `${GUILD}w`,
      serverId: 'srv-w',
      name: 'Import wipe',
      intervalHours: 1,
      nextWipeAt: d1,
      autoRestart: false,
      schedule: [d1, d2],
    });
    const client = { channels: { fetch: async () => ({ send: async () => ({}) }) } };
    await executeWipe(profile, { client, rconManager: null });
    const after = getWipeProfile(profile.id);
    deleteWipeProfile(profile.id);
    if (after.next_wipe_at !== d2 || JSON.parse(after.schedule).length !== 1) {
      throw new Error(`next=${after.next_wipe_at} left=${after.schedule}`);
    }
  });

  await okAsync('run now asks for a second click and a test profile sends no commands', async () => {
    const profile = createWipeProfile({
      guildId: `${GUILD}r`,
      serverId: 'srv-r',
      name: 'Confirm wipe',
      intervalHours: 24,
      nextWipeAt: Date.now() + 3_600_000,
      channelId: 'wipe-channel',
      autoRestart: true,
      isTest: true,
    });
    const component = (await import('../src/components/wipe.js')).default;
    let asked = null;
    const ctx = {
      args: ['run', profile.id],
      isModal: false,
      guildId: profile.guild_id,
      userId: '1',
      guild: { id: profile.guild_id, channels: { cache: { has: () => true } } },
      panel: (panel, params) => {
        asked = params;
        return params;
      },
    };
    await component.execute(ctx);
    const sent = [];
    const client = { channels: { fetch: async () => ({ send: async (payload) => sent.push(payload) }) } };
    const result = await executeWipe(getWipeProfile(profile.id), { client, rconManager: null });
    deleteWipeProfile(profile.id);
    const title = sent[0]?.embeds?.[0]?.data?.title ?? sent[0]?.embeds?.[0]?.title ?? '';
    if (asked?.confirm !== profile.id) throw new Error('no confirm card');
    if (result.commands.length !== 0) throw new Error(`test profile sent ${result.commands.length} command(s)`);
    if (!String(title).includes('Test wipe')) throw new Error(`title=${title}`);
  });

  await okAsync('the countdown widget posts once and edits the same message', async () => {
    const base = Date.now();
    const profile = createWipeProfile({
      guildId: `${GUILD}wd`,
      serverId: 'srv-wd',
      name: 'Widget wipe',
      intervalHours: 24,
      nextWipeAt: base + 9 * 60_000,
      channelId: 'wipe-channel',
      countdowns: [10, 5],
      autoRestart: false,
      announceInGame: false,
      announceInDiscord: true,
      widget: true,
    });
    let sends = 0;
    let edits = 0;
    let pins = 0;
    const client = {
      channels: {
        fetch: async () => ({
          send: async () => {
            sends += 1;
            return { id: 'widget-msg', pin: async () => { pins += 1; } };
          },
          messages: { fetch: async () => ({ edit: async () => { edits += 1; } }) },
        }),
      },
    };
    let after = null;
    try {
      await tickWipes({ client, rconManager: { connections: new Map() }, now: base });
      await tickWipes({ client, rconManager: { connections: new Map() }, now: base + 5 * 60_000 });
      after = getWipeProfile(profile.id);
    } finally {
      deleteWipeProfile(profile.id);
    }
    if (sends !== 1 || edits !== 1 || pins !== 1) throw new Error(`sends=${sends} edits=${edits} pins=${pins}`);
    if (after.widget_message_id !== 'widget-msg') throw new Error(`widget id=${after.widget_message_id}`);
  });

  await okAsync('template roles keep distinct colors and important roles are colored', async () => {
    const { LIBRARY_PRESETS } = await import('../src/config/template-library.js');
    const { TEMPLATE_PRESETS } = await import('../src/config/server-templates.js');
    const important = /owner|admin|moderator|bot|donator|verified|staff|manager/i;
    const families = [
      ...LIBRARY_PRESETS.map((preset) => [preset.name, preset.payload?.roles ?? []]),
      ...TEMPLATE_PRESETS.map((preset) => [preset.name, preset.payload?.roles ?? []]),
    ];
    for (const [name, roles] of families) {
      const seen = new Map();
      for (const role of roles) {
        const color = Number(role.color) || 0;
        if (color < 0 || color > 0xffffff) throw new Error(`${name}: ${role.name} color ${color}`);
        if (!important.test(String(role.name ?? ''))) continue;
        if (!color) throw new Error(`${name}: ${role.name} has no color`);
        if (seen.has(color)) throw new Error(`${name}: ${seen.get(color)} and ${role.name} share a color`);
        seen.set(color, role.name);
      }
    }
  });

  await okAsync('every template carries the same core role list', async () => {
    const { LIBRARY_PRESETS } = await import('../src/config/template-library.js');
    const { TEMPLATE_PRESETS } = await import('../src/config/server-templates.js');
    const { CORE_ROLES } = await import('../src/config/role-catalog.js');
    for (const preset of [...LIBRARY_PRESETS, ...TEMPLATE_PRESETS]) {
      const roles = preset.payload?.roles ?? [];
      for (const role of CORE_ROLES) {
        const found = roles.find((entry) => String(entry.name ?? '').toLowerCase() === role.name.toLowerCase());
        if (!found) throw new Error(`${preset.name}: missing ${role.name}`);
        if (Number(found.color) !== role.color) throw new Error(`${preset.name}: ${role.name} has color ${found.color}`);
        if (String(found.permissions) !== String(role.permissions)) throw new Error(`${preset.name}: ${role.name} has wrong permissions`);
      }
    }
  });

  await okAsync('a test wipe profile posts no countdown', async () => {
    const now = Date.now();
    const profile = createWipeProfile({
      guildId: `${GUILD}t`,
      serverId: 'srv-t',
      name: 'Silent test wipe',
      intervalHours: 24,
      nextWipeAt: now + 5 * 60_000,
      channelId: 'wipe-channel',
      countdowns: [10],
      isTest: true,
    });
    const sent = [];
    try {
      await tickWipes({
        client: { channels: { fetch: async () => ({ send: async (payload) => sent.push(payload) }) } },
        rconManager: { connections: new Map() },
        now,
      });
    } finally {
      deleteWipeProfile(profile.id);
    }
    if (sent.length !== 0) throw new Error(`sent=${sent.length}`);
  });

  ok('wipe messages accept plain text and HTML', () => {
    const vars = { server: 'Main', minutes: 10, wipe: 'BP wipe', time: '2026-12-01 20:30 UTC' };
    const discord = renderWipeMessage('<b>{server}</b><br>Wipe in <i>{minutes}</i> min', vars, 'discord');
    const game = renderWipeMessage('<b>{server}</b><br>Wipe in <i>{minutes}</i> min', vars, 'game');
    const parsed = parseWipeMessages(JSON.stringify({ first: 'First {minutes}', second: '', third: 'Third', online: 'Online' }));
    return (
      discord === '**Main**\nWipe in *10* min' &&
      game === 'Main Wipe in 10 min' &&
      parsed.first === 'First {minutes}' &&
      parsed.second.includes('{minutes}') &&
      parsed.third === 'Third'
    );
  });

  await okAsync('wipe posts custom Discord and in-game warnings, then announces back online', async () => {
    const now = Date.now();
    const serverId = 'wipe-smoke-server';
    const profile = createWipeProfile({
      guildId: `${GUILD}9`,
      serverId,
      name: 'Smoke wipe',
      intervalHours: 1,
      nextWipeAt: now + 5 * 60_000,
      channelId: 'wipe-channel',
      countdowns: [10],
      restartCommand: 'restart 0',
      wipeMessages: {
        first: '<b>First</b> in {minutes}m',
        second: 'Second',
        third: 'Third',
        online: '<b>{server}</b> back online',
      },
      announceInGame: true,
    });

    const sent = [];
    const commands = [];
    const client = {
      channels: {
        fetch: async () => ({
          send: async (payload) => {
            sent.push(payload);
            return { id: 'wipe-message' };
          },
        }),
      },
    };
    const connection = { serverId, connected: true, send: async (command) => commands.push(command) };
    const rconManager = { connections: new Map([[serverId, connection]]) };

    await tickWipes({ client, rconManager, now });
    if (!sent.some((payload) => String(payload.content).includes('**First** in 10m'))) throw new Error('custom Discord warning missing');
    if (!commands.includes('global.say First in 10m')) throw new Error(`in-game warning missing: ${commands.join('|')}`);

    const result = await executeWipe(profile, { client, rconManager, now: now + 6 * 60_000 });
    if (!result.awaitingOnline) throw new Error('wipe did not mark the server as awaiting online');
    if (!commands.includes('restart 0')) throw new Error('restart command not sent');

    const early = await announceServerOnline({ connection, client, now: now + 6 * 60_000 });
    if (early !== 0) throw new Error('announced before the restart delay elapsed');

    const announced = await announceServerOnline({ connection, client, now: now + 7 * 60_000 });
    if (announced !== 1) throw new Error(`online announcement count ${announced}`);
    if (!sent.some((payload) => String(payload.content).includes('back online'))) throw new Error('online message missing');
    if (!commands.some((command) => command.startsWith('global.say ') && command.includes('back online'))) throw new Error('in-game online message missing');

    deleteWipeProfile(profile.id);
  });

  await okAsync('wipe restart command and delay are editable', async () => {
    const profile = createWipeProfile({
      guildId: `${GUILD}10`,
      serverId: 'restart-smoke',
      name: 'Restart smoke',
      intervalHours: 24,
      nextWipeAt: nextWipeAt(Date.now(), 24),
      restartCommand: 'restart 300',
    });
    const ctx = {
      guildId: profile.guild_id,
      guild: { channels: { cache: new Map() } },
      args: ['restart', profile.id],
      isModal: true,
      option: (key) => ({ command: 'restart', delay: '45' })[key],
      panel: (id, params) => ({ id, params }),
    };

    const result = await wipeComponent.execute(ctx);
    const updated = getWipeProfile(profile.id);
    if (result?.params?.selected !== profile.id) throw new Error('panel not returned');
    if (updated.restart_command !== 'restart' || updated.restart_delay !== 45) {
      throw new Error(`saved ${updated.restart_command}/${updated.restart_delay}`);
    }
    if (!planWipe(updated).commands.includes('restart 45')) throw new Error('delay not applied to restart command');
    deleteWipeProfile(profile.id);
  });

  ok(
    'retention summary separates new and returning players',
    (() => {
      const now = 1_700_000_000_000;
      const D = 86_400_000;
      const rows = [
        { gamertag: 'Alice', started_at: now - 2 * D, duration_seconds: 3600 },
        { gamertag: 'Alice', started_at: now - 9 * D, duration_seconds: 1800 },
        { gamertag: 'Bob', started_at: now - 1 * D, duration_seconds: 600 },
        { gamertag: 'Bob', started_at: now - 10 * D, duration_seconds: 600 },
        { gamertag: 'Cara', started_at: now - 3 * D, duration_seconds: 1200 },
      ];
      const summary = summarizeSessions(rows, now, 28);
      return (
        summary.currentWeekPlayers === 3 &&
        summary.returningPlayers === 2 &&
        summary.newPlayers === 1 &&
        summary.retentionPercent === 100 &&
        summary.averageDurationSeconds === 1560 &&
        summary.daily.length === 28
      );
    })(),
  );

  ok(
    'uptime reports online share and incidents',
    (() => {
      const now = 1_700_000_000_000;
      const H = 3_600_000;
      const uptime = computeUptime(
        [
          { status: 'online', created_at: now - 10 * H },
          { status: 'offline', created_at: now - 6 * H },
          { status: 'online', created_at: now - 2 * H },
        ],
        now,
        24 * H,
      );
      return uptime.uptimePercent === 25 && uptime.incidents === 1 && uptime.current === 'online';
    })(),
  );

  await okAsync('RCON presence opens and closes player sessions', async () => {
    const guildId = `${GUILD}9`;
    const started = Date.now() - 120_000;
    const opened = openSession({ guildId, serverId: 'srv-session', gamertag: 'AliceXbox', startedAt: started });
    const closed = closeSession({ guildId, gamertag: 'AliceXbox', endedAt: started + 90_000 });
    if (!opened || !closed) throw new Error('session was not recorded');
    if (closed.duration_seconds !== 90) throw new Error(`duration was ${closed.duration_seconds}`);
    if (listSessions(guildId, 0).length !== 1) throw new Error('session list is wrong');
  });

  await okAsync('server status events drive uptime reporting', async () => {
    const guildId = `${GUILD}10`;
    recordStatus({ guildId, serverId: 'srv-status', status: 'online', players: 4, createdAt: Date.now() - 3_600_000 });
    recordStatus({ guildId, serverId: 'srv-status', status: 'offline', createdAt: Date.now() });
    const events = listStatusEvents(guildId, 0);
    if (events.length !== 2) throw new Error('status events not stored');
    const uptime = computeUptime(events, Date.now());
    if (uptime.current !== 'offline' || uptime.incidents !== 1) throw new Error('status summary wrong');
  });

  await okAsync('tickets carry assignment, SLA and feedback', async () => {
    const guildId = `${GUILD}11`;
    const ticket = createTicket({ guildId, ownerId: ALICE, subject: 'Crash on wipe', priority: 'high', category: 'bug' });
    const assigned = updateTicket(ticket.id, { assigned_to: BOB, sla_due_at: Date.now() + 3_600_000 });
    if (assigned.assigned_to !== BOB || !assigned.sla_due_at) throw new Error('assignment not saved');
    const rated = rateTicket(ticket.id, 5);
    if (rated.rating !== 5) throw new Error('rating not saved');
  });

  await okAsync('cases support evidence, appeals and staff stats', async () => {
    const guildId = `${GUILD}12`;
    const record = createCase({
      guildId,
      targetId: BOB,
      moderatorId: ALICE,
      action: 'ban',
      reason: 'cheating',
      scope: 'network',
      serverId: 'srv-1',
      evidence: 'clip.mp4',
    });
    updateCase(record.id, { appeal_status: 'pending', appeal_ticket_id: 'ticket-1' });

    const [pending] = appealQueue(guildId);
    if (!pending || pending.id !== record.id) throw new Error('appeal queue missed the case');

    const [stats] = staffCaseStats(guildId, 0);
    if (!stats || Number(stats.total) !== 1 || Number(stats.bans) !== 1) throw new Error('staff stats wrong');
  });

  await okAsync('template builder rejects bad entries and removes cleanly', async () => {
    const guildId = `${GUILD}4`;
    resetTemplateDraft(guildId, ALICE);
    addDraftCategory(guildId, ALICE, { name: 'Cat' });
    addDraftRole(guildId, ALICE, { name: 'Role', permissions: '' });

    let rejected = false;
    try {
      addDraftChannel(guildId, ALICE, { name: 'orphan', type: 'text', category: 'Missing' });
    } catch {
      rejected = true;
    }
    if (!rejected) throw new Error('channel with a missing category was accepted');

    removeDraftEntry(guildId, ALICE, 'role', 0);
    removeDraftEntry(guildId, ALICE, 'category', 0);
    if (templateDraft(guildId, ALICE).roles.length !== 0) throw new Error('role was not removed');

    let badPermission = false;
    try {
      parsePermissions('not_a_permission');
    } catch {
      badPermission = true;
    }
    if (!badPermission) throw new Error('unknown permission was accepted');
  });

  await okAsync('quick setup applies configured price multipliers', async () => {
    patchGuildSetting(GUILD, 'shop.priceTiers', { mid: 3 }, { actorId: ALICE });
    const multipliers = priceMultipliers(getGuildSettings(GUILD));
    const scaled = quickSetupPreview({ tier: 'mid', tier3: false, explosives: false }, multipliers);
    const base = quickSetupPreview({ tier: 'mid', tier3: false, explosives: false });
    if (scaled.products[0].price !== base.products[0].price * 3) {
      throw new Error(`${base.products[0].price} -> ${scaled.products[0].price}`);
    }
    patchGuildSetting(GUILD, 'shop.priceTiers', {}, { actorId: ALICE });
  });

  await okAsync('config category select opens the chosen section', async () => {
    const ctx = makeCtx();
    ctx.isComponent = true;
    ctx.args = ['section', 'config'];
    ctx.values = ['games'];
    await registry.components.get('cfg').execute(ctx);
    const call = ctx.panelCalls.at(-1);
    if (call?.id !== 'config' || call.params?.section !== 'games') throw new Error(JSON.stringify(call));

    const setCtx = makeCtx();
    setCtx.isComponent = true;
    setCtx.args = ['section', 'set'];
    setCtx.values = ['pricing'];
    await registry.components.get('cfg').execute(setCtx);
    if (setCtx.panelCalls.at(-1)?.params?.section !== 'pricing') throw new Error('quick setting select failed');
  });

  await okAsync('game wager modal submits with a direct ephemeral reply', async () => {
    const quickGuild = `${GUILD}game`;
    ensureGuild({ id: quickGuild, name: 'Game modal guild' });
    credit({ guildId: quickGuild, userId: ALICE, amount: 1000, kind: 'mint' });

    const ctx = makeCtx();
    ctx.guildId = quickGuild;
    ctx.userId = ALICE;
    ctx.guildConfig = getGuildSettings(quickGuild);
    ctx.isComponent = false;
    ctx.isModal = true;
    ctx.args = ['open', 'wheel', 'none'];
    ctx.fields = { fields: new Map([['wager', {}]]), getTextInputValue: (name) => (name === 'wager' ? '10' : null) };
    const replies = [];
    let edited = false;
    ctx.reply = async (payload, options) => { replies.push({ payload, options }); };
    ctx.edit = async () => { edited = true; };
    ctx.update = async () => { edited = true; };

    await registry.components.get('play').execute(ctx);
    if (edited || replies.length !== 1 || replies[0].options?.ephemeral !== true) {
      throw new Error(JSON.stringify({ edited, replies: replies.length, options: replies[0]?.options }));
    }
  });

  await okAsync('quick setup panels keep button rows short and labels clear', async () => {
    const checks = [
      ['play', {}],
      ['play', { mode: 'multiplayer' }],
      ['play', { mode: 'solo', serverId: 'none' }],
      ['game-setup', {}],
      ['shop-admin', {}],
      ['shop-quick-setup', {}],
      ['quick-config', {}],
      ['quick-config', { fullPreview: true }],
      ['config', {}],
    ];
    for (const [panelId, params] of checks) {
      const ctx = makeCtx();
      ctx.grants = new Set(['player', 'admin', 'restricted']);
      const payload = await registry.panels.get(panelId).render({ ctx, params });
      for (const [rowIndex, actionRow] of (payload.components ?? []).entries()) {
        const json = actionRow.toJSON?.() ?? actionRow;
        const buttons = (json.components ?? []).filter((component) => component.type === 2);
        if (buttons.length > 3) throw new Error(`${panelId} row ${rowIndex} has ${buttons.length} buttons`);
        if (buttons.length > 1) {
          for (const entry of buttons) {
            if (String(entry.label ?? '').length > 10) {
              throw new Error(`${panelId} row ${rowIndex} label is too long: ${entry.label}`);
            }
          }
        }
      }
    }
  });

  await okAsync('full quick setup writes shop, games, coins, loot tables and optional kits', async () => {
    const quickGuild = `${GUILD}quick`;
    ensureGuild({ id: quickGuild, name: 'Quick setup guild' });
    patchGuildSetting(
      quickGuild,
      'misc.kits',
      [
        { name: 'Starter', price: 0, items: [{ shortname: 'rifle.ak', amount: 1, name: 'Assault Rifle' }], roleId: null },
        { name: 'VIP', price: 500, items: [], roleId: null },
      ],
      { actorId: ALICE },
    );

    const ctx = makeCtx();
    ctx.guildId = quickGuild;
    ctx.userId = ALICE;
    ctx.guildConfig = getGuildSettings(quickGuild);
    ctx.isComponent = true;
    const quickset = registry.components.get('quickset');

    ctx.args = ['tier'];
    ctx.values = ['expensive'];
    await quickset.execute(ctx);
    ctx.args = ['wager'];
    ctx.values = ['highroller'];
    await quickset.execute(ctx);
    ctx.args = ['kits'];
    ctx.values = [];
    await quickset.execute(ctx);

    const preview = await registry.panels.get('quick-config').render({ ctx, params: { fullPreview: true } });
    if (payloadLimitIssues(preview).length > 0) throw new Error('full preview exceeded Discord limits');
    const previewText = JSON.stringify(preview.embeds);
    if (!previewText.includes('High roller') || !previewText.includes('Starter')) throw new Error('preview misses kits or wager preset');

    ctx.args = ['apply-full'];
    ctx.values = [];
    ctx.panelCalls = [];
    await quickset.execute(ctx);
    const settings = getGuildSettings(quickGuild);
    const products = settings.shop.products ?? [];
    const starter = products.find((product) => product.kit === 'Starter');
    const vip = products.find((product) => product.kit === 'VIP');
    if (products.length < 1000 || starter?.price <= 0 || vip?.price !== 500) {
      throw new Error(JSON.stringify({ count: products.length, starter, vip }));
    }
    if (
      !settings.shop.enabled ||
      !settings.games.enabled ||
      settings.games.minWager !== 250 ||
      settings.games.maxWager !== 500000 ||
      settings.games.jackpot?.seed !== 25000 ||
      settings.games.prizePools?.dice?.prizes?.join(',') !== '1250,2500,6250' ||
      settings.economy.dailyStreakBase !== 250 ||
      settings.economy.killRewardPlayer !== 100 ||
      settings.economy.playtimeReward !== 100 ||
      settings.economy.transferFeePercent !== 5
    ) {
      throw new Error('full quick setup values are wrong');
    }
    const notice = ctx.panelCalls.at(-1)?.params?.notice ?? '';
    if (!notice.includes('2') || !notice.includes('High roller') && !notice.includes('1250')) {
      throw new Error(`notice: ${notice}`);
    }

    const noKitGuild = `${GUILD}quicknokit`;
    ensureGuild({ id: noKitGuild, name: 'Quick setup no kit guild' });
    patchGuildSetting(noKitGuild, 'misc.kits', [{ name: 'Only Kit', price: 10, items: [], roleId: null }], { actorId: ALICE });
    const noKitCtx = makeCtx();
    noKitCtx.guildId = noKitGuild;
    noKitCtx.userId = ALICE;
    noKitCtx.isComponent = true;
    noKitCtx.args = ['apply-full'];
    noKitCtx.values = [];
    await quickset.execute(noKitCtx);
    if ((getGuildSettings(noKitGuild).shop.products ?? []).some((product) => product.kit)) {
      throw new Error('kits were added while the kits toggle was off');
    }
  });

  await okAsync('full quick setup reprices existing shop and keeps kits in auction mode', async () => {
    const quickGuild = `${GUILD}quickrep`;
    ensureGuild({ id: quickGuild, name: 'Quick setup repricing guild' });
    patchGuildSetting(quickGuild, 'shop.auctionMode', true, { actorId: ALICE });
    patchGuildSetting(
      quickGuild,
      'misc.kits',
      [{ name: 'Starter', price: 0, items: [{ shortname: 'rifle.ak', amount: 1, name: 'Assault Rifle' }], roleId: null }],
      { actorId: ALICE },
    );
    const ctx = makeCtx();
    ctx.guildId = quickGuild;
    ctx.userId = ALICE;
    ctx.isComponent = true;
    const quickset = registry.components.get('quickset');

    ctx.args = ['kits'];
    ctx.values = [];
    await quickset.execute(ctx);
    ctx.args = ['tier'];
    ctx.values = ['cheap'];
    await quickset.execute(ctx);
    ctx.args = ['apply-full'];
    ctx.values = [];
    await quickset.execute(ctx);

    const first = getGuildSettings(quickGuild);
    const item1 = (first.shop.products ?? []).find((product) => product.shortname && product.mode === 'auction');
    const kit1 = (first.shop.products ?? []).find((product) => product.kit === 'Starter');
    if (!item1 || !kit1 || kit1.mode !== 'auction' || !(kit1.minBid >= 1)) {
      throw new Error(JSON.stringify({ item1, kit1 }));
    }
    const count = first.shop.products.length;

    ctx.args = ['tier'];
    ctx.values = ['expensive'];
    await quickset.execute(ctx);
    ctx.args = ['apply-full'];
    ctx.values = [];
    await quickset.execute(ctx);

    const second = getGuildSettings(quickGuild);
    const item2 = second.shop.products.find((product) => product.shortname === item1.shortname);
    const kit2 = second.shop.products.find((product) => product.kit === 'Starter');
    if (second.shop.products.length !== count) throw new Error('quick setup added duplicate products');
    if (!(item2.price > item1.price) || !(kit2.price > kit1.price)) {
      throw new Error(JSON.stringify({ itemPrice: [item1.price, item2.price], kitPrice: [kit1.price, kit2.price] }));
    }
    if (kit2.mode !== 'auction' || !(kit2.minBid > kit1.minBid)) {
      throw new Error(JSON.stringify({ kitBefore: kit1, kitAfter: kit2 }));
    }
  });

  ok('bare /play routes as a standalone command', isStandaloneCommand(registry.commands.get('play')));
  ok('bare /give routes as a standalone command', isStandaloneCommand(registry.commands.get('give')));
  ok('parent /config still routes through subcommands', !isStandaloneCommand(registry.commands.get('config')));
  ok('panel-only /mod routes to its panel', !isStandaloneCommand(registry.commands.get('mod')));
  const checkerIssues = payloadLimitIssues({
    embeds: [],
    components: [
      { components: [{ type: 2, style: 2, custom_id: 'ab:same', label: 'One' }, { type: 2, style: 2, custom_id: 'ab:same', label: 'Two' }] },
      { components: [] },
      { components: [{ type: 3, custom_id: 'ab:min', min_values: 3, max_values: 2, options: [{ label: 'One', value: 'one' }, { label: 'Two', value: 'two' }] }] },
      { components: [{ type: 3, custom_id: 'ab:max', max_values: 10, options: [{ label: 'One', value: 'one' }] }] },
    ],
  });
  ok(
    'payload checker catches duplicate ids, empty rows and select limits',
    ['duplicate custom id', 'action row is empty', 'min_values 3 is larger than max_values 2', 'max_values 10 is larger than 1 options'].every(
      (text) => checkerIssues.some((entry) => entry.includes(text)),
    ),
  );

  await okAsync('play panel renders 1v1 mode', async () => {
    const payload = await registry.panels.get('play').render({ ctx: makeCtx(), params: { mode: 'multiplayer' } });
    if (!payload?.embeds?.length) throw new Error('no embed returned');
  });

  await okAsync('play panel uses the game-first layout', async () => {
    const payload = await registry.panels.get('play').render({ ctx: makeCtx(), params: {} });
    const data = payload.embeds[0].toJSON();
    if (!String(data.title).includes('Games & Casino')) throw new Error(`title ${data.title}`);
    if ((data.fields ?? []).some((field) => field.name === 'Solo')) throw new Error('old mode layout');
    if (!payload.components.some((actionRow) => actionRow.components.some((component) => component.data?.type === 3))) {
      throw new Error('game selector missing');
    }
  });

  await okAsync('invalid Discord button emoji is rejected locally', () => {
    let rejected = false;
    try {
      button({ id: 'ab:test:emoji', label: 'Bad', emoji: '↺' });
    } catch {
      rejected = true;
    }
    if (!rejected) throw new Error('invalid emoji was accepted');
  });

  // A panel can add rows or a select menu only in a second state. Render those
  // states too, so a select mixed with a button cannot slip past the check.
  const PANEL_PARAM_VARIANTS = {
    automations: [{ rule: 'killstreak' }],
    'login-streak': [{ days: '7', tab: 'extras' }, { days: '7', tab: 'failed' }],
    'quick-config': [{ preview: 'balanced' }, { fullPreview: true }],
    plan: [{ transferPicker: true }],
    'streak-admin': [{ day: '3', tab: 'access' }],
    'setup-wizard': [
      { step: '2' },
      { step: '3' },
      { step: '3', tier: 'mod' },
      { step: '4' },
      { step: '5' },
      { step: '6' },
      { step: '7' },
      { step: '8' },
      { step: '9' },
    ],
  };

  for (const [id, panel] of registry.panels) {
    const variants = [{}, ...(PANEL_PARAM_VARIANTS[id] ?? [])];
    for (const [index, params] of variants.entries()) {
      const label = index === 0 ? `panel ${id} renders` : `panel ${id} renders with ${JSON.stringify(params)}`;
      await okAsync(label, async () => {
        const ctx = makeCtx();
        // The developer panel has its own guild guard, so render it in its guild.
        if (id === 'dev') ctx.guildId = env.discord.devGuildId;
        const payload = await panel.render({ ctx, params });
        if (!payload || !Array.isArray(payload.embeds) || payload.embeds.length === 0) {
          throw new Error('no embed returned');
        }
        const issues = payloadLimitIssues(payload, `panel ${id} ${JSON.stringify(params)}`);
        if (issues.length > 0) throw new Error(issues.join('; '));
        const leaks = rawIdLeaks(payload);
        if (leaks.length > 0) throw new Error(`raw Discord id(s) in panel ${id}: ${leaks.join(', ')}`);
      });
    }
  }

  for (const sectionId of Object.keys(CONFIG_SECTIONS)) {
    await okAsync(`config section ${sectionId} renders`, async () => {
      const payload = await registry.panels.get('config').render({ ctx: makeCtx(), params: { section: sectionId } });
      if (!payload?.embeds?.length) throw new Error('no embed returned');
    });
  }

  for (const sectionId of Object.keys(QUICK_SECTIONS)) {
    await okAsync(`quick setting ${sectionId} renders`, async () => {
      const payload = await registry.panels.get('set').render({ ctx: makeCtx(), params: { section: sectionId } });
      if (!payload?.embeds?.length) throw new Error('no embed returned');
    });
  }

  // --- premium battle pass (real money) ----------------------------------
  patchGuildSetting(GUILD, 'battlePass.premium.checkoutUrl', '', { actorId: ALICE });
  patchGuildSetting(GUILD, 'battlePass.premium.enableCoinPurchase', false, { actorId: ALICE });

  const bpHandler = registry.components.get('bp');
  const unconfiguredPayload = await registry.panels.get('battle-pass').render({ ctx: makeCtx(), params: {} });
  const unconfiguredButtons = unconfiguredPayload.components.flatMap((actionRow) => actionRow.components);
  const unconfiguredData = unconfiguredPayload.embeds[0]?.data;
  const unconfiguredPremiumField = unconfiguredData?.fields?.find((field) => field.name === 'Premium');
  ok(
    'battle pass hides the premium buy button until checkout is configured',
    !JSON.stringify(unconfiguredData).includes('$4.99') &&
      unconfiguredPremiumField?.value === 'Unavailable' &&
      String(unconfiguredData?.description ?? '').includes('Premium track is not available on this server yet.') &&
      !unconfiguredButtons.some(
        (component) =>
          /premium/i.test(String(component.data?.label ?? '')) ||
          /premium/i.test(String(component.data?.url ?? '')) ||
          /premium/i.test(String(component.data?.custom_id ?? '')),
      ),
    JSON.stringify({ embed: unconfiguredPayload.embeds[0]?.data, buttons: unconfiguredButtons.map((component) => component.data) }),
  );
  const premiumBlockedCtx = makeCtx();
  premiumBlockedCtx.userId = BOB;
  premiumBlockedCtx.isComponent = true;
  premiumBlockedCtx.args = ['premium'];
  const premiumBlockedReplies = [];
  premiumBlockedCtx.reply = async (payload) => premiumBlockedReplies.push(payload);
  await bpHandler.execute(premiumBlockedCtx);
  const premiumBlocked = String(premiumBlockedReplies[0]?.embeds?.[0]?.data?.description ?? '');
  ok(
    'premium needs a real-money store link and cannot be unlocked with coins',
    premiumBlocked.includes('not available') && !(getProgress(GUILD, BOB)?.premium ?? 0),
    JSON.stringify(premiumBlockedReplies),
  );

  patchGuildSetting(GUILD, 'battlePass.premium.checkoutUrl', 'https://example.com/store/premium', { actorId: ALICE });
  const premiumReplies = [];
  const premiumCtx = makeCtx();
  premiumCtx.userId = BOB;
  premiumCtx.interaction.user = { id: BOB, username: 'bob' };
  premiumCtx.isComponent = true;
  premiumCtx.args = ['premium'];
  premiumCtx.reply = async (payload) => premiumReplies.push(payload);
  await bpHandler.execute(premiumCtx);
  ok(
    'premium button links the owner checkout and grants nothing up front',
    premiumReplies[0]?.embeds?.[0]?.data?.description?.includes('https://example.com/store/premium') &&
      !(getProgress(GUILD, BOB)?.premium ?? 0),
    JSON.stringify(premiumReplies),
  );

  const battlePassPayload = await registry.panels.get('battle-pass').render({ ctx: makeCtx(), params: {} });
  const battlePassButtons = battlePassPayload.components.flatMap((actionRow) => actionRow.components);
  ok(
    'battle pass panel exposes the premium checkout link',
    battlePassButtons.some(
      (component) => component.data?.style === 5 && String(component.data?.url ?? '').includes('store/premium'),
    ),
    JSON.stringify(battlePassButtons.map((component) => component.data)),
  );

  const premiumProduct = { id: 'premium-smoke', name: 'Premium Battle Pass', premium: true };
  const premiumDelivery = await deliverPurchase({
    client: { guilds: { fetch: async () => null } },
    rconManager: null,
    guildId: GUILD,
    userId: CAROL,
    product: premiumProduct,
    transactionId: 'store-premium-smoke',
  });
  ok(
    'paid premium product delivery activates the premium track',
    premiumDelivery.includes('premium battle pass') &&
      getProgress(GUILD, CAROL)?.premium === 1,
    JSON.stringify({ premiumProduct, premiumDelivery }),
  );

  // --- card backs + rules embed ------------------------------------------
  ok(
    'card style offers the real card back artwork',
    ['classic', 'astro', 'nebula', 'custom'].every((key) => key in CARD_BACKS) &&
      cardBackPath('classic').endsWith('cardBackRed.png') &&
      cardBackPath('astro').endsWith('cardBackBlue.png') &&
      cardBackPath('nebula').endsWith('cardBackGreen.png'),
  );

  const cardCtx = makeCtx();
  cardCtx.isComponent = true;
  cardCtx.args = ['set', 'astro'];
  await registry.components.get('card').execute(cardCtx);
  ok('card back choice is saved per player', getPref(GUILD, ALICE, 'cardBack', null) === 'astro');

  const rulesMessages = [];
  const rulesCtx = makeCtx();
  rulesCtx.option = (name) => (name === 'channel' ? 'rules-channel' : null);
  rulesCtx.client = {
    ...rulesCtx.client,
    channels: {
      fetch: async (id) => ({ id, isTextBased: () => true, send: async (payload) => rulesMessages.push(payload) }),
    },
  };
  await registry.commands.get('rules').execute(rulesCtx);
  const rulesData = rulesMessages[0]?.embeds?.[0]?.data;
  ok(
    'rules command posts a branded rules embed',
    rulesData?.title === 'Rules' &&
      String(rulesData?.description).includes('**Be respectful.**') &&
      String(rulesData?.description).includes('#support') &&
      String(rulesData?.footer?.text).includes('KOBA GAMES') &&
      rulesData?.timestamp == null,
    JSON.stringify(rulesData),
  );

  patchGuildSetting(GUILD, 'messages.rules.supportChannelId', '900000000000000099', { actorId: ALICE });
  rulesMessages.length = 0;
  await registry.commands.get('rules').execute(rulesCtx);
  ok(
    'rules embed links the configured support channel',
    String(rulesMessages[0]?.embeds?.[0]?.data?.description).includes('<#900000000000000099>') &&
      !String(rulesMessages[0]?.embeds?.[0]?.data?.description).includes('#support'),
    JSON.stringify(rulesMessages[0]?.embeds?.[0]?.data),
  );
  patchGuildSetting(GUILD, 'messages.rules.supportChannelId', null, { actorId: ALICE });

  setEmbedChannelLookup(
    () =>
      new Map([
        ['astro-rules', '900000000000000001'],
        ['💰・shop', '900000000000000002'],
      ]),
  );
  const formatted = buildEmbed({
    description: 'Run /link then read #astro-rules. Existing `/play` stays as it is.',
    fields: [{ name: 'Next /shop', value: 'Open #💰・shop or /battle-pass.' }],
  });
  ok(
    'embeds code slash commands and link known channels',
    formatted.data.description === 'Run `/link` then read <#900000000000000001>. Existing `/play` stays as it is.' &&
      formatted.data.fields[0].name === 'Next `/shop`' &&
      formatted.data.fields[0].value === 'Open <#900000000000000002> or `/battle-pass`.',
    JSON.stringify({ description: formatted.data.description, fields: formatted.data.fields }),
  );
  setEmbedChannelLookup(({ guildId } = {}) =>
    guildId === 'guild-b' ? new Map([['bot-updates', '900000000000000010']]) : new Map(),
  );
  const unknownInGuild = runWithIcons('guild-a', () => buildEmbed({ description: 'Post in #bot-updates.' }));
  const knownInGuild = runWithIcons('guild-b', () => buildEmbed({ description: 'Post in #bot-updates.' }));
  ok(
    'channel links stay in the active guild and unresolved names stay plain',
    unknownInGuild.data.description === 'Post in #bot-updates.' &&
      knownInGuild.data.description === 'Post in <#900000000000000010>.',
    JSON.stringify({ unknown: unknownInGuild.data.description, known: knownInGuild.data.description }),
  );
  setEmbedChannelLookup(null);

  // --- shop item purchases -----------------------------------------------
  await okAsync('shop item purchase delivers to the linked gamertag', async () => {
    upsertLink({ guildId: GUILD, userId: ALICE, platform: 'xbox', gamertag: 'AliceXbox' });
    const sent = [];
    runtime.rconManager = {
      connectionFor: () => ({ connected: true, send: async (command) => sent.push(command) }),
    };

    patchGuildSetting(
      GUILD,
      'shop.products',
      [{ id: 'rifle.ak', name: 'Assault Rifle', shortname: 'rifle.ak', quantity: 2, price: 250 }],
      { actorId: ALICE },
    );

    const before = balances(GUILD, ALICE).wallet;
    const ctx = makeCtx();
    ctx.isComponent = true;
    ctx.args = ['buy', 'rifle.ak'];

    await registry.components.get('shop').execute(ctx);

    const after = balances(GUILD, ALICE).wallet;
    if (after !== before - 250) throw new Error(`wallet ${before} -> ${after}`);
    if (sent[0] !== 'inventory.giveto "AliceXbox" "rifle.ak" 2') throw new Error(`command ${sent[0]}`);
  });

  await okAsync('shop item purchase refunds a failed delivery', async () => {
    runtime.rconManager = {
      connectionFor: () => ({
        connected: true,
        send: async () => {
          throw new Error('socket closed');
        },
      }),
    };

    const before = balances(GUILD, ALICE).wallet;
    const ctx = makeCtx();
    ctx.isComponent = true;
    ctx.args = ['buy', 'rifle.ak'];

    let message = null;
    try {
      await registry.components.get('shop').execute(ctx);
    } catch (error) {
      message = error.message;
    }

    if (balances(GUILD, ALICE).wallet !== before) throw new Error('wallet was not refunded');
    if (!message?.includes('refunded')) throw new Error(`message: ${message}`);
  });

  await okAsync('shop item purchase requires a linked gamertag', async () => {
    runtime.rconManager = {
      connectionFor: () => ({ connected: true, send: async () => null }),
    };

    const before = balances(GUILD, BOB).wallet;
    const ctx = makeCtx();
    ctx.userId = BOB;
    ctx.interaction.user = { id: BOB, username: 'bob' };
    ctx.isComponent = true;
    ctx.args = ['buy', 'rifle.ak'];

    let message = null;
    try {
      await registry.components.get('shop').execute(ctx);
    } catch (error) {
      message = error.message;
    }

    if (!message?.includes('/link')) throw new Error(`message: ${message}`);
    if (balances(GUILD, BOB).wallet !== before) throw new Error('charged an unlinked buyer');
  });

  await okAsync('shop kit purchase delivers in game and refunds a refused kit', async () => {
    const kitGuild = `${GUILD}shopkit`;
    ensureGuild({ id: kitGuild, name: 'Shop kit guild' });
    upsertLink({ guildId: kitGuild, userId: BOB, platform: 'xbox', gamertag: 'ShopKitBob' });
    credit({ guildId: kitGuild, userId: BOB, amount: 1000, kind: 'mint', respectCap: false });
    patchGuildSetting(
      kitGuild,
      'misc.kits',
      [{ name: 'ShopKit', price: 0, rconCommand: 'kit givetoplayer "{kit}" "{user}"' }],
      { actorId: ALICE },
    );
    patchGuildSetting(
      kitGuild,
      'shop.products',
      [{ id: 'shop-kit', name: 'Shop Kit', kit: 'ShopKit', price: 200, stock: null }],
      { actorId: ALICE },
    );
    const commands = [];
    let reply = 'Command executed';
    const previous = runtime.rconManager;
    runtime.rconManager = {
      connectionFor: () => ({
        connected: true,
        request: async (command) => {
          commands.push(command);
          return reply;
        },
      }),
    };
    try {
      const ctx = makeCtx();
      ctx.guildId = kitGuild;
      ctx.userId = BOB;
      ctx.guild = { ...ctx.guild, id: kitGuild };
      ctx.guildConfig = getGuildSettings(kitGuild);
      ctx.isComponent = true;
      ctx.args = ['buy', 'shop-kit'];
      await registry.components.get('shop').execute(ctx);
      if (!commands.includes('kit givetoplayer "ShopKit" "ShopKitBob"')) throw new Error(`commands: ${commands.join('|')}`);
      if (balances(kitGuild, BOB).wallet !== 800) throw new Error('kit purchase did not charge once');

      reply = '[KITMANAGER] The Kit with the name [ShopKit] does not exist!';
      let message = null;
      try {
        await registry.components.get('shop').execute(ctx);
      } catch (error) {
        message = error.message;
      }
      if (!message?.includes('refunded')) throw new Error(`message: ${message}`);
      if (balances(kitGuild, BOB).wallet !== 800) throw new Error('refused kit purchase was not refunded');
    } finally {
      runtime.rconManager = previous;
    }
  });

  await okAsync('auction kit win delivers the kit in game through the kit service', async () => {
    const auctionGuild = `${GUILD}auctionkit`;
    ensureGuild({ id: auctionGuild, name: 'Auction kit guild' });
    upsertLink({ guildId: auctionGuild, userId: BOB, platform: 'xbox', gamertag: 'AuctionBob' });
    credit({ guildId: auctionGuild, userId: BOB, amount: 1000, kind: 'mint', respectCap: false });
    debit({ guildId: auctionGuild, userId: BOB, amount: 750, kind: 'shop_bid' });
    patchGuildSetting(
      auctionGuild,
      'misc.kits',
      [{ name: 'AuctionKit', price: 999, rconCommand: 'kit givetoplayer "{kit}" "{user}"' }],
      { actorId: ALICE },
    );
    patchGuildSetting(
      auctionGuild,
      'shop.products',
      [{ id: 'kit-auction', name: 'Auction Kit', kit: 'AuctionKit', price: 500, mode: 'auction', minBid: 500, stock: null }],
      { actorId: ALICE },
    );
    const commands = [];
    const previous = runtime.rconManager;
    runtime.rconManager = {
      connectionFor: () => ({
        connected: true,
        request: async (command) => {
          commands.push(command);
          return 'Command executed';
        },
      }),
    };
    const now = Date.now();
    getDb()
      .prepare(
        `INSERT INTO shop_auctions (id, guild_id, product_id, min_bid, high_bid, high_bidder, closes_at, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
      )
      .run('auction-kit-win', auctionGuild, 'kit-auction', 500, 750, BOB, now - 1000, now - 5000);
    try {
      const settled = await settleShopAuctions({ client: null, now });
      const auction = getDb().prepare('SELECT status FROM shop_auctions WHERE id = ?').get('auction-kit-win');
      const item = getDb()
        .prepare('SELECT quantity FROM inventory WHERE guild_id = ? AND user_id = ? AND item_key = ?')
        .get(auctionGuild, BOB, 'kit:AuctionKit');
      const wallet = balances(auctionGuild, BOB).wallet;
      if (settled.won !== 1 || auction?.status !== 'won') throw new Error(JSON.stringify({ settled, auction }));
      if (!commands.includes('kit givetoplayer "AuctionKit" "AuctionBob"')) throw new Error(`commands: ${commands.join('|')}`);
      if (item?.quantity !== 1) throw new Error(`inventory: ${JSON.stringify(item)}`);
      if (wallet !== 250) throw new Error(`wallet after win: ${wallet}`);
    } finally {
      runtime.rconManager = previous;
    }
  });

  await okAsync('auction kit refused by the server refunds the bid and removes the copy', async () => {
    const auctionGuild = `${GUILD}auctionkitrefuse`;
    ensureGuild({ id: auctionGuild, name: 'Auction kit refusal guild' });
    upsertLink({ guildId: auctionGuild, userId: BOB, platform: 'xbox', gamertag: 'AuctionBob' });
    credit({ guildId: auctionGuild, userId: BOB, amount: 1000, kind: 'mint', respectCap: false });
    debit({ guildId: auctionGuild, userId: BOB, amount: 750, kind: 'shop_bid' });
    patchGuildSetting(
      auctionGuild,
      'misc.kits',
      [{ name: 'AuctionKit', price: 999, rconCommand: 'kit givetoplayer "{kit}" "{user}"' }],
      { actorId: ALICE },
    );
    patchGuildSetting(
      auctionGuild,
      'shop.products',
      [{ id: 'kit-auction', name: 'Auction Kit', kit: 'AuctionKit', price: 500, mode: 'auction', minBid: 500, stock: null }],
      { actorId: ALICE },
    );
    const previous = runtime.rconManager;
    runtime.rconManager = {
      connectionFor: () => ({
        connected: true,
        request: async () => '[KITMANAGER] The Kit with the name [AuctionKit] does not exist!',
      }),
    };
    const now = Date.now();
    getDb()
      .prepare(
        `INSERT INTO shop_auctions (id, guild_id, product_id, min_bid, high_bid, high_bidder, closes_at, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
      )
      .run('auction-kit-refused', auctionGuild, 'kit-auction', 500, 750, BOB, now - 1000, now - 5000);
    try {
      const settled = await settleShopAuctions({ client: null, now });
      const auction = getDb().prepare('SELECT status FROM shop_auctions WHERE id = ?').get('auction-kit-refused');
      const item = getDb()
        .prepare('SELECT quantity FROM inventory WHERE guild_id = ? AND user_id = ? AND item_key = ?')
        .get(auctionGuild, BOB, 'kit:AuctionKit');
      const wallet = balances(auctionGuild, BOB).wallet;
      if (settled.failed !== 1 || auction?.status !== 'failed') throw new Error(JSON.stringify({ settled, auction }));
      if ((item?.quantity ?? 0) !== 0) throw new Error(`inventory: ${JSON.stringify(item)}`);
      if (wallet !== 1000) throw new Error(`wallet after refund: ${wallet}`);
    } finally {
      runtime.rconManager = previous;
    }
  });

  await okAsync('stale auction recovery treats a logged kit give as delivered', async () => {
    const auctionGuild = `${GUILD}auctionkitrecover`;
    ensureGuild({ id: auctionGuild, name: 'Auction kit recovery guild' });
    patchGuildSetting(
      auctionGuild,
      'misc.kits',
      [{ name: 'AuctionKit', price: 0, rconCommand: 'kit givetoplayer "{kit}" "{user}"' }],
      { actorId: ALICE },
    );
    patchGuildSetting(
      auctionGuild,
      'shop.products',
      [{ id: 'kit-auction', name: 'Auction Kit', kit: 'AuctionKit', price: 500, mode: 'auction', minBid: 500, stock: null }],
      { actorId: ALICE },
    );
    const now = Date.now();
    const settledAt = now - 11 * 60_000;
    getDb()
      .prepare(
        `INSERT INTO shop_auctions (id, guild_id, product_id, min_bid, high_bid, high_bidder, closes_at, status, created_at, settling_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'settling', ?, ?)`,
      )
      .run('auction-kit-recover', auctionGuild, 'kit-auction', 500, 750, BOB, now - 12 * 60_000, now - 13 * 60_000, settledAt);
    getDb()
      .prepare(
        `INSERT INTO delivery_log (guild_id, user_id, kind, target, command, status, created_at, updated_at)
         VALUES (?, ?, 'kit', ?, ?, 'confirmed', ?, ?)`,
      )
      .run(auctionGuild, BOB, 'AuctionBob', 'kit givetoplayer "AuctionKit" "AuctionBob"', settledAt + 1000, settledAt + 1000);
    const recovered = await recoverStaleSettlingAuctions({ client: null, now });
    const auction = getDb().prepare('SELECT status FROM shop_auctions WHERE id = ?').get('auction-kit-recover');
    if (recovered !== 1 || auction?.status !== 'won') throw new Error(JSON.stringify({ recovered, auction }));
  });

  await okAsync('shop admin adds a catalog item by display name', async () => {
    patchGuildSetting(GUILD, 'shop.products', [], { actorId: ALICE });

    const ctx = makeCtx();
    ctx.isModal = true;
    ctx.args = ['add'];
    ctx.fields = {
      fields: new Map([['query', {}], ['price', {}], ['quantity', {}], ['category', {}], ['stock', {}]]),
      getTextInputValue: (field) =>
        ({ query: 'medical syringe', price: '500', quantity: '1', category: 'Medical', stock: '10' })[field] ?? null,
    };

    await registry.components.get('shopadm').execute(ctx);

    const products = getGuildSettings(GUILD).shop.products;
    if (products.length !== 1) throw new Error(`products: ${products.length}`);
    if (products[0].shortname !== 'syringe.medical' || !products[0].image) throw new Error(JSON.stringify(products[0]));
    if (products[0].price !== 500 || products[0].quantity !== 1) throw new Error(JSON.stringify(products[0]));
    if (products[0].category !== 'Medical' || products[0].stock !== 10) throw new Error(JSON.stringify(products[0]));
  });

  await okAsync('shop manager edits price, category and stock', async () => {
    const ctx = makeCtx();
    ctx.isModal = true;
    ctx.args = ['edit', 'syringe.medical'];
    ctx.fields = {
      fields: new Map([['price', {}], ['quantity', {}], ['category', {}], ['stock', {}]]),
      getTextInputValue: (field) => ({ price: '750', quantity: '3', category: 'Consumables', stock: '4' })[field] ?? null,
    };

    await registry.components.get('shopmgr').execute(ctx);

    const product = getGuildSettings(GUILD).shop.products[0];
    if (product.price !== 750 || product.quantity !== 3) throw new Error(JSON.stringify(product));
    if (product.category !== 'Consumables' || product.stock !== 4) throw new Error(JSON.stringify(product));
  });

  await okAsync('shop manager sets a required role with a native picker', async () => {
    const ctx = makeCtx();
    ctx.isComponent = true;
    ctx.args = ['role', 'syringe.medical'];
    ctx.values = [ROLE];

    await registry.components.get('shopmgr').execute(ctx);

    const product = getGuildSettings(GUILD).shop.products[0];
    if (product.requiredRoleId !== ROLE) throw new Error(JSON.stringify(product));
  });

  await okAsync('shop stock decrements and then sells out', async () => {
    runtime.rconManager = {
      connectionFor: () => ({ connected: true, send: async () => null }),
    };

    patchGuildSetting(
      GUILD,
      'shop.products',
      [
        {
          id: 'syringe.medical',
          name: 'Medical Syringe',
          shortname: 'syringe.medical',
          quantity: 1,
          price: 0,
          stock: 1,
          category: 'Medical',
        },
      ],
      { actorId: ALICE },
    );

    const ctx = makeCtx();
    ctx.isComponent = true;
    ctx.args = ['buy', 'syringe.medical'];

    await registry.components.get('shop').execute(ctx);
    if (getGuildSettings(GUILD).shop.products[0].stock !== 0) throw new Error('stock did not decrement');

    let message = null;
    try {
      await registry.components.get('shop').execute(ctx);
    } catch (error) {
      message = error.message;
    }
    if (!message?.includes('sold out')) throw new Error(`message: ${message}`);
  });

  await okAsync('quick setup creates categories, currency and a role requirement', async () => {
    patchGuildSetting(GUILD, 'shop.products', [], { actorId: ALICE });
    patchGuildSetting(GUILD, 'shop.currencies', ['coins', 'scrap'], { actorId: ALICE });

    const ctx = makeCtx();
    ctx.isComponent = true;

    ctx.args = ['currency'];
    ctx.values = ['scrap'];
    await registry.components.get('shopqs').execute(ctx);

    ctx.args = ['role'];
    ctx.values = [ROLE];
    await registry.components.get('shopqs').execute(ctx);

    ctx.args = ['tier3'];
    await registry.components.get('shopqs').execute(ctx);
    ctx.args = ['explosives'];
    await registry.components.get('shopqs').execute(ctx);

    ctx.args = ['create'];
    ctx.values = [];
    await registry.components.get('shopqs').execute(ctx);

    const settings = getGuildSettings(GUILD);
    const products = settings.shop.products;
    if (products.length < 1000) throw new Error(`products: ${products.length}`);
    if (!products.some((product) => product.shortname === 'rifle.ak')) throw new Error('catalog weapons missing');
    if (!products.every((product) => product.requiredRoleId === ROLE)) throw new Error('role requirement missing');
    if (settings.economy.currency !== 'scrap') throw new Error(`currency: ${settings.economy.currency}`);

    const admin = await registry.panels.get('shop-admin').render({ ctx: makeCtx(), params: {} });
    const issues = payloadLimitIssues(admin);
    if (issues.length > 0) throw new Error(issues.join('; '));
  });

  await okAsync('shop manager applies a role to every product', async () => {
    const ctx = makeCtx();
    ctx.isComponent = true;
    ctx.args = ['role', 'all'];
    ctx.values = [ROLE];

    await registry.components.get('shopmgr').execute(ctx);

    const products = getGuildSettings(GUILD).shop.products;
    if (products.length === 0 || !products.every((product) => product.requiredRoleId === ROLE)) {
      throw new Error('role was not applied to every product');
    }
  });

  await okAsync('shop browse switches category', async () => {
    const category = getGuildSettings(GUILD).shop.products[0].category;
    const ctx = makeCtx();
    ctx.isComponent = true;
    ctx.args = ['cat'];
    ctx.values = [category];

    await registry.components.get('shop').execute(ctx);
    if (ctx.panelCalls[0]?.params?.category !== category) throw new Error(JSON.stringify(ctx.panelCalls[0]));
  });

  await okAsync('shop manager stores purchase limits and restock timers', async () => {
    const ctx = makeCtx();
    ctx.isModal = true;
    ctx.args = ['limits', 'rifle.ak'];
    ctx.fields = {
      fields: new Map([['limit', {}], ['window', {}], ['restock', {}], ['restockAmount', {}], ['stockMax', {}]]),
      getTextInputValue: (field) =>
        ({ limit: '2', window: '12', restock: '30', restockAmount: '1', stockMax: '5' })[field] ?? null,
    };

    await registry.components.get('shopmgr').execute(ctx);

    const product = getGuildSettings(GUILD).shop.products.find((entry) => entry.shortname === 'rifle.ak');
    if (product.limitPerMember !== 2 || product.limitWindowHours !== 12) throw new Error(JSON.stringify(product));
    if (product.restockMinutes !== 30 || product.restockAmount !== 1 || product.stockMax !== 5) {
      throw new Error(JSON.stringify(product));
    }
  });

  ok(
    'restock adds stock on its interval and caps at max stock',
    (() => {
      const now = 1_000_000_000_000;
      const next = restockProduct(
        { stock: 0, restockMinutes: 10, restockAmount: 2, stockMax: 3, restockAnchorAt: now - 25 * 60_000 },
        now,
      );
      return next.stock === 3 && restockProduct(next, now).stock === 3;
    })(),
  );

  ok(
    'restock countdown reports the next refill',
    (() => {
      const now = 1_000_000_000_000;
      const product = { stock: 0, restockMinutes: 10, restockAmount: 2, restockAnchorAt: now - 4 * 60_000 };
      return (
        restockCountdown(product, now) === 6 &&
        restockAt(product, now) === now + 6 * 60_000 &&
        restockCountdown({ stock: 1 }, now) === null &&
        restockAt({ stock: 1 }, now) === null
      );
    })(),
  );

  await okAsync('low stock alerts fire once at the threshold', async () => {
    const savedProducts = getGuildSettings(GUILD).shop.products;
    patchGuildSetting(GUILD, 'shop.stockAlertChannelId', '900000000000000001', { actorId: ALICE });
    patchGuildSetting(GUILD, 'shop.lowStockThreshold', 2, { actorId: ALICE });
    patchGuildSetting(
      GUILD,
      'shop.products',
      [{ id: 'alert-item', name: 'Alert Item', stock: 2, price: 10, category: 'Test' }],
      { actorId: ALICE },
    );

    const sent = [];
    const client = { channels: { fetch: async () => ({ send: async (payload) => sent.push(payload) }) } };

    await maybeAlertLowStock({ client, guildId: GUILD, product: getGuildSettings(GUILD).shop.products[0], stock: 2 });
    await maybeAlertLowStock({ client, guildId: GUILD, product: getGuildSettings(GUILD).shop.products[0], stock: 2 });
    if (sent.length !== 1) throw new Error(`sent ${sent.length}`);
    if (!JSON.stringify(sent[0].embeds[0].toJSON()).includes('No restock timer')) {
      throw new Error('stalled restock warning missing');
    }

    // A muted product stays silent; a forced manual-edit alert bypasses the stamp.
    await maybeAlertLowStock({ client, guildId: GUILD, product: { ...getGuildSettings(GUILD).shop.products[0], alertMuted: true }, stock: 1 });
    if (sent.length !== 1) throw new Error('a muted product alerted');
    await maybeAlertLowStock({
      client,
      guildId: GUILD,
      product: { ...getGuildSettings(GUILD).shop.products[0], alertMuted: false },
      stock: 1,
      force: true,
    });
    if (sent.length !== 2) throw new Error('a forced alert did not send');

    patchGuildSetting(GUILD, 'shop.stockAlertChannelId', null, { actorId: ALICE });
    patchGuildSetting(GUILD, 'shop.products', savedProducts, { actorId: ALICE });
  });

  ok(
    'default stock mode resolves unlimited or a starting count',
    defaultStockValue({ shop: { defaultStock: null } }) === null &&
      defaultStockValue({ shop: { defaultStock: '12' } }) === 12 &&
      defaultStockValue({ shop: { defaultStock: 'unlimited' } }) === null &&
      defaultStockValue({ shop: { defaultStock: '' } }) === null,
  );

  await okAsync('sales report ranks products by revenue', async () => {
    const guildId = `${GUILD}7`;
    recordPurchase({ guildId, userId: ALICE, productId: 'report-a', quantity: 2, price: 100 });
    recordPurchase({ guildId, userId: BOB, productId: 'report-a', quantity: 1, price: 50 });
    recordPurchase({ guildId, userId: ALICE, productId: 'report-b', quantity: 1, price: 200 });

    const top = topSellers(guildId, 0, 5);
    const totals = salesTotals(guildId, 0);
    if (top[0]?.product_id !== 'report-b' || Number(top[0].revenue) !== 200) throw new Error(JSON.stringify(top[0]));
    if (Number(totals.revenue) !== 350 || Number(totals.units) !== 4) throw new Error(JSON.stringify(totals));
  });

  await okAsync('shop maintenance prunes history and alerts stalled timers', async () => {
    const savedProducts = getGuildSettings(GUILD).shop.products;
    patchGuildSetting(GUILD, 'shop.stockAlertChannelId', '900000000000000002', { actorId: ALICE });
    patchGuildSetting(GUILD, 'shop.stallAlertHours', 1, { actorId: ALICE });
    patchGuildSetting(
      GUILD,
      'shop.products',
      [
        {
          id: 'stall-item',
          name: 'Stall Item',
          stock: 0,
          price: 5,
          category: 'Test',
          restockMinutes: 30,
          restockAmount: 1,
          restockAnchorAt: Date.now() - 5 * 3_600_000,
        },
      ],
      { actorId: ALICE },
    );

    const sent = [];
    const client = { channels: { fetch: async () => ({ send: async (payload) => sent.push(payload) }) } };
    const result = await runShopMaintenance({ client, guildIds: [GUILD] });
    if (result.alerted !== 1 || sent.length !== 1) throw new Error(JSON.stringify(result));
    if (!getGuildSettings(GUILD).shop.products[0].stallAlertAt) throw new Error('stall alert was not stamped');

    // A second sweep must stay quiet until the stock moves again.
    await runShopMaintenance({ client, guildIds: [GUILD] });
    if (sent.length !== 1) throw new Error('stalled alert repeated');

    const pruneGuild = `${GUILD}6`;
    recordStockEvent({ guildId: pruneGuild, productId: 'p', delta: 1, stockAfter: 1, kind: 'restock' });
    if (pruneStockEvents(pruneGuild, Date.now() + 1000) !== 1) throw new Error('stock event was not pruned');

    patchGuildSetting(GUILD, 'shop.stockAlertChannelId', null, { actorId: ALICE });
    patchGuildSetting(GUILD, 'shop.stallAlertHours', 72, { actorId: ALICE });
    patchGuildSetting(GUILD, 'shop.products', savedProducts, { actorId: ALICE });
  });

  await okAsync('stock changes are written to the product history', async () => {
    const savedProducts = getGuildSettings(GUILD).shop.products;
    patchGuildSetting(
      GUILD,
      'shop.products',
      [{ id: 'history-item', name: 'History Item', stock: 5, price: 1, category: 'Test' }],
      { actorId: ALICE },
    );

    adjustStock(GUILD, 'history-item', -2, { kind: 'sale', actorId: ALICE });
    const events = listStockEvents(GUILD, 'history-item', 5);
    if (events.length === 0 || events[0].kind !== 'sale' || events[0].delta !== -2 || events[0].stock_after !== 3) {
      throw new Error(JSON.stringify(events[0]));
    }

    patchGuildSetting(GUILD, 'shop.products', savedProducts, { actorId: ALICE });
  });

  await okAsync('shop role requirement blocks buyers without the role', async () => {
    credit({ guildId: GUILD, userId: ALICE, amount: 100_000, respectCap: false });
    runtime.rconManager = { connectionFor: () => ({ connected: true, send: async () => null }) };

    const product = getGuildSettings(GUILD).shop.products.find((entry) => entry.shortname === 'rifle.ak');
    if (!product) throw new Error('tier 3 rifle missing');

    const ctx = makeCtx();
    ctx.isComponent = true;
    ctx.args = ['buy', product.id];
    ctx.guild.members.fetch = async () => ({ roles: { cache: { has: () => false } } });

    let message = null;
    try {
      await registry.components.get('shop').execute(ctx);
    } catch (error) {
      message = error.message;
    }
    if (!message?.includes('requires')) throw new Error(`message: ${message}`);

    ctx.guild.members.fetch = async () => ({ roles: { cache: { has: () => true } } });
    await registry.components.get('shop').execute(ctx);
  });

  await okAsync('shop per-member purchase limit blocks repeats', async () => {
    patchGuildSetting(
      GUILD,
      'shop.products',
      [{ id: 'bandage', name: 'Bandage', shortname: 'bandage', quantity: 1, price: 0, limitPerMember: 1, limitWindowHours: 24 }],
      { actorId: ALICE },
    );

    const ctx = makeCtx();
    ctx.isComponent = true;
    ctx.args = ['buy', 'bandage'];

    await registry.components.get('shop').execute(ctx);

    let message = null;
    try {
      await registry.components.get('shop').execute(ctx);
    } catch (error) {
      message = error.message;
    }
    if (!message?.includes('limit')) throw new Error(`message: ${message}`);
  });

  patchGuildSetting(GUILD, 'shop.products', [], { actorId: ALICE });
  runtime.rconManager = null;

  // --- admin game setup -------------------------------------------------
  await okAsync('game setup toggles a solo game', async () => {
    const ctx = makeCtx();
    ctx.isComponent = true;
    ctx.args = ['toggle', 'solo', 'blackjack'];

    await registry.components.get('setup').execute(ctx);
    if (getGameConfig(GUILD).solo.blackjack !== false) throw new Error('game was not disabled');

    ctx.args = ['toggle', 'solo', 'blackjack'];
    await registry.components.get('setup').execute(ctx);
    if (getGameConfig(GUILD).solo.blackjack !== true) throw new Error('game was not re-enabled');

    ctx.args = ['casino', 'close'];
    await registry.components.get('setup').execute(ctx);
    if (getGameConfig(GUILD).enabled !== false) throw new Error('casino was not closed');

    ctx.args = ['casino', 'open'];
    await registry.components.get('setup').execute(ctx);
    if (getGameConfig(GUILD).enabled !== true) throw new Error('casino was not reopened');
  });

  await okAsync('game setup opens prize pools modal', async () => {
    const ctx = makeCtx();
    ctx.isComponent = true;
    ctx.args = ['prize-pools'];
    let shown = null;
    ctx.modal = async (payload) => {
      shown = payload;
    };

    await registry.components.get('setup').execute(ctx);
    const data = shown?.toJSON?.() ?? shown;
    if (data?.custom_id !== 'ab:setup:save-prize-pools') {
      throw new Error(`wrong modal: ${JSON.stringify(data?.custom_id)}`);
    }
  });

  await okAsync('game setup saves per-server jackpot controls', async () => {
    const ctx = makeCtx();
    ctx.isModal = true;
    ctx.args = ['save-jackpot'];
    ctx.fields = {
      getTextInputValue: (field) =>
        ({
          seed: '6000',
          min: '5500',
          rake: '4',
          milestone: '12000',
          odds: JSON.stringify({ slots: 5000, wheel: 4500, crash: 4000 }),
        })[field] ?? null,
    };

    await registry.components.get('setup').execute(ctx);
    const jackpot = getGameConfig(GUILD).jackpot;
    if (jackpot.seed !== 6000 || jackpot.min !== 5500 || jackpot.rakePercent !== 4 || jackpot.milestoneThreshold !== 12000) {
      throw new Error(`unexpected jackpot config: ${JSON.stringify(jackpot)}`);
    }
    if (jackpot.odds.slots !== 5000 || jackpot.odds.wheel !== 4500 || jackpot.odds.crash !== 4000) {
      throw new Error(`unexpected jackpot odds: ${JSON.stringify(jackpot.odds)}`);
    }
  });

  await okAsync('game setup saves custom raffle tiers and prizes', async () => {
    const ctx = makeCtx();
    ctx.isModal = true;
    ctx.args = ['save-jackpot-raffle'];
    ctx.fields = {
      getTextInputValue: (field) =>
        ({
          enabled: 'true',
          mode: 'fixed',
          prizes: JSON.stringify({ first: 900, second: 400, third: 100 }),
          shares: JSON.stringify({ first: 50, second: 30, third: 20 }),
          tiers: JSON.stringify([{ id: 'platinum', label: 'Platinum', cost: 1_000, entries: 10 }]),
        })[field] ?? null,
    };

    await registry.components.get('setup').execute(ctx);
    const raffle = getGameConfig(GUILD).jackpot.raffle;
    if (
      raffle.prizeMode !== 'fixed' ||
      raffle.prizes.first !== 900 ||
      raffle.prizes.second !== 400 ||
      raffle.prizes.third !== 100 ||
      raffle.tiers.length !== 1 ||
      raffle.tiers[0].id !== 'platinum' ||
      raffle.tiers[0].entries !== 10
    ) {
      throw new Error(`unexpected raffle config: ${JSON.stringify(raffle)}`);
    }
  });

  await okAsync('jackpot alert channel shortcut saves the selected channel', async () => {
    setManualPlan({ guildId: GUILD, tier: 'pro' });
    try {
      const ctx = makeCtx();
      ctx.grants = new Set(['admin']);
      ctx.isComponent = true;
      ctx.args = ['channel-save'];
      ctx.values = ['900000000000000011'];

      await registry.components.get('jackpot').execute(ctx);
      if (getGameConfig(GUILD).jackpot.milestoneChannelId !== '900000000000000011') {
        throw new Error('milestone channel was not saved');
      }
    } finally {
      setManualPlan({ guildId: GUILD, tier: 'basic' });
    }
  });

  // --- component-level settings edit ------------------------------------
  await okAsync('config editor toggles a boolean setting', async () => {
    const ctx = makeCtx();
    ctx.isComponent = true;
    ctx.args = ['field', 'config', 'misc', 'misc.playtimeCoinsEnabled'];
    ctx.values = ['misc.playtimeCoinsEnabled'];

    const before = getGuildSettings(GUILD).misc.playtimeCoinsEnabled;
    await registry.components.get('cfg').execute(ctx);
    const after = getGuildSettings(GUILD).misc.playtimeCoinsEnabled;

    if (before === after) throw new Error('value did not change');
  });

  await okAsync('shop manager deletes one product after confirmation', async () => {
    patchGuildSetting(
      GUILD,
      'shop.products',
      [{ id: 'delete-me', name: 'Delete me', price: 1, quantity: 1, category: 'Test' }],
      { actorId: ALICE },
    );
    const ctx = makeCtx();
    ctx.isModal = true;
    ctx.args = ['delete', 'delete-me'];
    ctx.fields = { getTextInputValue: () => 'DELETE' };
    await registry.components.get('shopmgr').execute(ctx);
    if ((getGuildSettings(GUILD).shop.products ?? []).length !== 0) throw new Error('product was not deleted');
  });

  await okAsync('shop admin deletes the whole shop after confirmation', async () => {
    patchGuildSetting(GUILD, 'shop.products', [{ id: 'shop-delete', name: 'Shop delete', price: 1, category: 'Test' }], { actorId: ALICE });
    patchGuildSetting(GUILD, 'shop.enabled', true, { actorId: ALICE });
    const ctx = makeCtx();
    ctx.isModal = true;
    ctx.args = ['deleteshop'];
    ctx.fields = { getTextInputValue: () => 'DELETE' };
    await registry.components.get('shopadm').execute(ctx);
    const settings = getGuildSettings(GUILD);
    if ((settings.shop.products ?? []).length !== 0 || settings.shop.enabled !== false) throw new Error('shop was not cleared');
  });

  ok(
    'feature switches cover the remaining major systems',
    ['tickets.enabled', 'moderation.enabled', 'bounties.enabled', 'leaderboards.enabled', 'challenges.enabled', 'referrals.enabled', 'events.enabled'].every(
      (path) => CONFIG_SECTIONS.features.fields.some((field) => field.path === path),
    ),
  );
  let gateBlocked = false;
  try {
    assertFeatureEnabled({ bounties: { enabled: false } }, 'bounties.enabled');
  } catch {
    gateBlocked = true;
  }
  ok(
    'feature gates block disabled player features',
    gateBlocked && featureForCommand('mod') === 'moderation.enabled' && featureForCommand('bounty') === 'bounties.enabled',
  );

  // --- recommendation regressions -------------------------------------
  {
    const { zonedTimeToUtc } = await import('../src/utils/timezone.js');
    const newYork = zonedTimeToUtc({ year: 2026, month: 7, day: 1, hour: 20, minute: 30 }, 'America/New_York');
    ok('announcement wall clock converts through IANA zones', newYork === Date.UTC(2026, 6, 2, 0, 30));

    const { default: announcementBuilder } = await import('../src/components/announcements.js');
    const builderModal = await announcementBuilder.execute({
      guildId: GUILD,
      userId: ALICE,
      args: ['create'],
      isModal: false,
      modal: (payload) => payload,
    });
    const modalJson = builderModal.toJSON();
    const zoneField = modalJson.components[4]?.component;
    ok(
      'announcement builder offers a timezone selector',
      modalJson.components.length === 5 &&
        zoneField?.type === 3 &&
        zoneField?.custom_id === 'timezone' &&
        zoneField.options.some((option) => option.value === '__guild__') &&
        zoneField.options.length <= 25,
    );

    const { weightedDraw } = await import('../src/utils/random.js');
    let bonusWins = 0;
    for (let i = 0; i < 300; i += 1) {
      if (weightedDraw([{ id: 'base', weight: 1 }, { id: 'bonus', weight: 9 }], 1)[0] === 'bonus') bonusWins += 1;
    }
    ok('weighted draw favours bonus tickets', bonusWins > 200 && weightedDraw([], 3).length === 0);

    const { beginPayment, abortPayment, finishPayment, getPayment } = await import('../src/db/repositories/payments.js');
    ok(
      'payment ledger claims a transaction once',
      beginPayment({ transactionId: 'smoke-tx-1', guildId: GUILD, userId: ALICE, productId: 'pro' }) === true &&
        beginPayment({ transactionId: 'smoke-tx-1', guildId: GUILD, userId: ALICE, productId: 'pro' }) === false,
    );
    finishPayment('smoke-tx-1', { delivered: ['pro'] });
    ok('payment ledger records delivery', getPayment('smoke-tx-1')?.status === 'delivered');
    beginPayment({ transactionId: 'smoke-tx-2', guildId: GUILD, userId: ALICE });
    abortPayment('smoke-tx-2', 'rcon down');
    ok('aborted payment can be retried', beginPayment({ transactionId: 'smoke-tx-2', guildId: GUILD, userId: ALICE }) === true);

    const { createAnnouncement, removeAnnouncement } = await import('../src/db/repositories/announcements.js');
    const { sweepAnnouncements, sweepAnnouncementRetries } = await import('../src/services/announcement-service.js');
    const { listDeliveries } = await import('../src/db/repositories/announcement-deliveries.js');
    const announcement = createAnnouncement({
      guildId: GUILD,
      name: 'Smoke retry',
      message: 'Retry me',
      channelId: 'missing-channel',
      inGame: true,
      schedule: 'once',
      runAt: Date.now() - 1000,
    });
    await sweepAnnouncements({ client: { channels: { fetch: async () => null } }, rconManager: null, now: Date.now() });
    const pending = listDeliveries(announcement.id, 1)[0];
    ok(
      'failed announcement delivery is queued for both targets',
      pending?.status === 'pending' && Number(pending.need_discord) === 1 && Number(pending.need_game) === 1,
    );
    await sweepAnnouncementRetries({
      client: { channels: { fetch: async () => ({ isTextBased: () => true, send: async () => ({ id: 'retry-msg' }) }) } },
      rconManager: { connectionFor: () => ({ send: async () => true }) },
      now: Date.now() + 120_000,
    });
    ok('announcement retry records a successful delivery', listDeliveries(announcement.id, 1)[0]?.status === 'sent');
    removeAnnouncement(announcement.id);

    const { createPoll, getPoll } = await import('../src/db/repositories/polls.js');
    const { closeExpiredPolls } = await import('../src/services/poll-service.js');
    const poll = createPoll({
      id: `smoke-poll-${Date.now()}`,
      guildId: GUILD,
      channelId: 'smoke-channel',
      creatorId: ALICE,
      question: 'Auto close?',
      options: ['Yes', 'No'],
      hours: 1,
    });
    getDb().prepare('UPDATE polls SET ends_at = ? WHERE id = ?').run(Date.now() - 1000, poll.id);
    await closeExpiredPolls({ channels: { fetch: async () => ({ isTextBased: () => true, send: async () => ({ id: 'poll-msg' }) }) } });
    ok('poll automation closes an expired poll', getPoll(poll.id)?.status === 'ended');

  }

  // --- marketplace double-sale guard -------------------------------------
  await okAsync('a second concurrent buyer cannot pay the seller twice', async () => {
    const MARKET_GUILD = `${GUILD}5`;
    const SELLER = '200000000000000201';
    const BUYER_A = '200000000000000202';
    const BUYER_B = '200000000000000203';
    const TRADER_ROLE = '300000000000000901';

    ensureGuild({ id: MARKET_GUILD, name: 'Market Guild' });
    patchGuildSetting(MARKET_GUILD, 'marketplace.enabled', true, { actorId: ALICE });
    patchGuildSetting(MARKET_GUILD, 'marketplace.feePercent', 0, { actorId: ALICE });
    credit({ guildId: MARKET_GUILD, userId: BUYER_A, amount: 1_000 });
    credit({ guildId: MARKET_GUILD, userId: BUYER_B, amount: 1_000 });

    const role = { id: TRADER_ROLE, name: 'Trader', managed: false, position: 1 };
    const makeMember = (id, roleIds = []) => {
      const roleCache = new Map(roleIds.map((roleId) => [roleId, { id: roleId }]));
      return {
        id,
        user: { username: id },
        guild: { id: MARKET_GUILD, roles: { cache: new Map([[TRADER_ROLE, role]]) } },
        roles: {
          cache: roleCache,
          add: async (roleId) => roleCache.set(roleId, { id: roleId }),
          remove: async (roleId) => roleCache.delete(roleId),
        },
      };
    };
    const members = new Map([
      [SELLER, makeMember(SELLER, [TRADER_ROLE])],
      [BUYER_A, makeMember(BUYER_A)],
      [BUYER_B, makeMember(BUYER_B)],
    ]);

    // Both buyers suspend on the member lookup, so both pass the status check
    // before either of them reaches the sale transaction.
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const guild = {
      id: MARKET_GUILD,
      roles: { cache: new Map([[TRADER_ROLE, role]]) },
      members: {
        fetch: async (id) => {
          await gate;
          return members.get(id) ?? null;
        },
      },
    };
    const client = { guilds: { cache: new Map([[MARKET_GUILD, guild]]) }, channels: { fetch: async () => null } };

    const listing = createMarketplaceListing({
      guildId: MARKET_GUILD,
      sellerId: SELLER,
      member: members.get(SELLER),
      kind: 'role',
      assetKey: TRADER_ROLE,
      assetLabel: 'Role · Trader',
      price: 100,
    });

    const sellerBefore = balances(MARKET_GUILD, SELLER).wallet;
    const buys = [
      buyMarketListing({ client, guildId: MARKET_GUILD, buyerId: BUYER_A, listingId: listing.id }),
      buyMarketListing({ client, guildId: MARKET_GUILD, buyerId: BUYER_B, listingId: listing.id }),
    ];
    release();
    const settledBuys = await Promise.allSettled(buys);
    const fulfilled = settledBuys.filter((entry) => entry.status === 'fulfilled').length;
    const sellerPaid = balances(MARKET_GUILD, SELLER).wallet - sellerBefore;
    const sales = marketDashboard(MARKET_GUILD, getGuildSettings(MARKET_GUILD)).sales;

    if (fulfilled !== 1 || sales !== 1 || sellerPaid !== 100) {
      throw new Error(`double sale: fulfilled=${fulfilled} sales=${sales} sellerPaid=${sellerPaid}`);
    }
  });

  // --- marketplace double-click from one buyer ---------------------------
  await okAsync('a double-click from the same buyer keeps the role and charges once', async () => {
    const CLICK_GUILD = '100000000000000404';
    const SELLER = '200000000000000301';
    const BUYER = '200000000000000302';
    const TRADER_ROLE = '300000000000000902';

    ensureGuild({ id: CLICK_GUILD, name: 'Click Guild' });
    patchGuildSetting(CLICK_GUILD, 'marketplace.enabled', true, { actorId: ALICE });
    patchGuildSetting(CLICK_GUILD, 'marketplace.feePercent', 0, { actorId: ALICE });
    credit({ guildId: CLICK_GUILD, userId: BUYER, amount: 1_000 });

    const role = { id: TRADER_ROLE, name: 'Trader', managed: false, position: 1 };
    // Both clicks must pass the "already has the role" check before either grant
    // lands, which is what two real Discord API calls do.
    let releaseAdd;
    const addGate = new Promise((resolve) => {
      releaseAdd = resolve;
    });
    // Safety release so a future change cannot hang the whole smoke run.
    const addDeadline = setTimeout(() => releaseAdd(), 5_000);
    addDeadline.unref?.();
    let addCalls = 0;
    const makeMember = (id, roleIds = []) => {
      const roleCache = new Map(roleIds.map((roleId) => [roleId, { id: roleId }]));
      const member = {
        id,
        user: { username: id },
        guild: { id: CLICK_GUILD, roles: { cache: new Map([[TRADER_ROLE, role]]) } },
        stats: { added: 0, removed: 0 },
        roles: {
          cache: roleCache,
          add: async (roleId) => {
            addCalls += 1;
            if (addCalls >= 2) releaseAdd();
            await addGate;
            member.stats.added += 1;
            roleCache.set(roleId, { id: roleId });
          },
          remove: async (roleId) => {
            member.stats.removed += 1;
            roleCache.delete(roleId);
          },
        },
      };
      return member;
    };
    const members = new Map([
      [SELLER, makeMember(SELLER, [TRADER_ROLE])],
      [BUYER, makeMember(BUYER)],
    ]);

    // Hold both clicks on the member lookup so both pass the status check.
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const fetchDeadline = setTimeout(() => release(), 5_000);
    fetchDeadline.unref?.();
    let fetches = 0;
    const guild = {
      id: CLICK_GUILD,
      roles: { cache: new Map([[TRADER_ROLE, role]]) },
      members: {
        fetch: async (id) => {
          fetches += 1;
          if (fetches <= 4) await gate;
          return members.get(id) ?? null;
        },
      },
    };
    const client = { guilds: { cache: new Map([[CLICK_GUILD, guild]]) }, channels: { fetch: async () => null } };

    const listing = createMarketplaceListing({
      guildId: CLICK_GUILD,
      sellerId: SELLER,
      member: members.get(SELLER),
      kind: 'role',
      assetKey: TRADER_ROLE,
      assetLabel: 'Role · Trader',
      price: 100,
    });

    const walletBefore = balances(CLICK_GUILD, BUYER).wallet;
    const clicks = [
      buyMarketListing({ client, guildId: CLICK_GUILD, buyerId: BUYER, listingId: listing.id }),
      buyMarketListing({ client, guildId: CLICK_GUILD, buyerId: BUYER, listingId: listing.id }),
    ];
    release();
    clearTimeout(fetchDeadline);
    const settledClicks = await Promise.allSettled(clicks);
    const fulfilledClicks = settledClicks.filter((entry) => entry.status === 'fulfilled').length;
    const charged = walletBefore - balances(CLICK_GUILD, BUYER).wallet;
    const buyer = members.get(BUYER);

    if (fulfilledClicks !== 1 || charged !== 100) {
      throw new Error(`double click: fulfilled=${fulfilledClicks} charged=${charged}`);
    }
    clearTimeout(addDeadline);
    if (!buyer.roles.cache.has(TRADER_ROLE)) throw new Error('the winner lost the role');
    if (buyer.stats.removed > 0) throw new Error(`the role was removed from the buyer ${buyer.stats.removed} time(s)`);
    if (addCalls !== 2) throw new Error(`both clicks should have granted the role, saw ${addCalls}`);
  });

  // --- account linking through playerlist -------------------------------
  await okAsync('linking verifies the player with playerlist and keeps the server id', async () => {
    const LINK_GUILD = '100000000000000707';
    const LINK_USER = '200000000000000707';
    ensureGuild({ id: LINK_GUILD, name: 'Link Guild' });

    if (normalizeName('  Night\u00a0Owl ') !== 'night owl') throw new Error('name normalisation failed');

    const rows = [
      { id: 12, DisplayName: 'Night Owl', Ping: 30 },
      { id: 13, DisplayName: 'second name' },
    ];
    const commands = [];
    const connection = {
      request: async (command) => {
        commands.push(command);
        return JSON.stringify(rows);
      },
    };

    if (findOnlinePlayer([{ name: 'Night Owl' }], 'Night') !== null) throw new Error('a partial name must not match');

    const result = await linkOnlinePlayer({
      guildId: LINK_GUILD,
      userId: LINK_USER,
      platform: 'xbox',
      gamertag: 'night owl',
      connection,
    });
    if (commands[0] !== 'playerlist') throw new Error('the bot must ask for playerlist');
    if (result.gamertag !== 'Night Owl') throw new Error('the server casing must be stored');
    if (result.externalId !== '12') throw new Error(`server id was not captured: ${result.externalId}`);
    if (getLink(LINK_GUILD, LINK_USER)?.gamertag !== 'Night Owl') throw new Error('the link was not saved');

    let rejected = false;
    try {
      await linkOnlinePlayer({ guildId: LINK_GUILD, userId: '200000000000000708', platform: 'xbox', gamertag: 'Nobody', connection });
    } catch {
      rejected = true;
    }
    if (!rejected) throw new Error('an offline gamertag must be rejected');
    if (getLink(LINK_GUILD, '200000000000000708')) throw new Error('a rejected link must not be written');
  });

  // --- account linking through console quick chat -----------------------
  ok(
    'console quick chat tokens become English lines',
    canonicalChatText('d11_quick_chat_i_need_phrase_format scrap') === 'i need scrap' &&
      canonicalChatText('d11_quick_chat_i_need_phrase_format metal.refined') === 'i need metal fragments' &&
      canonicalChatText('d11_quick_chat_i_need_phrase_format d11_Food') === 'i need food' &&
      canonicalChatText('d11_quick_chat_i_have_phrase_format bow.hunting') === 'i have hunting bow' &&
      canonicalChatText('I need Scrap') === 'i need scrap',
  );

  await okAsync('quick chat token completes a challenge and announces in game', async () => {
    const guildId = '100000000000000709';
    const userId = '200000000000000709';
    ensureGuild({ id: guildId, name: 'Quick Chat Guild' });
    const { phrase } = beginLinkChallenge({ guildId, userId, platform: 'xbox', gamertag: 'Quick Chat' });
    const tokens = {
      'I need Scrap': 'scrap',
      'I need Metal Fragments': 'metal.refined',
      'I need Food': 'd11_Food',
      'I need Wood': 'wood',
      'I need Stones': 'stones',
      'I need Water': 'water',
    };
    const sent = [];
    const connection = {
      connected: true,
      request: async (command) => {
        sent.push(command);
        return 'ok';
      },
    };
    const linked = await completeLinkFromChat({
      guildId,
      gamertag: 'Quick Chat',
      message: `d11_quick_chat_i_need_phrase_format ${tokens[phrase]}`,
      connection,
    });
    if (!linked) throw new Error(`token for ${phrase} did not link`);
    if (getLink(guildId, userId)?.gamertag !== 'Quick Chat') throw new Error('the link was not saved');
    if (!sent.some((command) => command.includes('linked to Discord'))) throw new Error('no in-game announcement');
  });

  // --- interactive arena zones -------------------------------------------
  ok(
    'arena popup shows the state, the mode and the three controls',
    (() => {
      const open = arenaPopupText({ arena: { name: 'targets', status: 'open', mode: 'public', maxPlayers: 4, queue: [] } });
      const live = arenaPopupText({
        arena: { name: 'targets', status: 'live', mode: 'private', maxPlayers: 2, queue: ['A', 'B'] },
      });
      return (
        open.startsWith('TARGETS | OPEN 0/4 | 5:00 | Public') &&
        open.includes('Public\\nmove out=start') &&
        open.includes('be careful=public/private') &&
        open.includes('retreat=leave') &&
        live.startsWith('TARGETS | LIVE 2/2 | 5:00 | Private') &&
        open.length <= 100
      );
    })(),
  );

  ok(
    'arena quick chat reads plain words, menu labels and console phrase tokens',
    arenaChatAction('Move out!') === 'start' &&
      arenaChatAction('Move out - Move Out') === 'start' &&
      arenaChatAction('d11_quick_chat_move_out_phrase_format') === 'start' &&
      arenaChatAction('be careful') === 'toggle' &&
      arenaChatAction('Retreat') === 'leave' &&
      arenaChatAction('d11_quick_chat_retreat_phrase_format') === 'leave' &&
      arenaChatAction('d11_quick_chat_i_need_phrase_format scrap') === null &&
      arenaChatAction('gg') === null &&
      arenaChatAction('move out', { start: 'go hard', toggle: 'be careful', leave: 'retreat' }) === null,
  );

  ok(
    'arena zone commands carry the popup and the leave text',
    (() => {
      const arena = { name: 'targets', zoneName: 'targets', x: -415, y: 1524, z: 6, radius: 6, status: 'open', maxPlayers: 4, queue: [] };
      const commands = buildArenaZoneCommands({ arena });
      const state = buildArenaStateCommands({ arena: { ...arena, status: 'live' } });
      return (
        commands[0].startsWith('zones.createcustomzone "targets" (-415,1524,6) 0 Sphere 6 ') &&
        commands.some((command) => command.includes('showchatmessage 1')) &&
        commands.some((command) => command.includes('entermessage "TARGETS | OPEN 0/4')) &&
        commands.some((command) => command.includes('Public\\nmove out=start')) &&
        commands.some((command) => command.includes('leavemessage "You left targets."')) &&
        commands.some((command) => command.includes('color (255,255,255)')) &&
        state.some((command) => command.includes('color (255,0,100)')) &&
        state.some((command) => command.includes('entermessage "TARGETS | LIVE 0/4 | 5:00 | Public')) &&
        !state.some((command) => command.includes('<#'))
      );
    })(),
  );

  ok(
    'a staff popup text fills its tokens, keeps its lines and keeps native colour tags',
    (() => {
      const arena = {
        name: 'how_arenas_work',
        status: 'live',
        mode: 'private',
        maxPlayers: 4,
        queue: ['A'],
        matchMinutes: 5,
        phrases: { start: 'move out', toggle: 'be careful', leave: 'retreat' },
        popup: 'HOW ARENAS WORK\\nZone: {count}/{max} {state} {timer}\\n{start} = start',
      };
      const text = arenaPopupLine({ arena });
      return (
        text === 'HOW ARENAS WORK\\nZone: 1/4 Live 5:00\\nmove out = start' &&
        fillArenaPopup({ arena, text: '{title}' }) === 'HOW ARENAS WORK' &&
        fillArenaPopup({ arena, text: 'One\nTwo' }) === 'One\\nTwo' &&
        fillArenaPopup({ arena, text: 'One<br>Two' }) === 'One\\nTwo' &&
        arenaPopupLine({ arena: { ...arena, popup: '<#ff3366>HOW ARENAS WORK<#ffffff>' } }) === 'HOW ARENAS WORK' &&
        arenaPopupLine({ arena: { ...arena, popup: '<color=#ff0000>HOW</color> <#00ff00>NOW' } }) ===
          '<color=#ff0000>HOW</color> NOW' &&
        arenaPopupForDiscord('One\\nTwo') === 'One\nTwo'
      );
    })(),
  );

  ok(
    'arena timer counts down in a live match and shows the match length while open',
    (() => {
      const base = { name: 'targets', maxPlayers: 4, queue: [], matchMinutes: 5 };
      const open = arenaPopupLine({ arena: { ...base, status: 'open' } });
      const live = arenaPopupLine({ arena: { ...base, status: 'live', matchEndsAt: 1_090_000 } });
      return (
        arenaMinutes(undefined) === 5 &&
        arenaMinutes(0) === 1 &&
        arenaMinutes(999) === 60 &&
        formatArenaTimer(90) === '1:30' &&
        formatArenaTimer(0) === '0:00' &&
        formatArenaTimer(3600) === '60:00' &&
        arenaTimerSeconds({ status: 'open', matchMinutes: 5 }, 1_000_000) === 300 &&
        arenaTimerSeconds({ status: 'live', matchMinutes: 5, matchEndsAt: 1_090_000 }, 1_000_000) === 90 &&
        open === 'TARGETS | OPEN 0/4 | 5:00 | Public\\nmove out=start | be careful=public/private | retreat=leave' &&
        live.startsWith('TARGETS | LIVE 0/4 | ') &&
        !live.includes('<#')
      );
    })(),
  );

  ok(
    'arena entry uses a circle test and a clean zone name',
    arenaAtPosition({ x: 0, z: 0, radius: 5 }, { x: 3, z: 4 }) &&
      !arenaAtPosition({ x: 0, z: 0, radius: 5 }, { x: 6, z: 0 }) &&
      !arenaAtPosition({ x: 0, z: 0, radius: 5 }, null) &&
      cleanArenaName('Aim Train 1') === 'Aim_Train_1' &&
      arenaZoneName('Aim Train 1') === 'Aim_Train_1' &&
      (() => {
        try {
          cleanArenaName('!!!');
          return false;
        } catch {
          return true;
        }
      })(),
  );

  // --- RCON delivery confirmation ----------------------------------------
  ok(
    'playerlist parser reads every reply shape',
    (() => {
      const lower = parsePlayerList('[{"displayname":"Astro Player","steamid":"76561198000000000","ping":42,"posi":"(500, 35, 90)"}]');
      const wrapped = parsePlayerList('{"players":[{"name":"Night Owl","id":"42"}]}');
      const table = parsePlayerList('Astro Player   76561198000000000   42');
      return (
        lower.length === 1 &&
        lower[0].name === 'Astro Player' &&
        lower[0].externalId === '76561198000000000' &&
        lower[0].ping === 42 &&
        lower[0].position?.x === 500 &&
        parsePosition({ X: 1, Y: 2, Z: 3 })?.z === 3 &&
        parsePosition([1, 2, 3])?.y === 2 &&
        parsePosition('x=10 y=20 z=30')?.z === 30 &&
        parseRotationYaw('Rotation: (0, 90, 0)') === 90 &&
        parseRotationYaw('45.5') === 45.5 &&
        Math.abs(parseRotationYaw('(0, 0, 0, 1)')) < 0.001 &&
        wrapped.length === 1 &&
        wrapped[0].name === 'Night Owl' &&
        wrapped[0].externalId === '42' &&
        table.length === 1 &&
        table[0].name === 'Astro Player' &&
        parsePlayerList('[]').length === 0 &&
        parsePlayerList('Command executed').length === 0 &&
        isPlayerListReply('[]') === false &&
        isPlayerListReply('[{"DisplayName":"Upper"}]') === true &&
        isPlayerListReply('{"players":[{"name":"Night Owl","id":"42"}]}') === true &&
        isPlayerListReply('Astro Player   76561198000000000   42') === true &&
        isPlayerListReply('Command executed') === false
      );
    })(),
  );

  ok(
    'delivery replies are pinned',
    classifyDeliveryReply('') === 'unconfirmed' &&
      classifyDeliveryReply('[ServerVar] SERVER giving Zero0None0 kit freekit') === 'confirmed' &&
      classifyDeliveryReply(' [ServerVar] SERVER giving Zero0None0 kit freekit') === 'confirmed' &&
      classifyDeliveryReply('Command executed') === 'confirmed' &&
      classifyDeliveryReply('Given 1 x rifle.ak to Error') === 'confirmed' &&
      classifyDeliveryReply('Item not found: rifle.ak') === 'failed' &&
      classifyDeliveryReply('Player not found') === 'failed' &&
      // Real replies captured from a Rust Console server.
      classifyDeliveryReply("Couldn't find player!") === 'failed' &&
      classifyDeliveryReply('[KITMANAGER] The Kit with the name [starter kit] does not exist!') === 'failed' &&
      // A player name must not move a reply into another bucket.
      classifyDeliveryReply('Unknown received 1 x rifle.ak') === 'unconfirmed' &&
      // Unknown text is never assumed to be a success.
      classifyDeliveryReply('something the build printed') === 'unconfirmed',
  );

  await okAsync('a refused delivery is reported as failed', async () => {
    const refused = await sendDelivery({ request: async () => 'Item not found: rifle.ak' }, 'inventory.give', { timeoutMs: 50 });
    if (refused.status !== 'failed') throw new Error(`expected failed, got ${refused.status}`);

    const answered = await sendDelivery({ request: async () => 'Command executed' }, 'inventory.give', { timeoutMs: 50 });
    if (answered.status !== 'confirmed') throw new Error(`expected confirmed, got ${answered.status}`);

    const silent = await sendDelivery({ request: async () => { throw new Error('did not answer'); } }, 'inventory.give', { timeoutMs: 50 });
    if (silent.status !== 'unconfirmed') throw new Error(`expected unconfirmed, got ${silent.status}`);

    let droppedConnection = false;
    try {
      await sendDelivery({ request: async () => { throw new Error('RCON srv is not connected.'); } }, 'inventory.give', { timeoutMs: 50 });
    } catch {
      droppedConnection = true;
    }
    if (!droppedConnection) throw new Error('a dropped connection must reach the refund path');
  });

  // --- challenge escrow ---------------------------------------------------
  await okAsync('an accepted challenge that times out refunds both stakes', async () => {
    const C_GUILD = `${GUILD}6`;
    const C_A = '200000000000000211';
    const C_B = '200000000000000212';

    ensureGuild({ id: C_GUILD, name: 'Challenge Guild' });
    credit({ guildId: C_GUILD, userId: C_A, amount: 500 });
    credit({ guildId: C_GUILD, userId: C_B, amount: 500 });
    const beforeA = balances(C_GUILD, C_A).wallet;
    const beforeB = balances(C_GUILD, C_B).wallet;

    const challenge = createChallenge({
      guildId: C_GUILD,
      channelId: 'challenge-channel',
      challengerId: C_A,
      opponentId: C_B,
      wager: 100,
    });
    acceptChallenge(challenge.id, C_B);

    if (balances(C_GUILD, C_A).wallet !== beforeA - 100 || balances(C_GUILD, C_B).wallet !== beforeB - 100) {
      throw new Error('escrow was not taken from both players');
    }

    // An accepted duel that never resolves must not hold the stakes forever.
    challenge.acceptedAt = Date.now() - 31 * 60 * 1000;
    sweepChallenges();

    const afterA = balances(C_GUILD, C_A).wallet;
    const afterB = balances(C_GUILD, C_B).wallet;
    if (afterA !== beforeA || afterB !== beforeB || challenge.status !== 'expired') {
      throw new Error(`timeout refund failed: status=${challenge.status} a=${afterA}/${beforeA} b=${afterB}/${beforeB}`);
    }
  });

  await okAsync('challenge escrow left by a restart is refunded', async () => {
    const C_GUILD = `${GUILD}7`;
    const C_A = '200000000000000213';
    const C_B = '200000000000000214';

    ensureGuild({ id: C_GUILD, name: 'Challenge Restart Guild' });
    credit({ guildId: C_GUILD, userId: C_A, amount: 500 });
    credit({ guildId: C_GUILD, userId: C_B, amount: 500 });
    const beforeA = balances(C_GUILD, C_A).wallet;
    const beforeB = balances(C_GUILD, C_B).wallet;

    // A row written by a previous process: the in-memory map knows nothing
    // about it, and both stakes are already out of the wallets.
    getDb()
      .prepare(
        `INSERT INTO challenges
           (id, guild_id, channel_id, challenger_id, opponent_id, wager, game, status, created_at, expires_at, accepted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'accepted', ?, ?, ?)`,
      )
      .run(
        'duel-restart-smoke',
        C_GUILD,
        'challenge-channel',
        C_A,
        C_B,
        100,
        'dice',
        Date.now() - 60_000,
        Date.now() + 60_000,
        Date.now() - 30_000,
      );
    debit({ guildId: C_GUILD, userId: C_A, amount: 100, kind: 'challenge_escrow' });
    debit({ guildId: C_GUILD, userId: C_B, amount: 100, kind: 'challenge_escrow' });

    sweepChallenges();

    const afterA = balances(C_GUILD, C_A).wallet;
    const afterB = balances(C_GUILD, C_B).wallet;
    if (afterA !== beforeA || afterB !== beforeB) {
      throw new Error(`restart escrow was not refunded: a=${afterA}/${beforeA} b=${afterB}/${beforeB}`);
    }
  });

  // --- custom zone helpers --------------------------------------------------
  ok('zone colours accept names, hex and rgb tuples', parseColorList('cyan, #0055FF, 255,0,0').length === 3 && rgbTuple([0, 255, 255]) === '(0,255,255)');
  ok(
    'colour words replace hex codes',
    parseHexColor('red') === 0xff0000 &&
      parseHexColor('red orange') === 0xff4500 &&
      parseHexColor('#8b5cf6') === 0x8b5cf6 &&
      colourHex('orange') === '#ffa500' &&
      colourHex('nope') === null &&
      colourWordFor('#ff0000') === 'red' &&
      colourWordFor('#123456') === null &&
      colourLabel('#00ffff') === 'cyan (#00ffff)' &&
      (() => { try { parseHexColor('nope'); return false; } catch { return true; } })(),
  );
  ok(
    'resolveColor handles multi-word, spaced, gaming and hex colours',
    resolveColor('red orange').hex === '#FF4500' &&
      resolveColor('red orange').rgb === '(255,69,0)' &&
      resolveColor('Red-Orange').hex === '#FF4500' &&
      resolveColor('redorange').hex === '#FF4500' &&
      resolveColor('LIME GREEN').hex === '#32CD32' &&
      resolveColor('lime_green').hex === '#32CD32' &&
      resolveColor('limegreen').hex === '#32CD32' &&
      resolveColor('blurple').hex === '#5865F2' &&
      resolveColor('neon pink').channels.join(',') === '255,16,240' &&
      resolveColor('light grey').hex === '#D3D3D3' &&
      resolveColor('lightgray').hex === '#D3D3D3' &&
      resolveColor('violet').hex === '#8F00FF' &&
      resolveColor('sky blue').hex === '#87CEEB' &&
      resolveColor('rose gold').hex === '#B76E79' &&
      resolveColor('off white').hex === '#FAF9F6' &&
      resolveColor('#ff5f1f').hex === '#FF5F1F' &&
      resolveColor('00FF64').hex === '#00FF64' &&
      resolveColor('abc').hex === '#AABBCC' &&
      parseColor('red orange').join(',') === '255,69,0' &&
      parseColorList('red orange, lime green').length === 2 &&
      colourNames().includes('red orange') &&
      colourNames().includes('blurple') &&
      (() => {
        try {
          resolveColor('nope');
          return false;
        } catch (error) {
          return /not a colour/.test(error.message) && error.message.includes('#FF5F1F') && error.message.includes('/colors');
        }
      })(),
  );
  ok(
    'neon sign colours accept multi-word names and hex codes',
    buildSignCommands({ signName: 'colors', text: 'A', anchor: { x: 0, y: 0, z: 0 }, colors: 'red orange, sky blue', random: () => 0 }).colors.join(',') ===
      '#ff4500,#87ceeb' &&
      buildSignCommands({ signName: 'hex', text: 'A', anchor: { x: 0, y: 0, z: 0 }, colors: '#FF5F1F, blurple', random: () => 0 }).colors.join(',') ===
        '#ff5f1f,#5865f2',
  );
  ok(
    'sign spacing is clamped and player signs have a dot cap',
    clampSignSpacing(0) === 3 &&
      clampSignSpacing(9) === 5 &&
      clampSignSpacing(2.5) === 2.5 &&
      renderSignPreview({ text: 'HI', spacing: 99 }).spacing === 5 &&
      MAX_PLAYER_SIGNS === 2 &&
      MAX_PLAYER_SPACING === 3 &&
      (() => {
        try {
          buildEntitySignPlan({ text: 'WELCOME', x: 0, y: 0, z: 0, maxPixels: MAX_PLAYER_SIGN_PIXELS });
          return false;
        } catch (error) {
          return error.message.includes(`limit is ${MAX_PLAYER_SIGN_PIXELS}`);
        }
      })(),
  );
  ok('zone gradient walks between two colours', new Set([0, 1, 2, 3].map((i) => gradientColor([[255, 255, 255], [0, 0, 255]], i, 4, 'vertical').join(','))).size > 2);
  ok('5x7 font renders text and rejects unknown glyphs', textToPixels('AB').pixels.length > 20 && textToPixels('\u2603').text === '');
  const signPlan = buildSignCommands({ signName: 'smoke', text: 'A', anchor: { x: 0, y: 0, z: 0 }, colors: 'cyan,magenta', random: () => 0 });
  ok(
    'neon sign creates each dot away and moves it into the letter',
    signPlan.commands[0].includes('Sphere 1.05') &&
      signPlan.commands[0].includes('(-120,0,0)') &&
      signPlan.commands[1].includes('position (') &&
      signPlan.commands.some((command) => command.includes('showchatmessage 0')) &&
      signPlan.commands.some((command) => command.includes('color (0,255,255)')) &&
      signPlan.dots.length > 10,
  );
  const twoLine = buildSignCommands({ signName: 'smoke2', text: 'A', text2: 'B', anchor: { x: 0, y: 0, z: 0 }, colors: 'cyan,red', random: () => 0.9 });
  ok(
    'neon sign lower line adds dots and uses the second colour',
    twoLine.dots.length > signPlan.dots.length &&
      twoLine.dots.some((dot) => dot.color === '#ff0000') &&
      twoLine.height > signPlan.height,
  );
  ok(
    'neon sign needs 2 to 5 colours',
    (() => { try { buildSignCommands({ signName: 'x', text: 'A', anchor: { x: 0, y: 0, z: 0 }, colors: 'cyan' }); return false; } catch { return true; } })() &&
      (() => { try { buildSignCommands({ signName: 'x', text: 'A', anchor: { x: 0, y: 0, z: 0 }, colors: 'red,green,blue,cyan,magenta,white' }); return false; } catch { return true; } })(),
  );
  await okAsync('sign permissions run before the connection check in order', async () => {
    const command = registry.commands.get('sign');
    const previousRcon = runtime.rconManager;
    runtime.rconManager = null;
    const run = async ({ grants, options = {} }) => {
      const ctx = makeCtx();
      ctx.grants = new Set(grants);
      ctx.userId = BOB;
      ctx.interaction.user.id = BOB;
      ctx.option = (name) => (name in options ? options[name] : null);
      ctx.reply = async () => null;
      let error = null;
      try {
        await command.execute(ctx);
      } catch (caught) {
        error = caught;
      }
      return error?.message ?? '';
    };
    try {
      patchGuildSetting(GUILD, 'entitySigns.allowPlayers', false, { actorId: ALICE });
      const signOptions = command.data.options.map((entry) => entry.name);
      const legacyRemoved = ['players', 'autobuild', 'edit', 'rebuild', 'clear', 'panel'].every((name) => !signOptions.includes(name));
      const hasSignsConfig = CONFIG_SECTIONS.signs?.fields?.some((field) => field.path === 'entitySigns.allowPlayers');
      if (!legacyRemoved || !hasSignsConfig) throw new Error(JSON.stringify({ signOptions, hasSignsConfig }));
      const off = await run({ grants: [ACCESS.PLAYER], options: { text: 'HI' } });
      const offSpacing = await run({ grants: [ACCESS.PLAYER], options: { text: 'HI', spacing: 4 } });
      const offProtect = await run({ grants: [ACCESS.PLAYER], options: { text: 'HI', protect: true } });
      const offNeon = await run({ grants: [ACCESS.PLAYER], options: { text: 'HI', colors: 'red,blue' } });
      const removeNoName = await run({ grants: [ACCESS.PLAYER], options: { remove: true } });
      patchGuildSetting(GUILD, 'entitySigns.allowPlayers', true, { actorId: ALICE });
      const neon = await run({ grants: [ACCESS.PLAYER], options: { text: 'HI', colors: 'red,blue' } });
      const neonNoText = await run({ grants: [ACCESS.PLAYER], options: { colors: 'red,blue' } });
      const neonSpacing = await run({ grants: [ACCESS.PLAYER], options: { text: 'HI', colors: 'red,blue', spacing: 2 } });
      const spacing = await run({ grants: [ACCESS.PLAYER], options: { text: 'HI', spacing: 4 } });
      const protect = await run({ grants: [ACCESS.PLAYER], options: { text: 'HI', protect: true } });
      const legacyFlags = await run({ grants: [ACCESS.ADMIN], options: { text: 'koba', spacing: 1, colors: 'red orange,yellow, red,green', preview: true, edit: true, players: true, panel: true } });
      const toggle = await run({ grants: [ACCESS.PLAYER], options: { players: true } });
      const staffNeon = await run({ grants: [ACCESS.ADMIN], options: { text: 'HI', colors: 'red,blue' } });
      const staffNeonSpacing = await run({ grants: [ACCESS.ADMIN], options: { text: 'HI', colors: 'red,blue', spacing: 2 } });
      const capDots = await run({ grants: [ACCESS.PLAYER], options: { text: 'WWWWWWWW' } });
      const badPixel = await run({ grants: [ACCESS.ADMIN], options: { text: 'I', pixel: 'bogus' } });
      const badName = await run({ grants: [ACCESS.ADMIN], options: { text: 'I', name: '!!!' } });
      const neonBadColor = await run({ grants: [ACCESS.ADMIN], options: { text: 'HI', colors: 'red' } });
      const noText = await run({ grants: [ACCESS.PLAYER], options: {} });
      const bareStaff = (() => {
        let opened = null;
        return (async () => {
          const ctx = makeCtx();
          ctx.grants = new Set([ACCESS.ADMIN]);
          ctx.option = () => null;
          ctx.reply = async () => null;
          ctx.panel = async (id) => { opened = id; return null; };
          await command.execute(ctx);
          return opened;
        })();
      })();
      const okAll =
        off.includes('Only staff can make signs') &&
        offSpacing.includes('Player signs use spacing 1-3 m') &&
        offProtect.includes('Only staff can protect a sign') &&
        offNeon.includes('Only staff can make neon signs') &&
        removeNoName.includes('Give the sign name') &&
        neon.includes('Only staff can make neon signs') &&
        neonNoText.includes('Only staff can make neon signs') &&
        neonSpacing.includes('Only staff can make neon signs') &&
        spacing.includes('Player signs use spacing 1-3 m') &&
        protect.includes('Only staff can protect a sign') &&
        legacyFlags.includes('not connected') &&
        toggle.includes('Give the sign text') &&
        staffNeon.includes('not connected') &&
        staffNeonSpacing.includes('not connected') &&
        capDots.includes('The limit is 80') &&
        badPixel.includes('Pick a dot type') &&
        badName.includes('saved sign needs a name') &&
        neonBadColor.includes('Give 2 to 5 colours') &&
        noText.includes('Give the sign text') &&
        (await bareStaff) === 'signs';
      if (!okAll) {
        throw new Error(JSON.stringify({ off, offSpacing, offProtect, offNeon, removeNoName, neon, neonNoText, neonSpacing, spacing, protect, legacyFlags, toggle, staffNeon, staffNeonSpacing, capDots, badPixel, badName, neonBadColor, noText }));
      }
    } finally {
      patchGuildSetting(GUILD, 'entitySigns.allowPlayers', false, { actorId: ALICE });
      runtime.rconManager = previousRcon;
    }
  });
  await okAsync('player sign ownership, cap and neon service gate run before the connection check', async () => {
    const dir = fs.mkdtempSync(pathJoin(tmpdir(), 'sign-perm-'));
    const database = new URL('../src/db/index.js', import.meta.url).href;
    const guilds = new URL('../src/db/repositories/guilds.js', import.meta.url).href;
    const entitySigns = new URL('../src/services/entity-signs.js', import.meta.url).href;
    const neonSigns = new URL('../src/services/zones/neon-signs.js', import.meta.url).href;
    const signCommand = new URL('../src/commands/sign.js', import.meta.url).href;
    const script = `
      import fs from 'node:fs';
      import path from 'node:path';
      const { initDatabase } = await import(${JSON.stringify(database)});
      initDatabase();
      const { ensureGuild, patchGuildSetting } = await import(${JSON.stringify(guilds)});
      const { saveEntitySign } = await import(${JSON.stringify(entitySigns)});
      const { createNeonSign } = await import(${JSON.stringify(neonSigns)});
      const { default: command } = await import(${JSON.stringify(signCommand)});
      const GUILD = 'g1';
      const ALICE = 'a1';
      const BOB = 'b1';
      ensureGuild({ id: GUILD, name: 'Sign Guild' });
      patchGuildSetting(GUILD, 'entitySigns.allowPlayers', true, { actorId: ALICE });
      const sign = (name, owner, id) => saveEntitySign({
        guildId: GUILD, name, text: 'I', shortname: 'stone-ore', spacing: 2,
        x: 0, y: 0, z: 0, ids: [id], pixels: [{ x: 1, y: 2, z: 3 }], ownerDiscordId: owner,
      });
      await sign('MY', ALICE, '111');
      await sign('B1', BOB, '112');
      await sign('B2', BOB, '113');
      const signsFile = path.join(path.dirname(path.resolve(process.env.DATABASE_PATH)), 'signs.json');
      fs.writeFileSync(signsFile, JSON.stringify({ signs: [{
        name: 'NEON', guildId: GUILD, text: 'A', zoneNames: [], dots: [],
        ownerDiscordId: ALICE, isAdmin: false,
      }] }));
      const run = async ({ user, options }) => {
        const ctx = {
          guildId: GUILD,
          userId: user,
          guild: { id: GUILD, name: 'Sign Guild' },
          interaction: { user: { id: user }, guildId: GUILD, deferred: false, replied: false },
          grants: new Set(),
          defer: async () => null,
          reply: async () => null,
          option: (name) => (name in options ? options[name] : null),
        };
        let error = null;
        try {
          await command.execute(ctx);
        } catch (caught) {
          error = caught;
        }
        return error?.message ?? '';
      };
      const otherEntity = await run({ user: BOB, options: { remove: true, name: 'MY' } });
      const ownEntity = await run({ user: ALICE, options: { remove: true, name: 'MY' } });
      const otherNeon = await run({ user: BOB, options: { remove: true, name: 'NEON' } });
      const missing = await run({ user: BOB, options: { remove: true, name: 'NOPE' } });
      const cap = await run({ user: BOB, options: { text: 'HI' } });
      let serviceNeon = '';
      try {
        await createNeonSign({
          guildId: GUILD, connection: null, signName: 'X', text: 'A',
          anchor: { x: 0, y: 0, z: 0 }, colors: 'red,blue',
        });
      } catch (caught) {
        serviceNeon = caught.message;
      }
      let serviceNeonDup = '';
      try {
        await createNeonSign({
          guildId: GUILD, connection: null, signName: 'NEON', text: 'A',
          anchor: { x: 0, y: 0, z: 0 }, colors: 'red,blue', isAdmin: true,
        });
      } catch (caught) {
        serviceNeonDup = caught.message;
      }
      console.log(JSON.stringify({ otherEntity, ownEntity, otherNeon, missing, cap, serviceNeon, serviceNeonDup }));
      const okAll =
        otherEntity.includes('only delete your own sign') &&
        ownEntity.includes('not connected') &&
        otherNeon.includes('only delete your own sign') &&
        missing.includes('No saved sign named') &&
        cap.includes('already have 2 saved signs') &&
        serviceNeon.includes('Only staff can make neon signs') &&
        serviceNeonDup.includes('already exists');
      process.exit(okAll ? 0 : 1);
    `;
    try {
      execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        env: { ...process.env, DATABASE_PATH: pathJoin(dir, 'bot.db') },
        cwd: process.cwd(),
        encoding: 'utf8',
        timeout: 30_000,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      throw new Error(error.stderr?.trim() || error.message);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  await okAsync('sign save failure cleanup reports remaining dots and neon cleanup deletes zones', async () => {
    const dir = fs.mkdtempSync(pathJoin(tmpdir(), 'sign-clean-'));
    const database = new URL('../src/db/index.js', import.meta.url).href;
    const guilds = new URL('../src/db/repositories/guilds.js', import.meta.url).href;
    const links = new URL('../src/db/repositories/links.js', import.meta.url).href;
    const runtimeUrl = new URL('../src/core/runtime.js', import.meta.url).href;
    const signCommand = new URL('../src/commands/sign.js', import.meta.url).href;
    const neonSigns = new URL('../src/services/zones/neon-signs.js', import.meta.url).href;
    const script = `
      import fs from 'node:fs';
      import path from 'node:path';
      const { initDatabase } = await import(${JSON.stringify(database)});
      initDatabase();
      const { ensureGuild, patchGuildSetting } = await import(${JSON.stringify(guilds)});
      const { upsertLink } = await import(${JSON.stringify(links)});
      const { runtime } = await import(${JSON.stringify(runtimeUrl)});
      const { default: command } = await import(${JSON.stringify(signCommand)});
      const { createNeonSign } = await import(${JSON.stringify(neonSigns)});
      const GUILD = 'g1';
      const ADMIN = 'a1';
      ensureGuild({ id: GUILD, name: 'Sign Guild' });
      patchGuildSetting(GUILD, 'entitySigns.allowPlayers', true, { actorId: ADMIN });
      upsertLink({ guildId: GUILD, userId: ADMIN, platform: 'xbox', gamertag: 'SignTester' });
      let failKills = false;
      let spawnId = 9000;
      const sent = [];
      const connection = {
        connected: true,
        async request(cmd) {
          sent.push(cmd);
          if (cmd === 'playerlist') return JSON.stringify([{ Name: 'SignTester', id: '1', Ping: 10, posi: '(0, 0, 0)' }]);
          if (cmd.startsWith('server.printrot ')) return '0';
          if (cmd.startsWith('entity.spawn ')) return 'server spawned stone-ore[' + (++spawnId) + '] at (0,0,0)';
          if (cmd.startsWith('entid kill ')) return failKills ? 'entity not found' : '';
          return '';
        },
      };
      runtime.rconManager = { connectionFor: () => connection };
      const run = async () => {
        const ctx = {
          guildId: GUILD, userId: ADMIN,
          guild: { id: GUILD, name: 'Sign Guild' },
          interaction: { user: { id: ADMIN }, guildId: GUILD, deferred: false, replied: false },
          grants: new Set(['admin']),
          defer: async () => null, reply: async () => null,
          option: (name) => ({ text: 'I', name: 'probe', protect: false }[name] ?? null),
        };
        try { await command.execute(ctx); return ''; } catch (caught) { return caught.message; }
      };
      const dir = path.dirname(path.resolve(process.env.DATABASE_PATH));
      fs.mkdirSync(path.join(dir, 'entity-signs.json'), { recursive: true });
      const saveFail = await run();
      const killed = sent.filter((cmd) => cmd.startsWith('entid kill ')).length;
      failKills = true;
      sent.length = 0;
      const cleanupFail = await run();
      const killTries = sent.filter((cmd) => cmd.startsWith('entid kill ')).length;
      const cleanupOk =
        saveFail.includes('not valid JSON') &&
        !saveFail.includes('could not be removed') &&
        killed === 11 &&
        cleanupFail.includes('11 dot(s) could not be removed') &&
        killTries === 11;
      sent.length = 0;
      fs.mkdirSync(path.join(dir, 'signs.json.tmp'), { recursive: true });
      let neonFail = '';
      try {
        await createNeonSign({
          guildId: GUILD, connection, signName: 'probe', text: '.',
          anchor: { x: 500, y: 500, z: 500 }, yaw: 0, colors: 'cyan,magenta', isAdmin: true,
        });
      } catch (caught) { neonFail = caught.message; }
      const zoneDeletes = sent.filter((cmd) => cmd.startsWith('zones.deletecustomzone ')).length;
      const neonOk = Boolean(neonFail) && !neonFail.includes('could not be removed') && zoneDeletes === 4;
      console.log(JSON.stringify({ saveFail, killed, cleanupFail, killTries, neonFail, zoneDeletes }));
      process.exit(cleanupOk && neonOk ? 0 : 1);
    `;
    try {
      execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        env: { ...process.env, DATABASE_PATH: pathJoin(dir, 'bot.db') },
        cwd: process.cwd(),
        encoding: 'utf8',
        timeout: 30_000,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      throw new Error(error.stderr?.trim() || error.message);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  const booth = boothGeometry({ playerX: 500, playerY: 35, playerZ: 900, widthTiles: 2, depthTiles: 1, heightTiles: 2, yawDegrees: 100 });
  ok('booth uses 3 m tiles and lifts half the height', booth.sizeX === 6 && booth.sizeY === 6 && booth.sizeZ === 3 && booth.y === 38 && booth.yaw === 90);
  const boothInfo = parseBoothInfo(
    'Name [booth_q1] Enabled [True] Position [(500.00, 36.50, 900.00)] Size [(3.00, 3.00, 3.00)] Type [Box] Player Damage [False] NPC Damage [False] Radiation Damage [0] Player Building Damage [False] Allow Building [False] Show Area [True] Color [(0.00, 255.00, 255.00)] Show Chat Message [True] Enter Message [[BOOTH:q1] Welcome to q1] Leave Message [[BOOTH_LEAVE:q1] You left q1]',
  );
  ok(
    'booth info parses position, size and both markers',
    boothInfo?.position?.y === 36.5 &&
      boothInfo?.size?.z === 3 &&
      boothInfo?.type === 'Box' &&
      boothInfo?.enterMessage === '[BOOTH:q1] Welcome to q1' &&
      boothInfo?.leaveMessage === '[BOOTH_LEAVE:q1] You left q1',
  );
  ok(
    'booth marker reads a friendly enter and leave line',
    parseBoothMarker('Welcome to q1 [BOOTH:q1]')?.name === 'q1' &&
      parseBoothMarker('Welcome to q1 [BOOTH:q1]')?.leaving === false &&
      parseBoothMarker('You left q1 [BOOTH_LEAVE:q1]')?.leaving === true &&
      parseBoothMarker('hello') === null,
  );
  ok('missing booth zone is reported as null', parseBoothInfo('[CustomZoneInfo] Could not find zone [booth_q1]') === null);
  ok(
    'a booth can be made at an exact size in metres',
    (() => {
      const plan = buildBoothCommands({ boothName: 'q1', playerX: 10, playerY: 5, playerZ: 20, sizeMetres: '2.7x4x3' });
      return plan.commands[0].includes('(10,6.5,20) 0 Box (2.7,3,4)') && plan.geometry.sizeX === 2.7 && plan.geometry.sizeZ === 4;
    })(),
  );
  ok(
    'a kit name is never read as a teleport destination',
    boothDestination({ actionType: 'both', actionData: 'freekit', teleportData: null }) === null &&
      boothDestination({ actionType: 'both', actionData: 'freekit', teleportData: '10,20,30' }) === '10,20,30' &&
      boothDestination({ actionType: 'teleport', actionData: '1,2,3', teleportData: null }) === '1,2,3',
  );
  ok(
    'exact metre size reads width, depth and height',
    parseMetres('2.7x4x3').sizeX === 2.7 &&
      parseMetres('2.7x4x3').sizeZ === 4 &&
      parseMetres('2.7x4x3').sizeY === 3 &&
      (() => { try { parseMetres('0.1x3x3'); return false; } catch { return true; } })(),
  );
  const backPlan = buildReturnBoxCommands({ boothName: 'q1', playerX: 700, playerY: 40, playerZ: 800, color: '#FF0000' });
  ok(
    'return box is a red Box with clean text and no marker',
    backPlan.zoneName === 'booth_q1_back' &&
      backPlan.commands[0].includes('(700,41.5,800) 0 Box (3,3,3)') &&
      backPlan.commands.some((command) => command.includes('color (255,0,0)')) &&
      backPlan.commands.some((command) => command.includes('entermessage "Back to q1"')) &&
      !backPlan.commands.some((command) => command.includes('BOOTH') || command.includes('<#000000>')),
  );
  ok(
    'back marker is read as a return, not a leave',
    parseBoothMarker('Back to q1 [BOOTH_BACK:q1]')?.back === true &&
      parseBoothMarker('Back to q1 [BOOTH_BACK:q1]')?.leaving === false &&
      parseBoothMarker('Welcome to q1 [BOOTH:q1]')?.back === false,
  );
  const boothBox = { x: 0, y: 3, z: 0, yaw: 0, sizeX: 3, sizeY: 3, sizeZ: 3 };
  ok(
    'booth point test accepts inside and rejects outside',
    pointInBooth(boothBox, { x: 0, y: 3, z: 0 }) && !pointInBooth(boothBox, { x: 9, y: 3, z: 0 }),
  );
  ok(
    'booth point test rejects a player on the step outside',
    !pointInBooth(boothBox, { x: 2.2, y: 3, z: 0 }) &&
      !pointInBooth(boothBox, { x: 0, y: 3, z: -2.2 }) &&
      pointInBooth(boothBox, { x: 1.6, y: 3.4, z: 0 }),
  );
  const boothPlan = buildBoothCommands({ boothName: 'q1', playerX: 500, playerY: 35, playerZ: 900, color: '#00FFFF', actionType: 'queue' });
  ok(
    'booth plan is a Box with clean chat lines and no marker',
    boothPlan.commands[0].includes('Box (3,3,3)') &&
      boothPlan.commands.some((command) => command.includes('entermessage "Welcome to q1"')) &&
      boothPlan.commands.some((command) => command.includes('leavemessage "You left q1"')) &&
      !boothPlan.commands.some((command) => command.includes('BOOTH') || command.includes('<#000000>')),
  );
  ok(
    'grid snap rounds the booth to the 3 m grid',
    snapToGrid(100.4) === 99 && snapToGrid(100.6) === 102 && snapToGrid(-4.4) === -3,
  );
  ok(
    'booth forward and right follow the box turn',
    (() => {
      const near = (a, b) => Math.abs(a - b) < 1e-9;
      const f0 = boothDirectionOffset(0, 1, 0);
      const r0 = boothDirectionOffset(0, 0, 1);
      const f90 = boothDirectionOffset(90, 1, 0);
      const r90 = boothDirectionOffset(90, 0, 1);
      return (
        near(f0.dx, 0) && near(f0.dz, 1) && near(r0.dx, 1) && near(r0.dz, 0) &&
        near(f90.dx, 1) && near(f90.dz, 0) && near(r90.dx, 0) && near(r90.dz, -1)
      );
    })(),
  );
  ok(
    'grid snap follows the guild offset and keeps an aligned booth still',
    snapToGrid(100.4, 0.3) === 99.3 && snapToGrid(355.3, 1.3) === 355.3 && snapToGrid(-129.82, -0.82) === -129.82,
  );
  const domePlan = buildDomeCommands({ domeName: 'smoke', x: 0, y: 50, z: 0, baseRadius: 5, colors: ['#FFFFFF', '#00FFFF', '#0055FF'], ringStep: 2, portal: { name: 'smoke' } });
  ok(
    'dome has three shells and one chat-enabled outer shell',
    domePlan.rings.length === 3 && domePlan.commands.filter((command) => command.includes('showchatmessage 1')).length === 1,
  );

  const rconBatch = splitRconCommands('say hello; server.save\n/quit\n\n');
    ok(
    'event spawns are listed in the test checklist',
    fs.readFileSync(pathJoin(process.cwd(), 'docs/TEST-CHECKLIST.md'), 'utf8').includes('Event spawns'),
  );
  ok(
    'a dead PvE channel falls back to the main killfeed',
    (() => {
      const channels = { killfeed: 'main', pveFeed: 'pve' };
      const npc = killfeedChannelCandidates({ channels }, true);
      const pvp = killfeedChannelCandidates({ channels }, false);
      return (
        npc[0] === 'pve' &&
        npc[1] === 'main' &&
        npc.length === 2 &&
        pvp.length === 1 &&
        pvp[0] === 'main' &&
        killfeedChannelCandidates({ channels: { killfeed: null, pveFeed: 'pve' } }, true)[0] === 'pve' &&
        killfeedChannelCandidates({ channels: {} }, true).length === 0
      );
    })(),
  );
  ok(
    'queued console replies print as text, not object Object',
    zoneReplyText({ command: 'kit list', reply: '[KITMANAGER] Kit list' }) === '[KITMANAGER] Kit list' &&
      zoneReplyText('plain') === 'plain' &&
      zoneReplyText(null) === '' &&
      zoneReplyText({ command: 'x' }) === '',
  );
  ok(
    'rcon batch splits lines and semicolons and drops the slash', rconBatch.length === 3 && rconBatch[2] === 'quit');
  ok(
    'rcon batch flags only destructive commands',
    destructiveCommands(rconBatch).join(',') === 'quit' &&
      destructiveCommands(splitRconCommands('kickall\nclearinventory')).length === 2 &&
      destructiveCommands(splitRconCommands('say hello\nserver.save')).length === 0,
  );
  ok(
    'rcon batch marks console error replies as failed',
    consoleReplyFailed('[CreateCustomZone] Cannot create zone: Input a size greater than 1 (on each side)!') &&
      consoleReplyFailed('[EditCustomZone] Could not find zone [TARGETS]') &&
      !consoleReplyFailed('[CreateCustomZone] Successfully created zone [arena_targets]') &&
      !consoleReplyFailed(''),
  );
  await okAsync('rcon batch counts refused commands as failed', async () => {
    const fake = {
      connected: true,
      request: async (command) =>
        command.startsWith('zones.createcustomzone')
          ? '[CreateCustomZone] Cannot create zone: Input a size greater than 1 (on each side)!'
          : '[EditCustomZone] Successfully changed [showarea]',
    };
    const body = await runRconBatch({
      guildId: 'smoke-rcon-batch',
      connection: fake,
      commands: ['zones.createcustomzone "T" (x,y,z) 0 Sphere 3 0 0 0 0 0', 'zones.editcustomzone "T" showarea 1'],
    });
    const data = body.embeds[0].toJSON();
    return (
      String(data.title).includes('1 of 2 failed') &&
      String(data.description).includes('✅') &&
      String(data.description).includes('❌') &&
      !/<a?:[A-Za-z0-9_]+:\d+>/.test(String(data.description))
    );
  });
  ok(
    'rcon flags server and global aliases in any case',
    ['global.quit', 'server.stop', 'SERVER.KICKALL', 'global.clearinventory', 'server.restart'].every((command) =>
      destructiveCommands([command]).length === 1,
    ) && destructiveCommands(['say quit', 'playerlist']).length === 0,
  );
  ok(
    'rcon flags data and player deletes',
    ['kit delete freekit', 'zones.deletecustomzone "booth1"', 'entity.deleteby Bob', 'global.killplayer Bob', 'construct.nukebuilding 12']
      .every((command) => destructiveCommands([command]).length === 1) &&
      destructiveCommands(['kit list', 'zones.listcustomzones', 'entity.spawn', 'say kit delete']).length === 0,
  );
  const rconToken = createPendingBatch({ guildId: 'g', userId: 'u', commands: rconBatch });
  const rconPending = takePendingBatch({ guildId: 'g', userId: 'u', token: rconToken });
  let rconReuse = false;
  try {
    takePendingBatch({ guildId: 'g', userId: 'u', token: rconToken });
  } catch {
    rconReuse = true;
  }
  ok('rcon confirmation is single use', rconPending.commands.length === 3 && rconReuse);

  await okAsync('booth create, nudge, entry, delete and coord fallback', async () => {
    // Never touch data/booths.json from a test run.
    const previousFile = process.env.BOOTHS_FILE;
    // A folder per run also isolates booth-grid.json from an old run.
    const boothFolder = pathJoin(tmpdir(), `astro-booths-smoke-${process.pid}`);
    process.env.BOOTHS_FILE = pathJoin(boothFolder, 'booths.json');
    const zoneCommands = [];
    // The booth finds its player from the live list, so the list must move too.
    let online = [{ displayname: 'SmokePlayer', posi: '(500,35,900)' }];
    const fake = {
      connected: true,
      request: async (command) => {
        if (command === 'playerlist') return JSON.stringify(online);
        zoneCommands.push(command);
        return '[CreateCustomZone] Successfully created zone';
      },
    };

    try {
      const booth = await createBoxBooth({
        guildId: 'smoke-booth',
        connection: fake,
        boothName: 'smoke',
        playerX: 500,
        playerY: 35,
        playerZ: 900,
        color: 'cyan',
        actionType: 'queue',
      });
      if (booth.y !== 36.5 || booth.sizeX !== 3) throw new Error(`bad geometry y=${booth.y} sizeX=${booth.sizeX}`);
      if (zoneCommands.filter((command) => command.includes('zones.createcustomzone')).length !== 1) {
        throw new Error('create must send one zone command');
      }

      const nudged = await nudgeBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'smoke', dx: 0.5, dyaw: 1 });
      if (nudged.x !== 500.5 || nudged.yaw !== 1) throw new Error('nudge was not saved');

      saveHome({ guildId: 'smoke-booth', userId: 'home-user', x: 10.5, y: 20, z: 30.25 });
      const savedHome = getHome('smoke-booth', 'home-user');
      if (savedHome?.x !== 10.5 || savedHome?.y !== 20 || savedHome?.z !== 30.25) throw new Error('home was not saved');

      const entry = await handleBoothEntry({ guildId: 'smoke-booth', connection: fake, boothName: 'smoke', gamertag: 'SmokePlayer' });
      if (entry.action !== 'queued' || boothOccupants('smoke-booth', 'smoke')[0] !== 'SmokePlayer') {
        throw new Error(`queue entry failed: ${entry.action ?? entry.reason}`);
      }
      const savedBooth = (await readBooths()).booths.find((booth) => booth.guildId === 'smoke-booth' && booth.name === 'smoke');
      if (savedBooth?.lastEntry?.action !== 'queued' || savedBooth.lastEntry.gamertag !== 'SmokePlayer') {
        throw new Error('last entry was not saved');
      }
      if ((savedBooth.entryHistory ?? []).length !== 1) throw new Error('entry history was not saved');
      online = [];
      await handleBoothEntry({ guildId: 'smoke-booth', connection: fake, boothName: 'smoke', leaving: true });
      online = [{ displayname: 'SmokePlayer', posi: '(500,35,900)' }];
      if (boothOccupants('smoke-booth', 'smoke').length !== 0) throw new Error('leave did not clear the booth');
      const afterLeave = (await readBooths()).booths.find((booth) => booth.guildId === 'smoke-booth' && booth.name === 'smoke');
      if (afterLeave?.lastEntry?.action !== 'queued') throw new Error('a leave replaced the last entry');

      // Typed marker text is stripped before it reaches the console.
      zoneCommands.length = 0;
      const cleanText = await setBoothMessages({
        guildId: 'smoke-booth',
        connection: fake,
        boothName: 'smoke',
        enterText: 'Hi there [BOOTH:smoke]<#000000>',
        leaveText: 'Bye now [BOOTH_LEAVE:smoke]',
      });
      const messageCommands = zoneCommands.filter((command) => command.includes('message'));
      if (
        cleanText.enterText !== 'Hi there' ||
        cleanText.leaveText !== 'Bye now' ||
        !messageCommands.some((command) => command.includes('entermessage "Hi there"')) ||
        !messageCommands.some((command) => command.includes('leavemessage "Bye now"')) ||
        messageCommands.some((command) => command.includes('BOOTH') || command.includes('<#000000>'))
      ) {
        throw new Error(`saved messages leaked a marker: ${messageCommands.join(' | ')}`);
      }

      const targeted = await setBoothDestination({ guildId: 'smoke-booth', connection: fake, boothName: 'smoke', x: 620.25, y: 35, z: 910.5 });
      if (targeted.actionType !== 'teleport' || targeted.actionData !== '620.25,35,910.5') {
        throw new Error(`destination not saved: ${targeted.actionType} ${targeted.actionData}`);
      }

      const cleared = await clearBoothDestination({ guildId: 'smoke-booth', connection: fake, boothName: 'smoke' });
      if (cleared.actionType !== 'queue' || cleared.teleportData !== null) {
        throw new Error(`clear did not remove the teleport: ${cleared.actionType} ${cleared.teleportData}`);
      }

      const combined = await createBoxBooth({
        guildId: 'smoke-booth',
        connection: fake,
        boothName: 'both',
        playerX: 500,
        playerY: 35,
        playerZ: 900,
        color: 'green',
        kitName: 'smoke-kit',
        teleport: true,
      });
      if (combined.actionType !== 'both' || combined.kitName !== 'smoke-kit') {
        throw new Error(`kit+teleport booth not saved: ${combined.actionType} ${combined.kitName}`);
      }

      const combinedTarget = await setBoothDestination({ guildId: 'smoke-booth', connection: fake, boothName: 'both', x: 700, y: 40, z: 800 });
      if (combinedTarget.actionType !== 'both' || combinedTarget.teleportData !== '700,40,800') {
        throw new Error(`kit+teleport destination lost the kit: ${combinedTarget.actionType}`);
      }

      const combinedEntry = await handleBoothEntry({ guildId: 'smoke-booth', connection: fake, boothName: 'both', gamertag: 'SmokePlayer' });
      if (combinedEntry.action !== 'teleported') throw new Error(`combined entry did not teleport: ${combinedEntry.action ?? combinedEntry.reason}`);
      if (zoneCommands.filter((command) => command.startsWith('global.teleportpos (') && command.includes('700,40,800')).length !== 1) {
        throw new Error('combined booth sent no teleport command');
      }

      // --- return path, teleport guard, sweep, snap and style ---------------
      await createBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'rd', playerX: 100, playerY: 10, playerZ: 100 });
      await setBoothDestination({ guildId: 'smoke-booth', connection: fake, boothName: 'rd', x: 300, y: 12, z: 300 });
      const withBack = await placeReturnBoxHere({
        guildId: 'smoke-booth',
        connection: fake,
        boothName: 'rd',
        playerX: 320,
        playerY: 12,
        playerZ: 320,
      });
      if (withBack.returnBox?.zoneName !== 'booth_rd_back') throw new Error('return box was not saved');

      zoneCommands.length = 0;
      online = [{ displayname: 'SmokePlayer', posi: '(320,13,320)' }];
      const backRun = await handleBoothReturn({ guildId: 'smoke-booth', connection: fake, boothName: 'rd' });
      const backTeleports = zoneCommands.filter(
        (command) => command.startsWith('global.teleportpos (') && command.includes('"SmokePlayer"'),
      );
      if (backRun.entries.length !== 1 || backTeleports.length !== 1 || !backTeleports[0].includes('(100,11.5,100)')) {
        throw new Error(`return box did not send the player back: ${backTeleports.join(' | ')}`);
      }

      // The guard stops the booth from sending the returned player out again.
      online = [{ displayname: 'SmokePlayer', posi: '(100,11,100)' }];
      const afterReturn = await handleBoothEntry({ guildId: 'smoke-booth', connection: fake, boothName: 'rd' });
      const bounced = zoneCommands.filter((command) => command.includes('global.teleportpos') && command.includes('300,12,300'));
      if (afterReturn.action !== 'returned' || bounced.length !== 0) {
        throw new Error(`the return guard failed: ${afterReturn.action}`);
      }

      // Two booths, two players with no cached point: one shared lookup must
      // not starve the second booth.
      await createBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'fairA', playerX: 100, playerY: 10, playerZ: 100 });
      await createBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'fairB', playerX: 300, playerY: 10, playerZ: 300 });
      const fairPoints = { FairOne: '(100,11,100)', FairTwo: '(300,11,300)' };
      const fairFake = {
        connected: true,
        request: async (command) => {
          if (command === 'playerlist') return JSON.stringify([{ displayname: 'FairOne' }, { displayname: 'FairTwo' }]);
          const match = String(command).match(/server\.printpos "([^"]+)"/);
          if (match) return fairPoints[match[1]] ?? '';
          return '[CustomZone] ok';
        },
      };
      const fair = await sweepBooths({ guildId: 'smoke-booth', connection: fairFake });
      if (fair.entries < 2) throw new Error(`one shared lookup starved a booth: ${fair.entries}`);
      if (!boothOccupants('smoke-booth', 'fairA').includes('FairOne') || !boothOccupants('smoke-booth', 'fairB').includes('FairTwo')) {
        throw new Error('both booths did not mark their player');
      }

      // The first sweep after a restart marks players inside without actions.
      await createBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'seed', playerX: 10, playerY: 10, playerZ: 10 });
      await setBoothDestination({ guildId: 'smoke-booth', connection: fake, boothName: 'seed', x: 50, y: 12, z: 50 });
      online = [{ displayname: 'SmokePlayer', posi: '(10,11,10)' }];
      zoneCommands.length = 0;
      const seeded = await sweepBooths({ guildId: 'smoke-booth', connection: fake, seedOnly: true });
      if (seeded.entries !== 0 || zoneCommands.some((command) => command.includes('global.teleportpos'))) {
        throw new Error('the first sweep after a restart ran an entry action');
      }
      if (!boothOccupants('smoke-booth', 'seed').includes('SmokePlayer')) throw new Error('the seed sweep did not mark the player inside');
      const afterSeed = await sweepBooths({ guildId: 'smoke-booth', connection: fake });
      if (afterSeed.entries !== 0) throw new Error('a player already marked inside ran an action again');

      // Walking out frees the slot, and the sweep runs the return box again.
      online = [];
      await sweepBooths({ guildId: 'smoke-booth', connection: fake });
      if (boothOccupants('smoke-booth', 'rd').length !== 0) throw new Error('sweep did not clear the booth after a leave');
      online = [{ displayname: 'SmokePlayer', posi: '(320,13,320)' }];
      zoneCommands.length = 0;
      const swept = await sweepBooths({ guildId: 'smoke-booth', connection: fake });
      if (swept.entries < 1 || !zoneCommands.some((command) => command.startsWith('global.teleportpos (') && command.includes('(100,11.5,100)'))) {
        throw new Error('sweep did not run the return box');
      }

      await createBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'grid', playerX: 100.4, playerY: 10, playerZ: 100.6 });
      // The first snap saves the line from the box and does not move it.
      const line = await snapBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'grid' });
      if (!line.savedGrid || line.moved || line.booth.x !== 100.4) {
        throw new Error(`first snap must save the line: moved=${line.moved} saved=${Boolean(line.savedGrid)}`);
      }
      await createBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'grid2', playerX: 101.7, playerY: 10, playerZ: 101.0 });
      const snapped = await snapBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'grid2', confirm: true });
      if (!snapped.moved || snapped.booth.x !== 100.4 || snapped.booth.z !== 100.6) {
        throw new Error(`snap failed: ${snapped.booth.x},${snapped.booth.z}`);
      }
      const again = await snapBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'grid2' });
      if (again.moved) throw new Error('a second snap moved a booth already on the grid');

      // A jump over 0.9 m waits for a second press.
      await createBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'far', playerX: 104.6, playerY: 10, playerZ: 100.6 });
      const blocked = await snapBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'far' });
      if (!blocked.needsConfirm || blocked.moved) throw new Error('a big snap must wait for confirmation');
      const forced = await snapBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'far', confirm: true });
      if (!forced.moved || forced.booth.x !== 103.4) throw new Error(`a confirmed snap did not move: ${forced.booth.x}`);
      await deleteBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'grid2' });
      await deleteBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'far' });

      const styled = await setBoothStyle({
        guildId: 'smoke-booth',
        connection: fake,
        boothName: 'grid',
        color: 'orange',
        sizeMetres: '2.7x4x3',
      });
      if (styled.color !== '#ffa500' || styled.sizeX !== 2.7 || styled.sizeZ !== 4 || styled.sizeY !== 3 || styled.y !== 11.5) {
        throw new Error(`style failed: ${styled.color} ${styled.sizeX}x${styled.sizeZ}x${styled.sizeY} y=${styled.y}`);
      }

      online = [];
      await deleteBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'both' });
      await deleteBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'smoke' });
      await deleteBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'rd' });
      await deleteBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'seed' });
      await deleteBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'fairA' });
      await deleteBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'fairB' });
      await deleteBoxBooth({ guildId: 'smoke-booth', connection: fake, boothName: 'grid' });
      if ((await readBooths()).booths.length !== 0) throw new Error('delete did not clear booths.json');
    } finally {
      await rm(boothFolder, { recursive: true, force: true }).catch(() => null);
      if (previousFile === undefined) delete process.env.BOOTHS_FILE;
      else process.env.BOOTHS_FILE = previousFile;
    }
  });

  // --- history and timeline ---------------------------------------------
  const historyService = await import('../src/services/history-service.js');
  const historyGuild = 'smoke-history';
  const nowMs = Date.now();

  historyService.recordWipeSnapshot({
    guildId: historyGuild,
    label: 'Smoke wipe',
    wipedAt: nowMs - 1_000,
    topPlayers: [
      { userId: 'smoke-top-1', score: 1200 },
      { userId: 'smoke-top-2', score: 900 },
      { userId: 'smoke-top-3', score: 700 },
      { userId: 'smoke-top-4', score: 500 },
    ],
    topClan: { name: 'Smoke Clan', tag: 'SMK' },
    topScore: 1200,
    totalKills: 4321,
  });

  const wipePage = historyService.historyPage({ guildId: historyGuild, filter: 'wipe', days: 365 });
  ok(
    'wipe snapshot lands on the server timeline with clan, score and kills',
    wipePage.total === 1 &&
      wipePage.entries[0].title.includes('Smoke wipe') &&
      wipePage.entries[0].summary.includes('SMK') &&
      wipePage.entries[0].summary.includes('4,321'),
    JSON.stringify(wipePage.entries),
  );

  const personalPage = historyService.historyPage({ guildId: historyGuild, userId: 'smoke-top-1', filter: 'all', days: 365 });
  ok(
    'player card keeps the podium and the peak Astro Score',
    personalPage.summary.podiums === 1 && personalPage.summary.peakAstroScore === 1200,
    JSON.stringify(personalPage.summary),
  );

  historyService.recordEventWin({
    guildId: historyGuild,
    type: 'jackpot',
    title: 'Jackpot smoke win',
    summary: 'Won the smoke jackpot.',
    userId: 'smoke-top-1',
    prize: 5000,
    occurredAt: nowMs,
  });
  historyService.recordMilestone({
    guildId: historyGuild,
    userId: 'smoke-top-1',
    kind: 'badge',
    title: 'Old badge',
    summary: 'Older than 30 days.',
    occurredAt: nowMs - 40 * 86_400_000,
  });

  const jackpotPage = historyService.historyPage({ guildId: historyGuild, filter: 'jackpot', days: 90 });
  const shortPage = historyService.historyPage({ guildId: historyGuild, filter: 'all', days: 30 });
  ok(
    'filters and timeframes select the right rows',
    jackpotPage.entries.some((entry) => entry.title === 'Jackpot smoke win') &&
      shortPage.entries.every((entry) => entry.title !== 'Old badge'),
    JSON.stringify({ jackpot: jackpotPage.total, short: shortPage.total }),
  );

  const stale = historyService.recordMilestone({
    guildId: historyGuild,
    userId: 'smoke-top-1',
    title: 'Stale entry',
    summary: 'Outside the one-year window.',
  });
  getDb()
    .prepare('UPDATE history_entries SET created_at = ? WHERE id = ?')
    .run(nowMs - 400 * 86_400_000, stale.id);
  const pruned = historyService.pruneHistory({ now: nowMs });
  const staleLeft = historyService.historyPage({ guildId: historyGuild, filter: 'all', days: 365 }).entries;
  ok(
    'daily cleanup drops records older than one year',
    pruned >= 1 && !staleLeft.some((entry) => entry.title === 'Stale entry'),
    `pruned=${pruned}`,
  );

  for (let index = 0; index < 7; index += 1) {
    historyService.recordMilestone({
      guildId: GUILD,
      userId: 'smoke-hist-user',
      kind: 'milestone',
      title: `Smoke milestone ${index}`,
      summary: 'Test milestone.',
      occurredAt: nowMs - index * 1_000,
    });
  }

  const historyPanel = await registry.panels.get('history').render({ ctx: makeCtx(), params: { userId: 'smoke-hist-user' } });
  const historyEmbed = historyPanel.embeds[0].data ?? historyPanel.embeds[0];
  const historyComponents = historyPanel.components.flatMap((actionRow) => actionRow.components);
  ok(
    'history panel shows the summary, six rows and its controls',
    historyEmbed.fields?.length === 4 &&
      (historyEmbed.description.match(/Smoke milestone/g) ?? []).length === 6 &&
      historyComponents.filter((component) => component.data?.type === 2).length === 5,
    JSON.stringify({
      fields: historyEmbed.fields,
      rows: (historyEmbed.description.match(/Smoke milestone/g) ?? []).length,
      buttons: historyComponents.filter((component) => component.data?.type === 2).length,
    }),
  );

  const timelinePanel = await registry.panels.get('timeline').render({ ctx: makeCtx(), params: {} });
  const timelineButtons = timelinePanel.components.flatMap((actionRow) => actionRow.components);
  ok(
    'timeline panel offers filters, three timeframes and pages',
    timelineButtons.some((component) => component.data?.type === 3 && component.data?.placeholder === 'Filter this history') &&
      timelineButtons.filter((component) => component.data?.type === 2).length === 5 &&
      timelineButtons.some((component) => String(component.data?.custom_id ?? '').includes('ab:history:server:')),
    JSON.stringify(timelineButtons.map((component) => component.data?.custom_id)),
  );

  const historyHandler = registry.components.get('history');
  const pageCtx = makeCtx();
  pageCtx.isComponent = true;
  pageCtx.args = ['server', '', 'page', '365', 'all', '2'];
  await historyHandler.execute(pageCtx);
  ok(
    'page button opens the requested page of the server view',
    pageCtx.panelCalls[0]?.id === 'timeline' && pageCtx.panelCalls[0]?.params?.page === 2,
    JSON.stringify(pageCtx.panelCalls),
  );

  const { featuresPayload, wikiPayload, PANEL_DEFINITIONS: panelDefinitions } = await import('../src/services/panel-deploy.js');
  const featureButtons = featuresPayload().components.flatMap((actionRow) => actionRow.components);
  ok(
    'features hub has a History & Timeline button',
    featureButtons.some(
      (component) =>
        component.data?.label === 'History & Timeline' && String(component.data?.custom_id ?? '').includes('timeline'),
    ),
    JSON.stringify(featureButtons.map((component) => component.data?.label)),
  );
  const featureData = featuresPayload().embeds[0].data ?? featuresPayload().embeds[0];
  const featureText = [featureData.description, ...featureData.fields.map((field) => `${field.name}\n${field.value}`)].join('\n');
  ok(
    'features guide lists signs, placeholders, Combat Lock, teleports and Dial-A-Ride',
    footerHas(featureData.footer.text, 'v17') &&
      /Server, Global, Support and Staff categories/i.test(featureText) &&
      /entity and neon signs/i.test(featureText) &&
      /\/placeholders/.test(featureText) &&
      /PvP/i.test(featureText) &&
      /PvE/i.test(featureText) &&
      /Combat Lock/i.test(featureText) &&
      /Team TP/i.test(featureText) &&
      /Dial-A-Ride/i.test(featureText),
    featureText.slice(0, 300),
  );
  ok(
    'public features guide hides white-label, developer commands and preview tools',
    !/white-label/i.test(featureText) &&
      !/\/dev\b/i.test(featureText) &&
      !/\/superadmin-panel\b/i.test(featureText) &&
      !/developer only/i.test(featureText) &&
      !/Astro Staff & Dev/i.test(featureText) &&
      !/bot-previews/i.test(featureText) &&
      !/\/preview\b/i.test(featureText) &&
      !/\/deploy-panels\b/i.test(featureText),
    featureText.slice(-600),
  );
  const wikiData = wikiPayload().embeds[0].data ?? wikiPayload().embeds[0];
  const wikiText = [wikiData.description, ...wikiData.fields.map((field) => `${field.name}\n${field.value}`)].join('\n');
  ok(
    'wiki guide lists features, signs, placeholders, Combat Lock and teleports',
    footerHas(wikiData.footer.text, 'v9') &&
      !/white-label/i.test(wikiText) &&
      !/\/dev\b/i.test(wikiText) &&
      !/\/superadmin-panel\b/i.test(wikiText) &&
      /\/features/.test(wikiText) &&
      /entity and neon signs/i.test(wikiText) &&
      /\/placeholders/.test(wikiText) &&
      /PvP/i.test(wikiText) &&
      /PvE/i.test(wikiText) &&
      /Mystery Box/.test(wikiText) &&
      /Combat Lock/i.test(wikiText) &&
      /Team Summon/i.test(wikiText) &&
      /Dial-A-Ride/i.test(wikiText) &&
      /Event Engine/i.test(wikiText) &&
      /Quick Chat/i.test(wikiText),
    wikiText.slice(0, 300),
  );
  ok(
    'features and wiki cards refresh posted panels',
    panelDefinitions.features.revision === 17 && panelDefinitions.wiki.revision === 9,
    `${panelDefinitions.features.revision}/${panelDefinitions.wiki.revision}`,
  );
  ok(
    'new commands are registered for /commands and /features',
    ['features', 'player-panel', 'claim', 'config', 'placeholders', 'sign'].every((name) =>
      registry.commands.has(name),
    ),
    JSON.stringify(
      ['features', 'player-panel', 'claim', 'config', 'placeholders', 'sign'].filter(
        (name) => !registry.commands.has(name),
      ),
    ),
  );
  const { COMMAND_HIGHLIGHTS } = await import('../src/commands/commands.js');
  ok(
    'commands guide highlights the new tools and panels',
    ['features', 'player-panel', 'claim', 'config', 'placeholders', 'sign', 'zonehud', 'preview', 'mod-panel', 'admin-panel', 'deploy-panels'].every((name) =>
      COMMAND_HIGHLIGHTS.some((entry) => entry.name === name) && registry.commands.has(name),
    ),
    JSON.stringify(COMMAND_HIGHLIGHTS.map((entry) => entry.name)),
  );
  ok(
    'features guide covers panels, live queues, Zone HUDs and prune',
    /Player Panel/i.test(featureText) &&
      /Staff Panel/i.test(featureText) &&
      /Admin Panel/i.test(featureText) &&
      /Owner Panel/i.test(featureText) &&
      /read-only/i.test(featureText) &&
      /serverinfo/i.test(featureText) &&
      /Custom Zone HUD/i.test(featureText) &&
      /\/zonehud/.test(featureText) &&
      /Update & prune/i.test(featureText),
    featureText.slice(0, 300),
  );
  ok(
    'embed text uses plain emoji and never custom emoji ids in notifications',
    (() => {
      const embed = buildEmbed({
        title: '📣 Announcements',
        description: '🎟️ Ticket and ⚙️ settings <:astro_analytics:123>',
        fields: [{ name: '✨ Feature', value: '📸 Previews' }],
      });
      const data = embed.toJSON();
      const text = [data.title, data.description, ...(data.fields ?? []).map((field) => `${field.name}\n${field.value}`)].join('\n');
      return (
        !/<a?:[A-Za-z0-9_]+:\d+>/.test(text) &&
        /📣/.test(text) &&
        /🎟️/.test(text) &&
        /📉/.test(text) &&
        /⚙️/.test(text) &&
        /📸/.test(text)
      );
    })(),
  );

  const commandsMember = {
    id: ALICE,
    displayName: 'Alice',
    user: { id: ALICE, username: 'alice' },
    roles: { cache: new Map() },
    permissions: { has: () => true },
  };
  const allTierGrants = new Set(['player', 'team', 'staff', 'admin', 'restricted', 'developer', 'official']);
  const commandsReplies = [];
  const commandsCtx = makeCtx();
  commandsCtx.member = commandsMember;
  commandsCtx.grants = allTierGrants;
  commandsCtx.reply = async (payload) => commandsReplies.push(payload);
  await registry.commands.get('commands').execute(commandsCtx);
  const commandsMenu = commandsReplies[0]?.components
    ?.flatMap((actionRow) => actionRow.toJSON?.().components ?? actionRow.components ?? [])
    .find((component) => component.custom_id?.startsWith('ab:commands:'));
  ok(
    'commands panel has All, Player, Staff, Admin and Restricted filter options',
    JSON.stringify((commandsMenu?.options ?? []).map((option) => option.value)) ===
      JSON.stringify(['all', 'player', 'staff', 'admin', 'restricted']),
    JSON.stringify(commandsMenu),
  );
  const compactFields = commandsReplies[0]?.embeds?.[0]?.data?.fields ?? [];
  const compactText = compactFields.map((field) => `${field.name}\n${field.value}`).join('\n');
  const commandMenuText = JSON.stringify(commandsMenu ?? {});
  ok(
    'public commands embed hides white-label and all developer commands',
    !/\/dev\b/.test(compactText) &&
      !/\/white-label\b/.test(compactText) &&
      !/\/superadmin-panel\b/.test(compactText) &&
      !/developer|Official Guild/i.test(compactText) &&
      !/developer|official commands/i.test(commandMenuText) &&
      !compactFields.some((field) => /^Developer|^Official/.test(field.name)),
    compactText.slice(0, 1000),
  );
  const restrictedCtx = makeCtx();
  restrictedCtx.member = commandsMember;
  restrictedCtx.grants = allTierGrants;
  restrictedCtx.isComponent = true;
  restrictedCtx.args = ['filter', ALICE];
  restrictedCtx.values = ['restricted'];
  const restrictedReplies = [];
  restrictedCtx.update = async (payload) => restrictedReplies.push(payload);
  await registry.components.get('commands').execute(restrictedCtx);
  const restrictedText = (restrictedReplies[0]?.embeds?.[0]?.data?.fields ?? [])
    .map((field) => `${field.name}\n${field.value}`)
    .join('\n');
  ok(
    'Restricted command filter keeps developer commands hidden',
    !/\/dev\b/.test(restrictedText) &&
      !/\/white-label\b/.test(restrictedText) &&
      !/\/superadmin-panel\b/.test(restrictedText),
    restrictedText.slice(0, 800),
  );

  const colorsReply = [];
  const colorsCtx = makeCtx();
  colorsCtx.reply = async (payload) => colorsReply.push(payload);
  await registry.commands.get('colors').execute(colorsCtx);
  const colorsEmbed = colorsReply[0]?.embeds?.[0]?.data ?? colorsReply[0]?.embeds?.[0] ?? {};
  const colorsText = String(colorsEmbed.description ?? '');
  ok(
    'colors embed hides white-label and developer commands',
    !/white-label/i.test(colorsText) && !/\/dev\b/i.test(colorsText),
    colorsText.slice(0, 500),
  );
  const serverNameReply = [];
  const serverNameCtx = makeCtx();
  serverNameCtx.reply = async (payload) => serverNameReply.push(payload);
  await registry.commands.get('server-name').execute(serverNameCtx);
  const serverNameEmbed = serverNameReply[0]?.embeds?.[0]?.data ?? serverNameReply[0]?.embeds?.[0] ?? {};
  const serverNameText = String(serverNameEmbed.description ?? '');
  ok(
    'server name embed hides developer command mentions',
    !/developer|white-label|\/dev\b/i.test(serverNameText),
    serverNameText.slice(0, 500),
  );

  const filteredCommands = [];
  const commandsSelectCtx = makeCtx();
  commandsSelectCtx.member = commandsMember;
  commandsSelectCtx.grants = allTierGrants;
  commandsSelectCtx.isComponent = true;
  commandsSelectCtx.args = ['filter', ALICE];
  commandsSelectCtx.values = ['admin'];
  commandsSelectCtx.update = async (payload) => filteredCommands.push(payload);
  await registry.components.get('commands').execute(commandsSelectCtx);
  const adminPayload = filteredCommands[0];
  const adminFields = adminPayload?.embeds?.[0]?.data?.fields ?? [];
  const adminText = adminFields.map((field) => field.value).join('\n');
  const expectedAdminCommands = [...registry.commands.values()]
    .filter((command) => command.access === 'admin')
    .map((command) => `/${command.name}`);
  ok(
    'Admin filter shows every admin command without truncation',
    adminFields.some((field) => field.name.startsWith('Admin')) &&
      expectedAdminCommands.every((name) => adminText.includes(name)) &&
      adminFields.every((field) => field.value.length <= 1024) &&
      payloadLimitIssues(adminPayload).length === 0,
    JSON.stringify({ fields: adminPayload?.embeds?.[0]?.data?.fields?.length, issues: payloadLimitIssues(adminPayload) }),
  );

  await runAdminScopeSmoke({ ok, okAsync });
  await testUnifiedActions({ ok, okAsync, makeCtx, payloadLimitIssues, registry });
  await testEventsTools({ ok, okAsync, makeCtx, payloadLimitIssues, registry });
  await testCommunityFeatures({ ok, okAsync, payloadLimitIssues, registry });
  await testRaidAndNodes({ ok, okAsync, makeCtx, registry });
  await testZoneHud({ ok, okAsync, makeCtx, registry, GUILD, pngPixels });
  await testZoneHudApply({ okAsync, GUILD });

  // --- analytics --------------------------------------------------------
  const tracker = await import('../src/services/analytics-tracker.js');
  const insights = await import('../src/services/analytics-insights.js');
  const { analyticsCsv } = await import('../src/services/analytics-csv.js');

  tracker.trackAction({ guildId: GUILD, module: 'Economy', action: '/shop', userId: ALICE });
  tracker.trackAction({ guildId: GUILD, module: 'Economy', action: '/shop', userId: BOB });
  tracker.trackAction({ guildId: GUILD, module: 'Games', action: '/play', userId: ALICE });
  const flushed = tracker.flushAnalytics();
  ok(
    'analytics buffers clicks and flushes them once',
    flushed.rows === 2 && tracker.pendingAnalyticsCount() === 0,
    JSON.stringify(flushed),
  );

  tracker.trackAction({ guildId: GUILD, module: 'Economy', action: '/shop', userId: ALICE });
  tracker.flushAnalytics();
  const economyUsers = insights
    .moduleStats({ guildId: GUILD, start: Date.now() - 7 * 86_400_000 })
    .modules.find((entry) => entry.module === 'Economy')?.users;
  ok('analytics counts the same user once', economyUsers === 2, `users=${economyUsers}`);

  tracker.trackPopulationSample({ guildId: GUILD, players: 12, queue: 2, linked: 5, unlinked: 7 });
  tracker.trackPopulationSample({ guildId: GUILD, players: 20, queue: 0, linked: 8, unlinked: 12 });
  const analyticsData = insights.collectAnalytics({ guildId: GUILD, timeframe: '7d' });
  ok(
    'analytics aggregates modules and population samples',
    analyticsData.features.modules[0]?.module === 'Economy' &&
      analyticsData.population.peakPlayers === 20 &&
      analyticsData.population.avgPlayers === 16 &&
      analyticsData.kpis.topModule.value === 'Economy',
    JSON.stringify({ modules: analyticsData.features.modules, pop: analyticsData.population }),
  );

  const analyticsNow = Date.now();
  const txKinds = ['wager_slots', 'challenge_win', 'jackpot_win', 'bounty_claim'];
  for (const [index, kind] of txKinds.entries()) {
    getDb()
      .prepare('INSERT INTO transactions (guild_id, user_id, kind, amount, balance_after, created_at) VALUES (?, ?, ?, ?, 0, ?)')
      .run(GUILD, ALICE, kind, kind === 'jackpot_win' ? 500 : -100, analyticsNow - 1000);
  }
  getDb()
    .prepare("INSERT INTO onboarding_verifications (id, guild_id, user_id, expires_at, verified_at, created_at) VALUES ('ver-smoke', ?, ?, ?, ?, ?)")
    .run(GUILD, BOB, analyticsNow + 60_000, analyticsNow - 500, analyticsNow - 1000);
  const splitData = insights.collectAnalytics({ guildId: GUILD, timeframe: '7d', now: analyticsNow });
  ok(
    'all six KPIs carry a trend and money splits by system',
    ['linkedPlayers', 'population', 'activeRatio', 'multiWipeReturn', 'topModule', 'netEconomy'].every(
      (key) => typeof splitData.kpis[key].trend === 'number',
    ) &&
      Number.isFinite(splitData.economy.casinoNet) &&
      splitData.economy.duelsNet <= -100 &&
      splitData.economy.jackpotsNet >= 500 &&
      splitData.economy.bountiesNet <= -100 &&
      splitData.base.borderwall >= 1 &&
      typeof splitData.kpis.topModule.trend === 'number',
    JSON.stringify({ kpis: splitData.kpis, economy: splitData.economy, borderwall: splitData.base.borderwall }),
  );

  const dropPlayer = 'smoke-drop-user';
  getDb()
    .prepare('UPDATE players SET last_playtime_at = ? WHERE guild_id = ? AND user_id = ?')
    .run(analyticsNow - 3 * 86_400_000, GUILD, dropPlayer);
  getDb()
    .prepare('INSERT OR IGNORE INTO players (guild_id, user_id, wallet, bank, xp, level, astro_score, kills, deaths, playtime_seconds, streak, created_at, last_playtime_at) VALUES (?, ?, 0, 0, 0, 1, 0, 0, 0, 0, 0, ?, ?)')
    .run(GUILD, dropPlayer, analyticsNow - 30 * 86_400_000, analyticsNow - 3 * 86_400_000);
  getDb()
    .prepare("INSERT OR IGNORE INTO player_links (guild_id, user_id, platform, gamertag, verified_at) VALUES (?, ?, 'xbox', 'Drop Smoke', ?)")
    .run(GUILD, dropPlayer, analyticsNow - 20 * 86_400_000);
  patchGuildSetting(GUILD, 'staff.reviewChannelId', 'staff-alert-channel', { actorId: ALICE });
  const alerts = await import('../src/services/analytics-alerts.js');
  const sentMessages = [];
  const alertClient = {
    guilds: {
      cache: new Map([
        [
          GUILD,
          {
            id: GUILD,
            channels: { fetch: async () => ({ isTextBased: () => true, send: async (payload) => sentMessages.push(payload) }) },
          },
        ],
      ]),
    },
  };
  const firstAlert = await alerts.runDropOffAlerts({ client: alertClient, now: analyticsNow });
  const secondAlert = await alerts.runDropOffAlerts({ client: alertClient, now: analyticsNow + 1000 });
  ok(
    'weekly drop-off alert posts once and then waits a week',
    firstAlert === 1 && secondAlert === 0 && String(sentMessages[0]?.embeds?.[0]?.data?.title).includes('Drop-off watch'),
    `first=${firstAlert} second=${secondAlert}`,
  );

  getDb()
    .prepare(
      "INSERT INTO addon_grants (id, provider, provider_ref, guild_id, user_id, product_id, kind, seats, created_at) VALUES (?, ?, ?, ?, ?, ?, 'seat', ?, ?)",
    )
    .run('grant-smoke', 'smoke', 'ref-smoke', GUILD, ALICE, 'license-pro-5', 2, Date.now());
  const licenseAnalytics = insights.collectAnalytics({ guildId: GUILD, timeframe: '30d' });
  const licenseData = licenseAnalytics.licenses;
  ok(
    'licence revenue uses real licence rows and catalogue prices',
    licenseAnalytics.revenue.seats >= 2 &&
      licenseAnalytics.revenue.mrr === licenseAnalytics.revenue.pro * 12 + licenseAnalytics.revenue.max * 29 + licenseAnalytics.revenue.totalSeats * 6 &&
      licenseAnalytics.revenue.arr === licenseAnalytics.revenue.mrr * 12 &&
      Number.isFinite(licenseAnalytics.revenue.periodValue),
    JSON.stringify(licenseAnalytics.revenue),
  );

  const goals = await import('../src/services/revenue-goals.js');
  goals.setRevenueGoal({ period: 'month', amount: 1000, actorId: ALICE });
  const goalProgress = goals.revenueGoalProgress();
  const monthGoal = goalProgress.find((goal) => goal.period === 'month');
  ok(
    'revenue goal stores, shows progress and clears',
    monthGoal?.amount === 1000 &&
      monthGoal.percent >= 0 &&
      monthGoal.remaining === Math.max(0, 1000 - monthGoal.earned) &&
      goals.clearRevenueGoal({ period: 'month' }) === true &&
      goals.listRevenueGoals().length === 0,
    JSON.stringify(goalProgress),
  );

  const { ensureGuildIcons } = await import('../src/services/icon-upload.js');
  const fakeEmoji = (name) => ({ name, id: `id-${name}` });
  let createCalls = 0;
  const fullGuild = {
    id: 'smoke-icon-full',
    name: 'Smoke icons',
    premiumTier: 0,
    emojis: {
      fetch: async () => new Map(Array.from({ length: 50 }, (_, index) => [String(index), fakeEmoji(`plain_${index}`)])),
      create: async () => {
        createCalls += 1;
        throw new Error('should not upload when slots are full');
      },
    },
  };
  const iconResult = await ensureGuildIcons(fullGuild);
  ok('icon upload stops when the guild has no emoji slots', iconResult.uploaded === 0 && createCalls === 0, JSON.stringify(iconResult));

  const existingGuild = {
    id: 'smoke-icon-existing',
    name: 'Smoke icons',
    premiumTier: 0,
    emojis: {
      fetch: async () => {
        const { ICON_ART } = await import('../src/ui/icon-art.js');
        return new Map(Object.keys(ICON_ART).map((key) => [`astro_${key}`, fakeEmoji(`astro_${key}`)]));
      },
      create: async () => {
        createCalls += 1;
        throw new Error('should not re-upload existing icons');
      },
    },
  };
  const existingResult = await ensureGuildIcons(existingGuild);
  ok('icon upload skips icons the guild already has', existingResult.uploaded === 0 && createCalls === 0, JSON.stringify(existingResult));

  // The fake guild must not stay in the real icon map.
  const iconMapPath = new URL('../data/icon-emojis.json', import.meta.url);
  const iconMap = JSON.parse(fs.readFileSync(iconMapPath, 'utf8'));
  delete iconMap['smoke-icon-existing'];
  delete iconMap['smoke-icon-full'];
  fs.writeFileSync(iconMapPath, `${JSON.stringify(iconMap, null, 2)}\n`);
  ok(
    'analytics counts licence and add-on sales',
    licenseData.issued >= 1 &&
      licenseData.seats >= 2 &&
      licenseData.tiers.some((entry) => entry.productId === 'license-pro-5'),
    JSON.stringify(licenseData),
  );

  const csv = analyticsCsv(analyticsData, { view: 'overview', timeframeLabel: 'Last 7 Days' });
  ok(
    'analytics CSV has a BOM, KPI rows and sections',
    csv.startsWith('\ufeff') && csv.includes('Linked players') && csv.includes('## Economy') && csv.includes('## Insights'),
    csv.slice(0, 60),
  );

  const analyticsPanel = await registry.panels.get('analytics').render({ ctx: makeCtx(), params: {} });
  const analyticsEmbed = analyticsPanel.embeds[0].data ?? analyticsPanel.embeds[0];
  const analyticsButtons = analyticsPanel.components.flatMap((actionRow) => actionRow.components);
  ok(
    'analytics overview shows six KPIs, a card and every control',
    analyticsEmbed.fields?.length === 7 &&
      analyticsButtons.filter((component) => component.data?.type === 2).length >= 6 &&
      analyticsButtons.some((component) => component.data?.label === 'Export CSV') &&
      analyticsButtons.some((component) => component.data?.type === 3),
    JSON.stringify(analyticsEmbed.fields?.map((field) => field.name)),
  );

  const analyticsHandler = registry.components.get('analytics');
  const viewCtx = makeCtx();
  viewCtx.isComponent = true;
  viewCtx.args = ['view', 'server', '7d'];
  viewCtx.values = ['economy'];
  await analyticsHandler.execute(viewCtx);
  ok(
    'analytics dropdown switches the deep-dive view',
    viewCtx.panelCalls[0]?.id === 'analytics' && viewCtx.panelCalls[0]?.params?.view === 'economy',
    JSON.stringify(viewCtx.panelCalls),
  );

  const exportCtx = makeCtx();
  exportCtx.isComponent = true;
  exportCtx.args = ['csv', 'overview', '30d'];
  const exportReplies = [];
  exportCtx.reply = async (payload) => exportReplies.push(payload);
  await analyticsHandler.execute(exportCtx);
  ok(
    'CSV button attaches a report',
    exportReplies[0]?.files?.length === 1 && exportReplies[0]?.files[0]?.name === 'astrobot-analytics.csv',
    JSON.stringify(exportReplies.map((reply) => reply.content)),
  );

  const deniedCtx = makeCtx();
  deniedCtx.userId = BOB;
  let denied = null;
  try {
    await registry.panels.get('analytics').render({ ctx: deniedCtx, params: {} });
  } catch (error) {
    denied = error.message;
  }
  ok('analytics is owner and co-owner only', Boolean(denied), denied ?? 'no error');

  const panelDeploy = await import('../src/services/panel-deploy.js');
  const shopCard = await panelDeploy.panelPayload(panelDeploy.PANEL_DEFINITIONS.shop, '1581164219141853186');
  const shopEmoji = shopCard.components[0].components[0].data.emoji;
  ok(
    'template panels use the uploaded SVG icons, not unicode emoji',
    Boolean(shopEmoji?.id) && shopEmoji.name === 'astro_shop',
    JSON.stringify(shopEmoji),
  );

  const { staffHubPayload } = await import('../src/panels/hub.js');
  const staffPayload = staffHubPayload();
  const staffButtons = staffPayload.components.flatMap((actionRow) => actionRow.components);
  const staffValues = (staffPayload.components[0]?.components?.[0]?.options ?? []).map(
    (option) => option.data?.value ?? option.value,
  );
  ok(
    'staff hub is the single staff panel with moderation, staff, wipes and status',
    JSON.stringify(staffValues) === JSON.stringify(['mod', 'staff', 'wipe', 'status']) &&
      ['mod', 'staff', 'wipe', 'status'].every((id) =>
        staffButtons.some((component) => String(component.data?.custom_id ?? '').endsWith(`:${id}`)),
      ) &&
      !staffButtons.some((component) => String(component.data?.custom_id ?? '').includes('analytics')),
    JSON.stringify({ options: staffValues, buttons: staffButtons.map((component) => component.data?.label) }),
  );

  // User options arrive as raw ids from ctx.option(); member data needs
  // ctx.userOption(). This guard fails when a file reads a user option and
  // then uses member fields on the id string.
  const userOptionIssues = [];
  let userOptionNames = 0;
  for (const root of ['src/commands', 'src/components']) {
    for (const relative of fs.readdirSync(root, { recursive: true })) {
      if (!String(relative).endsWith('.js')) continue;
      const file = pathJoin(root, String(relative));
      const source = fs.readFileSync(file, 'utf8');
      if (!source.includes('addUserOption')) continue;
      for (const match of source.matchAll(/addUserOption\([\s\S]{0,200}?setName\(['"]([^'"]+)['"]\)/g)) {
        const name = match[1];
        userOptionNames += 1;
        const assigned = [...source.matchAll(new RegExp(`const\\s+(\\w+)\\s*=\\s*ctx\\.option\\(['"]${name}['"]\\)`, 'g'))];
        for (const entry of assigned) {
          const variable = entry[1];
          const usage = new RegExp(`\\b${variable}\\??\\.(id|username|displayName|bot)\\b`);
          if (usage.test(source)) userOptionIssues.push(`${file}: ${variable}.id/.bot`);
        }
      }
    }
  }
  ok(
    'user options are read with userOption, not the raw id',
    userOptionIssues.length === 0 && userOptionNames > 0,
    userOptionIssues.join(', ') || `scanned ${userOptionNames} user option(s)`,
  );

  // A duplicate emoji key silently overrides the first mapping.
  const iconSource = fs.readFileSync('src/ui/icon-art.js', 'utf8');
  const mapBlock = iconSource.slice(iconSource.indexOf('EMOJI_TO_ICON'));
  const emojiKeys = [...mapBlock.matchAll(/^\s*'([^']+)':/gm)].map((entry) => entry[1]);
  const duplicateEmoji = emojiKeys.filter((key, index) => emojiKeys.indexOf(key) !== index);
  ok('emoji-to-icon mapping has no duplicate keys', duplicateEmoji.length === 0, [...new Set(duplicateEmoji)].join(', '));

  // Competition wins are not a staff-editable stat: no command or panel
  // button may add one by hand.
  const prizePanelSource = fs.readFileSync('src/components/leaderboard-prizes.js', 'utf8');
  ok(
    'competition wins cannot be added by staff',
    !fs.existsSync('src/commands/competition.js') && !prizePanelSource.includes('competition_wins'),
    'manual competition win entry is still present',
  );

  const partnerBoard = await import('../src/services/partner-board.js');
  const offerGuild = { id: 'smoke-offer-guild', name: 'Smoke Offer', ownerId: ALICE };
  const offer = partnerBoard.createPartnerOffer({
    guild: offerGuild,
    userId: ALICE,
    duration: '1m',
    currency: 'own',
    requirements: 'Rust server, weekly wipes',
    kits: 'starter, vip',
    roleName: 'Partner',
  });
  ok(
    'partner offers store terms, population and kits',
    offer.status === 'open' &&
      offer.duration === '1m' &&
      offer.currency_mode === 'own' &&
      JSON.parse(offer.kits).length === 2 &&
      Number.isFinite(offer.population) &&
      partnerBoard.listOpenOffers().some((row) => row.id === offer.id),
    JSON.stringify(offer),
  );
  const closed = partnerBoard.declinePartnerOffer({ id: offer.id, guildId: offerGuild.id, userId: ALICE });
  ok('the posting owner can close a partner offer', closed.status === 'closed', closed.status);
  getDb().prepare('DELETE FROM partner_offers WHERE id = ?').run(offer.id);

  const partnerGuildId = 'smoke-partner-guild';
  getDb()
    .prepare('INSERT INTO players (guild_id, user_id, wallet, bank, xp, level, astro_score, kills, deaths, playtime_seconds, streak, created_at) VALUES (?, ?, 0, 0, 0, 1, 0, 0, 0, 1800, 0, ?)')
    .run(partnerGuildId, BOB, Date.now());
  const remaining = partnerBoard.partnerKitRemainingMinutes(partnerGuildId, BOB, {
    partnerGuildId,
    partnerMinutes: 60,
  });
  ok('a partner kit stays locked until the playtime is met', remaining === 30, String(remaining));
  getDb().prepare('DELETE FROM players WHERE guild_id = ? AND user_id = ?').run(partnerGuildId, BOB);

  // Accept between two servers: kits land on both sides and an existing kit
  // gains the playtime rule instead of slipping past it.
  const guildA = 'smoke-partner-a';
  const guildB = 'smoke-partner-b';
  const guildC = 'smoke-partner-c';
  for (const id of [guildA, guildB, guildC]) {
    getDb().prepare('DELETE FROM guild_settings WHERE guild_id = ?').run(id);
    getDb().prepare('DELETE FROM partner_offers WHERE guild_id = ? OR partner_guild_id = ?').run(id, id);
  }
  patchGuildSetting(guildA, 'misc.kits', [{ name: 'collide', price: 0, rconCommand: 'kit givetoplayer "{kit}" "{user}"' }], { actorId: ALICE });
  patchGuildSetting(guildB, 'misc.kits', [{ name: 'collide', price: 0, rconCommand: 'kit givetoplayer "{kit}" "{user}"' }], { actorId: BOB });
  const acceptOffer = partnerBoard.createPartnerOffer({
    guild: { id: guildA, name: 'A server', ownerId: ALICE },
    userId: ALICE,
    duration: '1y',
    currency: 'own',
    kits: 'collide, fresh',
    minMinutes: 120,
  });
  const partnerAccepted = partnerBoard.acceptPartnerOffer({
    id: acceptOffer.id,
    guild: { id: guildB, name: 'B server', ownerId: BOB },
    userId: BOB,
    roleIds: { [guildA]: 'role-a', [guildB]: 'role-b' },
  });
  const kitsA = getGuildSettings(guildA).misc.kits;
  const kitsB = getGuildSettings(guildB).misc.kits;
  const collideA = kitsA.find((kit) => kit.name === 'collide');
  const freshB = kitsB.find((kit) => kit.name === 'fresh');
  ok(
    'accepting a partner offer shares kits and locks the playtime rule',
    partnerAccepted.offer.status === 'accepted' &&
      collideA?.partnerGuildId === guildB &&
      collideA?.partnerMinutes === 120 &&
      collideA?.partnerRoleId === 'role-a' &&
      Number(collideA?.partnerExpiresAt) > Date.now() &&
      freshB?.partnerGuildId === guildA &&
      kitsA.length === 2 &&
      kitsB.length === 2,
    JSON.stringify({ kitsA, kitsB }),
  );

  // Per-side kits: each server shares only its own list, so a player on A
  // never unlocks a kit that B kept for itself.
  const sideA = 'smoke-side-a';
  const sideB = 'smoke-side-b';
  for (const id of [sideA, sideB]) {
    getDb().prepare('DELETE FROM guild_settings WHERE guild_id = ?').run(id);
    getDb().prepare('DELETE FROM partner_offers WHERE guild_id = ? OR partner_guild_id = ?').run(id, id);
  }
  const sideOffer = partnerBoard.createPartnerOffer({
    guild: { id: sideA, name: 'Side A', ownerId: ALICE },
    userId: ALICE,
    duration: '1w',
    currency: 'own',
    kits: 'a-kit',
    partnerKits: 'b-kit',
  });
  partnerBoard.acceptPartnerOffer({
    id: sideOffer.id,
    guild: { id: sideB, name: 'Side B', ownerId: BOB },
    userId: BOB,
  });
  const sideKitsA = getGuildSettings(sideA).misc.kits.map((kit) => kit.name);
  const sideKitsB = getGuildSettings(sideB).misc.kits.map((kit) => kit.name);
  ok(
    'each partner side shares only its own kit list',
    sideKitsA.includes('a-kit') && !sideKitsA.includes('b-kit') &&
      sideKitsB.includes('b-kit') && !sideKitsB.includes('a-kit'),
    JSON.stringify({ sideKitsA, sideKitsB }),
  );
  for (const id of [sideA, sideB]) {
    getDb().prepare('DELETE FROM guild_settings WHERE guild_id = ?').run(id);
    getDb().prepare('DELETE FROM partner_offers WHERE guild_id = ? OR partner_guild_id = ?').run(id, id);
  }

  // Shared currency: a guild already on another network must not lose money.
  patchGuildSetting(guildA, 'economy.partnerNetworkId', 'partner:first', { actorId: ALICE });
  patchGuildSetting(guildC, 'economy.partnerNetworkId', 'partner:other', { actorId: BOB });
  const conflictOffer = partnerBoard.createPartnerOffer({
    guild: { id: guildA, name: 'A server', ownerId: ALICE },
    userId: ALICE,
    duration: '1m',
    currency: 'shared',
    kits: '',
  });
  let conflict = null;
  try {
    partnerBoard.acceptPartnerOffer({ id: conflictOffer.id, guild: { id: guildC, name: 'C server', ownerId: BOB }, userId: BOB });
  } catch (error) {
    conflict = error.message;
  }
  const { provideKit } = await import('../src/services/kit-service.js');
  let expiredError = null;
  try {
    await provideKit({
      guildId: guildB,
      userId: BOB,
      kit: { name: 'old-partner-kit', price: 0, partnerGuildId: guildA, partnerMinutes: 60, partnerExpiresAt: Date.now() - 1000 },
    });
  } catch (error) {
    expiredError = error.message;
  }
  ok('an expired partner contract locks its kits', expiredError === 'The partnership for this kit has ended.', expiredError ?? 'no error');

  ok(
    'a shared-currency conflict is refused before any balance moves',
    Boolean(conflict) &&
      getGuildSettings(guildC).economy.partnerNetworkId === 'partner:other' &&
      partnerBoard.getPartnerOffer(conflictOffer.id).status === 'open' &&
      getGuildSettings(guildA).misc.kits.length === 2 &&
      getGuildSettings(guildC).misc.kits.length === 0,
    conflict ?? 'no error',
  );

  // Role-only deal: no kits, but the role ids are saved and the sweep grants
  // the role once the playtime is met.
  const roleOffer = partnerBoard.createPartnerOffer({
    guild: { id: guildA, name: 'A server', ownerId: ALICE },
    userId: ALICE,
    duration: '1w',
    currency: 'own',
    kits: '',
    roleName: 'Veteran',
    minMinutes: 1,
  });
  const roleAccepted = partnerBoard.acceptPartnerOffer({
    id: roleOffer.id,
    guild: { id: guildB, name: 'B server', ownerId: BOB },
    userId: BOB,
    roleIds: { [guildA]: 'role-source', [guildB]: 'role-target' },
  });
  getDb()
    .prepare('INSERT INTO players (guild_id, user_id, wallet, bank, xp, level, astro_score, kills, deaths, playtime_seconds, streak, created_at) VALUES (?, ?, 0, 0, 0, 1, 0, 0, 0, 600, 0, ?)')
    .run(guildA, DAVE, Date.now());
  let roleAdds = 0;
  const roleClient = {
    guilds: {
      cache: new Map([
        [guildB, { members: { fetch: async () => ({ roles: { cache: new Map(), add: async () => { roleAdds += 1; } } }) } }],
      ]),
    },
  };
  const roleGrants = await partnerBoard.grantPartnerRoles(roleClient);
  ok(
    'a role-only deal saves its role and the sweep grants it',
    roleAccepted.offer.role_id_source === 'role-source' &&
      roleAccepted.offer.role_id_target === 'role-target' &&
      roleGrants === 1 &&
      roleAdds === 1,
    JSON.stringify({ grants: roleGrants, adds: roleAdds }),
  );

  getDb().prepare('DELETE FROM players WHERE guild_id = ? AND user_id = ?').run(guildA, DAVE);
  for (const id of [guildA, guildB, guildC]) {
    getDb().prepare('DELETE FROM guild_settings WHERE guild_id = ?').run(id);
    getDb().prepare('DELETE FROM partner_offers WHERE guild_id = ? OR partner_guild_id = ?').run(id, id);
  }

  ok(
    'an accepted contract shows as ended after its term',
    partnerBoard.partnershipEnded({ status: 'accepted', duration: '1w', accepted_at: Date.now() - 8 * 86_400_000 }) === true &&
      partnerBoard.partnershipEnded({ status: 'accepted', duration: '1y', accepted_at: Date.now() - 8 * 86_400_000 }) === false,
  );

  // Startup deploy: a command missing in Discord comes back, then the next
  // start skips the PUT because the hash and every live name match.
  const { deployCommands } = await import('../src/services/command-deploy.js');
  const deployFolder = fs.mkdtempSync(pathJoin(tmpdir(), 'astrobot-smoke-deploy-'));
  const deployState = pathJoin(deployFolder, 'commands-deployed.json');
  const deployPayloads = [{ name: 'preview', description: 'Show a preview', options: [] }];
  const liveCommands = [];
  let deployPuts = 0;
  const deployRest = {
    get: async () => liveCommands,
    put: async (_route, { body }) => {
      deployPuts += 1;
      liveCommands.splice(0, liveCommands.length, ...body);
    },
  };

  const firstStart = await deployCommands({ rest: deployRest, payloads: deployPayloads, guildId: GUILD, stateFile: deployState });
  ok(
    'startup redeploys a command missing from Discord',
    firstStart.skipped === false && firstStart.missing.includes('preview') && deployPuts === 1,
    JSON.stringify({ skipped: firstStart.skipped, missing: firstStart.missing, puts: deployPuts }),
  );

  const secondStart = await deployCommands({ rest: deployRest, payloads: deployPayloads, guildId: GUILD, stateFile: deployState });
  ok(
    'the next start skips the PUT when every command matches',
    secondStart.skipped === true && deployPuts === 1,
    JSON.stringify({ skipped: secondStart.skipped, puts: deployPuts }),
  );
  fs.rmSync(deployFolder, { recursive: true, force: true });

  // Preview health: every panel needs a post with an image and a link in the
  // pinned index. Pure check, so no Discord call is needed.
  const { buildCommandsPayload } = await import('../src/commands/commands.js');
  const commandPayload = await buildCommandsPayload({
    guildId: GUILD,
    targetId: ALICE,
    member: { id: ALICE, user: { username: 'koba.games' }, displayName: 'koba.games' },
    grants: new Set(['player']),
    category: 'all',
    self: true,
  });
  const commandTitle = String(commandPayload.embeds[0].data?.title ?? commandPayload.embeds[0].title ?? '');
  ok(
    'the /commands title carries the AstroBot name',
    commandTitle.includes('AstroBot') && commandTitle.includes('Commands for'),
    commandTitle,
  );

  const { previewHealthIssues } = await import('../src/services/preview-health.js');
  const previewGuild = '100000000000000009';
  const previewChannel = '400000000000000009';
  const previewTypes = ['hub', 'player-panel', 'player-profile', 'support', 'shop', 'leaderboards', 'game-setup', 'staff-hub', 'admin-hub', 'owner-hub', 'admin-scope', 'zonehud'];
  const previewPost = (type, index) => ({
    id: `9000000000000000${index}`,
    pinned: true,
    embeds: [{ footer: { text: `AstroBot preview · ${type}` }, image: { url: 'attachment://preview.webp' } }],
  });
  const previewMessages = previewTypes.map(previewPost);
  previewMessages.push({
    id: '900000000000000099',
    pinned: true,
    embeds: [
      {
        footer: { text: 'AstroBot previews · index' },
        description: previewTypes
          .map((type, index) => `• [${type}](https://discord.com/channels/${previewGuild}/${previewChannel}/9000000000000000${index})`)
          .join('\n'),
      },
    ],
  });

  ok(
    'a complete preview channel passes the health check',
    previewHealthIssues(previewMessages, { guildId: previewGuild, channelId: previewChannel }).length === 0,
    previewHealthIssues(previewMessages, { guildId: previewGuild, channelId: previewChannel }).join(' | '),
  );

  const brokenPreviews = previewMessages.map((message) => structuredClone(message));
  brokenPreviews.find((message) => message.embeds[0].footer.text === 'AstroBot preview · shop').embeds[0].image = null;
  brokenPreviews.find((message) => message.embeds[0].footer.text === 'AstroBot preview · hub').id = '900000000000000098';
  const brokenIssues = previewHealthIssues(brokenPreviews, { guildId: previewGuild, channelId: previewChannel });
  ok(
    'the preview check reports a missing image and a missing index link',
    brokenIssues.some((issue) => issue.includes('Shop and kits: no image.')) &&
      brokenIssues.some((issue) => issue.includes('Player Panel: not linked in the index.')),
    brokenIssues.join(' | '),
  );

  // One rename per channel: a second request for the same name is dropped.
  const { queueChannelRename } = await import('../src/services/channel-edit-queue.js');
  let renameCount = 0;
  const queuedChannel = {
    id: 'queue-test',
    name: 'old',
    setName: async (next) => {
      renameCount += 1;
      queuedChannel.name = next;
    },
  };
  await queueChannelRename(queuedChannel, 'new');
  await queueChannelRename(queuedChannel, 'new');
  ok('the channel rename queue drops a duplicate request', renameCount === 1, `renames=${renameCount}`);

  // Staff channel picker: review first, then mod log, then a named staff
  // channel, and nothing when none exists.
  const { pickStaffChannel, pickBotLogChannel } = await import('../src/services/staff-alerts.js');
  const pickChannel = (id, name) => ({ id, name, isTextBased: () => true });
  const pickerGuild = {
    id: 'picker-guild',
    channels: {
      cache: new Collection([
        ['review', pickChannel('review', 'staff-review')],
        ['modlog', pickChannel('modlog', 'mod-log')],
        ['named', pickChannel('named', 'staff-chat')],
        ['general', pickChannel('general', 'general')],
      ]),
    },
  };
  ok(
    'staff picker prefers the review channel',
    pickStaffChannel(pickerGuild, { staff: { reviewChannelId: 'review' }, channels: { modLog: 'modlog' } })?.id === 'review',
  );
  ok(
    'staff picker falls back to the mod log',
    pickStaffChannel(pickerGuild, { staff: { reviewChannelId: null }, channels: { modLog: 'modlog' } })?.id === 'modlog',
  );
  const namedOnlyGuild = {
    id: 'named-only',
    channels: {
      cache: new Collection([
        ['general', pickChannel('general', 'general')],
        ['named', pickChannel('named', 'staff-chat')],
      ]),
    },
  };
  ok(
    'staff picker falls back to a named staff channel',
    pickStaffChannel(namedOnlyGuild, { staff: {}, channels: {} })?.id === 'named',
  );
  const noStaffGuild = { id: 'none', channels: { cache: new Collection([['general', pickChannel('general', 'general')]]) } };
  ok('staff picker returns null with no staff channel', pickStaffChannel(noStaffGuild, { staff: {}, channels: {} }) === null);
  const { ALERT_KINDS, restartNoticeText, sendStaffAlert: sendAlert } = await import('../src/services/staff-alerts.js');
  const pushedAlerts = [];
  const probeChannel = { id: 'alert-log', name: 'bot-logs', isTextBased: () => true, send: async (payload) => { pushedAlerts.push(payload); return {}; } };
  const probeGuild = { id: 'alert-guild', channels: { cache: new Map([['alert-log', probeChannel]]) } };
  const probeClient = {
    isReady: () => true,
    guilds: { cache: { get: () => null, first: () => probeGuild } },
    channels: { fetch: async () => null },
  };
  await sendAlert(probeClient, { title: 'routine', description: 'quiet', silent: true });
  await sendAlert(probeClient, { title: 'problem', description: 'loud' });
  ok(
    'a silent notice does not push and a problem notice does',
    pushedAlerts.length === 2 &&
      pushedAlerts[0].flags === MessageFlags.SuppressNotifications &&
      pushedAlerts[1].flags === undefined,
  );
  await sendAlert(probeClient, { kind: 'restart', description: 'quiet' });
  await sendAlert(probeClient, { kind: 'deployFailed', description: 'loud' });
  ok(
    'the alert kind sets the title and the push rule',
    pushedAlerts.length === 4 &&
      pushedAlerts[2].flags === MessageFlags.SuppressNotifications &&
      pushedAlerts[2].embeds?.[0]?.data?.title === 'AstroBot restarted' &&
      pushedAlerts[3].flags === undefined &&
      pushedAlerts[3].embeds?.[0]?.data?.title === 'Command deploy failed',
  );
  ok(
    'every alert kind has a title and a push rule',
    Object.values(ALERT_KINDS).every((rule) => rule.title.length > 0 && typeof rule.silent === 'boolean') &&
      ALERT_KINDS.previewCheck.silent === true &&
      ALERT_KINDS.deployFailed.silent === false &&
      ALERT_KINDS.streakStuck.silent === false,
  );
  ok(
    'the restart notice is one line and names no server',
    restartNoticeText({ changed: 0, unchanged: 3, live: 81 }) === 'Commands unchanged, 81 live on 3 Discord servers.' &&
      restartNoticeText({ changed: 1, unchanged: 2, live: 81 }) === 'Commands updated on 1 of 3 Discord servers, 81 live.' &&
      restartNoticeText({ changed: 0, unchanged: 1, live: 80 }) === 'Commands unchanged, 80 live on 1 Discord server.',
  );
  ok(
    'the restart notice shows a live range when servers differ',
    restartNoticeText({ changed: 0, unchanged: 3, live: [81, 81, 80] }) ===
      'Commands unchanged, 80–81 live on 3 Discord servers.' &&
      restartNoticeText({ changed: 2, unchanged: 1, live: [81, 80, 79] }) ===
        'Commands updated on 2 of 3 Discord servers, 79–81 live.',
  );
  const bootSource = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  const previewSource = fs.readFileSync(new URL('../src/services/preview-health.js', import.meta.url), 'utf8');
  ok(
    'a deploy failure alert stays loud',
    ALERT_KINDS.deployFailed.silent === false && bootSource.includes("kind: 'deployFailed'"),
  );
  ok(
    'the preview check notes problems without a phone push',
    ALERT_KINDS.previewCheck.silent === true && previewSource.includes("kind: 'previewCheck'"),
  );
  ok(
    'bot notices go to the bot log channel, not staff chat',
    pickBotLogChannel(
      {
        id: 'logs',
        channels: {
          cache: new Collection([
            ['staff', pickChannel('staff', 'staff-chat')],
            ['logs', pickChannel('logs', 'bot-logs')],
          ]),
        },
      },
    )?.id === 'logs' && pickBotLogChannel(noStaffGuild) === null,
  );
  ok(
    'a saved bot log channel wins over the channel name',
    pickBotLogChannel(
      {
        id: 'logs',
        channels: {
          cache: new Collection([
            ['staff', pickChannel('staff', 'staff-chat')],
            ['logs', pickChannel('logs', 'bot-logs')],
            ['quiet', pickChannel('quiet', 'staff-notes')],
          ]),
        },
      },
      { channels: { botLogs: 'quiet' } },
    )?.id === 'quiet',
  );

  const { buildEmbed: makeEmbed } = await import('../src/ui/embeds.js');
  const { getCopyright } = await import('../src/config/branding.js');
  const plain = makeEmbed({ title: 'Test panel', footer: 'Shop panel' });
  ok(
    'a footer note stays hidden but can be found',
    (() => {
      const note = 'AstroBot preview · shop';
      const hidden = encodeFooterNote(note);
      const footer = `${getCopyright()}${hidden}`;
      return (
        decodeFooterNote(footer) === note &&
        footerHas(footer, 'preview · shop') &&
        footerStarts(footer, note) &&
        !footer.slice(0, getCopyright().length).includes('preview') &&
        footerHas('AstroBot preview · shop', 'preview') &&
        !footerHas(getCopyright(), 'preview')
      );
    })(),
  );
  await okAsync('signs panel toggles player signs without an error', async () => {
    const handler = registry.components.get('signs');
    const before = Boolean(getGuildSettings(GUILD).entitySigns?.allowPlayers);
    const ctx = makeCtx();
    ctx.args = ['toggle-players', 'none'];
    try {
      await handler.execute(ctx);
      const after = Boolean(getGuildSettings(GUILD).entitySigns?.allowPlayers);
      const notice = ctx.panelCalls[0]?.params?.notice ?? '';
      if (!(after === !before && /Player signs are (on|off)/.test(notice))) {
        throw new Error(JSON.stringify({ before, after, calls: ctx.panelCalls }));
      }
    } finally {
      patchGuildSetting(GUILD, 'entitySigns.allowPlayers', before, { actorId: ALICE });
    }
  });
  await okAsync('signs panel stale remove notice refreshes the panel', async () => {
    const handler = registry.components.get('signs');
    const ctx = makeCtx();
    ctx.args = ['remove-confirm', 'entity-NoSuchSignForSmoke'];
    await handler.execute(ctx);
    const call = ctx.panelCalls[0];
    if (!(ctx.panelCalls.length === 1 && call?.id === 'signs' && /already gone/.test(call?.params?.notice ?? ''))) {
      throw new Error(JSON.stringify(ctx.panelCalls));
    }
  });
  await okAsync('signs panel removes a saved sign whose entities a wipe already deleted', async () => {
    const dir = fs.mkdtempSync(pathJoin(tmpdir(), 'sign-remove-gone-'));
    const service = new URL('../src/services/entity-signs.js', import.meta.url).href;
    const component = new URL('../src/components/signs.js', import.meta.url).href;
    const runtimeModule = new URL('../src/core/runtime.js', import.meta.url).href;
    const guilds = new URL('../src/db/repositories/guilds.js', import.meta.url).href;
    const database = new URL('../src/db/index.js', import.meta.url).href;
    const script = `
      const { initDatabase } = await import(${JSON.stringify(database)});
      initDatabase();
      const { ensureGuild } = await import(${JSON.stringify(guilds)});
      ensureGuild({ id: 'g1', name: 'Sign test' });
      const { saveEntitySign, listEntitySigns } = await import(${JSON.stringify(service)});
      const { runtime } = await import(${JSON.stringify(runtimeModule)});
      const handler = (await import(${JSON.stringify(component)})).default;
      await saveEntitySign({ guildId: 'g1', name: 'HI', text: 'HI', shortname: 'stone-ore', spacing: 2, x: 0, y: 0, z: 0, ids: ['111', '222'], pixels: [{ x: 1, y: 2, z: 3 }, { x: 2, y: 2, z: 3 }] });
      runtime.rconManager = { connectionFor: () => ({ guildId: 'g1', connected: true, request: async (cmd) => cmd.startsWith('entid kill') ? 'Entity not found' : '' }) };
      const makeCtx = (args) => ({ guildId: 'g1', userId: 'u1', args, deferred: false, panelCalls: [], async deferUpdate() { this.deferred = true; }, async panel(id, params) { this.panelCalls.push({ id, params }); } });
      const ctx = makeCtx(['remove-confirm', 'entity-HI']);
      await handler.execute(ctx);
      const rowsAfter = (await listEntitySigns({ guildId: 'g1' })).length;
      const stale = makeCtx(['remove-confirm', 'entity-HI']);
      await handler.execute(stale);
      console.log(JSON.stringify({ deferred: ctx.deferred, notice: ctx.panelCalls[0]?.params?.notice ?? '', rowsAfter, staleNotice: stale.panelCalls[0]?.params?.notice ?? '' }));
      process.exit(ctx.deferred && /Removed \*\*HI\*\*/.test(ctx.panelCalls[0]?.params?.notice ?? '') && rowsAfter === 0 && /already gone/.test(stale.panelCalls[0]?.params?.notice ?? '') ? 0 : 1);
    `;
    try {
      const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        env: { ...process.env, DATABASE_PATH: pathJoin(dir, 'bot.db') },
        cwd: process.cwd(),
        encoding: 'utf8',
        timeout: 30_000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      return /"rowsAfter":0/.test(out) && out.trim().startsWith('{"deferred":true') && /"staleNotice":"\*\*HI\*\* is already gone/.test(out);
    } catch {
      return false;
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  ok(
    'one helper swaps the dots and keeps a dot that would not die',
    (() => {
      const dir = fs.mkdtempSync(pathJoin(tmpdir(), 'sign-swap-'));
      const service = new URL('../src/services/entity-signs.js', import.meta.url).href;
      const database = new URL('../src/db/index.js', import.meta.url).href;
      const script = `
        const { initDatabase } = await import(${JSON.stringify(database)});
        initDatabase();
        const { saveEntitySign, listEntitySigns, swapSignDots } = await import(${JSON.stringify(service)});
        await saveEntitySign({ guildId: 'g1', name: 'test', text: 'I', shortname: 'stone-ore', spacing: 2, x: 0, y: 0, z: 0, ids: ['111'], pixels: [{ x: 1, y: 2, z: 3 }] });
        const [row] = await listEntitySigns({ guildId: 'g1' });
        const conn = { guildId: 'g1', connected: true, request: async (cmd) => {
          if (cmd.startsWith('entity.spawn')) return 'server spawned stone-ore[900002] at (1, 2, 3)';
          if (cmd.startsWith('entid kill')) return 'Entity not found';
          return '';
        } };
        const result = await swapSignDots({ connection: conn, row, plan: { text: 'HI', pixels: [{ x: 1, y: 2, z: 3 }], spacing: 2, flip: false, rotate: 0 } });
        console.log(JSON.stringify({ spawned: result.spawned, removed: result.removed, ids: result.row.ids, text: result.row.text }));
        process.exit(result.spawned === 1 && result.removed === 0 && result.row.ids.includes('111') && result.row.text === 'HI' ? 0 : 1);
      `;
      try {
        const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
          env: { ...process.env, DATABASE_PATH: pathJoin(dir, 'bot.db') },
          cwd: process.cwd(),
          encoding: 'utf8',
          timeout: 30_000,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        return out.trim().endsWith('{"spawned":1,"removed":0,"ids":["900002","111"],"text":"HI"}');
      } catch {
        return false;
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    })(),
  );
  ok(
    'a half-built sign does not replace the old one',
    (() => {
      const dir = fs.mkdtempSync(pathJoin(tmpdir(), 'sign-swap-fail-'));
      const service = new URL('../src/services/entity-signs.js', import.meta.url).href;
      const database = new URL('../src/db/index.js', import.meta.url).href;
      const script = `
        const { initDatabase } = await import(${JSON.stringify(database)});
        initDatabase();
        const { saveEntitySign, listEntitySigns, swapSignDots } = await import(${JSON.stringify(service)});
        await saveEntitySign({ guildId: 'g1', name: 'test', text: 'I', shortname: 'stone-ore', spacing: 2, x: 0, y: 0, z: 0, ids: ['111'], pixels: [{ x: 1, y: 2, z: 3 }] });
        const [row] = await listEntitySigns({ guildId: 'g1' });
        const calls = [];
        let spawned = 0;
        const conn = { guildId: 'g1', connected: true, request: async (cmd) => {
          calls.push(cmd);
          if (cmd.startsWith('entity.spawn')) {
            spawned += 1;
            return spawned === 1 ? 'server spawned stone-ore[900004] at (1, 2, 3)' : 'Unknown entity - could be:';
          }
          return '';
        } };
        let error = null;
        try {
          await swapSignDots({ connection: conn, row, plan: { text: 'HI', pixels: [{ x: 1, y: 2, z: 3 }, { x: 2, y: 2, z: 3 }], spacing: 2 } });
        } catch (caught) {
          error = caught.message;
        }
        const [after] = await listEntitySigns({ guildId: 'g1' });
        const killed = (id) => calls.some((cmd) => cmd.startsWith('entid kill') && cmd.endsWith(id));
        console.log(JSON.stringify({ error: Boolean(error), ids: after.ids, pixels: after.pixels.length, oldKilled: killed('111'), newKilled: killed('900004') }));
        process.exit(error && after.ids.includes('111') && after.pixels.length === 1 && !killed('111') && killed('900004') ? 0 : 1);
      `;
      try {
        const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
          env: { ...process.env, DATABASE_PATH: pathJoin(dir, 'bot.db') },
          cwd: process.cwd(),
          encoding: 'utf8',
          timeout: 30_000,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        return out.trim().endsWith('{"error":true,"ids":["111"],"pixels":1,"oldKilled":false,"newKilled":true}');
      } catch {
        return false;
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    })(),
  );
  ok(
    'a sign edit keeps the place and the direction',
    (() => {
      const row = { x: 100, y: 20, z: 50, yaw: 90, spacing: 2, flip: true, rotate: 0 };
      const plan = buildSignEditPlan({ row, text: 'GO' });
      const centre = plan.pixels.reduce((sum, point) => sum + point.z, 0) / plan.pixels.length;

      // A sign saved before the yaw was stored: the dots give it back.
      const old = buildEntitySignPlan({ text: 'GO', x: 10, y: 5, z: 20, yaw: 180, spacing: 3 });
      const oldRow = { x: 10, y: 5, z: 20, spacing: 3, pixels: old.pixels };
      const edited = buildSignEditPlan({ row: oldRow, text: 'BYE' });
      const backTo = deriveSignYaw({ pixels: edited.pixels, x: 10, z: 20 });
      return (
        plan.text === 'GO' &&
        plan.flip === true &&
        plan.spacing === 2 &&
        // Yaw 90 turns the text along z, 2 m in front of the saved point.
        Math.abs(centre - 50) < 1 &&
        plan.pixels.every((point) => point.x === 102) &&
        // Yaw 180 still faces the same way after the edit.
        Math.abs(backTo - 180) <= 5
      );
    })(),
  );
  ok(
    'old bot posts are still found by their footer note',
    (() => {
      const copyright = getCopyright();
      const old = (marker) => `${marker} · ${copyright}`;
      return (
        footerHas(old('AstroBot board · competitions'), 'AstroBot board · competitions') &&
        footerStarts(old('AstroBot preview · shop'), 'AstroBot preview · shop') &&
        footerStarts(old('AstroBot update · 2026-12-14'), 'AstroBot update · ') &&
        footerHas(old('AstroBot leaderboard · kills'), 'AstroBot leaderboard · kills') &&
        footerHas(old('AstroBot support · tickets'), 'AstroBot support · tickets') &&
        vipItemIdFromFooter(old('AstroBot · vip store · paid-kit')) === 'paid-kit'
      );
    })(),
  );
  ok(
    'an old visible footer note moves into the hidden part',
    (() => {
      const copyright = getCopyright();
      const panel = repairFooterText(`AstroBot preview · shop · ${copyright}`);
      const store = repairFooterText(`AstroBot · vip store · paid-kit · ${copyright}`);
      return (
        visibleFooter(panel) === copyright &&
        footerStarts(panel, 'AstroBot preview · shop') &&
        visibleFooter(store) === copyright &&
        vipItemIdFromFooter(store) === 'paid-kit' &&
        repairFooterText('KOBA GAMES') === null &&
        repairFooterText(copyright) === null
      );
    })(),
  );
  ok(
    'every embed footer is only the copyright line',
    plain.data.footer?.text.startsWith(getCopyright()) &&
      footerHas(plain.data.footer?.text, 'Shop panel') &&
      !plain.data.footer.text.slice(0, getCopyright().length).includes('panel') &&
      plain.data.timestamp == null,
  );

  const { templatePreflight } = await import('../src/services/template-service.js');
  const preflightGuild = (canManage) => ({
    id: 'g',
    roles: { cache: new Collection() },
    channels: { cache: new Collection() },
    members: { me: { permissions: { has: (name) => canManage || !['ManageRoles', 'ManageChannels'].includes(name) } } },
  });
  const noPermission = templatePreflight(preflightGuild(false), { roles: [], channels: [] });
  ok(
    'template preflight names the missing permission',
    noPermission.ok === false && noPermission.blockers.some((line) => line.includes('Manage Roles')),
    JSON.stringify(noPermission.blockers),
  );
  const allowed = templatePreflight(preflightGuild(true), { roles: [], channels: [] });
  ok('template preflight passes when the bot can manage roles and channels', allowed.ok === true && allowed.blockers.length === 0);

  const { runStoreSmoke } = await import('./smoke-store.js');
  await runStoreSmoke({ ok, GUILD, ALICE, BOB, CAROL, DAVE, ROLE });

  // --- Steam links: profile parsing and the pending challenge -------------
  const steam = await import('../src/services/steam-link-service.js');
  ok('SteamID64 makes a profile XML URL', steam.steamProfileUrl('76561198000000000') === 'https://steamcommunity.com/profiles/76561198000000000/?xml=1');
  ok(
    'Steam profile link keeps the id',
    steam.steamProfileUrl('https://steamcommunity.com/profiles/76561198000000000/') ===
      'https://steamcommunity.com/profiles/76561198000000000/?xml=1',
  );
  ok('Steam custom name makes a vanity URL', steam.steamProfileUrl('astro_player') === 'https://steamcommunity.com/id/astro_player/?xml=1');
  ok('Steam input rejects a bad link', steam.steamProfileUrl('not a profile!') === null);
  const steamXml = `<?xml version="1.0"?><profile><steamID64>76561198000000000</steamID64><steamID><![CDATA[AstroPlayer]]></steamID><summary><![CDATA[ASTRO-ABCDE here]]></summary><privacyState>public</privacyState></profile>`;
  const parsedSteam = steam.parseSteamProfile(steamXml);
  ok('Steam profile XML is parsed', parsedSteam.steamId === '76561198000000000' && parsedSteam.persona === 'AstroPlayer');
  ok('Steam summary is readable', parsedSteam.summary.includes('ASTRO-ABCDE') && parsedSteam.privacy === 'public');
  const steamChallenge = steam.beginSteamChallenge({
    guildId: GUILD,
    userId: BOB,
    steamId: '76561198000000000',
    persona: 'AstroPlayer',
    profileUrl: 'https://steamcommunity.com/profiles/76561198000000000/',
  });
  ok('Steam challenge is per member', Boolean(steam.getSteamChallenge(steamChallenge.token, { guildId: GUILD, userId: BOB })));
  ok('Steam challenge rejects another member', steam.getSteamChallenge(steamChallenge.token, { guildId: GUILD, userId: CAROL }) === null);
  ok('Steam code has the ASTRO prefix', steamChallenge.code.startsWith('ASTRO-'));

  const { panelIsCurrent } = await import('../src/commands/deploy-panels.js');
  ok(
    'panel refresh rewrites healthy cards only when asked',
    panelIsCurrent({ found: true, hasButtons: true, stale: false }, false) === true &&
      panelIsCurrent({ found: true, hasButtons: true, stale: false }, true) === false,
    'refresh truth table failed',
  );

  ok(
    'ORP dome moves online, pending, protected and then expires',
    (() => {
      const at = 1_000_000_000_000;
      const fresh = nextOrpState({ state: 'online' }, { now: at, membersOnline: 0, activationMinutes: 15, expiresHours: 24 });
      const back = nextOrpState({ state: 'protected', offlineSince: at - 3_600_000 }, { now: at, membersOnline: 1 });
      const waiting = nextOrpState(
        { state: 'pending', offlineSince: at - 5 * 60_000 },
        { now: at, membersOnline: 0, activationMinutes: 15, expiresHours: 24 },
      );
      const ready = nextOrpState(
        { state: 'pending', offlineSince: at - 16 * 60_000 },
        { now: at, membersOnline: 0, activationMinutes: 15, expiresHours: 24 },
      );
      const gone = nextOrpState(
        { state: 'protected', offlineSince: at - 25 * 3_600_000 },
        { now: at, membersOnline: 0, activationMinutes: 15, expiresHours: 24 },
      );
      return (
        fresh.state === 'pending' &&
        fresh.offlineSince === at &&
        back.state === 'online' &&
        back.offlineSince === null &&
        waiting.state === 'pending' &&
        ready.state === 'protected' &&
        gone.expired === true
      );
    })(),
    'ORP state machine failed',
  );
  ok(
    'ORP zone commands carry colour, damage and size',
    (() => {
      const config = { npcDamage: false, radiation: 0, buildingDamage: false };
      const create = buildOrpZoneCommands({ zoneName: 'orp_1', x: 1, y: 2, z: 3, radius: 30, config });
      const online = buildOrpStateCommands({ zoneName: 'orp_1', state: 'online', config });
      const guarded = buildOrpStateCommands({ zoneName: 'orp_1', state: 'protected', config });
      return (
        create[0].includes('Sphere 30 0 0 0 1 0') &&
        online.some((line) => line.includes('allowbuildingdamage 1')) &&
        guarded.some((line) => line.includes('allowbuildingdamage 0')) &&
        guarded.some((line) => line.includes('color'))
      );
    })(),
    'ORP command plan failed',
  );
  ok(
    'ORP refuses a dome inside the spacing rule',
    orpSpacingError({ zones: [{ x: 0, z: 0, radius: 30, name: 'one' }], x: 10, z: 0, radius: 30, minDistance: 10 }) !== null &&
      orpSpacingError({ zones: [{ x: 0, z: 0, radius: 10, name: 'one' }], x: 200, z: 0, radius: 10, minDistance: 10 }) === null,
    'ORP spacing failed',
  );
  ok(
    'Weapons and turrets read as player words',
    prettyWeapon('rifle.ak') === 'Assault Rifle' &&
      prettyWeapon('rifle.ak.item') === 'Assault Rifle' &&
      prettyWeapon('bow.hunting') === 'Hunting Bow' &&
      prettyWeapon('AssaultRifle') === 'Assault Rifle' &&
      isNpc('autoturret_12') &&
      isNpc('bradleyapc') &&
      isNpc('patrolhelicopter') &&
      npcLabel('autoturret_12') === 'Auto Turret' &&
      npcLabel('guntrap') === 'Shotgun Trap' &&
      parseLine('Alice was killed by autoturret_5').npc === true &&
      parseLine('Alice was killed by bradleyapc').npc === true,
    'weapon or turret mapping failed',
  );
  {
    const pvpLine = gameChatKillText({
      event: { guildId: null, killer: { name: 'Alice' }, victim: { name: 'Bob' }, distance: 42 },
      settings: { killfeed: {} },
    });
    const pveLine = gameChatKillText({
      event: { guildId: null, killer: { name: 'Alice' }, victim: { name: 'bear_12' }, npc: true },
      settings: { killfeed: {} },
    });
    const armedLine = gameChatKillText({
      event: { guildId: null, killer: { name: 'Alice' }, victim: { name: 'Bob' }, distance: 12, weapon: 'AK-47' },
      settings: { killfeed: {} },
    });
    ok(
      'Game chat kill line has colours, distance, weapon and a clean NPC name',
      pvpLine.startsWith('<#FF5555>Alice') && pvpLine.includes('42m') && pvpLine.includes('K/D') &&
        !pvpLine.includes('using') && !pvpLine.includes('{weapon}') &&
        armedLine.includes('Assault Rifle') && armedLine.includes('using') &&
        pveLine.includes('Alice') && pveLine.includes('Bear') && !pveLine.includes('bear_12'),
      'game chat kill line failed',
    );
  }
  ok(
    'killfeed never prints an entity id as a name',
    shownKillName({ name: '4992346' }) === 'a world object' &&
      shownKillName({ name: 'Zero0None0' }) === 'Zero0None0' &&
      shownKillName(null) === 'Unknown',
    'killfeed id guard failed',
  );
  ok(
    'Sign direction turns compass points into yaw angles',
    directionYaw('N') === 0 &&
      directionYaw('NE') === 45 &&
      directionYaw('E') === 90 &&
      directionYaw('SW') === 225 &&
      directionYaw('270') === 270 &&
      directionYaw('n') === 0 &&
      directionYaw(null) === null,
    'sign direction failed',
  );
  ok(
    'Kit messages carry chat colours that Discord strips',
    stripChatColors(DEFAULT_CLAIM_MESSAGE).startsWith('Kit {kit} is yours') &&
      DEFAULT_CLAIM_MESSAGE.startsWith('<color=#A855F7>') &&
      DEFAULT_COOLDOWN_MESSAGE.startsWith('<color=#22C55E>') &&
      DEFAULT_COOLDOWN_MESSAGE.includes('<color=#EF4444>{time}</color>') &&
      !stripChatColors(DEFAULT_COOLDOWN_MESSAGE).includes('<'),
    'kit colours failed',
  );
  ok(
    'zone list parser reads names, info lines and comma lists',
    (() => {
      const one = parseZoneList('alpha\nbeta\n');
      const info = parseZoneList('Name [sign_1] Enabled [True] Position [(1.00, 2.00, 3.00)]');
      const live = parseZoneList('Name [harbor_1] Enabled [True]\nName [sign_mark_0001] Enabled [True]');
      const commas = parseZoneList('Zones (2): orp_1, booth_2');
      const none = parseZoneList('No custom zones found');
      return (
        one.join(',') === 'alpha,beta' &&
        info.join(',') === 'sign_1' &&
        commas.join(',') === 'orp_1,booth_2' &&
        none.length === 0 &&
        live.join(',') === 'harbor_1,sign_mark_0001' &&
        filterZoneNames([...one, ...info, ...commas, ...live], 'sign_').join(',') === 'sign_1,sign_mark_0001' &&
        matchZoneName(live, 'SIGN_MARK_0001') === 'sign_mark_0001' &&
        matchZoneName(live, 'mark') === 'sign_mark_0001' &&
        matchZoneName(live, 'nothing') === null &&
        filterZoneNames(one, '').length === 2
      );
    })(),
    'zone list parse failed',
  );
  ok(
    'ORP chat trigger takes only the set phrases',
    isOrpTrigger('!orp') &&
      isOrpTrigger('Can I Build Around Here?') &&
      !isOrpTrigger('i need scrap') &&
      orpConfig({ orpZone: { enabled: true, radius: 500 } }).radius === 100,
    'ORP trigger failed',
  );


  // --- template builder and wipe refresh/reset --------------------------
  {
    const b = await import('../src/services/template-builder-service.js');
    const inGame = b.compileBuilder({
      mode: 'in-game',
      baseColor: '#FFFFFF',
      tokens: [
        { text: '{KillerPlayerName}', color: '#FFD700' },
        { text: 'killed', color: null },
        { text: '{VictimPlayerName}', color: '#FF5555' },
      ],
    });
    ok(
      'builder In-Game compiler wraps colors and restores the base color',
      inGame === '<#FFD700>{KillerPlayerName}<#FFFFFF> killed <#FF5555>{VictimPlayerName}<#FFFFFF>' &&
        !inGame.includes('<##'),
      inGame,
    );
    const withBase = b.compileBuilder({
      mode: 'in-game',
      baseColor: '#00FF00',
      tokens: [
        { text: '{KillerPlayerName}', color: '#FFD700' },
        { text: 'killed', color: null },
        { text: '(', color: null },
        { text: '{Weapon}', color: null },
        { text: ')', color: null },
      ],
    });
    ok(
      'builder base color starts the line and spacing stays tight around punctuation',
      withBase === '<#00FF00><#FFD700>{KillerPlayerName}<#00FF00> killed ({Weapon})',
      withBase,
    );
    const discord = b.compileBuilder({
      mode: 'discord',
      baseColor: '#FFFFFF',
      tokens: [
        { text: '💀', color: '#FF0000' },
        { text: '**{KillerPlayerName}**', color: '#FFD700' },
        { text: 'killed', color: null },
      ],
    });
    ok(
      'builder Discord compiler keeps emoji and markdown and drops color tags',
      discord === '💀 **{KillerPlayerName}** killed' && !discord.includes('<#'),
      discord,
    );
    b.resetBuilderState('builder-guild', 'builder-user', 'in-game');
    const initial = b.getBuilderState('builder-guild', 'builder-user');
    const initialCount = initial.tokens.length;
    const initialPreview = b.previewBuilder(initial);
    ok(
      'builder starts with the required state shape and realistic mock preview',
      JSON.stringify(Object.keys(initial).sort()) === JSON.stringify(['baseColor', 'mode', 'tokens']) &&
        initial.mode === 'in-game' &&
        initial.baseColor === '#FFFFFF' &&
        initial.tokens.every((token) => typeof token.text === 'string' && (token.color === null || /^#[0-9A-F]{6}$/.test(token.color))) &&
        initialPreview.text === '[CLAN] AstroKing killed Bob from 142m (AK-47)',
      initialPreview.text,
    );
    b.addBuilderToken('builder-guild', 'builder-user', 'Killed 🔥');
    const stripped = b.getBuilderState('builder-guild', 'builder-user');
    const lastToken = stripped.tokens.at(-1);
    ok(
      'builder In-Game strips Unicode emojis from added words',
      lastToken.text === 'Killed ' && !/🔥/.test(lastToken.text),
      JSON.stringify(lastToken),
    );
    b.undoBuilder('builder-guild', 'builder-user');
    ok(
      'builder undo pops the last token',
      b.getBuilderState('builder-guild', 'builder-user').tokens.length === initialCount,
    );
    b.setBuilderBrush('builder-guild', 'builder-user', 'base');
    const colorResult = b.setBuilderHexColor('builder-guild', 'builder-user', '#112233');
    const recolored = b.compileBuilder(b.getBuilderState('builder-guild', 'builder-user'));
    ok(
      'builder color brush paints the message base color and restores it after tokens',
      colorResult.target === 'base' &&
        b.getBuilderState('builder-guild', 'builder-user').baseColor === '#112233' &&
        recolored.startsWith('<#112233>') &&
        recolored.includes('<#112233> killed'),
      recolored,
    );
    b.setBuilderMode('builder-guild', 'builder-user', 'discord');
    const discordState = b.getBuilderState('builder-guild', 'builder-user');
    const discordCompiled = b.compileBuilder(discordState);
    ok(
      'builder Discord mode allows emojis and hides color tags in the output',
      discordState.mode === 'discord' && !discordCompiled.includes('<#') && discordCompiled.includes('{KillerPlayerName}'),
      discordCompiled,
    );
    b.loadBuilderPreset('builder-guild', 'builder-user', 'in-game', 'classic');

    const builderPanel = (await import('../src/panels/builder.js')).default;
    const panelCtx = { guildId: 'builder-guild', userId: 'builder-user' };
    const inGamePayload = await builderPanel.render({ ctx: panelCtx, params: {} });
    const rows = inGamePayload.components.map((actionRow) => actionRow.toJSON());
    const optionCounts = rows.map((actionRow) => actionRow.components[0].options?.length ?? 0);
    const allSelectsReset = rows
      .filter((actionRow) => actionRow.components[0].type === 3)
      .every((actionRow) => actionRow.components[0].options.every((option) => !option.default));
    const embedData = inGamePayload.embeds[0].data;
    ok(
      'builder panel uses five rows, resets selects, and stays within 25 options',
      rows.length === 5 &&
        optionCounts[0] === 9 &&
        optionCounts[1] <= 25 &&
        optionCounts[2] <= 25 &&
        optionCounts[3] === 9 &&
        optionCounts[4] === 0 &&
        rows[4].components.length === 5 &&
        allSelectsReset &&
        embedData.fields.some((field) => field.name === 'Raw Template Output' && field.value.includes('<#FFD700>')) &&
        embedData.fields.some((field) => field.name === 'Live Mock Preview' && field.value.includes('AstroKing')),
      JSON.stringify(optionCounts),
    );
    ok(
      'builder In-Game row 4 has the color presets and custom hex option',
      rows[3].components[0].options.some((option) => option.value === '#FF5555') &&
        rows[3].components[0].options.some((option) => option.value === 'custom') &&
        rows[3].components[0].options.length === 9,
    );
    const buttonLabels = rows[4].components.map((component) => component.label ?? '');
    ok(
      'builder Row 5 has Undo, target toggle, New Line, Custom Word and Save',
      buttonLabels.length === 5 &&
        rows[4].components.some((component) => component.label === 'Undo') &&
        rows[4].components.some((component) => component.label.startsWith('Target:')) &&
        rows[4].components.some((component) => component.label === 'New Line') &&
        rows[4].components.some((component) => component.label === 'Custom Word') &&
        rows[4].components.some((component) => component.label === 'Save'),
      JSON.stringify(buttonLabels),
    );

    b.setBuilderMode('builder-guild', 'builder-user', 'discord');
    const discordPayload = await builderPanel.render({ ctx: panelCtx, params: {} });
    const discordRows = discordPayload.components.map((actionRow) => actionRow.toJSON());
    const discordRow4Values = discordRows[3].components[0].options.map((option) => option.value);
    ok(
      'builder Discord mode hides color tags and shows the seven emoji tokens',
      ['💀', '🔫', '🎯', '🏆', '🔥', '💰', '📍'].every((emoji) => discordRow4Values.includes(emoji)) &&
        discordRows[3].components[0].placeholder === 'Add a Discord emoji' &&
        discordRows[1].components[0].options.length <= 25 &&
        discordRows[2].components[0].options.length <= 25,
      discordRows[3].components[0].placeholder,
    );

    const copyPayload = await builderPanel.render({ ctx: panelCtx, params: { copied: 'COPY-ME' } });
    const savedGuild = `${GUILD}builder`;
    b.loadBuilderPreset(savedGuild, 'save-user', 'in-game', 'classic');
    const saved = b.saveBuilderTemplate(savedGuild, 'save-user');
    const savedDiscordGuild = `${GUILD}builder2`;
    b.resetBuilderState(savedDiscordGuild, 'save-user', 'discord');
    const savedDiscord = b.saveBuilderTemplate(savedDiscordGuild, 'save-user');
    ok(
      'builder Save writes the matching layout and returns copyable output',
      saved.path === 'killfeed.gameChatLayout' &&
        saved.compiled.startsWith('<#AAAAAA>{KillerClanTag}<#FFFFFF>') &&
        getGuildSettings(savedGuild).killfeed.gameChatLayout === saved.compiled &&
        savedDiscord.path === 'killfeed.layout' &&
        getGuildSettings(savedDiscordGuild).killfeed.layout === savedDiscord.compiled &&
        String(copyPayload.content).includes('COPY-ME'),
      saved.path,
    );

    const builderComponent = (await import('../src/components/builder.js')).default;
    b.resetBuilderState(savedGuild, 'click-user', 'in-game');
    const componentCtx = {
      guildId: savedGuild,
      userId: 'click-user',
      args: ['row2'],
      values: ['{KillerPlayerName}'],
      isModal: false,
      option: () => null,
      modal: () => null,
      panel: (id, params) => ({ id, params }),
    };
    const beforeCount = b.getBuilderState(savedGuild, 'click-user').tokens.length;
    await builderComponent.execute(componentCtx);
    const afterAdd = b.getBuilderState(savedGuild, 'click-user').tokens.length;
    const savedInteraction = await builderComponent.execute({ ...componentCtx, args: ['save'], values: [] });
    ok(
      'builder component adds a token and save returns a copyable template',
      afterAdd === beforeCount + 1 &&
        savedInteraction?.params?.copied === b.compileBuilder(b.getBuilderState(savedGuild, 'click-user')) &&
        getGuildSettings(savedGuild).killfeed.gameChatLayout === savedInteraction?.params?.copied,
      String(savedInteraction?.params?.copied ?? ''),
    );
    b.resetBuilderState('bg-undo', 'bu-undo', 'in-game');
    b.setBuilderBrush('bg-undo', 'bu-undo', 'token');
    b.setBuilderHexColor('bg-undo', 'bu-undo', '#123456');
    const changedColor = b.getBuilderState('bg-undo', 'bu-undo').tokens.find((token) => token.color === '#123456');
    b.undoBuilder('bg-undo', 'bu-undo');
    ok(
      'builder undo reverts the last color change',
      Boolean(changedColor) && !b.getBuilderState('bg-undo', 'bu-undo').tokens.some((token) => token.color === '#123456'),
    );
  }

  ok(
    'server refresh schedule parses daily, weekly and hour intervals',
    parseRefreshTime('4:05') === '04:05' &&
      parseRefreshFrequency('daily').frequency === 'daily' &&
      parseRefreshFrequency('every 6 hours').intervalHours === 6 &&
      parseRefreshFrequency('weekly').frequency === 'weekly' &&
      parseRefreshFrequency('every 2 days').intervalHours === 48 &&
      parseWeekday('Monday') === 1 &&
      parseWeekday('friday') === 5 &&
      parseOptionalCountdowns('').length === 0 &&
      parseOptionalCountdowns('15, 5, 15').join(',') === '15,5',
  );
  {
    const now = Date.UTC(2026, 11, 15, 10, 0, 0);
    const dailyPast = new Date(nextRefreshAt({ refresh_frequency: 'daily', refresh_time: '04:00' }, now, 'UTC')).toISOString();
    const dailyLater = new Date(nextRefreshAt({ refresh_frequency: 'daily', refresh_time: '12:00' }, now, 'UTC')).toISOString();
    const weekly = new Date(
      nextRefreshAt({ refresh_frequency: 'weekly', refresh_weekday: 1, refresh_time: '04:00' }, now, 'UTC'),
    ).toISOString();
    const interval = new Date(
      nextRefreshAt({ refresh_frequency: 'interval', refresh_interval_hours: 6 }, now, 'UTC'),
    ).toISOString();
    const intervalAligned = new Date(
      nextRefreshAt({ refresh_frequency: 'interval', refresh_interval_hours: 6, refresh_time: '05:00' }, now, 'UTC'),
    ).toISOString();
    ok(
      'refresh times roll to the next local slot and interval hours align to the clock time',
      dailyPast === '2026-12-16T04:00:00.000Z' &&
        dailyLater === '2026-12-15T12:00:00.000Z' &&
        weekly === '2026-12-21T04:00:00.000Z' &&
        interval === '2026-12-15T16:00:00.000Z' &&
        intervalAligned === '2026-12-15T11:00:00.000Z',
      `${dailyPast}|${dailyLater}|${weekly}|${interval}|${intervalAligned}`,
    );
    const profile = {
      next_refresh_at: now + 9 * 60_000,
      refresh_countdowns: '15,5',
      announced_refresh_stages: '',
    };
    ok(
      'refresh countdown stages announce once and in order',
      dueRefreshStage(profile, now) === 15 &&
        dueRefreshStage({ ...profile, announced_refresh_stages: '15' }, now + 6 * 60_000) === 5 &&
        dueRefreshStage({ ...profile, refresh_countdowns: '' }, now) === null,
    );
  }
  ok(
    'serverinfo map parser detects a changed seed or world size',
    parseServerMap(JSON.stringify({ Uptime: 100, Seed: 111, WorldSize: 3000 })).seed === 111 &&
      parseServerMap(JSON.stringify({ Seed: 111, WorldSize: 3000 })).worldsize === 3000 &&
      mapChanged({ previous: { seed: 111, worldsize: 3000 }, current: { seed: 222, worldsize: 3000 } }) &&
      mapChanged({ previous: { seed: 111, worldsize: 3000 }, current: { seed: 111, worldsize: 4500 } }) &&
      !mapChanged({ previous: { seed: 111, worldsize: 3000 }, current: { seed: 111, worldsize: 3000 } }),
  );
  await okAsync('live server map identity falls back to server.seed and server.worldsize', async () => {
    const calls = [];
    const connection = {
      request: async (command) => {
        calls.push(command);
        if (command === 'server.seed') return 'server.seed: "1263339660"';
        if (command === 'server.worldsize') return 'server.worldsize: "4500"';
        return '';
      },
    };
    const liveInfo = JSON.stringify({ Uptime: 100, Map: 'Procedural Map', SaveCreatedTime: '12/15/2026 05:56:13' });
    const map = await resolveServerMap(connection, liveInfo);
    if (map.seed !== 1263339660 || map.worldsize !== 4500 || calls.join(',') !== 'server.seed,server.worldsize') {
      throw new Error(`map=${JSON.stringify(map)} calls=${calls.join(',')}`);
    }
    return parseMapCommandValue('server.seed: "1263339660"') === 1263339660 && parseMapCommandValue('none') === null;
  });
  await okAsync('a failed refresh retries in five minutes and does not advance the schedule', async () => {
    const now = Date.UTC(2026, 11, 15, 10, 0, 0);
    const profile = createWipeProfile({
      guildId: `${GUILD}rf`,
      serverId: 'srv-rf',
      name: 'Retry refresh',
      intervalHours: 24,
      nextWipeAt: now + 86_400_000,
      channelId: 'wipe-channel',
      refreshEnabled: true,
      refreshFrequency: 'daily',
      refreshTime: '04:00',
      nextRefreshAt: now - 1000,
    });
    const client = { channels: { fetch: async () => ({ send: async () => ({}) }) } };
    try {
      const result = await executeRefresh(getWipeProfile(profile.id), { client, rconManager: null, now });
      const after = getWipeProfile(profile.id);
      if (!result.errors.length || result.next !== now + 5 * 60_000 || result.awaitingOnline) throw new Error(JSON.stringify(result));
      if (after.next_refresh_at !== now + 5 * 60_000 || after.last_refresh_at != null) {
        throw new Error(`next=${after.next_refresh_at} last=${after.last_refresh_at}`);
      }
    } finally {
      deleteWipeProfile(profile.id);
    }
  });
  await okAsync('a real wipe resets saved signs and zones for that guild only', async () => {
    const dir = fs.mkdtempSync(pathJoin(tmpdir(), 'wipe-reset-'));
    const database = new URL('../src/db/index.js', import.meta.url).href;
    const resetService = new URL('../src/services/wipe-reset.js', import.meta.url).href;
    const wipeService = new URL('../src/services/wipe-service.js', import.meta.url).href;
    const wipesRepo = new URL('../src/db/repositories/wipes.js', import.meta.url).href;
    const script = `
      import fs from 'node:fs';
      import path from 'node:path';
      const { initDatabase, getDb } = await import(${JSON.stringify(database)});
      initDatabase();
      const dir = path.dirname(process.env.DATABASE_PATH);
      const rows = [{ name: 'a', guildId: 'g1' }, { name: 'b', guildId: 'g2' }];
      for (const [file, key] of [['entity-signs.json','signs'],['signs.json','signs'],['protects.json','protects'],['arena-zones.json','arenas'],['booths.json','booths'],['booth-grid.json','grids'],['portals.json','domes'],['orp-zones.json','zones'],['spawn-points.json','points']]) {
        fs.writeFileSync(path.join(dir, file), JSON.stringify({ [key]: rows }));
      }
      getDb().prepare('INSERT INTO player_homes (guild_id, user_id, x, y, z, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run('g1', 'u1', 1, 2, 3, 1);
      getDb().prepare('INSERT INTO kill_zones (id, guild_id, name, mode, shape, created_at) VALUES (?, ?, ?, ?, ?, ?)').run('z1', 'g1', 'zone', 'safe', '{"type":"circle","x":0,"z":0,"radius":5}', 1);
      const { executeWipe } = await import(${JSON.stringify(wipeService)});
      const { createWipeProfile, getWipeProfile, deleteWipeProfile } = await import(${JSON.stringify(wipesRepo)});
      const profile = createWipeProfile({ guildId: 'g1', serverId: 'srv', name: 'Reset wipe', intervalHours: 24, nextWipeAt: Date.now() + 1000, autoRestart: true, restartCommand: 'restart 0', channelId: 'chan' });
      const client = { channels: { fetch: async () => ({ send: async () => ({}) }) } };
      const failed = await executeWipe(getWipeProfile(profile.id), { client, rconManager: null, now: Date.now() });
      const files = ['entity-signs.json','signs.json','protects.json','arena-zones.json','booths.json','booth-grid.json','portals.json','orp-zones.json','spawn-points.json'];
      const keys = ['signs','signs','protects','arenas','booths','grids','domes','zones','points'];
      const countLeft = () => files.map((file, index) => JSON.parse(fs.readFileSync(path.join(dir, file)))[keys[index]].filter((row) => row.guildId === 'g1').length).reduce((a, b) => a + b, 0)
        + getDb().prepare('SELECT COUNT(*) AS n FROM player_homes WHERE guild_id = ?').get('g1').n
        + getDb().prepare('SELECT COUNT(*) AS n FROM kill_zones WHERE guild_id = ?').get('g1').n;
      const ownAfterFail = countLeft();
      const rconManager = { connections: new Map([['srv', { serverId: 'srv', connected: true, send: async () => {} }]]) };
      const result = await executeWipe(getWipeProfile(profile.id), { client, rconManager, now: Date.now() + 2000 });
      deleteWipeProfile(profile.id);
      const ownLeft = countLeft();
      const otherLeft = files.map((file, index) => JSON.parse(fs.readFileSync(path.join(dir, file)))[keys[index]].filter((row) => row.guildId === 'g2').length).reduce((a, b) => a + b, 0);
      const homes = getDb().prepare('SELECT COUNT(*) AS n FROM player_homes WHERE guild_id = ?').get('g1').n;
      const zones = getDb().prepare('SELECT COUNT(*) AS n FROM kill_zones WHERE guild_id = ?').get('g1').n;
      console.log(JSON.stringify({ ownLeft, ownAfterFail, otherLeft, homes, zones, failedReset: failed.reset === null, total: result.reset?.total ?? -1 }));
      process.exit(ownLeft === 0 && ownAfterFail >= 11 && otherLeft === 9 && homes === 0 && zones === 0 && failed.reset === null && result.reset?.total >= 11 ? 0 : 1);
    `;
    try {
      const out = execFileSync(process.execPath, ['--experimental-sqlite', '--input-type=module', '-e', script], {
        env: { ...process.env, DATABASE_PATH: pathJoin(dir, 'bot.db') },
        cwd: process.cwd(),
        encoding: 'utf8',
        timeout: 30_000,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const last = out.trim().split('\n').at(-1) ?? '';
      if (!last.startsWith('{') || JSON.parse(last).ownLeft !== 0 || JSON.parse(last).otherLeft !== 9) {
        throw new Error(last);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // --- visual Kit Builder, Card Studio and Marketplace asset rules --------
  {
    const ak = searchRustItems('ak', { limit: 200 });
    const rifleAt = ak.findIndex((item) => item.shortname === 'rifle.ak');
    const cakeAt = ak.findIndex((item) => item.shortname === 'cakefiveyear');
    const speakerAt = ak.findIndex((item) => item.shortname === 'connected.speaker');
    ok(
      'catalog search ranks exact-token ak matches before loose substrings',
      rifleAt === 0 &&
        ak.slice(0, 4).every((item) => item.shortname === 'rifle.ak' || item.shortname.startsWith('rifle.ak.') || /\bak\b/i.test(item.name)) &&
        (cakeAt === -1 || rifleAt < cakeAt) &&
        (speakerAt === -1 || rifleAt < speakerAt),
      `rifle@${rifleAt} cake@${cakeAt} speaker@${speakerAt}`,
    );
  }

  {
    const {
      CONTAINER_CAPS,
      appendKitItem,
      buildKitConsoleCommands,
      containerCounts,
      defaultStackForItem,
      findKitCatalogItem,
    } = await import('../src/services/kit-builder-service.js');
    const stack = (shortname) => defaultStackForItem(findKitCatalogItem(GUILD, shortname));
    ok(
      'kit builder uses smart default stack sizes',
      stack('rifle.ak') === 1 &&
        stack('metal.facemask') === 1 &&
        stack('hammer') === 1 &&
        stack('ammo.rifle') === 128 &&
        stack('ammo.pistol') === 128 &&
        stack('ammo.shotgun') === 64 &&
        stack('syringe.medical') === 3 &&
        stack('wood') === 1000,
      ['rifle.ak', 'ammo.rifle', 'ammo.pistol', 'ammo.shotgun', 'syringe.medical', 'wood'].map((s) => `${s}:${stack(s)}`).join(','),
    );
    const draft = { state: { kitName: 'Caps', activeContainer: 'wear', items: [] } };
    const fakeItem = { shortname: 'rifle.ak', name: 'Assault Rifle', category: 'Weapons', image: null };
    for (let index = 0; index < CONTAINER_CAPS.wear; index += 1) appendKitItem(draft, fakeItem);
    const wearFull = appendKitItem(draft, fakeItem);
    draft.state.activeContainer = 'belt';
    for (let index = 0; index < CONTAINER_CAPS.belt; index += 1) appendKitItem(draft, fakeItem);
    const beltFull = appendKitItem(draft, fakeItem);
    draft.state.activeContainer = 'main';
    for (let index = 0; index < CONTAINER_CAPS.main; index += 1) appendKitItem(draft, fakeItem);
    const mainFull = appendKitItem(draft, fakeItem);
    const counts = containerCounts(draft.state.items);
    ok(
      'kit builder enforces Gear 7, Belt 6 and Inventory 24 slot caps',
      CONTAINER_CAPS.wear === 7 &&
        CONTAINER_CAPS.belt === 6 &&
        CONTAINER_CAPS.main === 24 &&
        counts.wear === 7 &&
        counts.belt === 6 &&
        counts.main === 24 &&
        wearFull.full &&
        beltFull.full &&
        mainFull.full &&
        /Switch \*\*Target Container\*\* in Row 1/.test(mainFull.message),
      JSON.stringify(counts),
    );
    const commands = buildKitConsoleCommands({
      kitName: 'Starter',
      activeContainer: 'belt',
      items: [
        { container: 'belt', shortname: 'rifle.ak', name: 'Assault Rifle', amount: 1, skin: 0, iconUrl: null },
        { container: 'main', shortname: 'ammo.rifle', name: '5.56 Rifle Ammo', amount: 128, skin: 0, iconUrl: null },
      ],
    });
    ok(
      'kit console commands use the Rust Console Kit Manager syntax',
      commands[0] === 'kit delete "Starter"' &&
        commands[1] === 'kit add "Starter" "rifle.ak" "1" "1" "Belt"' &&
        commands[2] === 'kit add "Starter" "ammo.rifle" "128" "1" "Main"',
      commands.join(' | '),
    );
  }

  {
    const renderer = await import('../src/services/kit-card-renderer.js');
    const theme = renderer.normalizeTheme({
      preset: 'clean-glass',
      frameColor: '#abc',
      slotColor: '#11223380',
      textColor: '#fff',
      wonkiness: 4,
      watermarkPosition: 'center',
    });
    const tiltA = renderer.tiltForItem('rifle.ak', 3, 4);
    const tiltB = renderer.tiltForItem('rifle.ak', 3, 4);
    ok(
      'card studio normalizes hex colors, alpha, wonkiness and watermark position',
      theme.frameColor === '#AABBCC' &&
        theme.slotColor === '#11223380' &&
        theme.textColor === '#FFFFFF' &&
        theme.wonkiness === 4 &&
        theme.watermarkPosition === 'center' &&
        renderer.hexToRgba('#11223380').includes('rgba(17, 34, 51, 0.502)') &&
        tiltA === tiltB &&
        Math.abs(tiltA) <= 4,
      JSON.stringify(theme),
    );
  }

  await okAsync('kit card renders a 1200x675 PNG with auto-resized aspect-locked watermark', async () => {
    const dir = fs.mkdtempSync(pathJoin(tmpdir(), 'kit-card-'));
    const previous = process.env.KIT_BUILDER_DIR;
    process.env.KIT_BUILDER_DIR = dir;
    try {
      const { createCanvas, loadImage } = await import('@napi-rs/canvas');
      const { renderKitCard, saveKitBrandingAsset, kitBrandingFile } = await import('../src/services/kit-card-renderer.js');
      const watermark = createCanvas(600, 300);
      const wmCtx = watermark.getContext('2d');
      wmCtx.fillStyle = '#FFD166';
      wmCtx.fillRect(0, 0, 600, 300);
      await saveKitBrandingAsset({ guildId: 'smoke-card', kind: 'watermark', buffer: watermark.toBuffer('image/png') });
      const saved = await loadImage(kitBrandingFile('smoke-card', 'watermark'));
      const png = await renderKitCard({
        guildId: 'smoke-card',
        state: {
          kitName: 'Starter',
          activeContainer: 'belt',
          items: [
            { container: 'belt', shortname: 'rifle.ak', name: 'Assault Rifle', amount: 1, skin: 0, iconUrl: null },
            { container: 'main', shortname: 'ammo.rifle', name: '5.56 Rifle Ammo', amount: 128, skin: 0, iconUrl: null },
          ],
        },
        theme: { preset: 'rust-dark', frameColor: '#E05A33', slotColor: '#15110FCC', textColor: '#FFF4E6', wonkiness: 4, watermarkPosition: 'bottom-right' },
        serverName: 'Smoke Server',
        invite: 'discord.gg/astrobot',
      });
      const rendered = await loadImage(png);
      if (rendered.width !== 1200 || rendered.height !== 675) throw new Error(`${rendered.width}x${rendered.height}`);
      if (saved.width !== 440 || saved.height !== 160) throw new Error(`watermark ${saved.width}x${saved.height}`);
      if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('not a PNG');
      return true;
    } finally {
      if (previous === undefined) delete process.env.KIT_BUILDER_DIR;
      else process.env.KIT_BUILDER_DIR = previous;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  await okAsync('kit builder panel has 5 rows, reset selects and Card Studio tabs', async () => {
    const { loadKitDraft, saveKitDraftPayload } = await import('../src/services/kit-builder-service.js');
    const ctx = {
      guildId: 'smoke-kb-panel',
      userId: ALICE,
      grants: new Set([ACCESS.PLAYER, ACCESS.ADMIN]),
      guild: { name: 'Smoke Server', roles: { cache: new Map() } },
    };
    const draft = loadKitDraft(ctx.guildId, ctx.userId);
    draft.state.items = [];
    draft.ui.view = 'loadout';
    saveKitDraftPayload(ctx.guildId, ctx.userId, draft);
    const loadout = await registry.panels.get('kit-builder').render({ ctx, params: {} });
    const rows = loadout.components;
    const selectDefaults = rows.slice(0, 2).flatMap((actionRow) => actionRow.components[0].options ?? []).filter((option) => option.default);
    if (rows.length !== 5 || rows.some((actionRow) => actionRow.components.length > 5)) throw new Error('bad row count');
    if (rows[0].components[0].options.length !== 18) throw new Error(`row1 options ${rows[0].components[0].options.length}`);
    if (rows[1].components[0].options.length > 25) throw new Error('row2 over 25 options');
    if (selectDefaults.length !== 0) throw new Error('select option keeps default after render');
    const embed = loadout.embeds[0].data ?? loadout.embeds[0];
    if (embed.image?.url !== 'attachment://kit-card.png' || loadout.files.length !== 1) throw new Error('card not attached');
    const labels = rows.map((actionRow) => actionRow.components.map((component) => (component.data ?? component).label));
    if (!labels[2].includes('Search catalog') || !labels[2].includes('Amount / Skin / Name') || !labels[2].includes('Undo') || !labels[2].includes('Card Studio')) {
      throw new Error(`row3 ${labels[2]}`);
    }
    if (!labels[3].includes('Add to Server') || !labels[3].includes('Create Bind') || !labels[3].includes('Publish to Marketplace') || !labels[3].includes('Save Image')) {
      throw new Error(`row4 ${labels[3]}`);
    }
    draft.ui.view = 'studio';
    saveKitDraftPayload(ctx.guildId, ctx.userId, draft);
    const studio = await registry.panels.get('kit-builder').render({ ctx, params: {} });
    const studioRows = studio.components;
    if (studioRows.length !== 5) throw new Error('studio rows');
    if (studioRows[0].components[0].options.length !== 12 || studioRows[1].components[0].options.length !== 8) {
      throw new Error('studio select options');
    }
    const studioLabels = studioRows.map((actionRow) => actionRow.components.map((component) => (component.data ?? component).label));
    if (!studioLabels[2].includes('Upload Watermark') || !studioLabels[2].includes('Upload Background') || !studioLabels[2].includes('Custom Hex Colors')) {
      throw new Error(`studio row3 ${studioLabels[2]}`);
    }
    if (!studioLabels[3].includes('Save as Guild Default') || !studioLabels[3].includes('Back to Loadout')) {
      throw new Error(`studio row4 ${studioLabels[3]}`);
    }
    return true;
  });

  {
    const { bindMatches, emoteBindAllows, findKitByBind, KIT_EMOTES } = await import('../src/services/kit-service.js');
    const emoteKit = { name: 'Clap Kit', emoteBind: { emote: 'clap', cooldownMinutes: 15, access: 'vip', roleId: null } };
    const vipMember = { roles: { cache: new Map([['vip-role', {}]]) } };
    ok(
      'emote binds match emote chat lines and enforce VIP access',
      bindMatches('I need Wood', '[QC] I need Wood - I Need') &&
        bindMatches('I need Wood', 'd11_quick_chat_i_need_phrase_format wood') &&
        bindMatches('Clap', 'd11_quick_chat_clap_phrase_format') &&
        bindMatches('Follow me', 'Follow me') &&
        findKitByBind([{ name: 'Freekit', bind: '[QC] I need Wood - I Need' }], 'I need Wood')?.name === 'Freekit' &&
        KIT_EMOTES.some((entry) => entry.id === 'thumbs-up') &&
        bindMatches('Clap', 'Clap - Clap') &&
        findKitByBind([emoteKit], 'Clap - Clap')?.name === 'Clap Kit' &&
        emoteBindAllows(emoteKit.emoteBind, vipMember, { marketplace: { vip: { roleId: 'vip-role' } } }) &&
        !emoteBindAllows(emoteKit.emoteBind, { roles: { cache: new Map() } }, { marketplace: { vip: { roleId: 'vip-role' } } }),
      JSON.stringify(emoteKit.emoteBind),
    );
  }

  {
    const { isTradeableRole } = await import('../src/services/marketplace-service.js');
    const role = (name, extra = {}) => ({
      id: name.toLowerCase().replaceAll(/[^a-z0-9]/g, '-'),
      name,
      position: 1,
      managed: false,
      permissions: { has: () => false },
      ...extra,
    });
    const adminRole = role('AstroBot Administrator');
    const developerRole = role('DEVELOPER');
    const botOwnerRole = role('Bot Owner');
    const moderatorRole = role('Moderator');
    const permRole = role('Helpful', { permissions: { has: (bit) => bit === PermissionFlagsBits.ManageGuild } });
    const managedRole = role('Integration', { managed: true });
    const vipRole = role('VIP');
    const memberRole = role('Member');
    ok(
      'only player-facing roles are tradeable on the Marketplace',
      !isTradeableRole({ guildId: GUILD, role: adminRole }) &&
        !isTradeableRole({ guildId: GUILD, role: developerRole }) &&
        !isTradeableRole({ guildId: GUILD, role: botOwnerRole }) &&
        !isTradeableRole({ guildId: GUILD, role: moderatorRole }) &&
        !isTradeableRole({ guildId: GUILD, role: permRole }) &&
        !isTradeableRole({ guildId: GUILD, role: managedRole }) &&
        isTradeableRole({ guildId: GUILD, role: vipRole }) &&
        isTradeableRole({ guildId: GUILD, role: memberRole }),
      [adminRole, developerRole, botOwnerRole, moderatorRole, permRole, managedRole, vipRole, memberRole]
        .map((entry) => `${entry.name}:${isTradeableRole({ guildId: GUILD, role: entry })}`)
        .join(','),
    );
  }

  await okAsync('market admin panel no longer sends duplicate custom ids', async () => {
    const ctx = { guildId: GUILD, userId: ALICE, guild: { name: 'Smoke Guild', roles: { cache: new Map() } } };
    const payload = await registry.panels.get('market-admin').render({ ctx, params: {} });
    const ids = payload.components.flatMap((actionRow) => actionRow.components.map((component) => (component.data ?? component).custom_id));
    if (new Set(ids).size !== ids.length) throw new Error(`duplicate ids: ${ids.join(', ')}`);
    return true;
  });

  await okAsync('publishing a kit registers a sellable Marketplace Kit Asset with card metadata', async () => {
    const guildId = `${GUILD}kb`;
    ensureGuild({ id: guildId, name: 'Kit Market Smoke' });
    patchGuildSetting(guildId, 'marketplace.allowKits', true);
    patchGuildSetting(guildId, 'marketplace.lockMinutes', 30);
    patchGuildSetting(guildId, 'marketplace.enabled', true);
    const { publishBuiltKit, loadKitDraft, saveKitDraftPayload } = await import('../src/services/kit-builder-service.js');
    const ctx = { guildId, userId: ALICE, guild: { name: 'Kit Market Smoke', roles: { cache: new Map() } } };
    const draft = loadKitDraft(guildId, ctx.userId);
    draft.state.kitName = 'Market Starter';
    draft.state.items = [
      { container: 'belt', shortname: 'rifle.ak', name: 'Assault Rifle', amount: 1, skin: 0, iconUrl: null },
      { container: 'main', shortname: 'ammo.rifle', name: '5.56 Rifle Ammo', amount: 128, skin: 0, iconUrl: null },
    ];
    saveKitDraftPayload(guildId, ctx.userId, draft);
    const result = publishBuiltKit({
      guildId,
      sellerId: ctx.userId,
      state: draft.state,
      theme: draft.theme,
      price: 2500,
      description: 'Starter rifle kit',
      stock: 4,
      deliveryLockMinutes: 12,
      actorId: ctx.userId,
    });
    const meta = JSON.parse(result.listing.metadata);
    const republish = publishBuiltKit({
      guildId,
      sellerId: ctx.userId,
      state: draft.state,
      theme: draft.theme,
      price: 2200,
      description: 'Updated description',
      stock: 2,
      deliveryLockMinutes: 8,
      actorId: ctx.userId,
    });
    const inventory = getDb()
      .prepare('SELECT quantity FROM inventory WHERE guild_id = ? AND user_id = ? AND item_key = ?')
      .get(guildId, ctx.userId, 'kit:Market Starter')?.quantity;
    if (result.listing.kind !== 'kit' || result.listing.asset_key !== 'kit:Market Starter') throw new Error('wrong listing kind');
    if (meta.description !== 'Starter rifle kit' || meta.stock !== 4 || meta.deliveryLockMinutes !== 12) throw new Error('missing metadata');
    if (!Array.isArray(meta.kitState?.items) || meta.kitState.items.length !== 2 || !meta.cardTheme) throw new Error('missing card metadata');
    if (!republish.updated || republish.listing.id !== result.listing.id || republish.listing.price !== 2200) throw new Error('republish did not update');
    if (Number(inventory) < 4) throw new Error(`kit inventory ${inventory}`);
    return true;
  });

  const qr = buildQrLines({ url: 'https://discord.gg/astrobot', promo: 'JOIN', version: 2 });
  {
    const command = buildQrBroadcastCommand(qr.lines);
    ok(
      'qr code uses compact block rows in a quoted serverbroadcastmessage under 4000 chars',
      qr.modules === 25 &&
        qr.width === 27 &&
        qr.rows === 14 &&
        qr.plain.every((line) => line.length === 27) &&
        qr.plain.some((line) => /[█▀▄]/.test(line)) &&
        qr.lines.some((line) => line.includes('<color=#FFD700><b>JOIN</b></color>')) &&
        command.startsWith('serverbroadcastmessage "') &&
        command.endsWith('"') &&
        !command.includes('global.say') &&
        !command.includes('<mark=') &&
        command.includes('<line-height=55%><size=16><mspace=0.5em>') &&
        command.includes(String.fromCharCode(10)) &&
        command.length < 4000,
      `length=${command.length} ${command.slice(0, 120)}`,
    );
  }

  ok(
    'qr block rows pair two module rows with half blocks and spaces',
    matrixToBlockRows([
      [true, false, false, true],
      [true, false, true, false],
    ])[0] === ' █▀▄',
    matrixToBlockRows([
      [true, false, false, true],
      [true, false, true, false],
    ])[0],
  );

  ok(
    'qr promo wraps a long line and refuses overflow instead of cutting words',
    (() => {
      const wrapped = buildQrLines({
        url: 'https://qr.link/jpIrVE',
        promo: 'Join The Discord for Free VIP Kit',
        version: 2,
      });
      let tooMany = '';
      try {
        buildQrLines({ url: 'https://discord.gg/astrobot', promo: 'ONE|TWO|THREE|FOUR|FIVE' });
      } catch (error) {
        tooMany = error.message;
      }
      let longWord = '';
      try {
        buildQrLines({ url: 'https://discord.gg/astrobot', promo: 'x'.repeat(33) });
      } catch (error) {
        longWord = error.message;
      }
      return (
        wrapped.promos.join('|') === 'Join The Discord|for Free VIP Kit' &&
        wrapped.lines.some((line) => line.includes('Join The Discord')) &&
        wrapped.lines.some((line) => line.includes('for Free VIP Kit')) &&
        wrapped.plain.every((line) => line.length === wrapped.width) &&
        tooMany.includes('needs 5 lines') &&
        longWord.includes('longer than 32 characters')
      );
    })(),
  );

  ok(
    'qr promo splits into 4 styled lines with the link line small and bold',
    (() => {
      const full = buildQrLines({ url: 'https://discord.gg/astrobot', promo: 'FREE VIP+|CODE FREE|Scan or visit|yourserver.com' });
      const text = full.lines.join('\n');
      return (
        text.includes('<color=#FFD700><b>FREE VIP+</b></color>') &&
        text.includes('<color=#FFD700><b>CODE FREE</b></color>') &&
        text.includes('<size=80%>Scan or visit</size>') &&
        text.includes('<size=80%><b>yourserver.com</b></size>')
      );
    })(),
  );

  ok(
    'qr broadcast layout supports colour, size clamp, bold and QR alignment',
    (() => {
      const layout = buildQrBroadcastLayout({
        url: 'https://discord.gg/astrobot',
        topText: 'FREE VIP+',
        sideText: 'CODE FREE|Scan or visit|yourserver.com',
        bottomText: 'Join now',
        qrPosition: 'left',
        color: 'cyan',
        size: 999,
        bold: true,
      });
      const plain = buildQrBroadcastLayout({
        url: 'https://discord.gg/astrobot',
        topText: 'FREE VIP+',
        sideText: 'CODE FREE|Scan or visit|yourserver.com',
        bottomText: 'Join now',
        qrPosition: 'left',
        color: 'cyan',
        size: 999,
        bold: true,
        tags: false,
      });
      const right = buildQrBroadcastLayout({
        url: 'https://discord.gg/astrobot',
        sideText: 'SIDE',
        qrPosition: 'right',
        tags: false,
      });
      const top = buildQrBroadcastLayout({
        url: 'https://discord.gg/astrobot',
        sideText: 'SIDE',
        qrPosition: 'top',
        tags: false,
      });
      const bottom = buildQrBroadcastLayout({
        url: 'https://discord.gg/astrobot',
        sideText: 'SIDE',
        qrPosition: 'bottom',
        tags: false,
      });
      const rightLine = right.lines.find((line) => line.includes('SIDE')) ?? '';
      const topAligned = buildQrBroadcastLayout({
        url: 'https://discord.gg/astrobot',
        sideText: 'SIDE|TWO',
        qrPosition: 'left',
        tags: false,
      });
      return (
        clampQrFontSize(10) === 40 &&
        clampQrFontSize(999) === 150 &&
        clampQrFontSize(null) === 80 &&
        qrTextMarkup('FREE VIP+', { color: 'red', size: 90, bold: true }) ===
          '<color=#FF0000><size=90%><b>FREE VIP+</b></size></color>' &&
        layout.color === '#00FFFF' &&
        layout.size === 150 &&
        !('preview' in layout) &&
        layout.compactPreview[0] === 'FREE VIP+' &&
        layout.compactPreview.at(-1) === 'Join now' &&
        layout.lines.some((line) => line.includes('<color=#00FFFF><size=150%><b>CODE FREE</b></size></color>')) &&
        layout.lines.some((line) => line.startsWith('<line-height=55%><size=16>')) &&
        layout.lines.some((line) => line.includes('<mspace=0.5em>')) &&
        new Set(plain.lines.map((line) => [...line].length)).size === 1 &&
        layout.qrRows.every((row) => row.length === layout.width) &&
        !layout.qrRows.some((row) => /CODE|FREE/.test(row)) &&
        topAligned.lines[0].trimEnd() === topAligned.qrRows[0].trimEnd() &&
        topAligned.lines[1].trimEnd().includes('SIDE') &&
        !topAligned.lines.slice(2).some((line) => line.includes('SIDE')) &&
        !layout.compactPreview.some((line) => /[█▀▄]/.test(line)) &&
        layout.compactPreview.some((line) => line.includes('[QR]  CODE FREE')) &&
        rightLine.startsWith('SIDE ') &&
        top.lines.findIndex((line) => line.trimEnd() === 'SIDE') === top.qrRows.length &&
        bottom.lines[0].trimEnd() === 'SIDE'
      );
    })(),
  );

  ok(
    'qr broadcast preset keeps zone banners inside 100 characters',
    (() => {
      const zone = buildQrBroadcastPreset({
        name: 'Smoke QR zone',
        url: 'https://koba.games/link',
        hud_mode: 'zone',
        zone_name: 'probe',
        top_text: 'KOBA',
      });
      const layout = qrBroadcastLayout(zone);
      const clean = buildQrZoneBanner({ url: ' https://x.co/<bad> "q" ', topText: 'FREE VIP+' });
      return (
        zone.hud_mode === 'zone' &&
        zone.zone_name === 'probe' &&
        layout.hud_mode === 'zone' &&
        !('preview' in layout) &&
        !('compactPreview' in layout) &&
        layout.lines.join('|') === 'KOBA|https://koba.games/link' &&
        layout.text.length <= 100 &&
        clean.text.includes('FREE VIP+') &&
        clean.text.includes('https://x.co/bad') &&
        !clean.text.includes('"')
      );
    })(),
  );

  await okAsync('qr broadcast presets save, test, sweep, toggle and delete', async () => {
    const guildId = `${GUILD}qr`;
    ensureGuild({ id: guildId, name: 'QR Smoke' });
    const created = await createQrBroadcast({
      guildId,
      input: {
        name: 'Smoke VIP',
        url: 'https://discord.gg/astrobot',
        side_text: 'FREE VIP+|CODE FREE',
        color: 'red',
        size: 80,
        bold: true,
        interval_minutes: 5,
      },
      now: 1_000_000,
    });
    if (!created || created.id <= 0 || !created.enabled || created.next_run_at !== 1_300_000) {
      throw new Error(`preset was not saved: ${JSON.stringify(created)}`);
    }
    if (created.color !== '#FF0000' || created.size !== 80 || !created.bold) throw new Error('preset style was not saved');
    if (created.name !== 'Smoke VIP' || getQrBroadcastByName(guildId, 'smoke vip')?.id !== created.id) {
      throw new Error('preset name lookup failed');
    }
    let duplicate = false;
    try {
      await createQrBroadcast({ guildId, input: { name: 'smoke vip', url: 'https://discord.gg/astrobot' }, now: 1_000_000 });
    } catch (error) {
      duplicate = error instanceof ValidationError && /already exists/.test(error.message);
    }
    if (!duplicate) throw new Error('duplicate preset name was accepted');
    if (!qrBroadcastSummary(created).includes('serverbroadcastmessage')) throw new Error('summary names the wrong command');

    const paused = toggleQrBroadcast({ guildId, id: created.id, now: 1_000_000 });
    if (paused.enabled || paused.next_run_at !== null) throw new Error('toggle did not pause the timer');
    const resumed = toggleQrBroadcast({ guildId, id: created.id, now: 2_000_000 });
    if (!resumed.enabled || resumed.next_run_at !== 2_300_000) throw new Error('toggle did not resume the timer');

    const commands = [];
    const fake = {
      connected: true,
      request: async (command) => {
        commands.push(command);
        return 'Command executed';
      },
    };
    const tested = await testQrBroadcast({ guildId, connection: fake, id: created.id });
    if (
      !commands[0]?.startsWith('serverbroadcastmessage "<line-height=55%><size=16>') ||
      !commands[0].includes(String.fromCharCode(10)) ||
      !/[█▀▄]/.test(commands[0]) ||
      commands[0].includes('<mark=') ||
      commands[0].includes('global.say') ||
      !commands[0].includes('<color=#FF0000><size=80%><b>FREE VIP+</b></size></color>') ||
      !commands[0].endsWith('"') ||
      commands[0].length >= 4000 ||
      !tested.reply.includes('Command executed')
    ) {
      throw new Error(`test command is wrong: ${commands[0]}`);
    }

    getDb().prepare('UPDATE qr_broadcasts SET next_run_at = 0 WHERE guild_id = ? AND id = ?').run(guildId, created.id);
    commands.length = 0;
    const sent = await sweepQrBroadcasts({
      rconManager: { connectionFor: (id) => (id === guildId ? fake : null) },
      now: 3_000_000,
    });
    const after = getQrBroadcast(guildId, created.id);
    if (sent !== 1 || commands.length !== 1 || after.last_sent_at !== 3_000_000 || after.next_run_at !== 3_300_000) {
      throw new Error(`timer send did not update the row: sent=${sent} next=${after.next_run_at}`);
    }

    deleteQrBroadcast({ guildId, id: created.id });
    let gone = false;
    try {
      getQrBroadcast(guildId, created.id);
    } catch {
      gone = true;
    }
    if (!gone) throw new Error('preset was not deleted');
    return true;
  });

  await okAsync('qr broadcast limit is enforced at save and on the command', async () => {
    const guildId = `${GUILD}qrlim`;
    ensureGuild({ id: guildId, name: 'QR Limit Smoke' });
    const prefix = 'https://koba.games/';
    const longUrl = `${prefix}${'a'.repeat(300 - prefix.length)}`;
    const lines = Array.from({ length: 4 }, () => 'W'.repeat(40)).join('|');
    let saveError = null;
    try {
      await createQrBroadcast({
        guildId,
        input: { name: 'Too Big', url: longUrl, top_text: lines, side_text: lines, bottom_text: lines },
        now: 1_000_000,
      });
    } catch (error) {
      saveError = error;
    }
    if (!(saveError instanceof ValidationError) || !/under 4000 characters/.test(saveError.message)) {
      throw new Error(`long QR preset was not refused: ${saveError?.message ?? 'accepted'}`);
    }
    let commandError = null;
    try {
      buildQrBroadcastCommand(['x'.repeat(5000)]);
    } catch (error) {
      commandError = error;
    }
    if (!(commandError instanceof ValidationError) || !/under 4000 characters/.test(commandError.message)) {
      throw new Error('oversized broadcast command was not refused');
    }
    let saved = null;
    try {
      saved = getQrBroadcastByName(guildId, 'Too Big');
    } catch {
      saved = null;
    }
    if (saved) throw new Error('refused long preset was saved');

    const commandPrefix = 'serverbroadcastmessage "';
    const fill = 3999 - commandPrefix.length - 1;
    if (buildQrBroadcastCommand(['x'.repeat(fill)]).length !== 3999) {
      throw new Error('3,999-character broadcast command was refused');
    }
    let boundaryError = null;
    try {
      buildQrBroadcastCommand(['x'.repeat(fill + 1)]);
    } catch (error) {
      boundaryError = error;
    }
    if (!(boundaryError instanceof ValidationError) || !/under 4000 characters/.test(boundaryError.message)) {
      throw new Error('4,000-character broadcast command was not refused');
    }

    const small = await createQrBroadcast({
      guildId,
      input: { name: 'Saved Too Big', url: 'https://koba.games/link' },
      now: 1_000_000,
    });
    getDb()
      .prepare('UPDATE qr_broadcasts SET url = ?, top_text = ?, side_text = ?, bottom_text = ? WHERE guild_id = ? AND id = ?')
      .run(longUrl, lines, lines, lines, guildId, small.id);
    const sentCommands = [];
    const fake = {
      connected: true,
      request: async (command) => {
        sentCommands.push(command);
        return 'Command executed';
      },
    };
    let sendError = null;
    try {
      await testQrBroadcast({ guildId, connection: fake, id: small.id });
    } catch (error) {
      sendError = error;
    }
    if (!(sendError instanceof ValidationError) || !/under 4000 characters/.test(sendError.message)) {
      throw new Error(`oversized saved preset was not refused on send: ${sendError?.message ?? 'sent'}`);
    }
    getDb().prepare('UPDATE qr_broadcasts SET next_run_at = 0 WHERE guild_id = ? AND id = ?').run(guildId, small.id);
    const swept = await sweepQrBroadcasts({
      rconManager: { connectionFor: (id) => (id === guildId ? fake : null) },
      now: 4_000_000,
    });
    const afterSweep = getQrBroadcast(guildId, small.id);
    deleteQrBroadcast({ guildId, id: small.id });
    if (sentCommands.length !== 0 || swept !== 0 || !String(afterSweep.last_reply).startsWith('failed:')) {
      throw new Error(`oversized saved preset was not refused by the sweep: sent=${sentCommands.length} swept=${swept} reply=${afterSweep.last_reply}`);
    }
    return true;
  });

  await okAsync('qrbroadcast create reply has a working Preview QR button', async () => {
    const guildId = `${GUILD}qrcb`;
    ensureGuild({ id: guildId, name: 'QR Create Smoke' });
    const sub = registry.commands.get('qrbroadcast').subcommands.get('create');
    const ctx = makeCtx();
    ctx.guildId = guildId;
    const options = { name: 'Created VIP', url: 'https://koba.games/link', side_text: 'SCAN TO CONNECT' };
    ctx.option = (name) => options[name] ?? null;
    ctx.defer = async () => {};
    let payload = null;
    ctx.reply = async (value) => {
      payload = value;
    };
    await sub.execute(ctx);
    const saved = getQrBroadcastByName(guildId, 'Created VIP');
    const embed = payload?.embeds?.[0];
    const title = embed?.data?.title ?? embed?.toJSON?.().title ?? '';
    const description = embed?.data?.description ?? embed?.toJSON?.().description ?? '';
    const image = embed?.data?.image?.url ?? embed?.toJSON?.().image?.url ?? '';
    const buttons = (payload?.components ?? [])
      .flatMap((component) => {
        const row = component.toJSON?.() ?? component;
        return row.components ?? [];
      })
      .map((component) => component.custom_id ?? component.data?.custom_id ?? '');
    const file = payload?.files?.[0];
    const png = file?.attachment;
    const previewId = customId('qrbroadcast', 'preview', saved.id);

    const previewCtx = makeCtx();
    previewCtx.guildId = guildId;
    previewCtx.args = ['preview', String(saved.id)];
    let previewPayload = null;
    previewCtx.reply = async (value) => {
      previewPayload = value;
    };
    await registry.components.get('qrbroadcast').execute(previewCtx);
    deleteQrBroadcast({ guildId, id: saved.id });

    if (
      !title.includes('Created VIP') ||
      !description.includes('Top-right SERVER BROADCAST') ||
      image !== 'attachment://qr-preview.png' ||
      !buttons.includes(previewId)
    ) {
      throw new Error(`create reply or Preview QR button is wrong: title=${title} buttons=${buttons.join(',')}`);
    }
    if (!file || file.name !== 'qr-preview.png' || !Buffer.isBuffer(png) || png.subarray(1, 4).toString() !== 'PNG') {
      throw new Error('create reply has no PNG preview');
    }
    if (previewPayload?.embeds?.[0]?.data?.image?.url !== 'attachment://qr-preview.png') {
      throw new Error('Preview QR button did not render the PNG preview');
    }
    return true;
  });

  await okAsync('qr broadcast preview button renders a HUD-style PNG', async () => {
    const guildId = `${GUILD}qrp`;
    ensureGuild({ id: guildId, name: 'QR Preview Smoke' });
    const created = await createQrBroadcast({
      guildId,
      input: { name: 'Preview VIP', url: 'https://koba.games/link', side_text: 'SCAN TO CONNECT' },
      now: 1_000_000,
    });
    const ctx = makeCtx();
    ctx.guildId = guildId;
    ctx.args = ['preview', String(created.id)];
    let payload = null;
    ctx.reply = async (value) => {
      payload = value;
    };
    await registry.components.get('qrbroadcast').execute(ctx);
    const embed = payload?.embeds?.[0];
    const title = embed?.data?.title ?? embed?.toJSON?.().title ?? '';
    const description = embed?.data?.description ?? embed?.toJSON?.().description ?? '';
    const image = embed?.data?.image?.url ?? embed?.toJSON?.().image?.url ?? '';
    const file = payload?.files?.[0];
    const png = file?.attachment;
    const layout = qrBroadcastLayout(created);
    const frames = layout.framed;
    let darkModule = null;
    for (let r = 0; r < frames.length && !darkModule; r += 1) {
      for (let c = 0; c < frames[r].length; c += 1) {
        if (frames[r][c]) {
          darkModule = { r, c };
          break;
        }
      }
    }
    const panelCtx = makeCtx();
    panelCtx.guildId = guildId;
    const panel = await registry.panels.get('qrbroadcast').render({
      ctx: panelCtx,
      params: { selected: String(created.id) },
    });
    const panelButtons = (panel.components ?? [])
      .flatMap((component) => {
        const row = component.toJSON?.() ?? component;
        return row.components ?? [];
      })
      .map((component) => component.custom_id ?? component.data?.custom_id ?? '');
    const panelEmbed = panel.embeds?.[0];
    const panelDescription = panelEmbed?.data?.description ?? panelEmbed?.toJSON?.().description ?? '';
    deleteQrBroadcast({ guildId, id: created.id });
    if (
      !title.includes('QR preview') ||
      !description.includes('Top-right SERVER BROADCAST') ||
      description.includes('```') ||
      image !== 'attachment://qr-preview.png'
    ) {
      throw new Error(`preview reply is wrong: title=${title} image=${image} description=${description}`);
    }
    if (
      !file ||
      file.name !== 'qr-preview.png' ||
      !Buffer.isBuffer(png) ||
      png.length < 1000 ||
      png.subarray(1, 4).toString() !== 'PNG'
    ) {
      throw new Error('preview reply has no PNG image');
    }
    const decoded = await pngPixels(png);
    const qrPx = frames.length * 8;
    const quiet = decoded.pixel(24 + 4, 24 + 4);
    if (decoded.height !== qrPx + 48 || decoded.width <= qrPx + 48) {
      throw new Error(`preview PNG size is wrong: ${decoded.width}x${decoded.height}`);
    }
    if (quiet[0] !== 245 || quiet[1] !== 247 || quiet[2] !== 250) {
      throw new Error(`preview QR quiet zone is wrong: ${quiet.join(',')}`);
    }
    if (!darkModule) throw new Error('preview QR has no dark modules');
    const dark = decoded.pixel(24 + darkModule.c * 8 + 4, 24 + darkModule.r * 8 + 4);
    if (dark[0] !== 11 || dark[1] !== 16 || dark[2] !== 21) {
      throw new Error(`preview QR module is wrong: ${dark.join(',')}`);
    }
    if (decoded.countColor(255, 215, 0) < 20) {
      throw new Error('preview PNG has no gold promo text');
    }
    if (
      !panelDescription.includes('[QR]  SCAN TO CONNECT') ||
      panelDescription.includes('█') ||
      !panelButtons.includes(customId('qrbroadcast', 'preview', created.id))
    ) {
      throw new Error('QR panel has no compact preview or Preview button');
    }
    return true;
  });

  await okAsync('qr broadcast test reply and zone preview render PNG images', async () => {
    const guildId = `${GUILD}qrzp`;
    ensureGuild({ id: guildId, name: 'QR Zone Preview Smoke' });
    const created = await createQrBroadcast({
      guildId,
      input: { name: 'PNG Test', url: 'https://koba.games/link', side_text: 'SCAN TO CONNECT' },
      now: 1_000_000,
    });
    const previous = runtime.rconManager;
    runtime.rconManager = {
      connectionFor: (id) =>
        id === guildId
          ? { connected: true, request: async () => 'Command executed' }
          : null,
    };
    let testPayload = null;
    try {
      const sub = registry.commands.get('qrbroadcast').subcommands.get('test');
      const ctx = makeCtx();
      ctx.guildId = guildId;
      ctx.option = (name) => (name === 'name' ? 'PNG Test' : null);
      ctx.defer = async () => {};
      ctx.reply = async (value) => {
        testPayload = value;
      };
      await sub.execute(ctx);
    } finally {
      runtime.rconManager = previous;
    }
    const embed = testPayload?.embeds?.[0];
    const image = embed?.data?.image?.url ?? embed?.toJSON?.().image?.url ?? '';
    const file = testPayload?.files?.[0];
    const png = file?.attachment;
    deleteQrBroadcast({ guildId, id: created.id });
    if (
      image !== 'attachment://qr-preview.png' ||
      !file ||
      file.name !== 'qr-preview.png' ||
      !Buffer.isBuffer(png) ||
      png.subarray(1, 4).toString() !== 'PNG'
    ) {
      throw new Error('qrbroadcast test reply has no PNG preview');
    }
    const decoded = await pngPixels(png);
    if (decoded.width < 200 || decoded.height <= 0) {
      throw new Error(`qrbroadcast test preview has wrong size: ${decoded.width}x${decoded.height}`);
    }

    const zoneLayout = qrBroadcastLayout({
      hud_mode: 'zone',
      zone_name: 'probe',
      url: 'https://koba.games/link',
      top_text: 'TARGETS',
      side_text: 'YOUR MAP',
    });
    const zonePng = renderQrPreview({ url: 'https://koba.games/link', layout: zoneLayout });
    const zone = await pngPixels(zonePng);
    if (
      zone.width < 240 ||
      zone.height < 80 ||
      zone.countColor(255, 255, 255) < 20 ||
      zone.countColor(255, 215, 0) > 0
    ) {
      throw new Error(`zone preview PNG is blank or wrong: ${zone.width}x${zone.height}`);
    }
    return true;
  });

  await okAsync('qr command path sends one compact serverbroadcastmessage', async () => {
    const previous = runtime.rconManager;
    const commands = [];
    runtime.rconManager = {
      connectionFor: (guildId) =>
        guildId === GUILD
          ? {
              connected: true,
              request: async (command) => {
                commands.push(command);
                return 'Command executed';
              },
            }
          : null,
    };
    try {
      const ctx = makeCtx();
      const options = { url: 'https://koba.games/link', promo: 'KOBA QR TEST', version: 2, send: true };
      ctx.option = (name) => options[name] ?? null;
      ctx.defer = async () => {};
      let replyPayload = null;
      ctx.reply = async (payload) => {
        replyPayload = payload;
      };
      await registry.commands.get('qr').execute(ctx);
      const command = commands[0] ?? '';
      const embed = replyPayload?.embeds?.[0];
      const description = embed?.data?.description ?? embed?.toJSON?.().description ?? '';
      const image = embed?.data?.image?.url ?? embed?.toJSON?.().image?.url ?? '';
      const file = replyPayload?.files?.[0];
      const png = file?.attachment;
      if (!command.startsWith('serverbroadcastmessage "<line-height=55%><size=16><mspace=0.5em>')) {
        throw new Error(`qr command did not use the compact broadcast: ${command.slice(0, 120)}`);
      }
      if (
        !command.endsWith('"') ||
        command.includes('global.say') ||
        command.includes('<mark=') ||
        !command.includes(String.fromCharCode(10)) ||
        command.length >= 4000
      ) {
        throw new Error(`qr command payload is wrong: length=${command.length}`);
      }
      if (
        !description.includes('Sent to server broadcast') ||
        description.includes('```') ||
        image !== 'attachment://qr-preview.png' ||
        !file ||
        file.name !== 'qr-preview.png' ||
        !Buffer.isBuffer(png) ||
        png.subarray(1, 4).toString() !== 'PNG'
      ) {
        throw new Error(`qr command reply is wrong: ${description}`);
      }
      return true;
    } finally {
      runtime.rconManager = previous;
    }
  });

  await okAsync('qr preview PNG uses the real promo start row and gold/white line styles', async () => {
    const options = {
      url: 'https://koba.games/link',
      promo: 'GOLD ONE|GOLD TWO|WHITE THREE|WHITE FOUR',
      version: 2,
      send: false,
    };
    const ctx = makeCtx();
    ctx.option = (name) => options[name] ?? null;
    ctx.defer = async () => {};
    let replyPayload = null;
    ctx.reply = async (payload) => {
      replyPayload = payload;
    };
    await registry.commands.get('qr').execute(ctx);
    const file = replyPayload?.files?.[0];
    const png = file?.attachment;
    if (!Buffer.isBuffer(png)) throw new Error('qr command reply has no PNG');
    const decoded = await pngPixels(png);
    const qr = buildQrLines({ url: options.url, promo: options.promo, version: 2 });
    const qrPx = qr.width * 8;
    const textX = 24 + qrPx + 20;
    const sideTop = 24 + qr.firstPromoRow * 2 * 8;
    const sideBox = (r, g, b) => {
      let top = Infinity;
      let bottom = -Infinity;
      let count = 0;
      for (let y = 0; y < decoded.height; y += 1) {
        for (let x = textX; x < decoded.width; x += 1) {
          const pixel = decoded.pixel(x, y);
          if (pixel[0] === r && pixel[1] === g && pixel[2] === b) {
            count += 1;
            if (y < top) top = y;
            if (y > bottom) bottom = y;
          }
        }
      }
      return count ? { top, bottom, count } : null;
    };
    const gold = sideBox(255, 215, 0);
    const white = sideBox(255, 255, 255);
    if (!gold || gold.count < 20) throw new Error('preview PNG has no gold promo text');
    if (!white || white.count < 20) throw new Error('preview PNG has no white promo text');
    if (gold.top < sideTop) throw new Error(`gold promo starts above the real promo row: ${gold.top} < ${sideTop}`);
    if (gold.top > sideTop + 12) throw new Error(`gold promo does not start at the real promo row: ${gold.top} vs ${sideTop}`);
    if (white.top <= gold.bottom) {
      throw new Error(`white promo is not below the gold lines: gold=${gold.top}-${gold.bottom} white=${white.top}`);
    }
    if (white.top < sideTop + 50) throw new Error(`white promo starts too early: ${white.top}`);
    return true;
  });

  await okAsync('qr PNG preview keeps the QR on the left, right, top and bottom edges', async () => {
    const url = 'https://koba.games/link';
    for (const position of ['left', 'right', 'top', 'bottom']) {
      const layout = buildQrBroadcastLayout({ url, sideText: 'SIDE TEXT', qrPosition: position });
      const decoded = await pngPixels(renderQrPreview({ url, layout }));
      const qrPx = layout.framed.length * 8;
      const box = decoded.colorBox(245, 247, 250);
      if (!box) throw new Error(`${position}: no QR background found`);
      if (box.width !== qrPx || box.height !== qrPx) {
        throw new Error(`${position}: QR box is ${box.width}x${box.height}, want ${qrPx}`);
      }
      if (position === 'left') {
        if (box.x !== 24 || box.y !== 24) throw new Error(`left QR at ${box.x},${box.y}`);
      } else if (position === 'right') {
        if (box.y !== 24 || box.x < 24 + 20 || box.x + box.width !== decoded.width - 24) {
          throw new Error(`right QR box is wrong: x=${box.x} right=${box.x + box.width} width=${decoded.width}`);
        }
      } else if (position === 'top') {
        if (box.x !== 24 || box.y !== 24 || !(decoded.height > box.y + box.height + 24)) {
          throw new Error(
            `top QR box is wrong: ${box.x},${box.y} ${box.width}x${box.height} canvas=${decoded.width}x${decoded.height}`,
          );
        }
      } else if (box.x !== 24 || box.y < 24 + 20 || box.y + box.height > decoded.height - 24) {
        throw new Error(
          `bottom QR box is wrong: x=${box.x} y=${box.y} bottom=${box.y + box.height} canvas=${decoded.width}x${decoded.height}`,
        );
      }
    }
    return true;
  });

  fs.rmSync(process.env.KIT_COOLDOWNS_FILE, { force: true });
  fs.rmSync(process.env.THE_BOOTH_FILE, { force: true });
  console.log(`\n${checks}/${checks} smoke checks passed.`);
  if (failures.length > 0) {
    console.error(`${failures.length} failure(s):`);
    for (const failure of failures) console.error(` - ${failure}`);
    process.exitCode = 1;
  } else {
    console.log('AstroBot runtime smoke OK.');
  }

  closeDatabase();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
  closeDatabase();
});
