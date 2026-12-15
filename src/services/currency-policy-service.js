import { ValidationError } from '../core/errors.js';

/** Rules for minted currency configuration and deletion. */

export function isMintedSettingPath(path) {
  const value = String(path ?? '');
  return value === 'economy.minted' || value.startsWith('economy.mintSources.');
}

export function isServerOwner(ctx) {
  const ownerId = ctx?.guild?.ownerId ? String(ctx.guild.ownerId) : null;
  return Boolean(ownerId && String(ctx?.userId) === ownerId);
}

export function assertMintedSettingAllowed({ ctx, path, current, next }) {
  if (!isMintedSettingPath(path)) return;
  if (!isServerOwner(ctx)) {
    throw new ValidationError('Only the server owner can configure minted currency.');
  }
  if (path === 'economy.minted' && Boolean(current) === true && Boolean(next) === false) {
    throw new ValidationError(
      'Server owners cannot delete minted currency directly. Open /shop-mint and start a removal vote; at least 60% yes votes are needed.',
    );
  }
}
