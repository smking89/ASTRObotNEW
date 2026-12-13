import { PermissionFlagsBits } from 'discord.js';
import { env } from '../../config/env.js';

export default {
  name: 'dev',
  label: 'Developer Administration',
  description: 'Developer administration: guild approvals, memberships, licenses and ads.',
  access: 'developer',
  // /dev is platform tooling. It only runs in a developer server, even if a
  // stale global or guild copy is still registered somewhere else.
  guildIds: [...env.discord.devGuildIds],
  panel: { id: 'dev' },
  // Staff must not see /dev in the command list. Discord cannot target user IDs,
  // so the gate is the permission the DEVELOPER role holds and staff roles do
  // not. Administrators still see every command by Discord's own rule.
  configure(builder) {
    builder.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);
  },
};
