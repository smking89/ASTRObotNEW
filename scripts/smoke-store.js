import { Collection } from 'discord.js';
import { ensureGuild, getGuildSettings, patchGuildSetting } from '../src/db/repositories/guilds.js';
import { buildEmbed } from '../src/ui/embeds.js';
import { ValidationError } from '../src/core/errors.js';

/**
 * The long VIP store smoke block: prices, cards, tickets, gifts, refunds,
 * coupons, restocks, welcome cards, invites and link-role logos.
 */
export async function runStoreSmoke({ ok, GUILD, ALICE, BOB, CAROL, DAVE, ROLE }) {
  // --- VIP store: prices, free kits, stock, purchases and logos ----------
  const storeService = await import('../src/services/vip-store-service.js');
  const purchaseRepo = await import('../src/db/repositories/vip-purchases.js');
  const platformRoles = await import('../src/services/platform-role-service.js');

  const previousStoreItems = getGuildSettings(GUILD).vipStore.items;
  const previousLinkRoles = getGuildSettings(GUILD).links;
  const freeItem = { id: 'free-kit', name: 'Free kit', price: 0, stock: 1, roleDays: 0, roleId: ROLE };
  const paidItem = {
    id: 'paid-kit',
    name: 'Paid kit',
    price: 40,
    discountPercent: 25,
    stock: 2,
    roleDays: 30,
    bundleItems: ['A', 'B'],
    roleId: ROLE,
  };
  patchGuildSetting(GUILD, 'vipStore.items', [freeItem, paidItem]);
  ok('VIP discount price', storeService.vipItemFinalPrice(paidItem) === 30);
  ok('VIP sold-out state', storeService.vipItemSoldOut({ stock: 0 }) === true);
  const freeCard = JSON.stringify(storeService.vipItemPayload({ guildId: GUILD, item: freeItem }).components[0]?.toJSON());
  ok('free kit has a claim button', freeCard.includes('claim'));
  ok('free kit has no Cash App link', !freeCard.includes('cash.app'));
  ok(
    'sold-out card has no buttons',
    storeService.vipItemPayload({ guildId: GUILD, item: { ...paidItem, stock: 0 } }).components.length === 0,
  );

  const storeMember = {
    id: BOB,
    user: { username: 'bob' },
    roles: { add: async () => null, remove: async () => null },
  };
  const storeGuild = {
    id: GUILD,
    members: { fetch: async () => storeMember, me: { id: 'bot' } },
    roles: { cache: new Collection([[ROLE, { id: ROLE, name: 'VIP' }]]) },
  };
  const freeClaim = await storeService.claimFreeItem({ guild: storeGuild, member: storeMember, item: freeItem });
  ok('free claim is delivered at once', freeClaim.purchase.status === 'delivered' && freeClaim.purchase.price === 0);
  ok('free claim sets no timer', freeClaim.expiresAt === null);
  ok(
    'free claim drops stock',
    getGuildSettings(GUILD).vipStore.items.find((item) => item.id === 'free-kit')?.stock === 0,
  );
  let freeRefused = false;
  try {
    const soldFree = getGuildSettings(GUILD).vipStore.items.find((item) => item.id === 'free-kit');
    await storeService.claimFreeItem({ guild: storeGuild, member: storeMember, item: soldFree });
  } catch (error) {
    freeRefused = error instanceof ValidationError;
  }
  ok('sold-out free kit is refused', freeRefused);

  const timed = purchaseRepo.createPurchase({
    guildId: GUILD,
    itemId: paidItem.id,
    itemName: paidItem.name,
    price: 30,
    buyerId: CAROL,
    roleId: ROLE,
  });
  purchaseRepo.markDelivered(timed.id, { actorId: ALICE, expiresAt: Date.now() + 2 * 86_400_000 });
  ok('timed purchase enters the reminder window', purchaseRepo.dueReminders().some((row) => row.id === timed.id));
  purchaseRepo.markExpired(timed.id);
  ok('expired purchase leaves the reminder window', !purchaseRepo.dueReminders().some((row) => row.id === timed.id));

  const granted = [];
  patchGuildSetting(GUILD, 'links', {
    linkedRoleId: 'role-linked',
    unlinkedRoleId: 'role-unlinked',
    xboxRoleId: 'role-xbox',
    playstationRoleId: 'role-ps',
  });
  const roleGuild = { id: GUILD };
  const roleMember = {
    id: CAROL,
    guild: roleGuild,
    user: { bot: false },
    roles: {
      cache: new Map([
        ['role-linked', {}],
        ['role-xbox', {}],
      ]),
      add: async (ids) => granted.push(['add', ids]),
      remove: async (ids) => granted.push(['remove', ids]),
    },
  };
  roleGuild.roles = { everyone: { id: 'everyone' } };
  roleGuild.members = { cache: new Map([[CAROL, roleMember]]), fetch: async () => roleMember };
  await platformRoles.syncMemberLinkRoles({ guild: roleGuild, userId: CAROL, linked: false });
  ok(
    'unlink swaps Linked and Xbox for Unlinked',
    granted.some(([op, ids]) => op === 'add' && ids.includes('role-unlinked')) &&
      granted.some(([op, ids]) => op === 'remove' && ids.includes('role-linked') && ids.includes('role-xbox')),
  );

  const logoCache = new Collection();
  const createdRoles = [];
  const logoGuild = {
    id: 'logo-guild',
    premiumTier: 2,
    roles: {
      everyone: { id: 'logo-everyone' },
      cache: logoCache,
      fetch: async () => logoCache,
      create: async (options) => {
        const role = { id: `logo-role-${createdRoles.length + 1}`, name: options.name, options, position: 1 };
        logoCache.set(role.id, role);
        createdRoles.push(role);
        return role;
      },
    },
  };
  const madeRoles = await platformRoles.ensurePlatformRoles({ guild: logoGuild });
  ok('five link roles are created', Object.keys(madeRoles.ids).length === 5);
  ok(
    'Xbox role uses the real logo image',
    String(createdRoles.find((role) => role.name === 'Xbox')?.options.icon).startsWith('data:image/png;base64,'),
  );
  ok(
    'PlayStation role uses the real logo image',
    String(createdRoles.find((role) => role.name === 'PlayStation')?.options.icon).startsWith('data:image/png;base64,'),
  );
  ok(
    'Steam role uses the real logo image',
    String(createdRoles.find((role) => role.name === 'Steam')?.options.icon).startsWith('data:image/png;base64,'),
  );

  // A role icon the owner set must survive /link-roles, unless they ask for a refresh.
  ensureGuild({ id: 'icon-guild', name: 'Icon Guild' });
  const iconEdits = [];
  const iconRole = (id, name) => ({
    id,
    name,
    icon: 'custom-hash',
    position: 1,
    edit: async (options) => {
      iconEdits.push([name, Boolean(options.icon)]);
    },
  });
  const iconCache = new Collection([
    ['r-linked', iconRole('r-linked', 'Linked')],
    ['r-unlinked', iconRole('r-unlinked', 'Unlinked')],
    ['r-xbox', iconRole('r-xbox', 'Xbox')],
    ['r-ps', iconRole('r-ps', 'PlayStation')],
    ['r-steam', iconRole('r-steam', 'Steam')],
  ]);
  const iconGuild = {
    id: 'icon-guild',
    premiumTier: 2,
    roles: {
      everyone: { id: 'icon-everyone' },
      cache: iconCache,
      fetch: async () => iconCache,
      create: async () => {
        throw new Error('no role should be created');
      },
    },
  };
  patchGuildSetting('icon-guild', 'links', {
    linkedRoleId: 'r-linked',
    unlinkedRoleId: 'r-unlinked',
    xboxRoleId: 'r-xbox',
    playstationRoleId: 'r-ps',
    steamRoleId: 'r-steam',
  });
  await platformRoles.ensurePlatformRoles({ guild: iconGuild });
  ok('custom role icons are kept on /link-roles', iconEdits.length === 0);
  await platformRoles.ensurePlatformRoles({ guild: iconGuild, refreshIcons: true });
  ok('refresh-icons replaces custom console icons', iconEdits.length === 3);
  iconCache.get('r-xbox').icon = null;
  iconEdits.length = 0;
  await platformRoles.ensurePlatformRoles({ guild: iconGuild });
  ok('an iconless console role gets the logo', iconEdits.length === 1);

  const { runWelcomeSmoke } = await import('./smoke-welcome.js');
  await runWelcomeSmoke({ ok, GUILD, BOB });

  const brandingRepo = await import('../src/db/repositories/branding.js');
  const originalBrand = brandingRepo.getBranding();
  brandingRepo.saveBranding({ colors: { brand: '#123456' } });
  ok('white-label brand colour reaches new embeds', buildEmbed({ description: 'brand check' }).data.color === 0x123456);
  brandingRepo.saveBranding({ name: 'MyNet' });
  const renamedFooter = storeService.vipItemPayload({ guildId: GUILD, item: paidItem }).embeds[0].data.footer.text;
  ok('store marker survives a rebrand', storeService.vipItemIdFromFooter(renamedFooter) === paidItem.id);
  brandingRepo.saveBranding({
    faviconUrl: 'https://example.com/favicon.png',
    wordmarkUrl: 'https://example.com/wordmark.png',
  });
  ok(
    'embed footer uses the favicon, not the wordmark',
    buildEmbed({ description: 'footer check' }).data.footer.icon_url === 'https://example.com/favicon.png',
  );
  brandingRepo.saveBranding({
    name: originalBrand.name,
    colors: { brand: originalBrand.colors.brand },
    faviconUrl: originalBrand.faviconUrl,
    wordmarkUrl: originalBrand.wordmarkUrl,
  });

  const paid = purchaseRepo.createPurchase({
    guildId: GUILD,
    itemId: paidItem.id,
    itemName: paidItem.name,
    price: 30,
    buyerId: DAVE,
    roleId: ROLE,
  });
  const paidResult = await storeService.deliverPurchase({ guild: storeGuild, purchaseId: paid.id, actorId: ALICE });
  ok('paid delivery adds the role and a timer', paidResult.roleAdded === true && paidResult.expiresAt > Date.now());
  ok(
    'paid delivery drops stock',
    getGuildSettings(GUILD).vipStore.items.find((item) => item.id === 'paid-kit')?.stock === 1,
  );
  ok('paid delivery adds revenue', purchaseRepo.purchaseStats(GUILD).revenue === 30);

  const cancelled = purchaseRepo.createPurchase({
    guildId: GUILD,
    itemId: paidItem.id,
    itemName: paidItem.name,
    price: 30,
    buyerId: CAROL,
  });
  purchaseRepo.closePurchase(cancelled.id, { actorId: ALICE });
  ok('closing a pending purchase cancels it', purchaseRepo.getPurchase(cancelled.id)?.status === 'cancelled');

  // A failed role add must undo the free claim and give the stock back.
  patchGuildSetting(GUILD, 'vipStore.items', [{ ...freeItem, stock: 1 }, paidItem]);
  const failMember = {
    id: DAVE,
    user: { username: 'dave' },
    roles: {
      add: async () => {
        throw new Error('missing permissions');
      },
      remove: async () => null,
    },
  };
  const failGuild = { ...storeGuild, members: { fetch: async () => failMember, me: { id: 'bot' } } };
  let roleFailed = false;
  try {
    await storeService.claimFreeItem({ guild: failGuild, member: failMember, item: { ...freeItem, stock: 1 } });
  } catch (error) {
    roleFailed = error instanceof ValidationError;
  }
  ok('failed free role add is refused', roleFailed);
  ok(
    'failed free claim restores stock',
    getGuildSettings(GUILD).vipStore.items.find((item) => item.id === 'free-kit')?.stock === 1,
  );
  ok('failed free claim leaves no active purchase', !purchaseRepo.activePurchase(GUILD, DAVE, 'free-kit'));

  const checkReport = await storeService.checkVipStore({
    guild: { ...storeGuild, channels: { cache: new Collection() }, members: { me: null } },
  });
  ok('store check reports missing setup', checkReport.problems.length >= 2 && checkReport.items === 2);

  // Coupons, gifts, refunds and scheduled restocks.
  const couponRepo = await import('../src/db/repositories/vip-coupons.js');
  const coupon = couponRepo.saveCoupon(GUILD, { code: 'save20', percent: 20, maxUses: 2, days: 7, actorId: ALICE });
  ok('coupon code is normalised', coupon.code === 'SAVE20' && coupon.percent === 20);
  ok('coupon lookup ignores case', couponRepo.findCoupon(GUILD, 'save20')?.percent === 20);
  couponRepo.countCouponUse(GUILD, 'SAVE20');
  couponRepo.countCouponUse(GUILD, 'SAVE20');
  couponRepo.countCouponUse(GUILD, 'SAVE20');
  ok('coupon stops at its use limit', couponRepo.findCoupon(GUILD, 'SAVE20') === null);
  couponRepo.removeCoupon(GUILD, 'SAVE20');

  patchGuildSetting(GUILD, 'vipStore.items', [{ ...paidItem, stock: 2 }]);
  const gift = purchaseRepo.createPurchase({
    guildId: GUILD,
    itemId: paidItem.id,
    itemName: paidItem.name,
    price: 30,
    buyerId: ALICE,
    giftTo: DAVE,
    roleId: ROLE,
  });
  const giftResult = await storeService.deliverPurchase({ guild: storeGuild, purchaseId: gift.id, actorId: ALICE });
  ok('gift delivers to the recipient', gift.gift_to === DAVE && giftResult.targetId === DAVE);

  const refundable = purchaseRepo.createPurchase({
    guildId: GUILD,
    itemId: paidItem.id,
    itemName: paidItem.name,
    price: 30,
    buyerId: CAROL,
    roleId: ROLE,
  });
  await storeService.deliverPurchase({ guild: storeGuild, purchaseId: refundable.id, actorId: ALICE });
  const refunded = await storeService.refundPurchase({ guild: storeGuild, purchaseId: refundable.id, actorId: ALICE });
  ok('refund marks the purchase', refunded.purchase.status === 'refunded');
  ok('refund removes the role', refunded.roleRemoved === true);
  ok(
    'refund restores stock',
    getGuildSettings(GUILD).vipStore.items.find((item) => item.id === 'paid-kit')?.stock === 1,
  );

  patchGuildSetting(GUILD, 'vipStore.items', [
    { ...paidItem, stock: 0, restockHours: 1, restockTo: 5, restockAt: Date.now() - 1000 },
  ]);
  const restocked = await storeService.tickVipRestocks({ now: Date.now() });
  ok('scheduled restock refills a sold-out kit', restocked.restocked >= 1);
  ok(
    'restock sets the configured quantity',
    getGuildSettings(GUILD).vipStore.items[0]?.stock === 5 && getGuildSettings(GUILD).vipStore.items[0]?.restockAt === 0,
  );

  const deliveryCoupon = couponRepo.saveCoupon(GUILD, {
    code: 'DELIVER20',
    percent: 20,
    maxUses: 5,
    days: 7,
    actorId: ALICE,
  });
  const discounted = purchaseRepo.createPurchase({
    guildId: GUILD,
    itemId: paidItem.id,
    itemName: paidItem.name,
    price: 24,
    buyerId: DAVE,
    roleId: ROLE,
    couponCode: 'DELIVER20',
  });
  ok('coupon is not used before delivery', couponRepo.findCoupon(GUILD, 'DELIVER20')?.uses === 0);
  await storeService.deliverPurchase({ guild: storeGuild, purchaseId: discounted.id, actorId: ALICE });
  ok('coupon counts one use on delivery', couponRepo.findCoupon(GUILD, 'DELIVER20')?.uses === 1);
  couponRepo.removeCoupon(GUILD, deliveryCoupon.code);

  patchGuildSetting(GUILD, 'serverName', 'Astro Smoke', { actorId: ALICE });
  ok('server display name is saved', getGuildSettings(GUILD).serverName === 'Astro Smoke');

  const trialCommand = (await import('../src/commands/dev/plan/trial.js')).default;
  const trialReplies = [];
  await trialCommand.execute({
    option: (name) => (name === 'guild' ? 'Astro Smoke' : name === 'days' ? 3 : null),
    userId: ALICE,
    reply: async (payload) => trialReplies.push(payload),
  });
  ok(
    'trial lookup finds a server by display name',
    String(trialReplies[0]?.embeds?.[0]?.data?.description).includes('Astro Smoke'),
  );
  trialReplies.length = 0;
  await trialCommand.execute({
    option: (name) => (name === 'guild' ? GUILD : name === 'days' ? 2 : null),
    userId: ALICE,
    reply: async (payload) => trialReplies.push(payload),
  });
  ok(
    'trial lookup still accepts a server id',
    String(trialReplies[0]?.embeds?.[0]?.data?.description).includes('Astro Smoke'),
  );

  ensureGuild({ id: 'trial-smoke', name: 'Trial Smoke' });
  const { restoreProTrial } = await import('../src/services/plan-service.js');
  const restoredTrial = restoreProTrial({ guildId: 'trial-smoke', days: 7, actorId: ALICE });
  ok('developer trial restore turns Pro back on', restoredTrial.id === 'pro' && restoredTrial.trial === true);

  patchGuildSetting(GUILD, 'vipStore.items', previousStoreItems);
  patchGuildSetting(GUILD, 'links', previousLinkRoles);
}
