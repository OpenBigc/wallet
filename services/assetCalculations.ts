import type { AssetHolding, AssetPerformanceSnapshot, AssetQuote } from '../types';
import { getAssetCurrency, normalizeAmount, normalizeAssetCode } from './assetBasics';
import { getAssetQuoteDate } from './assetQuotes';

export interface AssetPositionView {
  holding: AssetHolding;
  quote?: AssetQuote;
  marketValue: number;
  profit: number;
  profitRate: number;
  dailyChangeAmount: number;
}

export interface AssetPortfolioSummary {
  totalMarketValue: number;
  totalCost: number;
  totalProfit: number;
  totalProfitRate: number;
  dailyChangeAmount: number;
  latestSyncedAt: string;
}

export interface AssetHoldingDistributionItem {
  id: string;
  name: string;
  value: number;
  percent: number;
  color: string;
  groupId?: string;
  groupName?: string;
}

const DISTRIBUTION_COLORS = ['#ef4444', '#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#06b6d4'];

export const convertAssetPositionsToCny = (positions: AssetPositionView[], usdCnyRate: number) =>
  positions.flatMap((position) => {
    if (getAssetCurrency(position.holding) === 'CNY') {
      return [position];
    }
    if (!Number.isFinite(usdCnyRate) || usdCnyRate <= 0) {
      return [];
    }
    return [{
      ...position,
      holding: {
        ...position.holding,
        costAmount: position.holding.costAmount * usdCnyRate,
      },
      marketValue: position.marketValue * usdCnyRate,
      profit: position.profit * usdCnyRate,
      dailyChangeAmount: position.dailyChangeAmount * usdCnyRate,
    }];
  });

export const normalizeAssetPerformanceSnapshot = (
  snapshot: Partial<AssetPerformanceSnapshot>,
): AssetPerformanceSnapshot | null => {
  const rawDate = typeof snapshot.date === 'string' ? snapshot.date : '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
    ? rawDate
    : typeof snapshot.capturedAt === 'string' && snapshot.capturedAt
      ? snapshot.capturedAt.split('T')[0]
      : '';

  if (!date) {
    return null;
  }

  return {
    date,
    marketValue: normalizeAmount(snapshot.marketValue),
    costAmount: normalizeAmount(snapshot.costAmount),
    totalProfit:
      typeof snapshot.totalProfit === 'number' && Number.isFinite(snapshot.totalProfit) ? snapshot.totalProfit : 0,
    totalProfitRate:
      typeof snapshot.totalProfitRate === 'number' && Number.isFinite(snapshot.totalProfitRate)
        ? snapshot.totalProfitRate
        : 0,
    dailyProfit:
      typeof snapshot.dailyProfit === 'number' && Number.isFinite(snapshot.dailyProfit) ? snapshot.dailyProfit : 0,
    dailyProfitRate:
      typeof snapshot.dailyProfitRate === 'number' && Number.isFinite(snapshot.dailyProfitRate)
        ? snapshot.dailyProfitRate
        : 0,
    benchmarkName: typeof snapshot.benchmarkName === 'string' ? snapshot.benchmarkName : '',
    benchmarkChangePercent:
      typeof snapshot.benchmarkChangePercent === 'number' && Number.isFinite(snapshot.benchmarkChangePercent)
        ? snapshot.benchmarkChangePercent
        : 0,
    capturedAt: typeof snapshot.capturedAt === 'string' && snapshot.capturedAt ? snapshot.capturedAt : `${date}T00:00:00.000Z`,
    ...(snapshot.period === 'week' ? { period: 'week' as const } : {}),
  };
};

export const buildAssetPositions = (holdings: AssetHolding[], quotes: AssetQuote[]): AssetPositionView[] => {
  const quoteMap = new Map(quotes.map((quote) => [`${quote.assetType}:${quote.code}`, quote]));
  return holdings.map((holding) => {
    const quote = quoteMap.get(`${holding.assetType}:${holding.code}`);
    const price = quote?.price ?? 0;
    const marketValue = holding.shares * price;
    const profit = marketValue - holding.costAmount;
    const profitRate = holding.costAmount > 0 ? (profit / holding.costAmount) * 100 : 0;
    const dailyChangeAmount = quote ? calculateDailyChangeAmount(marketValue, quote.changePercent) : 0;
    return { holding, quote, marketValue, profit, profitRate, dailyChangeAmount };
  });
};

const calculateDailyChangeAmount = (marketValue: number, changePercent: number) => {
  if (!Number.isFinite(marketValue) || !Number.isFinite(changePercent) || marketValue <= 0 || changePercent <= -100) {
    return 0;
  }
  return marketValue - marketValue / (1 + changePercent / 100);
};

export const buildAssetSummary = (positions: AssetPositionView[]): AssetPortfolioSummary => {
  const latestSyncedAt = positions
    .map((position) => position.quote?.syncedAt ?? '')
    .filter(Boolean)
    .sort()
    .at(-1) ?? '';
  const totalMarketValue = positions.reduce((sum, position) => sum + position.marketValue, 0);
  const totalCost = positions.reduce((sum, position) => sum + position.holding.costAmount, 0);
  const totalProfit = totalMarketValue - totalCost;

  return {
    totalMarketValue,
    totalCost,
    totalProfit,
    totalProfitRate: totalCost > 0 ? (totalProfit / totalCost) * 100 : 0,
    dailyChangeAmount: positions.reduce((sum, position) => sum + position.dailyChangeAmount, 0),
    latestSyncedAt,
  };
};

export const buildAssetPerformanceSnapshot = (
  positions: AssetPositionView[],
  benchmarkQuote?: AssetQuote,
  capturedAt = new Date().toISOString(),
): AssetPerformanceSnapshot | null => {
  if (positions.length === 0 || positions.every((position) => !position.quote)) {
    return null;
  }

  const summary = buildAssetSummary(positions);
  const baseValue = summary.totalMarketValue - summary.dailyChangeAmount;
  const capturedDate = capturedAt.split('T')[0];
  const benchmarkDate = getAssetQuoteDate(benchmarkQuote);
  if (!benchmarkQuote || !benchmarkDate || benchmarkDate !== capturedDate) {
    return null;
  }

  return {
    date: capturedDate,
    marketValue: summary.totalMarketValue,
    costAmount: summary.totalCost,
    totalProfit: summary.totalProfit,
    totalProfitRate: summary.totalProfitRate,
    dailyProfit: summary.dailyChangeAmount,
    dailyProfitRate: baseValue > 0 ? (summary.dailyChangeAmount / baseValue) * 100 : 0,
    benchmarkName: benchmarkQuote?.name ?? '',
    benchmarkChangePercent: benchmarkQuote?.changePercent ?? 0,
    capturedAt,
  };
};

export const mergeAssetPerformanceHistory = (
  history: AssetPerformanceSnapshot[] = [],
  snapshot: AssetPerformanceSnapshot | null,
  maxDays = 370,
) => {
  const merged = new Map<string, AssetPerformanceSnapshot>();

  history
    .map((item) => normalizeAssetPerformanceSnapshot(item))
    .filter((item): item is AssetPerformanceSnapshot => Boolean(item))
    .forEach((item) => {
      merged.set(item.date, item);
    });

  const normalizedSnapshot = snapshot ? normalizeAssetPerformanceSnapshot(snapshot) : null;
  if (normalizedSnapshot) {
    merged.set(normalizedSnapshot.date, normalizedSnapshot);
  }

  return Array.from(merged.values())
    .sort((left, right) => left.date.localeCompare(right.date))
    .slice(-maxDays);
};

export const getAssetDisplayName = (
  holding: Pick<AssetHolding, 'code' | 'market' | 'currency' | 'name'>,
  quote?: Pick<AssetQuote, 'name'>,
) => getAssetCurrency(holding) === 'USD'
  ? normalizeAssetCode(holding.code, 'us')
  : quote?.name || holding.name || holding.code;

const getDistributionGroup = (position: AssetPositionView) => {
  const { holding, quote } = position;
  const code = normalizeAssetCode(holding.code, holding.market);
  const name = quote?.name || holding.name || '';
  const isFundOrDomesticEtf = holding.assetType === 'fund'
    || ((holding.market === 'sh' || holding.market === 'sz') && /ETF/i.test(name));
  const isNasdaq100Fund = isFundOrDomesticEtf
    && /纳斯达克\s*100(?!\d)|纳指\s*100(?!\d)|nasdaq[\s-]*100(?!\d)|纳指\s*ETF/i.test(name)
    && !/杠杆|反向|做空|两倍|三倍|2倍|3倍|科技|等权|增强|备兑|leveraged|inverse|[23]x|technology|equal.weight|covered.call/i.test(name);
  if (isNasdaq100Fund || (holding.market === 'us' && /^(QQQ|QQQM)$/.test(code))) {
    return { groupId: 'index:ndx', groupName: 'QQQ' };
  }
  return {};
};

export const buildAssetHoldingDistribution = (positions: AssetPositionView[]): AssetHoldingDistributionItem[] => {
  const total = positions.reduce((sum, position) => sum + position.marketValue, 0);
  if (total <= 0) {
    return [];
  }

  return positions
    .filter((position) => position.marketValue > 0)
    .sort((left, right) => right.marketValue - left.marketValue)
    .map((position, index) => ({
      id: position.holding.id,
      name: getAssetDisplayName(position.holding, position.quote),
      value: position.marketValue,
      percent: (position.marketValue / total) * 100,
      color: DISTRIBUTION_COLORS[index % DISTRIBUTION_COLORS.length],
      ...getDistributionGroup(position),
    }));
};

export const mergeAssetHoldingDistribution = (distribution: AssetHoldingDistributionItem[]): AssetHoldingDistributionItem[] => {
  const groups = new Map<string, AssetHoldingDistributionItem>();
  for (const item of distribution) {
    const id = item.groupId ?? item.id;
    const existing = groups.get(id);
    if (existing) {
      existing.value += item.value;
    } else {
      groups.set(id, { ...item, id, name: item.groupName ?? item.name });
    }
  }
  const total = distribution.reduce((sum, item) => sum + item.value, 0);
  return Array.from(groups.values())
    .sort((left, right) => right.value - left.value)
    .map((item, index) => ({
      ...item,
      percent: total > 0 ? item.value / total * 100 : 0,
      color: DISTRIBUTION_COLORS[index % DISTRIBUTION_COLORS.length],
    }));
};
