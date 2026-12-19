import { AttachmentBuilder, ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { formatCoins, gridRef, truncate } from '../utils/format.js';
import {
  getContract,
  listContracts,
} from '../services/contract-service.js';
import {
  listWarZones,
  warMapSummary,
} from '../services/war-map-service.js';
import { passportSummary } from '../services/passport-service.js';
import {
  getEventQueueSettings,
  listEventRequests,
} from '../services/event-queue-service.js';
import {
  getDirectorConfig,
  directorProblems,
} from '../services/adaptive-director-service.js';
import {
  CUSTOM_EVENT_DEFS,
  customEventProblems,
  listCustomEventConfigs,
} from '../services/custom-event-service.js';
import { buildWipeRecapEmbed } from '../services/wipe-recap-service.js';
import { buildHeatmapPng } from '../services/danger-heatmap-service.js';
import {
  ALL_MONUMENTS,
  MAP_BOOT_FILE,
  MAP_DESCRIPTION_PRESETS,
  MAP_SEED_PRESETS,
  MONUMENT_CATEGORIES,
  buildBootCommandsFile,
  buildMapMakerPng,
  buildMapPlanView,
  getMapPlan,
  getMonumentCategory,
  listMapPlans,
} from '../services/map-maker-service.js';
import { formatWorldSize } from '../services/map-info-service.js';

const SECTIONS = Object.freeze([
  { id: 'contracts', label: 'Contract Board', emoji: '📋', description: 'Escrowed player bounties and visit jobs.' },
  { id: 'warmap', label: 'Faction War Map', emoji: '🗺️', description: 'Team zones, captures and hold points.' },
  { id: 'passport', label: 'Event Passport', emoji: '🎫', description: 'Season missions and claimable rewards.' },
  { id: 'queue', label: 'Event Requests', emoji: '🎪', description: 'Ask staff to start an event.' },
  { id: 'director', label: 'Adaptive Director', emoji: '🎛️', description: 'Automatic event picks from live activity.' },
  { id: 'recap', label: 'Wipe Story Recap', emoji: '🧭', description: 'Story of the wipe: winners, events, clans and danger.' },
  { id: 'heatmap', label: 'Danger Heatmap', emoji: '🔥', description: 'Live PvP heat overlay and coloured clan areas.' },
  { id: 'mapmaker', label: 'Map Maker', emoji: '🧱', description: 'Build Rust world commands, seed and monument list.' },
]);

function isAdmin(ctx) {
  return Boolean(ctx.grants?.has?.('admin') || ctx.grants?.has?.('restricted'));
}

function sectionRow(current) {
  return row(
    stringSelect({
      id: customId('community', 'section'),
      placeholder: 'Choose a community section',
      options: SECTIONS.map((entry) => ({
        label: entry.label,
        value: entry.id,
        description: entry.description,
        emoji: entry.emoji,
        default: entry.id === current,
      })),
    }),
  );
}

function noticeField(notice) {
  return notice ? [{ name: 'Notice', value: String(notice).slice(0, 1024), inline: false }] : [];
}

function contractsView(ctx, params) {
  const admin = isAdmin(ctx);
  const all = listContracts(ctx.guildId, { status: null, limit: 25 });
  const open = all.filter((entry) => entry.status === 'open');
  const accepted = all.filter((entry) => entry.status === 'accepted');
  const selected =
    (params.contract ? getContract(ctx.guildId, params.contract) : null) ??
    all.find((entry) => entry.status === 'accepted' && String(entry.hunter_id) === String(ctx.userId)) ??
    open[0] ??
    all[0] ??
    null;
  const lines = all.length
    ? all.slice(0, 10).map((entry) => {
        const target = entry.kind === 'bounty'
          ? `target **${entry.target_name ?? 'linked player'}**`
          : `visit grid **${gridRef(Number(entry.target_x), Number(entry.target_z))}**`;
        return `**${entry.title}** · ${entry.kind} · ${formatCoins(entry.reward)} · ${entry.status} · ${target}`;
      }).join('\n')
    : 'No contracts yet. Create a bounty or a visit job to open the board.';
  const fields = [
    {
      name: 'How it works',
      value: 'Rewards are held in escrow when a contract is posted. Bounty targets are checked from real kill logs; visit jobs use a live position check. Expired or cancelled contracts refund the creator.',
      inline: false,
    },
    { name: `Open board (${open.length} open · ${accepted.length} accepted)`, value: truncate(lines, 1024), inline: false },
  ];
  if (selected) {
    const targetText = selected.kind === 'bounty'
      ? `**${selected.target_name ?? 'Linked player'}**`
      : `(${Number(selected.target_x).toFixed(1)}, ${Number(selected.target_z).toFixed(1)}) · grid **${gridRef(Number(selected.target_x), Number(selected.target_z))}** · radius **${Math.round(selected.radius)} m**`;
    fields.push({
      name: `Selected: ${selected.title}`,
      value: [
        `Kind: **${selected.kind}** · Status: **${selected.status}** · Reward: **${formatCoins(selected.reward)}**`,
        selected.kind === 'visit' ? `Visit point: ${targetText}` : `Target: ${targetText}`,
        selected.hunter_id ? `Hunter: <@${selected.hunter_id}>` : null,
        selected.description ? `Note: ${selected.description}` : null,
        `Expires <t:${Math.floor(Number(selected.expires_at) / 1000)}:R> · ID \`${selected.id}\``,
      ].filter(Boolean).join('\n'),
      inline: false,
    });
  }
  const components = [sectionRow('contracts')];
  if (all.length > 0) {
    components.push(
      row(
        stringSelect({
          id: customId('community', 'contractpick'),
          placeholder: 'Choose a contract',
          options: all.slice(0, 25).map((entry) => ({
            label: `${entry.kind} · ${entry.title} · ${entry.reward}c`,
            value: entry.id,
            description: `${entry.status} · ${entry.kind === 'bounty' ? `target ${entry.target_name ?? 'player'}` : `grid ${gridRef(Number(entry.target_x), Number(entry.target_z))}`}`,
            default: selected?.id === entry.id,
          })),
        }),
      ),
    );
  }
  const actions = [
    button({ id: customId('community', 'bounty'), label: 'New Bounty', emoji: icon('bounty'), style: ButtonStyle.Primary }),
    button({ id: customId('community', 'visit'), label: 'New Visit Job', emoji: icon('map'), style: ButtonStyle.Primary }),
  ];
  if (selected) {
    if (selected.status === 'open' && String(selected.creator_id) !== String(ctx.userId)) {
      actions.push(
        button({ id: customId('community', 'acceptcontract', selected.id), label: 'Accept', emoji: icon('check'), style: ButtonStyle.Success }),
      );
    }
    if (selected.status === 'accepted' && selected.kind === 'visit' && String(selected.hunter_id) === String(ctx.userId)) {
      actions.push(
        button({ id: customId('community', 'verifyvisit', selected.id), label: 'Verify Visit', emoji: icon('check'), style: ButtonStyle.Success }),
      );
    }
    if (['open', 'accepted'].includes(selected.status) && (admin || String(selected.creator_id) === String(ctx.userId))) {
      actions.push(
        button({ id: customId('community', 'cancelcontract', selected.id), label: 'Cancel & Refund', emoji: icon('close'), style: ButtonStyle.Danger }),
      );
    }
  }
  components.push(row(...actions.slice(0, 5)));
  components.push(navRow({ backPanel: 'hub', refreshArgs: ['community', 'contracts'] }));
  const embed = buildEmbed({
    title: '📋 Player Contract Board',
    color: COLORS.brand,
    description: 'Player-posted jobs with escrowed rewards. Staff and creators can cancel and refund any open contract.',
    fields: [...noticeField(params.notice), ...fields],
    footer: 'AstroBot · community contracts',
  });
  return { embeds: [embed], components };
}

function warMapView(ctx, params) {
  const admin = isAdmin(ctx);
  const summary = warMapSummary(ctx.guildId);
  const selected = summary.zones.find((entry) => entry.id === params.zone) ?? summary.zones[0] ?? null;
  const map = buildHeatmapPng(ctx.guildId, { size: 640 });
  const mapAttachment = new AttachmentBuilder(map.png, { name: 'war-map.png' });
  const zoneLines = summary.zones.length
    ? summary.zones.slice(0, 12).map((zone) => `**${zone.name}** · grid **${zone.grid}** · ${zone.owner_name ? `**[${zone.owner_tag ?? 'CLAN'}] ${zone.owner_name}**` : 'Unclaimed'} · **${zone.points}** pts`).join('\n')
    : 'No war zones yet. Staff can add a zone while standing at the location.';
  const seedText = summary.map.seed ? ` · seed **${summary.map.seed}**` : '';
  const fields = [
    {
      name: 'How it works',
      value: 'Team leaders and officers capture a saved zone while standing inside it. Held zones earn one point per minute; every 10 new points pay the team owner a small coin tax.',
      inline: false,
    },
    {
      name: 'Map grid',
      value: `**${summary.map.worldSizeLabel}** world size · grid **${summary.map.gridMin}–${summary.map.gridMax}**${seedText} · source: ${summary.map.source}`,
      inline: false,
    },
    { name: 'Zones', value: truncate(zoneLines, 1024), inline: false },
    {
      name: 'Live map',
      value: 'Each claimed zone gets its own colour and clan tag in the middle. PvP is red for the top areas and yellow for lower active areas. Staff can post a live map that updates every 10 seconds.',
      inline: false,
    },
  ];
  if (summary.teams.length) {
    fields.push({
      name: 'Team standings',
      value: summary.teams.slice(0, 6).map((team, index) => `${index + 1}. **${team.name}** — ${team.points} pts · ${team.zones} zone(s)`).join('\n'),
      inline: true,
    });
  }
  if (selected) {
    fields.push({
      name: `Selected: ${selected.name}`,
      value: [
        `Owner: ${selected.owner_team_id ? `**${selected.owner_name}**` : 'Unclaimed'}`,
        `Points: **${selected.points}** · Radius: **${Math.round(selected.radius)} m**`,
        `Position: (${selected.x.toFixed(1)}, ${selected.y.toFixed(1)}, ${selected.z.toFixed(1)}) · grid **${selected.grid}**`,
        selected.last_captured_at ? `Last captured <t:${Math.floor(Number(selected.last_captured_at) / 1000)}:R>` : null,
      ].filter(Boolean).join('\n'),
      inline: false,
    });
  }
  const components = [sectionRow('warmap')];
  if (summary.zones.length > 0) {
    components.push(
      row(
        stringSelect({
          id: customId('community', 'zonepick'),
          placeholder: 'Choose a war zone',
          options: summary.zones.slice(0, 25).map((zone) => ({
            label: `${zone.name} · ${zone.owner_name ?? 'Unclaimed'}`,
            value: zone.id,
            description: `${zone.grid} · ${zone.points} pts · ${Math.round(zone.radius)} m`,
            default: selected?.id === zone.id,
          })),
        }),
      ),
    );
  }
  const playerActions = [
    button({
      id: customId('community', 'capturezone', selected?.id ?? 'none'),
      label: 'Capture Selected',
      emoji: icon('check'),
      style: ButtonStyle.Success,
      disabled: !selected,
    }),
  ];
  components.push(row(...playerActions));
  if (admin) {
    components.push(
      row(
        button({ id: customId('community', 'addzone'), label: 'Add Zone Here', emoji: icon('map'), style: ButtonStyle.Primary }),
        button({ id: customId('community', 'postlive', 'warmap'), label: 'Post Live Map', emoji: icon('map'), style: ButtonStyle.Success }),
        button({ id: customId('community', 'resetwar'), label: 'Reset Points', emoji: icon('refresh'), style: ButtonStyle.Danger, disabled: summary.zones.length === 0 }),
      ),
    );
  }
  components.push(navRow({ backPanel: 'hub', refreshArgs: ['community', 'warmap'] }));
  const embed = buildEmbed({
    title: '🗺️ Faction War Map',
    color: COLORS.gold,
    description: 'Saved zones owned by teams. Capture with a team leader or officer, hold for points and see who controls the map.',
    fields: [...noticeField(params.notice), ...fields],
    image: 'attachment://war-map.png',
    footer: 'AstroBot · community war map',
  });
  return { embeds: [embed], files: [mapAttachment], components };
}

function passportView(ctx, params) {
  const summary = passportSummary({ guildId: ctx.guildId, userId: ctx.userId });
  const lines = summary.missions.map((mission) => {
    const mark = mission.claimedAt ? '✅' : mission.claimable ? '🎁' : mission.complete ? '✅' : '⏳';
    return `${mark} **${mission.label}** — ${mission.progress}/${mission.target} · **${formatCoins(mission.reward)}**`;
  });
  const fields = [
    { name: `Season ${summary.season}`, value: `${summary.claimed}/${summary.total} rewards claimed · ${summary.completed} mission(s) ready or claimed.`, inline: false },
    { name: 'Missions', value: truncate(lines.join('\n'), 1024), inline: false },
    { name: 'Rewards', value: 'Finish missions by joining, winning and playing real server events. Claim each reward here once.', inline: false },
  ];
  const claimable = summary.missions.filter((mission) => mission.claimable);
  const options = claimable.length
    ? claimable.slice(0, 25).map((mission) => ({
        label: `${mission.label} · ${mission.reward} coins`,
        value: mission.key,
        description: `Progress ${mission.progress}/${mission.target}`,
      }))
    : [{ label: 'No rewards ready to claim', value: 'none', description: 'Complete a mission first.' }];
  const components = [
    sectionRow('passport'),
    row(
      stringSelect({
        id: customId('community', 'passportclaim'),
        placeholder: claimable.length ? 'Claim a completed mission' : 'No rewards ready',
        options,
        disabled: claimable.length === 0,
      }),
    ),
    navRow({ backPanel: 'hub', refreshArgs: ['community', 'passport'] }),
  ];
  const embed = buildEmbed({
    title: '🎫 Event Passport · Season Journey',
    color: COLORS.brand,
    description: 'Your monthly event passport. Progress comes from real event joins, wins, treasure claims, rally finishes, hot zone kills and boss kills.',
    fields: [...noticeField(params.notice), ...fields],
    footer: 'AstroBot · community passport',
  });
  return { embeds: [embed], components };
}

function queueView(ctx, params) {
  const admin = isAdmin(ctx);
  const settings = getEventQueueSettings(ctx.guildId);
  const requests = listEventRequests(ctx.guildId, { status: 'pending', limit: 25 });
  const selected = requests.find((entry) => entry.id === params.request) ?? (admin ? requests[0] ?? null : null);
  const lines = requests.length
    ? requests.map((request) => {
        const def = CUSTOM_EVENT_DEFS[request.event_type];
        return `\`${request.id.slice(-6)}\` **${def?.label ?? request.event_type}** · <@${request.requester_id}> · ${formatCoins(request.cost)} · expires <t:${Math.floor(Number(request.expires_at) / 1000)}:R>${request.note ? ` · ${request.note}` : ''}`;
      }).join('\n')
    : 'No pending event requests.';
  const fields = [
    {
      name: 'Settings',
      value: settings.enabled
        ? `Requests **on** · cost **${formatCoins(settings.cost)}** · cooldown **${settings.cooldownMinutes} min** · request lasts **${settings.ttlMinutes} min**`
        : 'Requests are **off** on this server.',
      inline: false,
    },
    {
      name: `Pending requests (${requests.length})`,
      value: truncate(lines, 1024),
      inline: false,
    },
  ];
  if (selected) {
    const def = CUSTOM_EVENT_DEFS[selected.event_type];
    fields.push({
      name: 'Selected request',
      value: `**${def?.label ?? selected.event_type}** by <@${selected.requester_id}> · ${formatCoins(selected.cost)} · expires <t:${Math.floor(Number(selected.expires_at) / 1000)}:R>${selected.note ? `\nNote: ${selected.note}` : ''}`,
      inline: false,
    });
  }
  fields.push({
    name: 'How it works',
    value: 'Your coin cost is held while staff review the request. Staff approval starts the configured event. Denied or expired requests refund the cost automatically.',
    inline: false,
  });
  const components = [sectionRow('queue')];
  const playerRow = [
    button({
      id: customId('community', 'requestevent'),
      label: 'Request Event',
      emoji: icon('events'),
      style: ButtonStyle.Primary,
      disabled: !settings.enabled,
    }),
  ];
  if (admin) {
    playerRow.push(
      button({ id: customId('community', 'queuesettings'), label: 'Queue Settings', emoji: icon('config') }),
    );
  }
  components.push(row(...playerRow));
  if (admin && requests.length > 0) {
    components.push(
      row(
        stringSelect({
          id: customId('community', 'requestpick'),
          placeholder: 'Choose a pending request',
          options: requests.slice(0, 25).map((request) => {
            const def = CUSTOM_EVENT_DEFS[request.event_type];
            return {
              label: `${def?.label ?? request.event_type} · ${request.requester_id}`,
              value: request.id,
              description: `${formatCoins(request.cost)} · expires <t:${Math.floor(Number(request.expires_at) / 1000)}:R>`.slice(0, 100),
              default: selected?.id === request.id,
            };
          }),
        }),
      ),
    );
    if (selected) {
      const def = CUSTOM_EVENT_DEFS[selected.event_type];
      components.push(
        row(
          button({
            id: customId('community', 'queueapprove', selected.id),
            label: `Approve ${def?.label ?? selected.event_type}`,
            emoji: icon('play'),
            style: ButtonStyle.Success,
          }),
          button({
            id: customId('community', 'queuedeny', selected.id),
            label: 'Deny & Refund',
            emoji: icon('close'),
            style: ButtonStyle.Danger,
          }),
        ),
      );
    }
  }
  components.push(navRow({ backPanel: 'hub', refreshArgs: ['community', 'queue'] }));
  const embed = buildEmbed({
    title: '🎪 Player Event Requests',
    color: COLORS.brand,
    description: 'Ask staff to run an event. Coins are escrowed and refunded if the request is denied or expires.',
    fields: [...noticeField(params.notice), ...fields],
    footer: 'AstroBot · community event queue',
  });
  return { embeds: [embed], components };
}

function directorView(ctx, params) {
  const admin = isAdmin(ctx);
  const config = getDirectorConfig(ctx.guildId);
  let problems = [];
  try {
    problems = directorProblems(ctx.guildId);
  } catch (error) {
    problems = [error.message];
  }
  const ready = listCustomEventConfigs(ctx.guildId).filter((entry) => {
    const def = CUSTOM_EVENT_DEFS[entry.type];
    return def && !def.booth && entry.enabled && customEventProblems(entry.type, entry).length === 0;
  });
  const fields = [
    { name: 'Status', value: config.enabled ? '**On**' : '**Off**', inline: true },
    { name: 'Cooldown', value: `**${config.cooldownMinutes} min**`, inline: true },
    { name: 'Min players', value: `**${config.minPlayers}**`, inline: true },
    {
      name: 'Last pick',
      value: config.lastEventType
        ? `**${CUSTOM_EVENT_DEFS[config.lastEventType]?.label ?? config.lastEventType}** · <t:${Math.floor(config.lastRunAt / 1000)}:R>\n${config.lastReason ?? ''}`
        : 'The director has not started an event yet.',
      inline: false,
    },
    {
      name: 'Signals',
      value: 'Reads online population, recent kills and raid damage, avoids repeating the last event and checks every event for ready points. Staff can Run Now at any time.',
      inline: false,
    },
    ...(problems.length ? [{ name: 'Setup', value: problems.join('\n').slice(0, 1024), inline: false }] : []),
    { name: `Ready events (${ready.length})`, value: ready.length ? ready.map((entry) => `**${CUSTOM_EVENT_DEFS[entry.type]?.label ?? entry.type}**`).join(' · ') : 'No enabled events are ready.', inline: false },
  ];
  const components = [sectionRow('director')];
  if (admin) {
    components.push(
      row(
        button({
          id: customId('community', 'directortoggle'),
          label: config.enabled ? 'Turn Director Off' : 'Turn Director On',
          emoji: icon('switches'),
          style: config.enabled ? ButtonStyle.Secondary : ButtonStyle.Success,
        }),
        button({ id: customId('community', 'directorsettings'), label: 'Settings', emoji: icon('config') }),
        button({
          id: customId('community', 'directorrun'),
          label: 'Run Now',
          emoji: icon('play'),
          style: ButtonStyle.Primary,
          disabled: !config.enabled || ready.length === 0,
        }),
      ),
    );
  }
  components.push(navRow({ backPanel: 'hub', refreshArgs: ['community', 'director'] }));
  const embed = buildEmbed({
    title: '🎛️ Adaptive Event Director',
    color: config.enabled ? COLORS.success : COLORS.brand,
    description: 'Picks the next ready event automatically from live population, kill activity and recent raids.',
    fields: [...noticeField(params.notice), ...fields],
    footer: 'AstroBot · community director',
  });
  return { embeds: [embed], components };
}

function recapView(ctx) {
  const embed = buildWipeRecapEmbed(ctx.guildId);
  return {
    embeds: [embed],
    components: [sectionRow('recap'), navRow({ backPanel: 'hub', refreshArgs: ['community', 'recap'] })],
  };
}

function heatmapView(ctx, params = {}) {
  const admin = isAdmin(ctx);
  const { png, summary, zones, live, map } = buildHeatmapPng(ctx.guildId);
  const attachment = new AttachmentBuilder(png, { name: 'danger-heatmap.png' });
  const claimed = zones.filter((zone) => zone.owner_team_id);
  const seedText = map.seed ? ` · seed **${map.seed}**` : '';
  const fields = [
    {
      name: 'Map grid',
      value: `**${map.worldSizeLabel}** world size · grid **${map.gridMin}–${map.gridMax}**${seedText} · source: ${map.source}. Terrain is a schematic; coordinates and grid use the real world size.`,
      inline: false,
    },
    { name: 'Window', value: `Last **${summary.days}** day(s) · **${summary.total}** point(s) stored.`, inline: true },
    {
      name: 'PvP overlay',
      value: `🔴 **${live.redCells}** top PvP cell(s) · 🟡 **${live.yellowCells}** active PvP cell(s).`,
      inline: true,
    },
    {
      name: `Clan areas (${claimed.length})`,
      value: claimed.length
        ? claimed.slice(0, 8).map((zone) => `**[${zone.owner_tag ?? 'CLAN'}] ${zone.owner_name ?? 'Clan'}** · ${zone.name} · grid **${gridRef(zone.x, zone.z)}**`).join('\n')
        : 'No clan holds a war zone yet. Capture a zone in the War Map section to show its colour and tag here.',
      inline: false,
    },
    {
      name: 'Hotspots',
      value: summary.hotspots.length
        ? summary.hotspots.slice(0, 5).map((cell) => `Grid **${cell.grid}** — ${cell.count} point(s) (${cell.pvp} PvP · ${cell.npc} NPC · ${cell.event} event)`).join('\n')
        : 'No kills or events stored yet.',
      inline: false,
    },
    {
      name: 'Suggested event point',
      value: summary.suggestion
        ? `Grid **${summary.suggestion.grid}** at (${summary.suggestion.x}, ${summary.suggestion.z}) — ${summary.suggestion.reason}`
        : 'No suggestion yet. Play some kills or run events to build the map.',
      inline: false,
    },
  ];
  const embed = buildEmbed({
    title: '🔥 Danger Heatmap',
    color: COLORS.warning,
    description: 'Rust map grid with red overlay for the highest PvP areas and yellow for lower active PvP. Each claimed clan area has its own colour and clan tag in the centre. Staff can post a live map that updates every 10 seconds.',
    fields: [...noticeField(params.notice), ...fields],
    image: 'attachment://danger-heatmap.png',
    footer: 'AstroBot · community heatmap',
  });
  const components = [sectionRow('heatmap')];
  if (admin) {
    components.push(
      row(
        button({
          id: customId('community', 'postlive', 'heatmap'),
          label: 'Post Live Map',
          emoji: icon('map'),
          style: ButtonStyle.Success,
        }),
      ),
    );
  }
  components.push(navRow({ backPanel: 'hub', refreshArgs: ['community', 'heatmap'] }));
  return {
    embeds: [embed],
    files: [attachment],
    components,
  };
}

/* ── Map Maker ─────────────────────────────────────────────────────── */

function commandBlock(lines) {
  const body = lines.join('\n');
  if (body.length <= 930) return `\`\`\`\n${body}\n\`\`\``;
  const cut = body.slice(0, 930);
  return `\`\`\`\n${cut.slice(0, cut.lastIndexOf('\n'))}\n… full list in ${MAP_BOOT_FILE}\n\`\`\``;
}

function monumentSummaryLines(selectedIds) {
  const chosenSet = new Set(selectedIds);
  return MONUMENT_CATEGORIES.map((category) => {
    const chosen = category.items.filter((item) => chosenSet.has(item.id));
    const text =
      chosen.length === 0
        ? 'none'
        : chosen.length === category.items.length
          ? `all ${chosen.length} selected`
          : chosen.map((item) => item.name).join(', ');
    return `**${category.label}** (${chosen.length}/${category.items.length}): ${text}`;
  }).join('\n');
}

function mapMakerAttachments(view) {
  const png = buildMapMakerPng(view).png;
  return [
    new AttachmentBuilder(png, { name: 'map-maker.png' }),
    new AttachmentBuilder(Buffer.from(buildBootCommandsFile(view, view), 'utf8'), { name: MAP_BOOT_FILE }),
  ];
}

function mapMakerNonStaff(params) {
  const embed = buildEmbed({
    title: '🧱 Map Maker',
    color: COLORS.neutral,
    description: 'Map Maker is a staff tool. Ask a server admin to build or edit the map plan.',
    fields: noticeField(params.notice),
    footer: 'AstroBot · community map maker',
  });
  return {
    embeds: [embed],
    components: [sectionRow('mapmaker'), navRow({ backPanel: 'hub', refreshArgs: ['community', 'mapmaker'] })],
  };
}

function mapMakerIntro(params) {
  const embed = buildEmbed({
    title: '🧱 Map Maker',
    color: COLORS.brand,
    description:
      'Describe your map in a few words. AstroBot writes Rust Console world-generation boot commands, saves the seed, world size and grid, and draws an approximate preview. Choose a preset below or press **Build Map**.',
    fields: [
      ...noticeField(params.notice),
      {
        name: '⚠️ Warning: test first',
        value: 'Rust world-generation commands can break a map. Test on a test server first. If you use a live server, make a full backup before you restart.',
        inline: false,
      },
      {
        name: 'How it works',
        value: 'Name biomes (snowy, desert, green, tundra), terrain (flat, hilly, mountains), rivers, lakes, roads, island size and coast (rocky or flooded). Pick the monuments you want too. Then paste the commands in G-Portal or Nitrado at wipe time.',
        inline: false,
      },
      {
        name: 'Good to know',
        value: 'World size and seed are map settings in G-Portal or Nitrado, not boot commands. Monuments raise the spawn chance but are not guaranteed. The preview is approximate; the real map comes from Rust generation.',
        inline: false,
      },
      {
        name: 'G-Portal 4.5k seed presets',
        value: MAP_SEED_PRESETS.join(' · '),
        inline: false,
      },
    ],
    footer: 'AstroBot · community map maker',
  });
  return {
    embeds: [embed],
    components: [
      sectionRow('mapmaker'),
      row(
        stringSelect({
          id: customId('community', 'mappreset'),
          placeholder: 'Start from a description preset',
          options: MAP_DESCRIPTION_PRESETS.map((preset) => ({
            label: preset.label,
            value: preset.id,
            description: preset.description,
          })),
        }),
      ),
      row(
        button({
          id: customId('community', 'mapbuild', 'new'),
          label: 'Build Map',
          emoji: icon('templates'),
          style: ButtonStyle.Primary,
        }),
      ),
      navRow({ backPanel: 'hub', refreshArgs: ['community', 'mapmaker'] }),
    ],
  };
}

function mapMakerMonumentsView(selected, params) {
  const view = buildMapPlanView(selected);
  const category = getMonumentCategory(params.cat) ?? MONUMENT_CATEGORIES[0];
  const chosenAll = new Set(view.monuments);
  const chosenHere = category.items.filter((item) => chosenAll.has(item.id));
  const counts = MONUMENT_CATEGORIES.map((entry) => {
    const count = entry.items.filter((item) => chosenAll.has(item.id)).length;
    return `**${entry.label}**: ${count}/${entry.items.length}`;
  }).join(' · ');
  const embed = buildEmbed({
    title: '🧱 Map Maker · Monuments',
    color: COLORS.brand,
    description: 'Choose monuments for the plan. Rust Console picks monument positions from the seed. This list goes in your host map settings and the command file.',
    fields: [
      ...noticeField(params.notice),
      { name: 'Selected by category', value: `${counts}\nTotal **${view.monuments.length}/${ALL_MONUMENTS.length}** selected.`, inline: false },
      {
        name: `${category.label} (${chosenHere.length}/${category.items.length})`,
        value: chosenHere.length ? truncate(chosenHere.map((item) => item.name).join(', '), 1024) : 'None selected in this category.',
        inline: false,
      },
      {
        name: 'How monuments work',
        value: 'Keep only your selected monuments in G-Portal or Nitrado under Map Settings > Land Monuments / Offshore Monuments. Higher chance, not guaranteed. Fewer selections improve the chance of the ones you want. Junkyard will not spawn even if selected.',
        inline: false,
      },
    ],
    image: 'attachment://map-maker.png',
    footer: 'AstroBot · community map maker',
  });
  // Keep the selected options default in the multi-select.
  const selectedValues = new Set(chosenHere.map((item) => item.id));
  const components = [
    sectionRow('mapmaker'),
    row(
      stringSelect({
        id: customId('community', 'mapmoncat', view.id),
        placeholder: 'Choose a monument category',
        options: MONUMENT_CATEGORIES.map((entry) => ({
          label: entry.label,
          value: entry.id,
          description: `${entry.items.length} monuments`,
          default: entry.id === category.id,
        })),
      }),
    ),
    row(
      stringSelect({
        id: customId('community', 'mapmonsave', view.id, category.id),
        placeholder: `Choose ${category.label} monuments`,
        options: category.items.map((item) => ({
          label: item.name,
          value: item.id,
          description: selectedValues.has(item.id) ? 'Selected' : category.label,
          default: selectedValues.has(item.id),
        })),
        min: 1,
        max: category.items.length,
      }),
    ),
    row(
      button({
        id: customId('community', 'mapmonall', view.id, category.id),
        label: 'Select All in Category',
        emoji: icon('check'),
      }),
      button({
        id: customId('community', 'mapmonclear', view.id, category.id),
        label: 'Clear Category',
        emoji: icon('close'),
      }),
      button({
        id: customId('community', 'mapmonallall', view.id),
        label: 'Select All Monuments',
        emoji: icon('check'),
      }),
      button({
        id: customId('community', 'mapmonback', view.id),
        label: 'Back to Plan',
        emoji: icon('back'),
      }),
    ),
    navRow({ backPanel: 'hub', refreshArgs: ['community', 'mapmaker'] }),
  ];
  return { embeds: [embed], files: mapMakerAttachments(view), components };
}

function mapMakerView(ctx, params = {}) {
  const admin = isAdmin(ctx);
  if (!admin) return mapMakerNonStaff(params);
  const plans = listMapPlans(ctx.guildId);
  const selected =
    (params.plan ? getMapPlan(ctx.guildId, params.plan) : null) ??
    plans[0] ??
    null;
  if (!selected) return mapMakerIntro(params);
  if (params.cat) return mapMakerMonumentsView(selected, params);

  const confirmingDelete = Boolean(params.confirmDelete && String(params.confirmDelete) === String(selected.id));
  const view = buildMapPlanView(selected);
  const settings = view.settings;
  const onOff = (value) => (value ? 'on' : 'off');
  const pct = (value) => `${Math.round(Number(value) * 100)}%`;
  const fields = [
    {
      name: '⚠️ Warning: test first',
      value: 'Rust world-generation commands can break a map if a value is wrong or an old command stays in place. Test on a test server first. If you use a live server, make a full backup before you restart.',
      inline: false,
    },
    ...(confirmingDelete
      ? [{
          name: 'Confirm delete',
          value: `Delete map plan **${view.name}**? This cannot be undone.`,
          inline: false,
        }]
      : []),
    {
      name: 'Map plan',
      value: `**${view.name}** · ${view.hostLabel}\n${view.description}\nWorld size **${view.worldSizeLabel}** (${view.worldSize} m) · grid **${view.gridMin}–${view.gridMax}** · seed **${view.seed}**`,
      inline: false,
    },
    {
      name: 'Terrain plan',
      value: `Biomes: arid **${pct(settings.biomes.arid)}** · temperate **${pct(settings.biomes.temperate)}** · tundra **${pct(settings.biomes.tundra)}** · arctic **${pct(settings.biomes.arctic)}**\nTerrain **${settings.terrain}** · rivers **${onOff(settings.rivers)}** · roads **${onOff(settings.roads)}** · lakes **${onOff(settings.lakes)}**\nIsland **${settings.island}** · coast **${settings.coast}**`,
      inline: false,
    },
    { name: `Boot commands (${view.commands.length})`, value: commandBlock(view.commands), inline: false },
    {
      name: `Monuments (${view.monuments.length}/${ALL_MONUMENTS.length} selected)`,
      value: truncate(
        `${monumentSummaryLines(view.monuments)}\nSet these in ${view.hostLabel} under Land Monuments / Offshore Monuments. Higher chance, not guaranteed. Junkyard will not spawn even if selected.`,
        1024,
      ),
      inline: false,
    },
    {
      name: 'How to apply',
      value: `1. Set seed **${view.seed}** and world size **${view.worldSize}** in ${view.hostLabel} map settings.\n2. Tick your monuments under Land Monuments / Offshore Monuments.\n3. Open Boot Commands (G-Portal) or startup commands (Nitrado). Remove old generation commands first; G-Portal remembers old values. Paste the **${view.commands.length}** commands from the code block or **${MAP_BOOT_FILE}**.\n4. Test on a test server first, or make a full backup. Then do a full restart to generate the map at wipe time. This changes the map.\nG-Portal 4.5k seed presets: ${MAP_SEED_PRESETS.join(', ')}.`,
      inline: false,
    },
  ];
  const embed = buildEmbed({
    title: '🧱 Map Maker',
    color: COLORS.brand,
    description:
      'Describe your map in a few words. AstroBot writes Rust Console world-generation commands and draws an approximate preview. The preview shows your biomes, coast, rivers, roads and grid, not the exact seed layout.',
    fields: [...noticeField(params.notice), ...fields],
    image: 'attachment://map-maker.png',
    footer: 'AstroBot · community map maker',
  });
  const components = [
    sectionRow('mapmaker'),
    row(
      stringSelect({
        id: customId('community', 'mapplan'),
        placeholder: 'Choose a saved map plan',
        options: plans.slice(0, 25).map((plan) => ({
          label: `${plan.name}: ${plan.description}`,
          value: plan.id,
          description: `${formatWorldSize(plan.worldSize)} · seed ${plan.seed} · ${plan.monuments.length} monuments`,
          default: plan.id === selected.id,
        })),
      }),
    ),
    row(
      stringSelect({
        id: customId('community', 'mappreset'),
        placeholder: 'Start from a description preset',
        options: MAP_DESCRIPTION_PRESETS.map((preset) => ({
          label: preset.label,
          value: preset.id,
          description: preset.description,
        })),
      }),
    ),
    row(
      button({
        id: customId('community', 'mapbuild', selected.id),
        label: 'Build Map',
        emoji: icon('templates'),
        style: ButtonStyle.Primary,
      }),
      button({
        id: customId('community', 'mapmon', selected.id),
        label: 'Monuments',
        emoji: icon('check'),
      }),
      button({
        id: customId('community', 'mapsize', selected.id),
        label: 'Seed & Size',
        emoji: icon('config'),
      }),
      button({
        id: customId('community', 'mapuse', selected.id),
        label: 'Use Server Map',
        emoji: icon('refresh'),
      }),
      confirmingDelete
        ? button({
            id: customId('community', 'mapdeleteconfirm', selected.id),
            label: 'Confirm Delete',
            emoji: icon('trash'),
            style: ButtonStyle.Danger,
          })
        : button({
            id: customId('community', 'mapdelete', selected.id),
            label: 'Delete Plan',
            emoji: icon('close'),
            style: ButtonStyle.Danger,
          }),
    ),
    navRow({
      backPanel: 'hub',
      refreshArgs: ['community', 'mapmaker'],
      extra: confirmingDelete
        ? [button({ id: customId('community', 'mapdeletecancel', selected.id), label: 'Cancel', emoji: icon('back') })]
        : [],
    }),
  ];
  return { embeds: [embed], files: mapMakerAttachments(view), components };
}

/** /community: one panel for the eight community features. */
export default {
  id: 'community',
  ephemeral: true,
  async render({ ctx, params = {} }) {
    const section = SECTIONS.some((entry) => entry.id === params.section) ? params.section : 'contracts';
    if (section === 'warmap') return warMapView(ctx, params);
    if (section === 'passport') return passportView(ctx, params);
    if (section === 'queue') return queueView(ctx, params);
    if (section === 'director') return directorView(ctx, params);
    if (section === 'recap') return recapView(ctx, params);
    if (section === 'heatmap') return heatmapView(ctx, params);
    if (section === 'mapmaker') return mapMakerView(ctx, params);
    return contractsView(ctx, params);
  },
};
