import type { AssetHolding, AssetImportCandidate } from '../types';
import { inferAssetCurrency, inferAssetMarket, normalizeAmount, normalizeAssetCode } from './assetBasics';

export type AssetCostSource = NonNullable<AssetImportCandidate['costSource']>;

export const normalizeAssetImportCandidate = (candidate: Partial<AssetImportCandidate>): AssetImportCandidate | null => {
  const assetType = candidate.assetType === 'fund' ? 'fund' : 'stock';
  const market = inferAssetMarket(assetType, candidate.code ?? '', candidate.market);
  const code = normalizeAssetCode(candidate.code ?? '', market);
  if (!code) {
    return null;
  }
  const shares = normalizeAmount(candidate.shares);
  const totalCost = normalizeAmount(candidate.totalCost);
  const unitCost = normalizeAmount(candidate.unitCost);
  const marketValue = normalizeAmount(candidate.marketValue);
  const holdingProfit = typeof candidate.holdingProfit === 'number' && Number.isFinite(candidate.holdingProfit)
    ? candidate.holdingProfit
    : 0;
  const profitRate = typeof candidate.profitRate === 'number' && Number.isFinite(candidate.profitRate)
    ? candidate.profitRate
    : 0;
  const { costAmount, costSource } = resolveAssetTotalCost({
    costAmount: normalizeAmount(candidate.costAmount),
    totalCost,
    unitCost,
    shares,
    marketValue,
    holdingProfit,
    profitRate,
  });

  return {
    assetType,
    code,
    market,
    currency: inferAssetCurrency(market),
    name: typeof candidate.name === 'string' ? candidate.name.trim() : '',
    shares,
    costAmount,
    totalCost,
    unitCost,
    marketValue,
    holdingProfit,
    profitRate,
    costSource,
  };
};

export const resolveAssetTotalCost = ({
  costAmount = 0,
  totalCost = 0,
  unitCost = 0,
  shares = 0,
  marketValue = 0,
  holdingProfit = 0,
  profitRate = 0,
}: {
  costAmount?: number;
  totalCost?: number;
  unitCost?: number;
  shares?: number;
  marketValue?: number;
  holdingProfit?: number;
  profitRate?: number;
}): { costAmount: number; costSource: AssetCostSource } => {
  if (totalCost > 0) {
    return { costAmount: totalCost, costSource: 'total_cost' };
  }

  if (unitCost > 0 && shares > 0) {
    return { costAmount: unitCost * shares, costSource: 'unit_cost' };
  }

  if (marketValue > 0 && holdingProfit !== 0) {
    return { costAmount: Math.max(0, marketValue - holdingProfit), costSource: 'market_minus_profit' };
  }

  if (marketValue > 0 && profitRate !== 0 && profitRate > -100) {
    return { costAmount: marketValue / (1 + profitRate / 100), costSource: 'market_by_rate' };
  }

  if (costAmount > 0) {
    return { costAmount, costSource: 'total_cost' };
  }

  return { costAmount: 0, costSource: 'missing' };
};

// 截图识别自动加减仓/建仓：对比识别结果与现有持仓，得出每项变化
export type AssetScreenshotChangeType = 'create' | 'buy' | 'sell' | 'cost' | 'unchanged';

export interface AssetScreenshotChange {
  type: AssetScreenshotChangeType;
  candidate: AssetImportCandidate;
  holdingId?: string;
  name: string;
  deltaShares: number;
  tradeAmount: number;
  price: number;
  nextShares: number;
  nextCost: number;
}

const SHARE_EPSILON = 1e-4;

export const planAssetScreenshotChanges = (
  holdings: AssetHolding[],
  candidates: AssetImportCandidate[],
): AssetScreenshotChange[] => {
  const changes: AssetScreenshotChange[] = [];
  for (const candidate of candidates) {
    // 截图缺失或无效的份额不能作为清仓依据。
    const newShares = normalizeAmount(candidate.shares);
    if (newShares <= 0) {
      continue;
    }
    const holding = holdings.find(
      (item) =>
        item.assetType === candidate.assetType &&
        item.code === candidate.code &&
        item.market === candidate.market,
    );
    const newCost = normalizeAmount(candidate.costAmount);
    if (!holding) {
      changes.push({
        type: 'create',
        candidate,
        name: candidate.name,
        deltaShares: newShares,
        tradeAmount: newCost,
        price: newCost / newShares,
        nextShares: newShares,
        nextCost: newCost,
      });
      continue;
    }
    const delta = newShares - holding.shares;
    const name = candidate.name || holding.name;
    const avgCost = holding.shares > 0 ? holding.costAmount / holding.shares : 0;
    if (Math.abs(delta) <= SHARE_EPSILON) {
      if (newCost > 0 && Math.abs(newCost - holding.costAmount) > 0.01) {
        changes.push({ type: 'cost', candidate, holdingId: holding.id, name, deltaShares: 0, tradeAmount: 0, price: 0, nextShares: holding.shares, nextCost: newCost });
      } else {
        changes.push({ type: 'unchanged', candidate, holdingId: holding.id, name, deltaShares: 0, tradeAmount: 0, price: 0, nextShares: holding.shares, nextCost: holding.costAmount });
      }
      continue;
    }
    if (delta > 0) {
      const addedShares = delta;
      const costChange = newCost - holding.costAmount;
      const price = costChange > 0 ? costChange / addedShares : avgCost;
      const tradeAmount = price * addedShares;
      const nextCost = newCost > 0 ? newCost : holding.costAmount + tradeAmount;
      changes.push({ type: 'buy', candidate, holdingId: holding.id, name, deltaShares: addedShares, tradeAmount, price, nextShares: newShares, nextCost });
    } else {
      const soldShares = -delta;
      const remainingCost = newCost > 0 ? newCost : avgCost * newShares;
      const costChange = holding.costAmount - remainingCost;
      const price = costChange > 0 ? costChange / soldShares : avgCost;
      const tradeAmount = price * soldShares;
      changes.push({ type: 'sell', candidate, holdingId: holding.id, name, deltaShares: -soldShares, tradeAmount, price, nextShares: newShares, nextCost: remainingCost });
    }
  }
  return changes;
};

// 生成产品化的应用结果文案（简短、状态化）
export const summarizeAssetScreenshotChanges = (changes: AssetScreenshotChange[]): string => {
  const created = changes.filter((item) => item.type === 'create').length;
  const bought = changes.filter((item) => item.type === 'buy').length;
  const sold = changes.filter((item) => item.type === 'sell').length;
  const adjusted = changes.filter((item) => item.type === 'cost').length;
  const parts: string[] = [];
  if (created > 0) parts.push(`新建 ${created} 项`);
  if (bought > 0) parts.push(`加仓 ${bought} 项`);
  if (sold > 0) parts.push(`减仓 ${sold} 项`);
  if (adjusted > 0) parts.push(`更新成本 ${adjusted} 项`);
  return parts.join('　');
};
