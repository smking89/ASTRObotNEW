import { env } from './env.js';
import { DIAL_A_RIDE_VEHICLES } from './dial-a-ride.js';

/**
 * Default guild settings. Every configurable panel edits a path inside this
 * object; stored values are deep-merged over these defaults, so adding a new
 * setting never breaks an existing guild.
 */
export const DEFAULT_GUILD_SETTINGS = Object.freeze({
  // Owner-set display name for this server. Used on the welcome card and in
  // developer commands, so an owner with several servers can tell them apart.
  serverName: '',

  access: {
    staffRoleIds: [],
    adminRoleIds: [],
    // The staff ladder from the setup wizard: co-owner, head admin, admin,
    // mod, support. Every list except co-owner also needs a Discord role.
    headAdminRoleIds: [],
    modRoleIds: [],
    supportRoleIds: [],
    // The member who added the bot, found in the audit log. The wizard shows
    // the name for the record; the guild owner is the one with owner access.
    inviterId: null,
    restrictedRoleIds: [],
    // When true, Administrator alone no longer satisfies the restricted tier.
    strictRestricted: false,
    teamRoleIds: [],
    // Optional per-feature role gates. Empty list = everyone. A member needs
    // at least one listed role to use that feature's commands and panels.
    // Staff and admins always pass so they can configure and test features.
    featureRoles: {
      shop: [],
      market: [],
      play: [],
      lfg: [],
      claim: [],
      battlePass: [],
      team: [],
      bounty: [],
      challenges: [],
      referrals: [],
      leaderboards: [],
      events: [],
      support: [],
      moderation: [],
      freeroles: [],
      dialARide: [],
    },
  },

  channels: {
    killfeed: null,
    pveFeed: null,
    globalKillfeed: null,
    telemetry: null,
    joins: null,
    raids: null,
    modLog: null,
    // Admin and moderator spawns and console actions. Empty means a channel
    // named admin-feed.
    adminFeed: null,
    // Player notes written in game. Empty means a channel named note-feed.
    noteFeed: null,
    // Restart, shutdown and deploy notes. Empty means a channel whose name
    // matches bot-logs or dev-logs.
    botLogs: null,
    staffApps: null,
    broadcasts: null,
    tickets: null,
    lfg: null,
    welcome: null,
  },

  economy: {
    currency: 'coins',
    // local = this guild only, global = every guild using the bot, partner =
    // only guilds linked through an accepted partnership.
    scope: 'local',
    partnerNetworkId: null,
    // Minted currency cannot be handed out manually. Only the sources below may
    // create it; owners configure which events and games are allowed to mint.
    minted: false,
    mintSources: {
      games: true,
      events: true,
      daily: true,
      kills: true,
      playtime: true,
      shop: true,
      other: false,
    },
    walletCap: 1_000_000,
    bankCap: 5_000_000,
    transferFeePercent: 0,
    deathPenaltyPercent: env.economy.deathPenaltyPercent,
    killRewardPlayer: 50,
    killRewardScientist: 15,
    playtimeReward: env.economy.playtimeReward,
    boosterMultiplier: env.economy.nitroBoosterMultiplier,
    dailyStreakBase: 100,
    referralBonus: 250,
    bountyMinimum: 100,
    // Global wallet + bank volume that flags the circulation matrix crimson.
    circulationAlert: 5_000_000,
    // Staff channel that receives a one-shot alert when the threshold is crossed.
    circulationAlertChannelId: null,
  },

  // Daily login streak, fully owned by the server. Each day can pay coins, a
  // kit, a role, or any mix; the badge is awarded when a player finishes day 7.
  streak: {
    enabled: true,
    requiredRoleId: null,
    minLevel: 0,
    graceHours: 48,
    badgeId: null,
    // Login streak from real time on the server. A day counts when the player
    // spends this many minutes on a connected server. Each milestone pays a
    // currency amount, a kit, a role and a badge, as the owner sets them.
    login: {
      enabled: false,
      minutesPerDay: 30,
      // UTC hour when a new streak day starts. 0 is midnight UTC.
      resetHour: 0,
      // Server time offset from UTC, in minutes. +05:30 is 330.
      utcOffsetMinutes: 0,
      // How many times a failed grant is retried, and how long to wait.
      retryAttempts: 5,
      retryEveryMinutes: 5,
      // Send a direct message one day before a milestone.
      remindersEnabled: true,
      milestones: [
        { days: 7, currency: null, amount: 500, kit: null, roleId: null, badgeId: null },
        { days: 14, currency: null, amount: 1_000, kit: null, roleId: null, badgeId: null },
        { days: 30, currency: null, amount: 2_500, kit: null, roleId: null, badgeId: null },
      ],
    },
    rewards: [
      { day: 1, coins: 100, kit: null, roleId: null, label: 'Coins drop' },
      { day: 2, coins: 125, kit: null, roleId: null, label: 'Bonus coins' },
      { day: 3, coins: 150, kit: null, roleId: null, label: 'Arcade pass' },
      { day: 4, coins: 175, kit: null, roleId: null, label: 'Playtime boost' },
      { day: 5, coins: 200, kit: null, roleId: null, label: 'Bounty shield' },
      { day: 6, coins: 225, kit: null, roleId: null, label: 'Lucky key' },
      { day: 7, coins: 300, kit: null, roleId: null, label: 'Weekly jackpot' },
    ],
  },

  games: {
    enabled: true,
    minWager: 1,
    maxWager: 100_000,
    soloEnabled: true,
    multiplayerEnabled: true,
    jackpot: {
      seed: 2_500,
      min: 2_500,
      rakePercent: 2,
      // Announce once whenever the pool crosses this balance. 0 disables alerts.
      milestoneThreshold: 10_000,
      milestoneChannelId: null,
      odds: { slots: 4_000, wheel: 3_000, crash: 2_500 },
      // Three-place ticket raffle. Ticket purchases fund the raffle pool.
      raffle: {
        enabled: true,
        prizeMode: 'pool',
        prizes: { first: 5_000, second: 2_500, third: 1_000 },
        poolShares: { first: 50, second: 30, third: 20 },
        tiers: [
          { id: 'bronze', label: 'Bronze', cost: 100, entries: 1 },
          { id: 'silver', label: 'Silver', cost: 250, entries: 3 },
          { id: 'gold', label: 'Gold', cost: 500, entries: 7 },
        ],
      },
    },
    // Optional random bonus pools. Disabled by default; when enabled, a win in
    // that game credits one randomly selected amount from its configured list.
    prizePools: {
      blackjack: { enabled: false, prizes: [] },
      colorclash: { enabled: false, prizes: [] },
      dice: { enabled: false, prizes: [] },
      slots: { enabled: false, prizes: [] },
      wheel: { enabled: false, prizes: [] },
      tower: { enabled: false, prizes: [] },
      mines: { enabled: false, prizes: [] },
      crash: { enabled: false, prizes: [] },
      plinko: { enabled: false, prizes: [] },
      roulette: { enabled: false, prizes: [] },
      lootbox: { enabled: false, prizes: [] },
      defuse: { enabled: false, prizes: [] },
      minefield: { enabled: false, prizes: [] },
      ticket: { enabled: false, prizes: [] },
      recycler: { enabled: false, prizes: [] },
      range: { enabled: false, prizes: [] },
      'scratch-radiation': { enabled: false, prizes: [] },
      'scratch-voltage': { enabled: false, prizes: [] },
      'scratch-royal': { enabled: false, prizes: [] },
      'scratch-scrap': { enabled: false, prizes: [] },
      coinflip: { enabled: false, prizes: [] },
    },
    solo: {
      blackjack: true,
    colorclash: true,
      dice: true,
      slots: true,
      wheel: true,
      tower: true,
      mines: true,
      crash: true,
      plinko: true,
      roulette: true,
      lootbox: true,
      defuse: true,
      minefield: true,
      ticket: true,
      recycler: true,
      range: true,
      'scratch-radiation': true,
      'scratch-voltage': true,
      'scratch-royal': true,
      'scratch-scrap': true,
    },
    multiplayer: {
      dice: true,
      coinflip: true,
    },
  },

  shop: {
    enabled: true,
    sales: [],
    products: [],
    // Staff channel warned when a limited product sells out or runs low.
    stockAlertChannelId: null,
    lowStockThreshold: 3,
    // Stock new products start with: null = unlimited, a number = that many.
    defaultStock: null,
    // Days of stock history kept before the maintenance sweep prunes it.
    stockHistoryDays: 30,
    // Warn when a timer-bound product has not moved stock in this many hours.
    stallAlertHours: 72,
    // Extra currency names offered by the quick setup builder.
    currencies: [],
    // Multipliers applied to catalog-derived base prices by the quick setup.
    priceTiers: { cheap: 0.6, mid: 1, expensive: 2 },
    // Delivers catalog items to the buyer's linked gamertag through RCON.
    itemCommand: 'inventory.giveto "{user}" "{shortname}" {quantity}',
    // Auction-style shop: quick setup builds bids instead of buy-now prices.
    auctionMode: false,
    auctionHours: 24,
    // Minimum bid as a percentage of the item price.
    minBidPercent: 50,
  },

  marketplace: {
    enabled: false,
    // Blank uses economy.currency. The marketplace shares the economy wallet;
    // this label names the currency shown on listings and receipts.
    currency: '',
    feePercent: 5,
    // Delivery lock for kits and roles. 0 disables the lock.
    lockMinutes: 1,
    listingHours: 48,
    minBidIncrement: 10,
    modes: { buyNow: true, bid: true, sale: true },
    allowItems: true,
    allowKits: true,
    allowRoles: true,
    vip: {
      enabled: false,
      roleId: null,
      currency: '',
      feePercent: 2,
      discountPercent: 15,
    },
    announcementChannelId: null,
  },

  // Entity signs. A game-server start clears spawned entities, so the bot puts
  // saved signs back up unless staff turn that off.
  entitySigns: {
    autoRebuild: true,
    // Players may build their own signs only when staff turn this on.
    allowPlayers: false,
  },

  // Timed in-game ad through `say`. The owner picks the text and the minutes.
  gameBroadcast: {
    enabled: false,
    minutes: 30,
    message: 'Powered by AstroBot',
    includePlan: false,
  },

  onboarding: {
    enabled: true,
    welcome: {
      enabled: true,
      channelId: null,
      title: 'Welcome to {server}!',
      message: 'Welcome {user} — you are member #{memberCount}. Read the rules and say hello!',
      dm: false,
      dmMessage: 'Welcome to {server}, {user}! Read the rules in the server to get started.',
      imageUrl: '',
      color: '#8b5cf6',
      // A drawn 1100×500 card with the avatar, name, member number, inviter,
      // the owner's logo and the AstroBot brand bar.
      card: {
        enabled: false,
        preset: 'ember',
        greeting: 'Welcome to {server}',
        showInviter: true,
      },
    },
    autoroles: {
      enabled: false,
      roleIds: [],
      delaySeconds: 0,
    },
    platforms: {
      enabled: false,
      required: false,
      channelId: null,
      message: 'Which platform do you play Rust on?',
    },
    borderwall: {
      enabled: false,
      channelId: null,
      verifiedRoleId: null,
      timeoutMinutes: 10,
      kick: false,
      message: 'Press the button below to verify you are human and unlock the server.',
    },
    leaver: {
      enabled: false,
      channelId: null,
      message: '**{user}** left the server. We will keep the lights on.',
    },
    rulesOnJoin: { enabled: false, dm: false },
    analytics: { enabled: true },
    tempChannels: {
      enabled: false,
      hubChannelId: null,
      categoryId: null,
      name: "{username}'s channel",
      userLimit: 0,
    },
    freeroles: { enabled: false, channelId: null, roleIds: [], maxRoles: 1 },
    polls: { enabled: true, channelId: null, defaultHours: 24 },
    reactionRoles: { enabled: false, channelId: null, entries: [] },
    timeRoles: { enabled: false, entries: [] },
  },

  // Shared KOBA Game Intelligence settings. The existing killfeed channels and
  // showNpc switch keep working; these settings only add independent filters,
  // optional channels and colors plus the Quick Chat reward engine.
  intelligence: {
    enabled: true,
    pvp: {
      enabled: true,
      channelId: null,
      color: '#f80801',
      showKiller: true,
      showVictim: true,
      showWeapon: true,
      showDistance: true,
      teamKills: 'show',
      suicides: true,
    },
    pve: {
      enabled: true,
      channelId: null,
      color: '#5865f2',
      showNpc: true,
      showCategory: true,
      showKiller: true,
      showWeapon: true,
      // Empty list means every identified category is allowed.
      categories: [],
      environmental: true,
      environmentalChannelId: null,
    },
    quickChat: {
      enabled: true,
      waterDirectKit: 'FREEKIT2',
      comboTimeoutSeconds: 15,
      duplicateWindowSeconds: 5,
    },
  },

  killfeed: {
    enabled: true,
    globalEnabled: true,
    // Embeds can attach the killer's real rank badge icon.
    embed: true,
    showNpc: false,
    // Poll playerlist for live coordinates, used for distance and grid.
    playerTracking: true,
    // Post each kill to game chat with the server's `say` command.
    gameChat: false,
    gameChatLayout: '<#FF5555>{KillerPlayerName}<#> {verb} <#FFD166>{VictimPlayerName}<#> using <#7CE38B>{weapon}<#> · <#7CE38B>{Distance}<#> · K/D <#7CE38B>{KillerKD}<#>',
    gameChatPveLayout: '<#60A5FA>{KillerPlayerName}<#> {verb} <#FFD166>{npcName}<#>',
    rewardCoins: 5,
    showBounties: true,
    shutdownMinStreak: 3,
    streakMilestones: [3, 5, 10, 15, 20],
    verbs: ['eliminated', 'beamed', 'folded', 'sent back to the beach', 'clapped', 'smoked', 'wiped out', 'outplayed'],
    longRangeVerbs: ['sniped', 'cross-mapped', 'long-range beamed', 'picked off'],
    closeRangeVerbs: ['barrel-stuffed', 'point-blanked', 'ambushed', 'jumped'],
    layout:
      '💀 **{killer}** [{killer_clan}] {verb} **{victim}** [{victim_clan}] using {weapon} · {distance}m · Grid {grid}',
    globalLayout:
      '🌐 **{server}** · **{killer}** [{killer_clan}] {verb} **{victim}** [{victim_clan}] using {weapon} · {distance}m · Grid {grid}',
  },

  // Offline raid protection domes. A player makes one dome at their base; the
  // bot follows each tracked member's online state and moves the dome on.
  orpZone: {
    enabled: false,
    radius: 30,
    minDistance: 10,
    activationMinutes: 15,
    expiresHours: 24,
    npcDamage: false,
    buildingDamage: false,
    radiation: 0,
  },

  orp: {
    zorpEnabled: true,
    zorpDamageReduction: 75,
    zorpGraceMinutes: 10,
    srpEnabled: false,
    // Windows: [{ days: [0..6], startHour: 18, endHour: 23, timezone: 'UTC' }]
    srpWindows: [],
    raidLinkEnabled: true,
    raidLinkMinDamage: 50,
  },

  telemetry: {
    joins: true,
    leaves: true,
    browserStatus: true,
    pveEvents: true,
    adminOverrides: true,
    deaths: false,
  },

  // Player notes: the Discord note feed always posts what players write.
  // Global chat is optional and off by default. When on, the note goes to
  // the server HUD with `global.say`, with a same-player cooldown and a
  // profanity filter for moderation.
  noteChat: {
    globalChat: false,
    cooldownSeconds: 15,
    profanityFilter: true,
    blockedWords: [
      'fuck',
      'shit',
      'bitch',
      'cunt',
      'asshole',
      'bastard',
      'dick',
      'pussy',
      'whore',
      'slut',
      'fag',
      'faggot',
      'nigger',
      'nigga',
      'retard',
      'rape',
      'kys',
    ],
    maxLength: 180,
    layout: '<#FFD700>[CHAT] {player}:<#FFFFFF> {message}',
  },

  battlePass: {
    enabled: true,
    tiers: 100,
    xpPerTier: 1000,
    // Premium is sold for real money through the owner's store page.
    // Coins cannot buy premium unless explicitly enabled.
    premium: {
      priceLabel: '$4.99',
      // Checkout page on the server owner's website.
      checkoutUrl: '',
      enableCoinPurchase: false,
      coinPrice: 0,
    },
    rewards: [],
  },

  lfg: {
    enabled: true,
    channelId: null,
    maxActivePerUser: 3,
    defaultPlayers: 4,
    // local keeps listings inside this guild; global publishes them to every
    // guild that has LFG enabled and has opted into the global scope.
    scope: 'local',
    staleHours: 24,
  },

  notifications: {
    // One staff message when the bot starts. Servers that want quiet can turn it off.
    restartNotice: true,
  },

  staff: {
    applicationsOpen: false,
    panelChannelId: null,
    recruiterRoleIds: [],
    coOwnerRoleIds: [],
    reviewChannelId: null,
    questions: [
      'How old are you?',
      'What timezone are you in?',
      'How many hours per week can you contribute?',
      'What experience do you have moderating a Rust server?',
    ],
  },

  tickets: {
    enabled: true,
    categoryId: null,
    // Every ticket lives in this category, open and closed.
    supportCategoryId: null,
    playerChannelId: null,
    botOwnerChannelId: null,
    staffRoleId: null,
    botOwnerRoleId: null,
    supportRoleIds: [],
    transcriptChannelId: null,
    maxOpenPerUser: 1,
  },

  moderation: {
    enabled: true,
  },

  // Phase 8 automations. Each rule is opt-in except raid alerts, which use the
  // existing raid channel until the owner picks another one. A missing
  // channelId falls back to the guild channel for that kind of alert.
  ucord: {
    automations: {
      // The streak scope: this wipe by default, or the all-time count.
      // Milestones are the kill counts that post, in order.
      killstreak: { enabled: false, channelId: null, layer: 'wipe', milestones: [5, 10, 15] },
      raidDamage: { enabled: true, channelId: null },
      worldEvent: { enabled: false, channelId: null },
      serverDisconnect: { enabled: false, channelId: null },
      serverReconnect: { enabled: false, channelId: null },
    },
  },

  bounties: {
    enabled: true,
  },

  leaderboards: {
    enabled: true,
  },

  challenges: {
    enabled: true,
  },

  referrals: {
    enabled: true,
  },

  frank: {
    enabled: false,
    channelIds: [],
    answers: [
      // { keywords: ['wipe', 'wiped'], response: 'Wipes happen every Thursday at 19:00 UTC.' }
    ],
  },

  clan: {
    enabled: true,
    maxMembers: 12,
    tagMaxLength: 5,
    createCost: 5000,
    colorsEnabled: true,
    warsEnabled: true,
    // Where war declarations and ends are posted. Null uses #wars.
    warChannelId: null,
    // Where the daily competition leaders card is posted. Null uses #competitions.
    competitionChannelId: null,
    friendlyFireProtection: true,
  },

  announcements: {
    // Default Discord destination for scheduled announcements. Each announcement
    // can override it from the panel.
    channelId: null,
    // Wall clock used when an announcement says "20:30". Each announcement can
    // carry its own zone; this is the guild-wide default.
    timezone: 'UTC',
  },

  messages: {
    intervalSeconds: 600,
    rotating: {
      general: ['Welcome to the server!'],
      tips: ['Use /support to open a ticket.'],
    },
    // /rules posts this as an embed with the brand timestamp and footer icon.
    rules: {
      title: 'Rules',
      text: '**Be respectful.** No harassment, hate speech, or spam. **Staff decisions are final** — open a ticket in {support} if you want to appeal one.',
      footer: `© ${new Date().getFullYear()} KOBA GAMES All rights reserved.`,
      channelId: null,
      // Mentioned by {support}. Separate from channels.tickets, which is the
      // parent category used when a ticket channel is created.
      supportChannelId: null,
    },
  },

  events: {
    enabled: true,
    // The coin gift drop is opt-in: it pays real currency on a timer.
    giftEnabled: false,
    giftIntervalMinutes: 60,
    giftAmount: 100,
    giftChannelId: null,
    // Skip night by Quick Chat vote. Off until a server owner turns it on.
    nightSkipEnabled: false,
    nightSkipVotes: 3,
    nightSkipPercent: 60,
    nightSkipHour: 9,
    // Events that only touch coins and announcements. Off by default.
    eventChannelId: null,
    killstreakEnabled: false,
    killstreakRewards: '3:250,5:500,10:1500',
    autoBountyEnabled: false,
    autoBountyAmount: 500,
    autoBountyIntervalMinutes: 120,
    lastAutoBountyAt: 0,
    // Weekly automatic kill race. The channel is the join card and results.
    autoEnabled: false,
    autoChannelId: null,
    // 0 is Sunday. 5 is Friday. Hours are UTC.
    autoWeekday: 5,
    autoHourUtc: 20,
    autoMinutes: 60,
    autoPrize: 1000,
    lastAutoEventAt: 0,
  },

  // Floating neon signs and portal domes. Active signs and their expiry live
  // in data/signs.json; these settings control who may create them.
  signs: {
    enabled: true,
    allowPlayerSigns: false,
    requiredRoleId: null,
    cooldownSeconds: 3600,
    maxSignsPerPlayer: 1,
    maxCharacters: 10,
    playerSignDurationSeconds: 86400,
    adminSignsExpire: false,
    notifyChannelId: null,
  },

  // Unified Combat Lock shared by kits, teleports and Dial-A-Ride.
  combat: {
    enabled: true,
    durationSeconds: 45,
    triggerPvpDamage: true,
    triggerPvpKill: true,
    raidBlock: false,
    blockTeleports: true,
    blockDialARide: true,
    blockKits: true,
  },

  // Raid alerts: RF broadcaster, base radar, Panic Button and raid kit rules.
  raidAlerts: {
    rfCooldownMinutes: 10,
    radarCooldownMinutes: 10,
    panicCooldownMinutes: 5,
    kitCooldownMinutes: 30,
    lingerRadiusM: 40,
    lingerChecks: 3,
    rfPollSeconds: 30,
    positionPollSeconds: 45,
  },

  // TP Home, team teleport and team summon.
  teleports: {
    tpHome: 'on',
    teamTp: 'on',
    teamSummon: 'on',
    vipRoleId: null,
    tpHomeRoleIds: [],
    teamTpRoleIds: [],
    teamSummonRoleIds: [],
    warmupSeconds: 3,
    cooldownSeconds: 60,
    teamCooldownSeconds: 60,
    summonPromptSeconds: 60,
    maxHomeSlots: 1,
    homeSlotsByRole: [],
  },

  // Dial-A-Ride vehicle spawns from Quick Chat and Discord.
  dialARide: {
    enabled: true,
    quickChatTrigger: "Let's go!",
    sessionSeconds: 15,
    cooldownSeconds: 120,
    fuelAmount: 100,
    spawnDistance: 4,
    ridersList: [],
    pilotsList: [],
    driversList: [],
    vehicles: DIAL_A_RIDE_VEHICLES,
  },

  misc: {
    autoKitsEnabled: true,
    playtimeCoinsEnabled: true,
    // Kits registered from /kit-panel: [{ name, price, rconCommand, roleId }]
    kits: [],
    orpAppearance: {
      shieldColor: '#14b8a6',
      showOnMap: true,
    },
    leaderboardRefreshSeconds: 300,
  },

  // Per-board, per-period payouts shown on the picture leaderboards. Values are
  // [1st, 2nd, 3rd] coin amounts; empty means the board advertises no prize.
  leaderboardPrizes: {
    enabled: true,
    displayPeriod: 'weekly',
    periods: {
      daily: {},
      weekly: {},
      monthly: {},
      yearly: {},
    },
  },

  // Bot-owner VIP store. One card per kit in the vip-store channel: image,
  // price, contents and the role the buyer gets. Money moves on Cash App, so
  // staff hand out the role after they see the receipt.
  vipStore: {
    enabled: true,
    channelId: null,
    // The owner sets this in /vip-store. No env value is needed.
    cashAppTag: '',
    // Hide a sold-out kit card instead of showing it with no buy buttons.
    hideSoldOut: false,
    note: '',
    items: [],
  },

  // Account link roles. /link-roles creates the four roles and saves their ids
  // here; the link and unlink flows then add or remove them.
  links: {
    linkedRoleId: null,
    unlinkedRoleId: null,
    xboxRoleId: null,
    playstationRoleId: null,
    steamRoleId: null,
  },

  checkout: {
    // Paid plans. The usual flow is manual: the buyer pays the owner on Cash
    // App, then staff give the plan role and a licence key by hand.
    cashAppTag: '',
    paymentNote: '',
    enabled: true,
    proUrl: '',
    serverProUrl: '',
    portalUrl: '',
    supportUrl: '',
    priceLabel: '',
    note: 'Basic is free forever. Pro adds 3 Rust servers, the full game suite and 90-day analytics. Max adds 5 Discord servers, 10 Rust servers, network telemetry and 365-day analytics. Extra Discord servers are $6/month or $60/year. Manage seats with /plan. Support is the same on every plan.',
    proMonthlyUrl: '',
    proYearlyUrl: '',
    maxMonthlyUrl: '',
    maxYearlyUrl: '',
    // One extra Discord server, sold as the same add-on on Pro and Max.
    seatMonthlyUrl: '',
    seatYearlyUrl: '',
    membershipDays: 30,
  },

  backup: {
    autoBackupHours: 24,
    lastBackupAt: null,
    lastBackupBy: null,
  },

  settlement: {
    walletTaxPercent: 0,
    wipeSeason: 1,
  },
});

/** Read-only view of the keys a panel may edit. */
export const SETTINGS_ROOT_KEYS = Object.freeze(Object.keys(DEFAULT_GUILD_SETTINGS));
