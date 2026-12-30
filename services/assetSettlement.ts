import { AssetHolding, AssetQuote, WalletSnapshot } from '../types';
import { resolveAssetTradeQuantity } from './assetTradeQuantity';
import {
  advanceAssetRecurringPlanPastDate,
  applyAssetRecurringPurchaseWithQuote,
  canSettleAssetSale,
  getAssetCurrency,
  isAssetQuoteConfirmedForDate,
  isDelayedSettlementFund,
  isLikelyMarketOpenForHolding,
} from './assetEngine';

export interface AssetSettlementQuoteSources {
  fetchQuote(holding: AssetHolding): Promise<AssetQuote | null>;
  fetchHistoricalQuote(holding: AssetHolding, date: string): Promise<AssetQuote | null>;
  today: string;
  normalize(snapshot: WalletSnapshot): WalletSnapshot;
}

const confirmedPriceOf = (quote: AssetQuote | null) => quote?.confirmedPrice && quote.confirmedPrice > 0
  ? quote.confirmedPrice
  : quote?.priceSource === 'confirmed' ? quote.price : 0;

// 实时行情仅接受当日确认价。只有历史接口按日期选出的首个净值允许顺延。
async function resolveNav(holding: AssetHolding, date: string, live: AssetQuote | null, sources: AssetSettlementQuoteSources) {
  const start = Date.parse(date);
  if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== date || date > sources.today) return null;
  const valid = (quote: AssetQuote | null, day: string) => quote?.code === holding.code &&
    quote.assetType === 'fund' && isAssetQuoteConfirmedForDate(quote, day) &&
    Number.isFinite(confirmedPriceOf(quote)) && confirmedPriceOf(quote) > 0;
  if (valid(live, date)) return live;
  const history = await sources.fetchHistoricalQuote(holding, date).catch(() => null);
  const day = history?.confirmedDate ?? '';
  const end = new Date(start + 14 * 86400000).toISOString().slice(0, 10);
  return day >= date && day <= end && day <= sources.today && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day && valid(history, day) ? history : null;
}
export const processAssetRecurringPlans = async (
  snapshot: WalletSnapshot,
  sources: AssetSettlementQuoteSources,
): Promise<{ snapshot: WalletSnapshot; hasUpdates: boolean }> => {
  const { today, normalize } = sources;
  const liveQuotes = new Map<string, Promise<AssetQuote | null>>();
  const fetchQuote = (holding: AssetHolding) => {
    const cached = liveQuotes.get(holding.id);
    if (cached) return cached;
    const result = sources.fetchQuote(holding).catch(() => null);
    liveQuotes.set(holding.id, result);
    return result;
  };
  const holdings = snapshot.assetHoldings.map(holding => ({ ...holding }));
  const plans = snapshot.assetRecurringPlans.map(plan => ({ ...plan }));
  const tradeRecords = snapshot.assetTradeRecords.map(record => ({ ...record }));
  let hasUpdates = false;

  const pendingTradeEntries = tradeRecords
    .map((record, index) => ({ record, index }))
    .filter(({ record }) => record.status === 'pending' && !record.cashVoided)
    .sort((a, b) => new Date(a.record.occurredAt).getTime() - new Date(b.record.occurredAt).getTime());

  for (const { record, index } of pendingTradeEntries) {
    if ((record.inputMode === 'shares' ? record.shares : record.amount) <= 0) continue;
    const holdingIndex = holdings.findIndex(holding => holding.id === record.holdingId);
    if (holdingIndex < 0 || holdings[holdingIndex].assetType !== 'fund') continue;
    const tradeDate = record.occurredAt.split('T')[0];
    const holding = holdings[holdingIndex];
    const quote = await resolveNav(holding, tradeDate, await fetchQuote(holding), sources);
    if (!quote) continue;
    const confirmedPrice = confirmedPriceOf(quote);

    const settledAt = new Date().toISOString();
    const currentHolding = holdings[holdingIndex];
    const settledQuantity = resolveAssetTradeQuantity(record.inputMode ?? 'amount', record.inputMode === 'shares' ? record.shares : record.amount, confirmedPrice);
    const settledShares = settledQuantity.shares;
    if (!Number.isFinite(settledShares) || settledShares <= 0) continue;
    let nextShares = currentHolding.shares;
    let nextCostAmount = currentHolding.costAmount;
    if (record.tradeType === 'sell') {
      if (!canSettleAssetSale(settledShares, currentHolding.shares)) continue;
      const averageCost = currentHolding.shares > 0 ? currentHolding.costAmount / currentHolding.shares : 0;
      nextShares = currentHolding.shares - settledShares;
      nextCostAmount = nextShares <= 0 ? 0 : Math.max(0, currentHolding.costAmount - averageCost * settledShares);
    } else {
      nextShares = currentHolding.shares + settledShares;
      nextCostAmount = currentHolding.costAmount + settledQuantity.amount;
    }
    holdings[holdingIndex] = { ...currentHolding, shares: nextShares, costAmount: nextCostAmount, name: quote?.name || currentHolding.name, updatedAt: settledAt };
    tradeRecords[index] = {
      ...record, name: quote?.name || record.name, status: 'completed', shares: settledShares,
      amount: record.tradeType === 'sell' && settledShares < settledQuantity.shares ? settledShares * confirmedPrice : settledQuantity.amount,
      price: confirmedPrice, priceSource: 'confirmed', settledAt,
    };
    hasUpdates = true;
  }

  for (const plan of plans) {
    if (!plan.enabled || plan.amount <= 0 || !plan.nextDueDate || plan.nextDueDate > today) continue;
    const holdingIndex = holdings.findIndex(holding => holding.id === plan.holdingId);
    if (holdingIndex < 0 || holdings[holdingIndex].assetType !== 'fund') continue;
    const currentHolding = holdings[holdingIndex];
    let quote = await fetchQuote(currentHolding);
    const executionDate = plan.nextDueDate;
    const holdingForRule = { ...currentHolding, name: quote?.name || currentHolding.name };
    if (quote && !isLikelyMarketOpenForHolding(today, quote, holdingForRule)) continue;

    if (isDelayedSettlementFund(holdingForRule)) {
      quote = await resolveNav(currentHolding, executionDate, quote, sources);
      const alreadyRecorded = tradeRecords.some(record => record.tradeType === 'recurring' && record.source === 'recurring' && record.recurringPlanId === plan.id && record.occurredAt.startsWith(executionDate));
      if (alreadyRecorded) continue;
      if (quote?.confirmedDate) {
        const settledPrice = confirmedPriceOf(quote);
        const addedShares = plan.amount / settledPrice;
        holdings[holdingIndex] = { ...holdingForRule, shares: holdingForRule.shares + addedShares, costAmount: holdingForRule.costAmount + plan.amount, updatedAt: new Date().toISOString() };
        Object.assign(plan, advanceAssetRecurringPlanPastDate(plan, executionDate));
        tradeRecords.unshift({
          id: 'asset-recurring:' + plan.id + ':' + executionDate, holdingId: currentHolding.id, assetType: currentHolding.assetType,
          code: currentHolding.code, name: quote?.name || currentHolding.name, currency: getAssetCurrency(currentHolding),
          tradeType: 'recurring', source: 'recurring', status: 'completed', recurringPlanId: plan.id,
          shares: addedShares, amount: plan.amount, price: settledPrice, priceSource: 'confirmed',
          occurredAt: `${executionDate}T00:00:00.000Z`, createdAt: new Date().toISOString(), settledAt: new Date().toISOString(),
        });
      } else {
        Object.assign(plan, advanceAssetRecurringPlanPastDate(plan, executionDate));
        tradeRecords.unshift({
          id: 'asset-recurring:' + plan.id + ':' + executionDate, holdingId: currentHolding.id, assetType: currentHolding.assetType,
          code: currentHolding.code, name: quote?.name || currentHolding.name, currency: getAssetCurrency(currentHolding),
          tradeType: 'recurring', source: 'recurring', status: 'pending', recurringPlanId: plan.id, shares: 0,
          amount: plan.amount, price: 0, occurredAt: `${executionDate}T00:00:00.000Z`, createdAt: new Date().toISOString(),
        });
      }
      hasUpdates = true;
      continue;
    }

    if (!quote) continue;
    const execution = applyAssetRecurringPurchaseWithQuote(currentHolding, plan, quote, today);
    if (!execution) continue;
    holdings[holdingIndex] = execution.holding;
    Object.assign(plan, execution.plan);
    tradeRecords.unshift({
      id: 'asset-recurring:' + plan.id + ':' + (execution.executionDate ?? today), holdingId: currentHolding.id,
      assetType: currentHolding.assetType, code: currentHolding.code, name: quote.name || currentHolding.name,
      currency: getAssetCurrency(currentHolding), tradeType: 'recurring', source: 'recurring', status: 'completed',
      recurringPlanId: plan.id, shares: execution.addedShares, amount: plan.amount, price: quote.price,
      priceSource: quote.priceSource, occurredAt: `${execution.executionDate ?? today}T00:00:00.000Z`,
      createdAt: new Date().toISOString(), settledAt: new Date().toISOString(),
    });
    hasUpdates = true;
  }

  if (!hasUpdates) return { snapshot, hasUpdates: false };
  return { snapshot: normalize({ ...snapshot, assetHoldings: holdings, assetRecurringPlans: plans, assetTradeRecords: tradeRecords }), hasUpdates };
};
