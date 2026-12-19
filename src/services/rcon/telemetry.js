import { getGuildSettings } from '../../db/repositories/guilds.js';
import { createLogger } from '../../core/logger.js';
import { gridRef, trimRcon, truncate } from '../../utils/format.js';
import { COLORS } from '../../config/constants.js';
import { buildEmbed } from '../../ui/embeds.js';
import { dispatchKillfeed, distanceBetween, gameChatKillText, resolveIdentity } from './killfeed.js';
import { evaluateProtection, formatRaidAlert, parseZone } from './protection.js';
import { expectedDeathPenalty, settleKill } from '../economy-service.js';
import { awardXp } from '../progression-service.js';
import { recordKillStats, recordPveDeath, recordPveKill } from '../../db/repositories/players.js';
import { isEntityId, isNpc } from './parser.js';
import { knownNpcLabel } from './killfeed.js';
import { scoreWarKill } from '../../db/repositories/teams.js';
import { safeZoneAt } from '../zone-service.js';
import { recordAutoEventKill } from '../auto-event-service.js';
import { isStaffMember } from '../staff-service.js';
import { closeSession, openSession } from '../../db/repositories/sessions.js';
import { recordKillfeedEvent } from '../../db/repositories/killfeed.js';
import { recordKillStreak } from '../killstreak-service.js';
import { completeLinkFromChat } from '../link-challenge-service.js';
import { isNightSkipVote } from '../night-skip-service.js';
import { claimKitFromChat } from '../kit-service.js';
import { teleportThroughPortal } from '../zones/portal-domes.js';
import { parseBoothMarker, recordZoneLine } from '../zones/box-booths.js';
import { trackedPosition } from '../position-tracker.js';
import { handleOrpChat } from '../orp-zones.js';
import { handleArenaChat } from '../zones/arena-zones.js';
import { recordTelemetryEvent } from '../ucord-service.js';
import { postAdminAction, postPlayerNote } from '../activity-feeds.js';
import { relayNoteToGameChat } from '../note-chat-service.js';
import { flagCombatFromDamage, flagCombatFromKill } from '../combat-service.js';
import { handleUnifiedChat } from '../action-engine.js';
import { handleEventChat, handleEventKill } from '../custom-event-service.js';
import { handleContractKill } from '../contract-service.js';
import { recordDangerPoint } from '../danger-heatmap-service.js';
import { handleRaidAlertChat } from '../raid-alert-service.js';
import { ingestConsoleLine, ingestParsedEvent, resolveWeapon } from '../game-intelligence/index.js';
import { extractRawWeapon } from '../game-intelligence/rce-weapons.js';
import { handleQuickChatRewards } from '../quick-chat-rewards.js';
import { handleAdminScopeConsoleEvent } from '../admin-scope.js';

const log = createLogger('telemetry');
// Warn once per booth when an old zone still carries marker text.
const warnedOldMarkers = new Set();

/**
 * Routes parsed RCON events to Discord channels and economy hooks.
 * Every send is individually guarded: a deleted channel must never drop the rest
 * of the stream or kill the RCON connection.
 */
export class TelemetryRouter {
  constructor({ client, rconManager, nightSkip = null }) {
    this.client = client;
    this.rconManager = rconManager;
    this.nightSkip = nightSkip;
    this.raidBuckets = new Map();
    // Last position seen for a gamertag, used for the {Distance} placeholder.
    this.playerCoords = new Map();
    // Rust Console echoes every player chat line twice: a `[CHAT LOCAL]`
    // console line and a Chat frame about 50ms apart. Handle each line once.
    this.recentChats = new Map();
  }

  async handle(server, event) {
    if (!event?.guildId) return;

    // A damage line names the structure owner. Match that name against the
    // console player list, so UCORD can add an inferred offline note. This is
    // not a confirmed raid outcome, and it never invents a position.
    if (event.kind === 'damage' && event.owner?.name) {
      // Null means this server has not printed its player list yet, so no
      // offline note is added. The check is for this server only.
      const ownerOnline = this.rconManager?.playerOnlineState?.(server.serverId, event.owner.name) ?? null;
      if (ownerOnline !== null) event.ownerOnline = ownerOnline;
    }

    // UCORD keeps one normalized copy of every verified console event. It must
    // never break the live telemetry path, so a storage fault is logged only.
    try {
      const saved = recordTelemetryEvent(server, event, { client: this.client });
      if (!saved.stored && saved.reason && event.kind !== 'chat') {
        log.debug(`UCORD did not store ${event.kind}: ${saved.reason}`);
      }
    } catch (error) {
      log.warn(`UCORD event store failed for ${event.kind}`, error);
    }

    // Team kill needs linked team ids before the shared classifier stores it.
    if (event.kind === 'kill') this.markTeamKill(event);

    // Shared KOBA Game Intelligence pipeline. Chat is ingested after the
    // duplicate-frame check in handleChat, so one chat line stores once.
    if (event.kind !== 'chat') {
      try {
        ingestParsedEvent({ server, event });
      } catch (error) {
        log.warn(`Game Intelligence ingest failed for ${event.kind}: ${error.message}`);
      }
    }

    try {
      switch (event.kind) {
        case 'kill':
          await this.handleKill(server, event);
          break;
        case 'suicide':
          await this.handleSuicide(server, event);
          break;
        case 'environment':
          await this.handleEnvironment(server, event);
          break;
        case 'damage':
          await this.handleDamage(server, event);
          break;
        case 'join':
        case 'leave':
          await this.handlePresence(server, event);
          break;
        case 'chat':
          await this.handleChat(server, event);
          break;
        case 'note':
          await this.handleNote(server, event);
          break;
        case 'pve':
          await this.handlePve(server, event);
          break;
        case 'admin_spawn':
          await handleAdminScopeConsoleEvent({
            connection: server,
            event,
            client: this.client,
            rconManager: this.rconManager,
          });
          break;
        case 'admin':
          await this.handleAdmin(server, event);
          break;
        default:
          break;
      }
    } catch (error) {
      log.error(`Telemetry handler failed for ${event.kind}`, error);
    }
  }

  /** Marks a kill between two linked teammates before shared ingest. */
  markTeamKill(event) {
    if (event.teamKill !== undefined) return event.teamKill === true;
    if (event.kind !== 'kill' || event.npc || event.suicide) {
      event.teamKill = false;
      return false;
    }
    const killer = resolveIdentity(event.guildId, event.killer?.name);
    const victim = resolveIdentity(event.guildId, event.victim?.name);
    event.teamKill = Boolean(
      killer?.teamId && victim?.teamId && String(killer.teamId) === String(victim.teamId),
    );
    return event.teamKill;
  }

  normalizeKillWeapon(event) {
    const raw = extractRawWeapon(event.weapon_raw ?? event.weaponRaw ?? event.weapon);
    if (!raw) {
      event.weapon = 'Unknown';
      event.weapon_resolution = null;
      return null;
    }
    const resolved = resolveWeapon(raw);
    if (resolved?.display_name) {
      event.weapon = resolved.display_name;
      event.weapon_resolution = resolved;
      return resolved;
    }
    // Keep the raw token for logs/storage; the killfeed shows a safe fallback.
    event.weapon = raw;
    event.weapon_resolution = resolved ?? null;
    return resolved;
  }

  async handleKill(server, event) {
    this.normalizeKillWeapon(event);
    if (event.npc) {
      // Keep the exact console line for every NPC name that has no readable
      // label, so a missing prefab can be added to NPC_LABELS without guessing.
      const npcSide = isNpc(event.victim?.name) || isEntityId(event.victim?.name) ? event.victim : event.killer;
      const npcName = String(npcSide?.name ?? '');
      if (!knownNpcLabel(npcName)) {
        log.warn(`Unknown NPC — raw console line: ${event.raw ?? '(none)'} | parsed name: ${npcName}`);
      } else {
        log.debug(`NPC line: ${event.raw ?? '(none)'}`);
      }
    }

    const settings = getGuildSettings(event.guildId);
    this.markTeamKill(event);
    const killer = resolveIdentity(event.guildId, event.killer?.name);
    const victim = resolveIdentity(event.guildId, event.victim?.name);
    try {
      await handleEventKill({
        guildId: event.guildId,
        event,
        killer,
        victim,
        client: this.client,
        connection: this.rconManager?.connectionFor?.(event.guildId),
      });
    } catch (error) {
      log.warn(`Event kill hook failed for ${event.guildId}: ${error.message}`);
    }
    const killerMember = killer?.userId ? await this.resolveMember(event.guildId, killer.userId) : null;
    const killerIsStaff = isStaffMember(killerMember, event.guildId);

    // Combat Lock: a PvP kill flags both the killer and the victim.
    if (!event.npc && !event.suicide) {
      try {
        flagCombatFromKill({
          guildId: event.guildId,
          killerUserId: killer?.userId ?? null,
          victimUserId: victim?.userId ?? null,
          killerGamertag: event.killer?.name ?? null,
          victimGamertag: event.victim?.name ?? null,
          settings,
        });
      } catch (error) {
        log.warn(`Combat Lock kill update failed for ${event.guildId}: ${error.message}`);
      }
    }

    // Live positions from the polling loop give distance and grid even when the
    // console death line carries no coordinates.
    if (!event.npc && settings.killfeed.playerTracking) {
      const victimPos = trackedPosition(event.guildId, event.victim?.name);
      const killerPos = trackedPosition(event.guildId, event.killer?.name) ?? this.trackedCoords(event.guildId, event.killer?.name);
      if (victimPos) {
        event.coordinates = { x: victimPos.x, y: victimPos.y, z: victimPos.z, grid: gridRef(victimPos.x, victimPos.z) };
        if (killerPos) {
          event.distance = Math.round(
            Math.hypot(killerPos.x - victimPos.x, killerPos.y - victimPos.y, killerPos.z - victimPos.z),
          );
        }
      }
    }

    // NPC kills have no victim position, so use the killer's tracked spot for
    // the danger heatmap when player tracking is on.
    if (!event.coordinates && event.npc && settings.killfeed.playerTracking) {
      const killerPos =
        trackedPosition(event.guildId, event.killer?.name) ?? this.trackedCoords(event.guildId, event.killer?.name);
      if (killerPos && Number.isFinite(Number(killerPos.x)) && Number.isFinite(Number(killerPos.z))) {
        event.coordinates = {
          x: Number(killerPos.x),
          y: Number(killerPos.y ?? 0),
          z: Number(killerPos.z),
          grid: killerPos.grid ?? gridRef(Number(killerPos.x), Number(killerPos.z)),
        };
      }
    }

    // Kill coordinates belong to the victim, so the killer's last known spot is
    // used for {Distance}. Without one the placeholder says "Mystery Box".
    const coords = event.coordinates ?? null;
    const killerCoords = this.trackedCoords(event.guildId, event.killer?.name);
    if (coords) this.rememberCoords(event.guildId, event.victim?.name, coords);
    if (coords) {
      try {
        recordDangerPoint({
          guildId: event.guildId,
          kind: event.npc ? 'npc_kill' : 'pvp_kill',
          x: coords.x,
          y: coords.y,
          z: coords.z,
          now: Number(event.at) || Date.now(),
        });
      } catch (error) {
        log.warn(`Danger heatmap hook failed for ${event.guildId}: ${error.message}`);
      }
    }
    if (!event.npc && !event.suicide && killer?.userId) {
      try {
        const completed = handleContractKill({
          guildId: event.guildId,
          killerId: killer.userId,
          killerGamertag: killer.gamertag ?? event.killer?.name ?? null,
          victimId: victim?.userId ?? null,
          victimGamertag: victim?.gamertag ?? event.victim?.name ?? null,
          now: Number(event.at) || Date.now(),
        });
        if (completed.length > 0) {
          log.info(`Paid ${completed.length} bounty contract(s) to ${killer.userId} in ${event.guildId}.`);
        }
      } catch (error) {
        log.warn(`Contract kill hook failed for ${event.guildId}: ${error.message}`);
      }
    }

    // The feed renders before settlement, so snapshot the wallet amount this
    // kill is about to take and persist it for the delayed global feed.
    event.stolen =
      !event.npc && killer?.userId && victim?.userId && !killerIsStaff
        ? expectedDeathPenalty({ guildId: event.guildId, victimId: victim.userId, settings })
        : 0;
    if (Number.isFinite(event.distance)) event.distance = Number(event.distance);
    else if (coords && killerCoords) event.distance = Math.round(distanceBetween(killerCoords, coords));

    // Persist every parsed local kill before display filters. The global feed
    // publisher consumes this queue independently of channel availability.
    try {
      recordKillfeedEvent({
        guildId: event.guildId,
        serverId: server.serverId,
        serverLabel: server.label,
        event,
      });
    } catch (error) {
      log.warn(`Could not persist killfeed event for ${event.guildId}`, error);
    }

    if (event.npc && !settings.killfeed.showNpc) {
      // NPC kills still award the scientist reward to linked players, and a
      // player killed by an NPC still records a PvE death.
      if (killer?.userId && !killerIsStaff) {
        recordPveKill(event.guildId, killer.userId);
        settleKill({ guildId: event.guildId, killerId: killer.userId, victimId: null, npc: true, settings });
      } else if (victim?.userId && isNpc(event.killer?.name)) {
        recordPveDeath(event.guildId, victim.userId);
      }
      return;
    }

    // Stats are written before the feed is formatted so placeholders show the
    // state after this kill (kills, PvP/PvE totals and streaks).
    if (killer?.userId && !killerIsStaff) {
      if (event.npc) recordPveKill(event.guildId, killer.userId);
      else recordKillStats({ guildId: event.guildId, killerId: killer.userId, victimId: victim?.userId ?? null });
    } else if (victim?.userId && isNpc(event.killer?.name)) {
      recordPveDeath(event.guildId, victim.userId);
    }

    // War score and auto event kills follow the kill itself, not the killfeed
    // display settings. A safe zone stops both, so a spawn area cannot be
    // farmed for a war score.
    if (!event.npc && !killerIsStaff) {
      const safeZone = killerCoords ? safeZoneAt(event.guildId, killerCoords) : null;
      if (!safeZone) scoreWarKill(killer?.teamId, victim?.teamId);
      if (!safeZone && killer?.userId) recordAutoEventKill(event.guildId, killer.userId);
    }

    // Optional game chat line. The console prints quotes as text, so they go.
    if (settings.killfeed.gameChat && (!event.npc || settings.killfeed.showNpc)) {
      const line = gameChatKillText({ event, settings, identity: { killer, victim }, layout: settings.killfeed.gameChatLayout });
      const connection = this.rconManager?.connectionFor?.(event.guildId);
      if (line && connection?.request) {
        connection
          .request(`global.say ${line.replaceAll('"', "'")}`, 5000)
          .catch((error) => log.warn(`Game chat kill line failed: ${error.message}`));
      }
    }

    await dispatchKillfeed({ client: this.client, event, serverLabel: server.label, killerCoords });

    if (killer?.userId) {
      // Staff play support, not the game: no kills, PvE, score or XP for them.
      if (killerIsStaff) return;
      settleKill({
        guildId: event.guildId,
        killerId: killer.userId,
        victimId: victim?.userId ?? null,
        npc: Boolean(event.npc),
        settings,
      });

      awardXp({
        guildId: event.guildId,
        userId: killer.userId,
        xp: event.npc ? 10 : 25,
        astroScore: event.npc ? 2 : 5,
        member: killerMember,
      });

      await recordKillStreak({
        guildId: event.guildId,
        killerId: killer.userId,
        victimId: victim?.userId ?? null,
        killerName: event.killer?.name,
        npc: Boolean(event.npc),
        settings,
        server,
        client: this.client,
      });
    } else if (victim?.userId) {
      // An unlinked killer still ends the victim's streak.
      await recordKillStreak({
        guildId: event.guildId,
        killerId: null,
        victimId: victim.userId,
        npc: false,
        settings,
      });
    }
  }

  coordKey(guildId, gamertag) {
    return `${guildId}:${String(gamertag ?? '').toLowerCase()}`;
  }

  trackedCoords(guildId, gamertag) {
    if (!gamertag) return null;
    return this.playerCoords.get(this.coordKey(guildId, gamertag)) ?? null;
  }

  rememberCoords(guildId, gamertag, coordinates) {
    if (!gamertag || !coordinates) return;
    this.playerCoords.set(this.coordKey(guildId, gamertag), coordinates);
    if (this.playerCoords.size > 1000) {
      const oldest = this.playerCoords.keys().next().value;
      if (oldest !== undefined) this.playerCoords.delete(oldest);
    }
  }

  /** Staff detection needs the live member, not just the linked player row. */
  async resolveMember(guildId, userId) {
    const guild = this.client?.guilds?.cache?.get(guildId);
    if (!guild?.members) return null;
    return guild.members.cache.get(String(userId)) ?? (await guild.members.fetch(String(userId)).catch(() => null));
  }

  /** Fall, drowning, animals' danger zone: amber, never a red PvP kill. */
  async handleEnvironment(server, event) {
    const settings = getGuildSettings(event.guildId);
    if (!settings.killfeed.enabled) return;
    const intel = settings.intelligence?.pve ?? {};
    if (intel.environmental === false) return;

    const channelId = intel.environmentalChannelId || settings.channels.pveFeed || settings.channels.killfeed;
    const channel = await this.resolveChannel(event.guildId, channelId);
    if (!channel) return;

    const victim = event.victim?.name ?? 'Unknown';
    await channel
      .send({
        embeds: [
          buildEmbed({
            author: { name: `🌐 ${server.label}` },
            description: `💀 **${victim}** died to **${event.cause}**${event.coordinates?.grid ? ` · Grid ${event.coordinates.grid}` : ''}`,
            color: 0xfaa61a,
          }),
        ],
        allowedMentions: { parse: [] },
      })
      .catch(() => null);
  }

  async handleSuicide(server, event) {
    const settings = getGuildSettings(event.guildId);
    if (!settings.telemetry.deaths) return;

    const victim = resolveIdentity(event.guildId, event.victim?.name);
    const channel = await this.resolveChannel(event.guildId, settings.channels.telemetry);
    if (!channel) return;

    await channel
      .send({
        embeds: [
          buildEmbed({
            title: 'Player died',
            description: `**${event.victim?.name ?? 'Unknown'}** died${event.coordinates ? ` at grid ${event.coordinates.grid}` : ''}.`,
            color: COLORS.neutral,
          }),
        ],
        allowedMentions: { parse: [] },
      })
      .catch(() => null);

    if (victim?.userId) {
      const member = await this.resolveMember(event.guildId, victim.userId);
      awardXp({ guildId: event.guildId, userId: victim.userId, xp: 2, member });
    }
  }

  async handleDamage(server, event) {
    const settings = getGuildSettings(event.guildId);

    // Combat Lock: direct PvP damage flags both sides; structure damage with an
    // owner flags both sides only when the optional Raid Block trigger is on.
    try {
      flagCombatFromDamage({ guildId: event.guildId, event, settings });
    } catch (error) {
      log.warn(`Combat Lock damage update failed for ${event.guildId}: ${error.message}`);
    }

    if (!settings.orp.raidLinkEnabled) return;
    if (Number(event.damage) < Number(settings.orp.raidLinkMinDamage)) return;

    // RaidLink targets the defending team, so the log must name the structure
    // owner ("... owned by Alice"). Without that, no alert is sent.
    const owner = resolveIdentity(event.guildId, event.owner?.name ?? '');
    const team = owner?.teamId ? this.rconManager.getTeam(owner.teamId) : null;
    if (!team) return;

    const protection = evaluateProtection({
      settings,
      team,
      onlineMembers: this.rconManager.onlineCountFor(team.id),
      zone: parseZone(team.orp_zone),
      damage: Number(event.damage),
      point: event.coordinates,
    });

    const bucket = this.bucketFor(team.id, event, protection);
    if (!bucket) return;

    const channelId = this.rconManager.raidChannelFor(team.id);
    const channel = await this.resolveChannel(event.guildId, channelId);
    if (!channel) return;

    await channel
      .send({
        content: truncate(
          formatRaidAlert({
            team,
            damage: bucket.damage,
            attacker: event.attacker,
            structure: event.structure,
            coordinates: event.coordinates,
            serverLabel: server.label,
          }) + (protection.blocked ? `\n🛡️ Damage blocked: ${protection.reason}` : protection.reductionPercent ? `\n🛡️ ${protection.reason}` : ''),
          1900,
        ),
        allowedMentions: { parse: [] },
      })
      .catch(() => null);
  }

  /**
   * Coalesces raid damage per team into 10 second windows to avoid channel spam.
   *
   * `pending` is damage seen inside the window but not posted yet. When the
   * window ends, the pending total and the current hit are returned together so
   * the alert reports every point of damage instead of dropping the extras.
   */
  bucketFor(teamId, event, protection) {
    const now = Date.now();
    const damage = Number(event.damage) || 0;
    const existing = this.raidBuckets.get(teamId);

    if (existing && now - existing.startedAt < 10_000) {
      existing.pending += damage;
      existing.structure = event.structure;
      existing.coordinates = event.coordinates;
      existing.protection = protection;
      return null;
    }

    if (existing) {
      // The window closed: flush what it collected plus this hit, then start a
      // fresh window so nothing is counted twice.
      const flushed = {
        startedAt: now,
        damage: existing.pending + damage,
        structure: event.structure,
        coordinates: event.coordinates,
        protection,
      };
      this.raidBuckets.set(teamId, { startedAt: now, pending: 0, damage: 0 });
      return flushed;
    }

    const bucket = {
      startedAt: now,
      damage,
      pending: 0,
      structure: event.structure,
      coordinates: event.coordinates,
      protection,
    };
    this.raidBuckets.set(teamId, bucket);

    if (this.raidBuckets.size > 500) {
      for (const [key, value] of this.raidBuckets) {
        if (now - value.startedAt > 60_000) this.raidBuckets.delete(key);
      }
    }

    return bucket;
  }

  async handlePresence(server, event) {
    const settings = getGuildSettings(event.guildId);
    const isJoin = event.kind === 'join';

    if (isJoin) this.rconManager.markOnline(server.serverId, event.player?.name, true);
    else this.rconManager.markOnline(server.serverId, event.player?.name, false);

    const gamertag = event.player?.name;
    const identity = resolveIdentity(event.guildId, gamertag);
    if (isJoin) {
      openSession({ guildId: event.guildId, serverId: server.serverId, gamertag, userId: identity?.userId ?? null });
    } else {
      closeSession({ guildId: event.guildId, gamertag });
    }

    if (isJoin ? !settings.telemetry.joins : !settings.telemetry.leaves) return;

    const online = this.rconManager.onlineCount(server.serverId);
    const channel = await this.resolveChannel(event.guildId, settings.channels.joins);
    if (!channel) return;

    await channel
      .send({
        embeds: [
          buildEmbed({
            description: `${isJoin ? '🟢' : '🔴'} **${event.player?.name ?? 'Unknown'}** ${isJoin ? 'joined' : 'left'} ${server.label} · ${online} online`,
            color: isJoin ? COLORS.success : COLORS.neutral,
          }),
        ],
        allowedMentions: { parse: [] },
      })
      .catch(() => null);
  }

  async handleChat(server, event) {
    if (!event.message) return;

    const chatKey = `${event.guildId}:${String(event.player?.name ?? '').toLowerCase()}:${String(event.message).trim().toLowerCase()}`;
    const now = Date.now();
    if (now - Number(this.recentChats.get(chatKey) ?? 0) < 1500) return;
    this.recentChats.set(chatKey, now);
    if (this.recentChats.size > 200) {
      for (const [key, at] of this.recentChats) {
        if (now - at > 10_000) this.recentChats.delete(key);
      }
    }

    try {
      ingestParsedEvent({ server, event });
    } catch (error) {
      log.warn(`Game Intelligence chat ingest failed: ${error.message}`);
    }

    // Chat-verified linking: the phrase the bot picked, sent by the gamertag
    // that asked for the link. This is the only proof of account ownership.
    const linkedNow = await completeLinkFromChat({
      guildId: event.guildId,
      gamertag: event.player?.name,
      message: event.message,
      client: this.client,
      connection: this.rconManager.connectionFor(event.guildId),
    }).catch((error) => {
      log.warn('Chat link check failed', error);
      return false;
    });
    if (linkedNow) return;

    // In-game ORP trigger: `!orp` or the quick-chat phrase makes the dome.
    const orpResult = await handleOrpChat({
      guildId: event.guildId,
      gamertag: event.player?.name,
      message: event.message,
      connection: this.rconManager.connectionFor(event.guildId),
    }).catch((error) => {
      log.warn('ORP chat trigger failed', error);
      return null;
    });
    if (orpResult) {
      if (orpResult.zone) log.info(`ORP dome from chat for ${event.player?.name}: ${orpResult.zone.name}.`);
      else if (orpResult.error && orpResult.error !== 'no link') log.debug(`ORP chat trigger: ${orpResult.error}`);
      return;
    }

    // Arena quick chat: a start, a public/private switch or a leave, but only
    // when the speaker stands in that arena's lobby. The zone shows its own
    // popup; this line only runs the action.
    const arenaResult = await handleArenaChat({
      guildId: event.guildId,
      gamertag: event.player?.name,
      message: event.message,
      connection: this.rconManager.connectionFor(event.guildId),
    }).catch((error) => {
      log.warn('Arena quick-chat action failed', error);
      return null;
    });
    if (arenaResult && !arenaResult.skipped) {
      if (arenaResult.entered) log.debug(`Arena ${arenaResult.action}: ${event.player?.name}.`);
      else if (arenaResult.error) log.info(`Arena ${arenaResult.action} refused for ${event.player?.name}: ${arenaResult.error}`);
      return;
    }

    // One chat line runs one fast action. Dial-A-Ride owns its trigger and its
    // open-session replies, then active event join/leave, then Panic, then a
    // kit bind. Event triggers are checked against these phrases when saved.
    const unifiedResult = await handleUnifiedChat({
      guildId: event.guildId,
      gamertag: event.player?.name,
      message: event.message,
      connection: this.rconManager.connectionFor(event.guildId),
      client: this.client,
    }).catch((error) => {
      log.warn('Unified quick-chat action failed', error);
      return null;
    });
    if (unifiedResult) return;

    const eventResult = await handleEventChat({
      guildId: event.guildId,
      gamertag: event.player?.name,
      message: event.message,
      connection: this.rconManager.connectionFor(event.guildId),
      client: this.client,
    }).catch((error) => {
      log.warn('Event chat trigger failed', error);
      return null;
    });
    if (eventResult?.action) {
      if (!eventResult.error) log.debug(`Event ${eventResult.action} from chat for ${event.player?.name}.`);
      return;
    }

    // Panic Button: a linked player's Quick Chat phrase pings their team role
    // with grid coordinates. Other chat returns null.
    const panicResult = await handleRaidAlertChat({
      guildId: event.guildId,
      gamertag: event.player?.name,
      message: event.message,
      client: this.client,
      connection: this.rconManager.connectionFor(event.guildId),
    }).catch((error) => {
      log.warn('Panic Button chat trigger failed', error);
      return null;
    });
    if (panicResult) {
      if (panicResult.alerted) log.info(`Panic Button from ${event.player?.name}: grid ${panicResult.grid}.`);
      return;
    }

    // Quick Chat rewards run through their own module. A configured trigger
    // or primer is handled here; an unconfigured kit falls through to the
    // normal kit bind path below.
    const quickChatResult = await handleQuickChatRewards({
      guildId: event.guildId,
      serverId: server.serverId,
      gamertag: event.player?.name,
      message: event.message,
      connection: this.rconManager.connectionFor(event.guildId),
      client: this.client,
    }).catch((error) => {
      log.warn('Quick Chat reward failed', error);
      return null;
    });
    if (quickChatResult?.handled) return;

    // A kit bind is a chat word an owner set on a kit, for example `!starter`.
    const kitResult = await claimKitFromChat({
      guildId: event.guildId,
      gamertag: event.player?.name,
      message: event.message,
      connection: this.rconManager.connectionFor(event.guildId),
      client: this.client,
    }).catch((error) => {
      log.warn('Kit bind claim failed', error);
      return null;
    });
    if (kitResult) return;

    // Booth actions have one trigger now: the position watch in
    // `booth-watch.js`. Old zones may still carry `[BOOTH:name]` text, so keep
    // the line for `/dev booth` but do not run an action twice.
    const oldMarker = parseBoothMarker(event.message);
    if (oldMarker) {
      recordZoneLine(event.guildId, event.message.trim());
      const markerKey = `${event.guildId}:${oldMarker.name}`;
      if (!warnedOldMarkers.has(markerKey)) {
        warnedOldMarkers.add(markerKey);
        log.warn(`Old booth marker text seen for ${oldMarker.name}. Booths now trigger from player positions; update the text in the booth panel.`);
      }
    }

    // Portal domes announce entry with `[PORTAL:name]` on the outer shell. If
    // the console echoes the zone message as chat, move the speaker at once.
    const portal = event.message.trim().match(/^\[PORTAL:([A-Za-z0-9_-]{1,20})\]$/i);
    if (portal) {
      await teleportThroughPortal({
        guildId: event.guildId,
        connection: this.rconManager.connectionFor(event.guildId),
        portalName: portal[1],
        gamertag: event.player?.name,
      }).catch((error) => log.warn(`Portal teleport failed for ${portal[1]}: ${error.message}`));
    }

    // Rust Console has no typed chat command, so a vote is the "Wait Here"
    // quick chat line. The night service owns the state and the threshold.
    if (isNightSkipVote(event.message)) {
      this.nightSkip
        ?.vote(server, event.player?.name)
        .catch((error) => log.warn('Night vote failed', error));
    }
  }

  /**
   * Captures a zone marker printed as console output rather than chat.
   * A portal line runs its teleport. A booth line is history only: the position
   * watch is the one trigger for booth entry and return.
   */
  async handleZoneLine(server, line) {
    const text = String(line ?? '').trim();
    // Supplied [Kill]/[Downed]/[Death]/[Team]/[Connection]/[Auth]/[Chat]
    // patterns are not parsed by parseLine(); route them to the shared store
    // with pattern-unverified confidence until a real capture confirms them.
    try {
      ingestConsoleLine({
        line: text,
        guildId: server.guildId,
        serverId: server.serverId,
        provider: 'rcon',
      });
    } catch (error) {
      log.warn(`Game Intelligence line ingest failed: ${error.message}`);
    }
    const booth = parseBoothMarker(text);
    const portal = text.match(/\[PORTAL:([A-Za-z0-9_-]{1,20})\]/i);
    if (!booth && !portal) {
      // Keep unknown note console lines in the log so the parser can be
      // extended from a real capture without guessing the format.
      if (/\bnote\b/i.test(text)) log.warn(`Unparsed note-like console line: ${truncate(text, 400)}`);
      return;
    }

    recordZoneLine(server.guildId, text);
    log.info(`Zone line captured: ${truncate(text, 300)}`);

    if (portal) {
      const online = this.rconManager.onlinePlayers(server.guildId).sort((a, b) => b.length - a.length);
      const lowered = text.toLowerCase();
      const gamertag = online.find((name) => lowered.includes(String(name).toLowerCase())) ?? null;
      if (!gamertag) {
        log.warn(`Zone line had no online player: ${truncate(text, 200)}`);
        return;
      }
      await teleportThroughPortal({ guildId: server.guildId, connection: server, portalName: portal[1], gamertag }).catch(
        (error) => log.warn(`Portal teleport failed for ${portal[1]}: ${error.message}`),
      );
      return;
    }

    // A booth marker line at this point is history for `/dev booth` only.
  }

  async handlePve(server, event) {
    const settings = getGuildSettings(event.guildId);
    if (!settings.telemetry.pveEvents) return;

    const channel = await this.resolveChannel(event.guildId, settings.channels.telemetry);
    if (!channel) return;

    await channel
      .send({
        embeds: [
          buildEmbed({
            title: 'PvE event',
            description: `**${event.subject}** activity detected on ${server.label}.`,
            color: COLORS.info,
          }),
        ],
      })
      .catch(() => null);
  }

  async handleNote(server, event) {
    if (!event?.player?.name || !event?.message) return;
    const settings = getGuildSettings(event.guildId);
    await postPlayerNote({
      client: this.client,
      guildId: event.guildId,
      playerName: event.player.name,
      message: event.message,
      serverLabel: server?.label ?? null,
    });

    // Optional global chat relay. Off by default; the Discord note feed above
    // still posts the note when the relay is off, on cooldown or filtered.
    const connection = this.rconManager?.connectionFor?.(event.guildId) ?? server;
    const relay = await relayNoteToGameChat({
      guildId: event.guildId,
      playerName: event.player.name,
      message: event.message,
      connection,
      settings,
    });
    if (relay.relayed) {
      log.info(`Note relayed to global chat for ${event.player.name} in ${event.guildId}.`);
    } else if (relay.reason === 'send-failed') {
      log.warn(`Note relay failed for ${event.player.name}: ${relay.error}`);
    } else if (relay.reason === 'profanity') {
      log.info(`Note blocked by the profanity filter for ${event.player.name} in ${event.guildId}.`);
    }
  }

  async handleAdmin(server, event) {
    const settings = getGuildSettings(event.guildId);
    if (!settings.telemetry.adminOverrides) return;
    const raw = String(event.raw ?? '').replaceAll('`', "'");
    if (/\bspawn(?:ed|ing)?\b/i.test(raw)) {
      await postAdminAction({
        client: this.client,
        guildId: event.guildId,
        raw,
        serverLabel: server?.label ?? null,
      });
      return;
    }

    const channel = await this.resolveChannel(event.guildId, settings.channels.modLog);
    if (!channel) return;
    await channel
      .send({
        embeds: [
          buildEmbed({
            title: 'Admin action',
            description: trimRcon(raw, 400, 6),
            color: COLORS.warning,
          }),
        ],
        allowedMentions: { parse: [] },
      })
      .catch(() => null);
  }

  async resolveChannel(guildId, channelId) {
    if (!channelId) return null;
    const guild = await this.client.guilds.fetch(guildId).catch(() => null);
    if (!guild) return null;
    const channel = await guild.channels.fetch(channelId).catch(() => null);
    return channel?.isTextBased() ? channel : null;
  }
}
