import { AssetHolding, AssetTradeRecord } from '../types';
import { resolveAssetTradeQuantity } from './assetTradeQuantity';

export interface AssetTradeInput {
  tradeType: 'buy' | 'sell';
  inputMode: 'amount' | 'shares';
  value: number;
  price?: number;
  occurredAt: string;
  name?: string;
}

export type AssetTradeResult =
  | { ok: true; holding: Pick<AssetHolding, 'shares' | 'costAmount'>; record: Omit<AssetTradeRecord, 'id' | 'createdAt'> }
  | { ok: false; reason: 'invalid' | 'insufficient-shares' };

/** Create completed or pending trade consistently; pending trades do not mutate holdings. */
export const createAssetTrade = (
  holding: AssetHolding,
  input: AssetTradeInput,
  delayedSettlement: boolean,
): AssetTradeResult => {
  if (!Number.isFinite(input.value) || input.value <= 0) return { ok: false, reason: 'invalid' };
  const pending = delayedSettlement;
  if (pending && input.inputMode === 'shares' && input.tradeType === 'sell' && input.value > holding.shares) {
    return { ok: false, reason: 'insufficient-shares' };
  }
  let shares = input.inputMode === 'shares' ? input.value : 0;
  let amount = input.inputMode === 'amount' ? input.value : 0;
  let price = 0;
  if (!pending) {
    if (!Number.isFinite(input.price) || (input.price ?? 0) <= 0) return { ok: false, reason: 'invalid' };
    try {
      const quantity = resolveAssetTradeQuantity(input.inputMode, input.value, input.price!);
      shares = quantity.shares;
      amount = quantity.amount;
    } catch {
      return { ok: false, reason: 'invalid' };
    }
    if (input.tradeType === 'sell' && shares > holding.shares) return { ok: false, reason: 'insufficient-shares' };
    price = input.price!;
  }
  const nextShares = pending ? holding.shares : input.tradeType === 'sell'
    ? Math.max(0, holding.shares - shares) : holding.shares + shares;
  const nextCost = pending ? holding.costAmount : input.tradeType === 'sell'
    ? (nextShares === 0 ? 0 : holding.costAmount * nextShares / holding.shares)
    : holding.costAmount + amount;
  return {
    ok: true,
    holding: { shares: nextShares, costAmount: nextCost },
    record: {
      holdingId: holding.id, assetType: holding.assetType, code: holding.code,
      name: input.name || holding.name, currency: holding.currency,
      tradeType: input.tradeType, source: 'manual', status: pending ? 'pending' : 'completed',
      inputMode: input.inputMode, shares, amount, price, occurredAt: input.occurredAt,
      ...(!pending ? { settledAt: input.occurredAt } : {}),
    },
  };
};

/** Pending orders may be cancelled once; completed trades cannot be cancelled this way. */
export const cancelPendingAssetTrade = (trade: AssetTradeRecord): AssetTradeRecord | null =>
  trade.status === 'pending' && !trade.cashVoided ? { ...trade, cashVoided: true } : null;

export const getAssetTradeCashImpact = (trade: AssetTradeRecord): number => {
  if (trade.status === 'pending' || trade.cashVoided) return 0;
  const amount = trade.cashAmount ?? trade.amount;
  if (!Number.isFinite(amount)) return 0;
  return trade.tradeType === 'sell' ? amount : -amount;
};
