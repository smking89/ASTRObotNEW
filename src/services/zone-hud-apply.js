import { ValidationError } from '../core/errors.js';
import { listServerZones } from './zones/zone-cleanup.js';
import { queueZoneCommand, zoneReplyText } from './zones/zone-queue.js';
import { ZONE_FAILURE_PATTERN } from './zones/zone-store.js';
import {
  deleteZoneHudAssignmentRow,
  getZoneHudAssignment,
  insertZoneHudAssignmentRow,
  listZoneHudAssignments as readZoneHudAssignments,
  listZoneHudEvents as readZoneHudEvents,
  updateZoneHudAssignmentRow,
} from '../db/repositories/zone-huds.js';
import {
  ZONE_HUD_MESSAGE_MAX,
  buildZoneHudCommands,
  parseZoneHudInfo,
  quoteZoneArg,
  zoneHudMessageCheck,
} from './zone-hud-message.js';
import { readTemplate } from './zone-hud-templates.js';
import { assertConnectionScope, logZoneHudEvent } from './zone-hud-scope.js';

export async function readZoneHudState({ guildId, connection, zoneName }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const zone = quoteZoneArg(zoneName);
  let result;
  try {
    result = await queueZoneCommand(guildId, connection, `zones.customzoneinfo "${zone}"`);
  } catch (error) {
    throw new ValidationError(`Could not read the zone settings: ${error.message}`);
  }
  const reply = zoneReplyText(result);
  const parsed = parseZoneHudInfo(reply);
  if (!parsed.found) {
    return { ...parsed, error: ZONE_FAILURE_PATTERN.test(reply) ? reply : reply ? `Unexpected zone info reply: ${reply.slice(0, 160)}` : 'The console sent no zone info.' };
  }
  return parsed;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendHudCommandWithRetry({ guildId, connection, command, attempts = 3, retryDelayMs = 250 }) {
  let lastError = null;
  const tries = Math.max(1, Number(attempts) || 1);
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      if (!connection?.connected) throw new Error('The Rust server is not connected right now.');
      const result = await queueZoneCommand(guildId, connection, command);
      const reply = zoneReplyText(result);
      if (ZONE_FAILURE_PATTERN.test(reply)) {
        const error = new Error(reply || 'The console refused the command.');
        error.permanent = true;
        throw error;
      }
      return { reply, attempts: attempt };
    } catch (error) {
      lastError = error;
      const transient =
        !error.permanent &&
        /not connected|ended before|timed out|timeout|socket|closed|econn|epipe|reconnect/i.test(String(error.message ?? ''));
      if (!transient || attempt >= tries) break;
      await sleep(Math.max(0, Number(retryDelayMs) || 0) * attempt);
    }
  }
  throw lastError ?? new Error('The console did not answer.');
}

function markAssignmentError(assignment, error, now) {
  if (!assignment) return;
  updateZoneHudAssignmentRow(
    assignment.id,
    {
      status: 'error',
      last_error: String(error.message ?? error).slice(0, 300),
      last_synced_at: now,
    },
    now,
  );
}

function markAssignmentStale(assignment, error, now) {
  if (!assignment) return;
  updateZoneHudAssignmentRow(
    assignment.id,
    {
      status: 'stale',
      last_error: String(error.message ?? error).slice(0, 300),
      last_synced_at: now,
    },
    now,
  );
}

export function listZoneHudAssignments(guildId, serverId = '') {
  return readZoneHudAssignments(guildId, serverId);
}

export function assignedZoneNames(guildId, serverId = '') {
  return readZoneHudAssignments(guildId, serverId).map((row) => row.zone_name);
}

/**
 * Applies one HUD design to an existing Custom Zone.
 * It never creates a zone. It marks the assignment active only after
 * `zones.customzoneinfo` shows the saved message and chat setting.
 */
export async function applyZoneHudAssignment({
  guildId,
  serverId = '',
  templateId,
  zoneName,
  connection,
  actorId = null,
  confirmOverwrite = false,
  retryAttempts = 3,
  retryDelayMs = 250,
  now = Date.now(),
}) {
  const scopeServerId = String(serverId || connection?.serverId || '');
  assertConnectionScope(scopeServerId, connection);
  const template = readTemplate(guildId, templateId, scopeServerId);
  if (!template) throw new ValidationError('That HUD design no longer exists. Open /zonehud to pick a saved design.');
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const wanted = String(zoneName ?? '').trim();
  if (!wanted) throw new ValidationError('Pick a Custom Zone first.');

  let names;
  try {
    ({ names } = await listServerZones({ guildId, connection }));
  } catch (error) {
    throw new ValidationError(`Could not read the Custom Zone list: ${error.message}`);
  }
  const actual = names.find((name) => String(name).toLowerCase() === wanted.toLowerCase()) ?? null;
  if (!actual) {
    const stale = getZoneHudAssignment(guildId, wanted, scopeServerId);
    if (stale) {
      updateZoneHudAssignmentRow(
        stale.id,
        { status: 'invalid', last_error: 'Zone no longer exists on the server.', last_synced_at: now },
        now,
      );
      logZoneHudEvent({
        guildId,
        serverId: scopeServerId,
        templateId: stale.template_id,
        zoneName: wanted,
        actorId,
        action: 'invalid',
        detail: 'zone missing',
      });
    }
    throw new ValidationError(
      `Custom Zone **${wanted}** is not on the server anymore. KOBA did not recreate it; nothing was applied.`,
    );
  }

  const { message, commands } = buildZoneHudCommands(template, actual);
  const existing = getZoneHudAssignment(guildId, actual, scopeServerId);
  let info;
  try {
    info = await readZoneHudState({ guildId, connection, zoneName: actual });
  } catch (error) {
    throw new ValidationError(`Could not check the zone before applying: ${error.message}`);
  }
  if (!info.found) {
    throw new ValidationError(`Could not read **${actual}** from the server: ${info.error ?? 'zone info failed'}`);
  }
  const sameTemplate = Boolean(existing && Number(existing.template_id) === Number(template.id));
  const currentMessage = String(info.enterMessage ?? '');
  const foreignMessage = !sameTemplate && currentMessage.length > 0 && currentMessage !== message;
  const conflictingAssignment = Boolean(existing && !sameTemplate);
  const needsConfirmation = !confirmOverwrite && (conflictingAssignment || foreignMessage);
  if (needsConfirmation) {
    return {
      ok: false,
      needsConfirmation: true,
      zoneName: actual,
      template,
      message,
      existing,
      currentMessage,
      currentShowMessage: info.showChatMessage,
    };
  }

  let confirmed;
  let chatSent = false;
  let enterSent = false;
  const [chatCommand, enterCommand] = commands;
  try {
    await sendHudCommandWithRetry({
      guildId,
      connection,
      command: chatCommand,
      attempts: retryAttempts,
      retryDelayMs,
    });
    chatSent = true;
    await sendHudCommandWithRetry({
      guildId,
      connection,
      command: enterCommand,
      attempts: retryAttempts,
      retryDelayMs,
    });
    enterSent = true;
    confirmed = await readZoneHudState({ guildId, connection, zoneName: actual });
    if (!confirmed.found) {
      throw new Error(`The server did not confirm the zone settings: ${confirmed.error ?? 'no zone info'}`);
    }
    if (confirmed.enterMessage !== message) {
      throw new Error(
        `The server did not store the HUD message as sent. Sent ${message.length} character(s); server showed ${String(confirmed.enterMessage ?? '').length} character(s): ${String(confirmed.enterMessage ?? '').slice(0, 120) || '(empty)'}`,
      );
    }
    if (confirmed.showChatMessage !== Boolean(template.show_chat_message)) {
      throw new Error(
        `The server did not keep showchatmessage at ${template.show_chat_message ? 1 : 0}; it shows ${confirmed.showChatMessage ? 1 : 0}.`,
      );
    }
  } catch (error) {
    let partialNote = '';
    let restoreFailed = false;
    if (chatSent && !enterSent) {
      // Command 1 changed the chat flag but command 2 failed. Put the old flag
      // back and read the zone again before saying that it was restored.
      const restoreValue = info.showChatMessage ? 1 : 0;
      try {
        await sendHudCommandWithRetry({
          guildId,
          connection,
          command: `zones.editcustomzone "${quoteZoneArg(actual)}" "showchatmessage" "${restoreValue}"`,
          attempts: retryAttempts,
          retryDelayMs,
        });
        let restoreInfo;
        try {
          restoreInfo = await readZoneHudState({ guildId, connection, zoneName: actual });
        } catch (readError) {
          restoreInfo = { found: false, error: readError.message };
        }
        if (!restoreInfo.found) {
          restoreFailed = true;
          partialNote = ` Could not confirm restoring showchatmessage to ${restoreValue}: ${restoreInfo.error ?? 'no zone info'}.`;
        } else if (restoreInfo.showChatMessage !== Boolean(info.showChatMessage)) {
          restoreFailed = true;
          partialNote = ` Could not confirm restoring showchatmessage to ${restoreValue}; server shows ${restoreInfo.showChatMessage ? 1 : 0}.`;
        } else {
          partialNote = ` Restored showchatmessage to ${restoreValue}.`;
        }
      } catch (restoreError) {
        restoreFailed = true;
        partialNote = ` Could not restore showchatmessage to ${restoreValue}: ${restoreError.message}`;
      }
    }
    const messageText = `${error.message ?? error}${partialNote}`;
    const failure =
      error instanceof ValidationError
        ? new ValidationError(messageText)
        : new ValidationError(`The HUD was not applied: ${messageText}`);
    // A failed replacement must not mark the old, different HUD as broken.
    // If the server zone changed anyway (or the restore was not confirmed),
    // mark the old assignment stale instead of leaving it Active or Error.
    let oldKeptNote = '';
    if (existing && sameTemplate) {
      markAssignmentError(existing, failure, now);
    } else if (existing && !sameTemplate) {
      if (enterSent || restoreFailed) {
        markAssignmentStale(existing, failure, now);
        oldKeptNote = '; old assignment kept as stale';
      } else {
        oldKeptNote = '; old assignment kept';
      }
    }
    logZoneHudEvent({
      guildId,
      serverId: scopeServerId,
      templateId: template.id,
      zoneName: actual,
      actorId,
      action: 'apply_failed',
      detail: `${String(failure.message ?? failure).slice(0, 170)}${oldKeptNote}`,
    });
    throw failure;
  }

  let assignment;
  if (existing) {
    updateZoneHudAssignmentRow(
      existing.id,
      {
        template_id: template.id,
        last_applied_message: message,
        last_command: commands.join('\n'),
        status: 'active',
        last_error: null,
        last_synced_at: now,
        last_applied_at: now,
      },
      now,
    );
    assignment = getZoneHudAssignment(guildId, actual, scopeServerId);
  } else {
    insertZoneHudAssignmentRow({
      guildId,
      serverId: scopeServerId,
      zoneName: actual,
      templateId: template.id,
      lastAppliedMessage: message,
      lastCommand: commands.join('\n'),
      status: 'active',
      lastError: null,
      lastSyncedAt: now,
      lastAppliedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    assignment = getZoneHudAssignment(guildId, actual, scopeServerId);
  }
  logZoneHudEvent({
    guildId,
    serverId: scopeServerId,
    templateId: template.id,
    zoneName: actual,
    actorId,
    action: existing ? (sameTemplate ? 'reapply' : 'replace') : 'assign',
    detail: `${template.name}; ${message.length}/${ZONE_HUD_MESSAGE_MAX} chars`,
  });
  return {
    ok: true,
    needsConfirmation: false,
    zoneName: actual,
    template,
    message,
    commands,
    assignment,
    serverState: confirmed,
  };
}

/** Removes KOBA's assignment only. The zone and its current message stay in game. */
export function removeZoneHudAssignment({ guildId, serverId = '', zoneName, actorId = null, now = Date.now() }) {
  const assignment = getZoneHudAssignment(guildId, zoneName, serverId);
  if (!assignment) throw new ValidationError(`No HUD assignment exists for **${String(zoneName ?? '').trim() || 'that zone'}**.`);
  deleteZoneHudAssignmentRow(assignment.id);
  logZoneHudEvent({
    guildId,
    serverId: assignment.server_id ?? serverId,
    templateId: assignment.template_id,
    zoneName: assignment.zone_name,
    actorId,
    action: 'unassign',
    detail: 'KOBA stopped managing this zone HUD; zone message left in game',
  });
  return assignment;
}

/**
 * Compares saved assignments with the live server. Missing zones become
 * `invalid` and are never recreated. Zones with a different message become
 * `stale` so the owner can reapply the saved HUD. Every assignment is checked.
 */
export async function syncZoneHudAssignments({
  guildId,
  serverId = '',
  connection,
  now = Date.now(),
}) {
  const scopeServerId = String(serverId || connection?.serverId || '');
  assertConnectionScope(scopeServerId, connection);
  const before = readZoneHudAssignments(guildId, scopeServerId);
  if (!connection?.connected) {
    return { synced: false, assignments: before, zones: null, note: 'Rust server is not connected. Showing saved statuses.' };
  }
  let names;
  try {
    ({ names } = await listServerZones({ guildId, connection }));
  } catch (error) {
    return { synced: false, assignments: before, zones: null, note: `Could not read Custom Zones: ${error.message}` };
  }
  const live = new Map(names.map((name) => [String(name).toLowerCase(), name]));
  for (const assignment of before) {
    const actual = live.get(String(assignment.zone_name).toLowerCase());
    let status = assignment.status;
    let lastError = assignment.last_error ?? null;
    let lastApplied = assignment.last_applied_message;
    let syncedAt = now;
    if (!actual) {
      status = 'invalid';
      lastError = 'Zone no longer exists on the server.';
    } else {
      const template = readTemplate(guildId, assignment.template_id, scopeServerId);
      const check = template ? zoneHudMessageCheck(template) : null;
      if (!template) {
        status = 'invalid';
        lastError = 'HUD design no longer exists.';
      } else if (!check.valid) {
        status = 'error';
        lastError = check.error;
      } else {
        try {
          const info = await readZoneHudState({ guildId, connection, zoneName: actual });
          if (!info.found) {
            status = 'invalid';
            lastError = info.error ?? 'Zone no longer exists on the server.';
          } else if (
            info.enterMessage === check.message &&
            info.showChatMessage === Boolean(template.show_chat_message)
          ) {
            status = 'active';
            lastError = null;
            lastApplied = check.message;
          } else {
            status = 'stale';
            lastError = 'Server zone message differs from the saved HUD. Reapply to sync.';
          }
        } catch (error) {
          // A dropped connection must not mark a real zone invalid or claim a
          // fresh sync time for a row that was not checked.
          lastError = assignment.last_error ?? null;
          syncedAt = assignment.last_synced_at ?? now;
        }
      }
    }
    if (
      assignment.status !== status ||
      (assignment.last_error ?? null) !== lastError ||
      (assignment.last_applied_message ?? null) !== (lastApplied ?? null) ||
      (assignment.last_synced_at ?? null) !== (syncedAt ?? null)
    ) {
      if (assignment.status !== status) {
        logZoneHudEvent({
          guildId,
          serverId: scopeServerId,
          templateId: assignment.template_id,
          zoneName: assignment.zone_name,
          action: 'sync',
          detail: `${assignment.status} -> ${status}`,
        });
      }
      updateZoneHudAssignmentRow(
        assignment.id,
        {
          status,
          last_error: lastError,
          last_applied_message: lastApplied,
          last_synced_at: syncedAt,
        },
        now,
      );
    }
  }
  return {
    synced: true,
    assignments: readZoneHudAssignments(guildId, scopeServerId),
    zones: names,
    note: null,
  };
}

export function listZoneHudEvents(guildId, serverId = '', limit = 50) {
  return readZoneHudEvents(guildId, serverId, limit);
}
