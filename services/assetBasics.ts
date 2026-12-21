import type { AssetCurrency, AssetHolding, AssetMarket, AssetType } from '../types';

export const normalizeAssetCode = (code: string, market?: AssetMarket) => {
  const raw = code.trim().toUpperCase().replace(/^(NASDAQ|NYSE|AMEX|US)\s*:/, '');
  if (market === 'us' || /[A-Z]/.test(raw)) {
    return raw.replace(/[\-/]/g, '.').replace(/[^A-Z0-9.]/g, '').replace(/\.{2,}/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 12);
  }
  return raw.replace(/\D/g, '').slice(0, 6);
};

export const normalizeAmount = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;

const DELAYED_SETTLEMENT_FUND_PATTERN = /qdii|纳斯达克|nasdaq/i;

export const inferAssetMarket = (assetType: AssetType, code: string, preferredMarket?: AssetMarket): AssetMarket => {
  if (assetType === 'fund') {
    return 'fund';
  }
  if (preferredMarket === 'us') {
    return 'us';
  }
  if (preferredMarket === 'sh' || preferredMarket === 'sz') {
    return preferredMarket;
  }
  if (/[A-Za-z]/.test(code)) {
    return 'us';
  }
  const normalized = normalizeAssetCode(code);
  return normalized.startsWith('6') || normalized.startsWith('5') ? 'sh' : 'sz';
};

export const inferAssetCurrency = (market: AssetMarket): AssetCurrency => market === 'us' ? 'USD' : 'CNY';

export const getAssetCurrency = (asset: { market?: AssetMarket; currency?: AssetCurrency; code?: string }): AssetCurrency =>
  asset.currency === 'USD' || asset.market === 'us' || /[A-Za-z]/.test(asset.code ?? '') ? 'USD' : 'CNY';

export const isDelayedSettlementFund = (holding: Pick<AssetHolding, 'assetType' | 'name'>) =>
  holding.assetType === 'fund' && DELAYED_SETTLEMENT_FUND_PATTERN.test(holding.name);

export const normalizeAssetHolding = (holding: Partial<AssetHolding>): AssetHolding | null => {
  const assetType = holding.assetType === 'fund' ? 'fund' : 'stock';
  const market = inferAssetMarket(assetType, holding.code ?? '', holding.market);
  const code = normalizeAssetCode(holding.code ?? '', market);
  if (!code) {
    return null;
  }

  const now = new Date().toISOString();
  return {
    id: typeof holding.id === 'string' && holding.id ? holding.id : `${assetType}-${code}-${Date.now()}`,
    assetType,
    code,
    market,
    currency: inferAssetCurrency(market),
    name: typeof holding.name === 'string' ? holding.name.trim() : '',
    shares: typeof holding.shares === 'number' && Number.isFinite(holding.shares) ? Math.max(0, holding.shares) : 0,
    costAmount:
      typeof holding.costAmount === 'number' && Number.isFinite(holding.costAmount) ? Math.max(0, holding.costAmount) : 0,
    createdAt: typeof holding.createdAt === 'string' && holding.createdAt ? holding.createdAt : now,
    updatedAt: typeof holding.updatedAt === 'string' && holding.updatedAt ? holding.updatedAt : now,
  };
};
