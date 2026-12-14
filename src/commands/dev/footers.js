import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { repairGuildFooters } from '../../services/footer-repair.js';
import { truncate } from '../../utils/format.js';

/** Moves old visible footer notes into the hidden part, so only the copyright shows. */
export default {
  name: 'footers',
  description: 'Developer: clean old footers on the bot posts in this server.',
  access: 'developer',
  configure(builder) {
    builder
      .addBooleanOption((option) =>
        option.setName('dry_run').setDescription('Only count the posts that need a fix. Change nothing.').setRequired(false),
      )
      .addChannelOption((option) =>
        option.setName('channel').setDescription('Clean only this channel. Default: every text channel.').setRequired(false),
      );
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const dryRun = ctx.option('dry_run') === true;
    const guild = ctx.guild ?? ctx.client?.guilds?.cache?.get(ctx.guildId) ?? null;
    if (!guild) throw new Error('Run this command inside a server.');

    const channelId = ctx.option('channel');
    const channel = channelId
      ? (guild.channels?.cache?.get?.(channelId) ?? (await guild.channels?.fetch?.(channelId).catch(() => null)))
      : null;
    if (channelId && !channel) throw new Error('I could not open that channel.');
    if (channel && (!channel.isTextBased?.() || channel.isThread?.())) {
      throw new Error('Pick a text channel. A thread or a voice channel has no post to clean.');
    }

    const result = await repairGuildFooters({ guild, channel, apply: !dryRun });

    await ctx.edit({
      embeds: [
        buildEmbed({
          title: dryRun ? 'Old footers · dry run' : 'Old footers cleaned',
          color: result.failed > 0 ? COLORS.warning : COLORS.success,
          description: truncate(
            [
              `Read ${result.scanned} bot post(s).`,
              `${result.found} post(s) ${dryRun ? 'need' : 'had'} an old footer note.`,
              dryRun ? 'Nothing was changed. Run without `dry_run` to fix them.' : `${result.edited} post(s) fixed.`,
              result.failed ? `${result.failed} post(s) could not be edited.` : null,
              result.samples.length ? `\n${result.samples.join('\n')}` : null,
            ]
              .filter(Boolean)
              .join('\n'),
            3900,
          ),
        }),
      ],
    });
  },
};
