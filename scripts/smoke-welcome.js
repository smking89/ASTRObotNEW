import { tmpdir } from 'node:os';
import { join as pathJoin } from 'node:path';
import { rm } from 'node:fs/promises';

/** Welcome card, invite tracking and the join challenge. */
export async function runWelcomeSmoke({ ok, GUILD, BOB }) {
  // --- Welcome card, invite tracking and the join challenge -------------
  const cardDir = pathJoin(tmpdir(), `astro-welcome-smoke-${process.pid}`);
  process.env.WELCOME_CARD_DIR = cardDir;
  const cardService = await import('../src/services/welcome-card-service.js');
  const inviteRepo = await import('../src/db/repositories/invites.js');
  const inviteService = await import('../src/services/invite-service.js');
  const captchaService = await import('../src/services/captcha-service.js');
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');

  const cardMember = {
    id: BOB,
    displayName: 'Bob',
    guild: { id: GUILD, name: 'Smoke Guild', memberCount: 1234 },
    user: { username: 'bob', displayAvatarURL: () => null },
    displayAvatarURL: () => null,
  };
  const cardBuffer = await cardService.buildWelcomeCard({
    member: cardMember,
    inviter: { inviterName: 'Alice' },
    inviteCount: 4,
  });
  const cardImage = await loadImage(cardBuffer);
  ok('welcome card is 1100x500', cardImage.width === 1100 && cardImage.height === 500);
  ok('welcome card is a PNG', cardBuffer.subarray(1, 4).toString() === 'PNG');

  const background = createCanvas(1200, 500);
  background.getContext('2d').fillRect(0, 0, 1200, 500);
  await cardService.saveWelcomeAsset({ guildId: GUILD, kind: 'background', buffer: background.toBuffer('image/png') });
  ok('welcome background saved', Boolean(cardService.welcomeAssetFile(GUILD, 'background')));
  const logoCanvas = createCanvas(200, 100);
  logoCanvas.getContext('2d').fillRect(0, 0, 200, 100);
  await cardService.saveWelcomeAsset({ guildId: GUILD, kind: 'logo', buffer: logoCanvas.toBuffer('image/png') });
  ok('welcome logo saved', Boolean(cardService.welcomeAssetFile(GUILD, 'logo')));
  const customCard = await loadImage(await cardService.buildWelcomeCard({ member: cardMember }));
  ok('custom welcome card still renders', customCard.width === 1100 && customCard.height === 500);

  const challengeCode = captchaService.randomChallengeCode();
  ok('challenge code is 5 safe characters', challengeCode.length === 5 && /^[A-Z2-9]+$/.test(challengeCode));
  const challengeImage = await loadImage(captchaService.buildChallengeImage(challengeCode));
  ok('challenge image is 380x140', challengeImage.width === 380 && challengeImage.height === 140);

  inviteRepo.saveInviteSnapshot('invite-guild', new Map([['abc', 3], ['def', 7]]));
  ok('invite snapshot round trip', inviteRepo.inviteSnapshot('invite-guild').get('abc') === 3);
  const usedInvite = inviteService.pickUsedInvite(
    new Map([['abc', 3], ['def', 7]]),
    new Map([['abc', 4], ['def', 7]]),
  );
  ok('used invite is detected', usedInvite?.code === 'abc' && usedInvite.delta === 1);
  inviteRepo.recordInviteJoin({ guildId: 'invite-guild', userId: 'invitee-1', inviterId: 'inviter-1', code: 'abc' });
  inviteRepo.recordInviteJoin({ guildId: 'invite-guild', userId: 'invitee-2', inviterId: 'inviter-1', code: 'abc' });
  inviteRepo.recordInviteLeave('invite-guild', 'invitee-1');
  const inviteTotals = inviteRepo.inviteSummary('invite-guild', 'inviter-1');
  ok('invite totals count joins and leaves', inviteTotals.joins === 2 && inviteTotals.leaves === 1 && inviteTotals.active === 1);
  ok('invite leaderboard ranks active joins', inviteRepo.topInviters('invite-guild')[0]?.inviterId === 'inviter-1');
  ok('inviter is recorded for a member', inviteRepo.inviterForUser('invite-guild', 'invitee-1')?.inviter_id === 'inviter-1');

  const verifyRepo = await import('../src/db/repositories/onboarding.js');
  const challenge = verifyRepo.createVerification({
    guildId: GUILD,
    userId: BOB,
    expiresAt: Date.now() + 60_000,
    code: 'ABCDE',
  });
  ok('challenge stores a code', challenge.code === 'ABCDE' && Number(challenge.attempts) === 0);
  ok('wrong code increments attempts', Number(verifyRepo.recordVerificationAttempt(challenge.id).attempts) === 1);
  verifyRepo.expireVerification(challenge.id);

  await rm(cardDir, { recursive: true, force: true });
  delete process.env.WELCOME_CARD_DIR;
}
