import type { AssetHolding, AssetPerformanceSnapshot, AssetQuote, AssetRecurringFrequency, AssetRecurringPlan } from '../types';
import { getAssetCurrency } from './assetBasics';
import { type AssetPositionView, buildAssetSummary, normalizeAssetPerformanceSnapshot } from './assetCalculations';
import { getAssetQuoteDate } from './assetQuotes';

export {
  getAssetCurrency,
  inferAssetCurrency,
  inferAssetMarket,
  isDelayedSettlementFund,
  normalizeAssetCode,
  normalizeAssetHolding,
} from './assetBasics';
export {
  getAssetQuoteConfirmedDate,
  getAssetQuoteDate,
  getUsdCnyRate,
  isAssetQuoteConfirmedForDate,
  isLikelyMarketOpenForHolding,
  normalizeAssetQuote,
  parseEastmoneyFundQuoteResponse,
  parseFundQuoteResponse,
  parseSinaFundQuoteResponse,
  parseTencentFundQuoteResponse,
  parseTencentStockQuoteResponse,
  parseUsdCnyRateResponse,
  selectFundNavForTradeDate,
} from './assetQuotes';
export * from './assetCalculations';
export * from './assetImports';

export interface AssetRecurringExecution {
  holding: AssetHolding;
  plan: AssetRecurringPlan;
  addedShares: number;
  executionDate?: string;
  priceSource?: AssetQuote['priceSource'];
}

export const calculateNextAssetRecurringDate = (dateStr: string, frequency: AssetRecurringFrequency): string => {
  const date = new Date(dateStr);
  if (frequency === 'daily') {
    date.setDate(date.getDate() + 1);
  } else if (frequency === 'weekly') {
    date.setDate(date.getDate() + 7);
  } else {
    const currentMonth = date.getMonth();
    date.setMonth(currentMonth + 1);
    if (date.getMonth() !== (currentMonth + 1) % 12) {
      date.setDate(0);
    }
  }
  return date.toISOString().split('T')[0];
};

export const applyAssetRecurringPurchase = (
  holding: AssetHolding,
  plan: AssetRecurringPlan,
  price: number,
): AssetRecurringExecution | null => {
  if (holding.assetType !== 'fund' || !plan.enabled || plan.amount <= 0 || price <= 0) {
    return null;
  }

  const addedShares = plan.amount / price;
  return {
    holding: {
      ...holding,
      shares: holding.shares + addedShares,
      costAmount: holding.costAmount + plan.amount,
      updatedAt: new Date().toISOString(),
    },
    plan: {
      ...plan,
      nextDueDate: calculateNextAssetRecurringDate(plan.nextDueDate, plan.frequency),
      updatedAt: new Date().toISOString(),
    },
    addedShares,
  };
};

export const applyAssetRecurringPurchaseWithQuote = (
  holding: AssetHolding,
  plan: AssetRecurringPlan,
  quote: AssetQuote,
  today = new Date().toISOString().split('T')[0],
): AssetRecurringExecution | null => {
  if (holding.assetType !== 'fund' || !plan.enabled || plan.amount <= 0 || quote.price <= 0 || plan.nextDueDate > today) {
    return null;
  }

  const quoteDate = getAssetQuoteDate(quote);
  if (!quoteDate || quoteDate !== today || quoteDate < plan.nextDueDate) {
    return null;
  }

  const addedShares = plan.amount / quote.price;
  return {
    holding: {
      ...holding,
      shares: holding.shares + addedShares,
      costAmount: holding.costAmount + plan.amount,
      updatedAt: new Date().toISOString(),
    },
    plan: advanceAssetRecurringPlanPastDate(plan, quoteDate),
    addedShares,
    executionDate: quoteDate,
  };
};

export const advanceAssetRecurringPlanPastDate = (plan: AssetRecurringPlan, date: string): AssetRecurringPlan => {
  let nextDueDate = plan.nextDueDate;
  while (nextDueDate <= date) {
    nextDueDate = calculateNextAssetRecurringDate(nextDueDate, plan.frequency);
  }

  return {
    ...plan,
    nextDueDate,
    updatedAt: new Date().toISOString(),
  };
};

export const canSettleAssetSale = (requestedShares: number, availableShares: number, epsilon = 1e-8) =>
  Number.isFinite(requestedShares) && requestedShares > 0 && Number.isFinite(availableShares) &&
  availableShares >= 0 && requestedShares <= availableShares + epsilon;

export const toLocalDateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const parseLocalDateKey = (dateKey: string) => {
  const [year, month, day] = dateKey.split('-').map(Number);
  return new Date(year, month - 1, day);
};

export const getLastCompletedWeekEnd = (today = new Date()) => {
  const date = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const offset = (date.getDay() + 2) % 7 || 7;
  date.setDate(date.getDate() - offset);
  return toLocalDateKey(date);
};

export const getWeekEndKey = (dateKey: string) => {
  const date = parseLocalDateKey(dateKey);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7) + 4);
  return toLocalDateKey(date);
};

const quoteKey = (quote: Pick<AssetQuote, 'assetType' | 'code'>) => `${quote.assetType}:${quote.code}`;

export const isAssetQuoteCacheCurrent = (holdings: AssetHolding[], quotes: AssetQuote[], weekEnd: string, needsUsdCashRate = false) => {
  const quoteMap = new Map(quotes.map((quote) => [quoteKey(quote), quote]));
  const benchmark = quoteMap.get('index:000001');
  return (
    (!holdings.length || benchmark?.periodEnd === weekEnd) &&
    holdings.every((holding) => quoteMap.get(quoteKey(holding))?.periodEnd === weekEnd && (quoteMap.get(quoteKey(holding))?.price ?? 0) > 0) &&
    (!(needsUsdCashRate || holdings.some((holding) => getAssetCurrency(holding) === 'USD')) ||
      (quoteMap.get('index:USDCNY')?.periodEnd === weekEnd && (quoteMap.get('index:USDCNY')?.price ?? 0) > 0)) &&
    (!holdings.length || (benchmark?.periodEnd === weekEnd && benchmark.price > 0))
  );
};

export const mergeWeeklyAssetQuotes = (cache: AssetQuote[], weeklyQuotes: AssetQuote[], weekEnd: string) => {
  const quoteMap = new Map<string, AssetQuote>(
    cache.map((quote) => [quoteKey(quote), quote.periodEnd === weekEnd ? quote : { ...quote, changePercent: 0 }]),
  );
  weeklyQuotes
    .filter((quote) => quote.periodEnd === weekEnd && !quote.error)
    .forEach((quote) => {
      quoteMap.set(quoteKey(quote), quote);
    });
  return Array.from(quoteMap.values());
};

export const hasCompleteWeeklyPerformanceInputs = (
  holdings: AssetHolding[],
  quotes: AssetQuote[],
  weekEnd: string,
  needsUsdCashRate = false,
) => {
  const quoteMap = new Map(quotes.map((quote) => [quoteKey(quote), quote]));
  const hasUsdExposure = needsUsdCashRate || holdings.some((holding) => getAssetCurrency(holding) === 'USD');
  return (
    (!holdings.length || quoteMap.get('index:000001')?.periodEnd === weekEnd) &&
    holdings.every((holding) => quoteMap.get(quoteKey(holding))?.periodEnd === weekEnd) &&
    (!hasUsdExposure || quoteMap.get('index:USDCNY')?.periodEnd === weekEnd && quoteMap.get('index:USDCNY')!.price > 0)
  );
};

export const buildWeeklyPerformanceSnapshot = (
  positions: AssetPositionView[],
  benchmarkQuote: AssetQuote | undefined,
  weekEnd: string,
  capturedAt = new Date().toISOString(),
): AssetPerformanceSnapshot | null => {
  if (
    positions.length === 0 ||
    !benchmarkQuote ||
    benchmarkQuote.periodEnd !== weekEnd ||
    positions.some((position) => position.quote?.periodEnd !== weekEnd)
  ) {
    return null;
  }

  const summary = buildAssetSummary(positions);
  const baseValue = summary.totalMarketValue - summary.dailyChangeAmount;
  return {
    date: weekEnd,
    marketValue: summary.totalMarketValue,
    costAmount: summary.totalCost,
    totalProfit: summary.totalProfit,
    totalProfitRate: summary.totalProfitRate,
    dailyProfit: summary.dailyChangeAmount,
    dailyProfitRate: baseValue > 0 ? (summary.dailyChangeAmount / baseValue) * 100 : 0,
    benchmarkName: benchmarkQuote.name,
    benchmarkChangePercent: benchmarkQuote.changePercent,
    capturedAt,
    period: 'week',
  };
};

export const aggregateWeeklyPerformanceHistory = (
  history: AssetPerformanceSnapshot[] = [],
  lastWeekEnd = getLastCompletedWeekEnd(),
): AssetPerformanceSnapshot[] => {
  const groups = new Map<string, AssetPerformanceSnapshot[]>();
  history
    .map((item) => normalizeAssetPerformanceSnapshot(item))
    .filter((item): item is AssetPerformanceSnapshot => Boolean(item))
    .sort((left, right) => left.date.localeCompare(right.date))
    .forEach((item) => {
      const weekEnd = getWeekEndKey(item.date);
      if (weekEnd > lastWeekEnd) {
        return;
      }
      groups.set(weekEnd, [...(groups.get(weekEnd) ?? []), item]);
    });

  return Array.from(groups.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([weekEnd, items]) => {
      const weekly = items.filter((item) => item.period === 'week').at(-1);
      if (weekly) {
        return { ...weekly, date: weekEnd };
      }
      const latest = items[items.length - 1];
      const profitMultiplier = items.reduce((value, item) => value * (1 + item.dailyProfitRate / 100), 1);
      const benchmarkMultiplier = items.reduce((value, item) => value * (1 + item.benchmarkChangePercent / 100), 1);
      return {
        ...latest,
        date: weekEnd,
        dailyProfit: items.reduce((sum, item) => sum + item.dailyProfit, 0),
        dailyProfitRate: (profitMultiplier - 1) * 100,
        benchmarkChangePercent: (benchmarkMultiplier - 1) * 100,
        period: 'week' as const,
      };
    });
};
