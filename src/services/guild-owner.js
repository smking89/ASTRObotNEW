import { AuditLogEvent } from 'discord.js';
import { getGuildSettings, saveGuildSettings } from '../db/repositories/guilds.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('guild-owner');

/**
 * Finds who runs a server.
 *
 * The guild owner always has owner access: Discord gives that id on the guild
 * object, so nothing needs to be configured. The member who added the bot is
 * read from the audit log and shown in the wizard.
 *
 * Note: any member with Manage Server can add a bot, so the two people can
 * differ. Only the guild owner gets owner access; the wizard says so.
 *
 * A failed audit-log read (no View Audit Log permission) is not an error.
 */
export async function detectGuildPeople({ guild, client }) {
  const ownerId = guild?.ownerId ? String(guild.ownerId) : null;
  const botId = client?.user?.id ? String(client.user.id) : null;
  let inviterId = null;

  if (guild && botId && typeof guild.fetchAuditLogs === 'function') {
    try {
      const logs = await guild.fetchAuditLogs({ type: AuditLogEvent.BotAdd, limit: 50 });
      const entries = logs?.entries ? [...logs.entries.values()] : [];
      const entry = entries.find((item) => String(item.targetId ?? item.target?.id ?? '') === botId);
      if (entry?.executorId) inviterId = String(entry.executorId);
    } catch (error) {
      log.warn(`Audit log read failed for ${guild.id}: ${error.message}`);
    }
  }

  return { ownerId, inviterId };
}

/** Saves the member who added the bot, for the wizard summary. */
export async function ensureBotInviter(ctx) {
  const settings = getGuildSettings(ctx.guildId);
  const { inviterId } = await detectGuildPeople({ guild: ctx.guild, client: ctx.client });
  const current = settings.access?.inviterId ?? null;

  if (inviterId && inviterId !== current) {
    saveGuildSettings(
      ctx.guildId,
      { access: { ...settings.access, inviterId } },
      { actorId: ctx.userId },
    );
  }

  return inviterId ?? current;
}
