import type { AssetHolding, AssetQuote, FundQuoteSource, WalletSnapshot } from '../types';
import { buildAssetPositions, buildWeeklyPerformanceSnapshot, convertAssetPositionsToCny,
  getLastCompletedWeekEnd, getUsdCnyRate, isAssetQuoteCacheCurrent,
  mergeAssetPerformanceHistory, mergeWeeklyAssetQuotes, toLocalDateKey } from './assetEngine';
import { calculateCashBalance } from './cashBalance';
import { portfolioAt, recordPortfolio } from './portfolioJournal';

type FetchWeek = (holdings: AssetHolding[], source: FundQuoteSource, date: string, usd: boolean) => Promise<AssetQuote[]>;
const key = (item: AssetHolding | AssetQuote) => `${item.assetType}:${item.code}`;

// 当前行情和历史补算分开：历史请求不能污染当前报价，也不覆盖已有收益。
export async function refreshPortfolio(snapshot: WalletSnapshot, fetchWeek: FetchWeek, force = false, now = new Date()) {
  const { assetHoldings, appSettings, transactions, assetTradeRecords } = snapshot;
  const journal = recordPortfolio(snapshot.portfolioJournal, assetHoldings, toLocalDateKey(now));
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const cutoff = getLastCompletedWeekEnd(monthStart);
  // 升级当月已有更近的有效行情时，不把持仓价格回退到月初。
  const latest = getLastCompletedWeekEnd(now);
  const weekEnd = snapshot.assetQuoteCache.reduce((end, quote) =>
    quote.periodEnd && quote.periodEnd > end && quote.periodEnd <= latest && !quote.error && quote.price > 0
      ? quote.periodEnd : end, cutoff);
  const usd = Boolean(calculateCashBalance(transactions, assetTradeRecords, appSettings.cashBalanceSetting)?.USD);
  let cache = snapshot.assetQuoteCache;
  let history = snapshot.assetPerformanceHistory;
  let holdings = assetHoldings;
  let failed = false;
  const fetch = async (rows: AssetHolding[], date: string, needsUsd: boolean) => {
    try { return await fetchWeek(rows, appSettings.fundQuoteSource, date, needsUsd); }
    catch { failed = true; return []; }
  };
  const missing = (date: string) => !history.some(item => item.date === date);
  const append = (date: string, rows: AssetHolding[], quotes: AssetQuote[], needsUsd: boolean) => {
    if (!rows.length || !missing(date)) return;
    if (!isAssetQuoteCacheCurrent(rows, quotes, date, needsUsd)) { failed = true; return; }
    const positions = convertAssetPositionsToCny(buildAssetPositions(rows, quotes), getUsdCnyRate(quotes));
    const result = buildWeeklyPerformanceSnapshot(positions, quotes.find(q => key(q) === 'index:000001'), date);
    // 升级时保留全部历史，不因补齐一周行情而移除较早记录。
    if (result) history = mergeAssetPerformanceHistory(history, result, history.length + 1);
  };
  const basis = missing(weekEnd) ? portfolioAt(journal, weekEnd) : [];
  const targets = [...new Map([...basis, ...assetHoldings].map(h => [key(h), h])).values()];
  const refreshedThisMonth = (quotes: AssetQuote[]) => isAssetQuoteCacheCurrent(targets,
    quotes.filter(q => !q.error && Date.parse(q.syncedAt) >= monthStart.getTime()), weekEnd, usd);
  if ((targets.length || usd) && (force || !refreshedThisMonth(cache))) {
    const quotes = await fetch(targets, weekEnd, usd);
    const merged = mergeWeeklyAssetQuotes(cache, quotes, weekEnd);
    if (!refreshedThisMonth(merged)) failed = true;
    if (JSON.stringify(cache) !== JSON.stringify(merged)) cache = merged;
    const names = new Map(quotes.filter(q => !q.error && q.name.trim()).map(q => [key(q), q]));
    holdings = assetHoldings.map(h => {
      const q = names.get(key(h));
      return q && q.name.trim() !== h.name ? { ...h, name: q.name.trim(), updatedAt: q.syncedAt } : h;
    });
  }
  append(weekEnd, basis, cache, usd);
  // 每轮最多补两周，限制弱网下单次同步耗时。跳过没有持仓依据的日期。
  let budget = 2;
  for (let i = 1; i <= 52 && budget && journal.length; i++) {
    const date = new Date(Date.parse(weekEnd) - i * 604800000).toISOString().slice(0, 10);
    if (date < journal[0].date) break;
    if (!missing(date)) continue;
    const rows = portfolioAt(journal, date);
    if (!rows.length) continue;
    budget--;
    append(date, rows, mergeWeeklyAssetQuotes([], await fetch(rows, date, false), date), false);
  }
  const changed = cache !== snapshot.assetQuoteCache || history !== snapshot.assetPerformanceHistory ||
    (journal.length > 0 && journal !== snapshot.portfolioJournal);
  return { failed, snapshot: changed ? { ...snapshot, portfolioJournal: journal, assetHoldings: holdings,
    assetPerformanceHistory: history, assetQuoteCache: cache } : snapshot };
}
