import { describe, it, expect } from 'vitest';
import { buildDefaultSnapshot, normalizeSnapshot } from './walletStore';
import type { AssetHolding, AssetQuote } from '../types';
import { refreshPortfolio } from './weeklyPortfolio';
import { recordPortfolio, portfolioAt, normalizePortfolio } from './portfolioJournal';

const holding: AssetHolding = { id: 'a', assetType: 'stock', market: 'sh', code: '600000', name: '股票',
  shares: 10, costAmount: 80, createdAt: '', updatedAt: '' };
const now = new Date(2026, 10, 9);
const fetchWeek = async (_: AssetHolding[], source: string, periodEnd: string): Promise<AssetQuote[]> => {
  const quote: AssetQuote = { assetType: 'stock', code: holding.code, name: holding.name, price: 12,
    quoteTime: periodEnd, periodEnd, syncedAt: now.toISOString(), changePercent: 2, source };
  return [quote, { ...quote, assetType: 'index', code: '000001' }];
};
const snapshot = () => ({ ...buildDefaultSnapshot(), assetHoldings: [{ ...holding, shares: 40 }],
  portfolioJournal: recordPortfolio([], [holding], '2026-10-21') });

describe('历史持仓与周收益', () => {
  it('每月一日自动刷新，缺失行情可补，成功后跨周不重复', async () => {
    const previous = new Date(2026, 9, 31, 15);
    const cached = (await fetchWeek([], 'sina', '2026-10-30')).map(q => ({ ...q, syncedAt: previous.toISOString() }));
    const base = { ...snapshot(), portfolioJournal: [], assetQuoteCache: cached };
    let requests = 0;
    const fetch = async (rows: AssetHolding[], source: string, end: string) => {
      requests++;
      const quotes = await fetchWeek(rows, source, end);
      return requests === 1 ? quotes.slice(0, 1) : quotes;
    };
    await refreshPortfolio(base, fetch, false, previous);
    expect(requests).toBe(0);
    const partial = await refreshPortfolio(base, fetch, false, new Date(2026, 10, 1));
    expect(partial.failed).toBe(true);
    const complete = await refreshPortfolio(partial.snapshot, fetch, false, new Date(2026, 10, 10));
    expect(complete.failed).toBe(false);
    await refreshPortfolio(complete.snapshot, fetch, false, new Date(2026, 10, 30));
    expect(requests).toBe(2);
  });
  it('同日合并，清仓后不延用，旧账本没有持仓依据时不倒推', async () => {
    const journal = recordPortfolio(snapshot().portfolioJournal, [], '2026-10-21');
    expect(journal).toHaveLength(1);
    expect(portfolioAt(journal, '2026-11-06')).toEqual([]);
    expect(normalizePortfolio([{date:'2026-02-30', holdings: []}])).toEqual([]);
    const result = await refreshPortfolio({ ...snapshot(), portfolioJournal: [] }, fetchWeek, false, now);
    expect(result.snapshot.assetPerformanceHistory).toEqual([]);
  });
  it('按当时份额补算，持仓清空后仍能补，重复刷新不覆盖', async () => {
    const first = await refreshPortfolio(normalizeSnapshot(snapshot()), fetchWeek, false, now);
    const history = first.snapshot.assetPerformanceHistory;
    expect(history.map(x => [x.date, x.marketValue])).toEqual([['2026-10-23',120],['2026-10-30',120]]);
    const second = await refreshPortfolio(first.snapshot, fetchWeek, false, now);
    expect(second.snapshot).toBe(first.snapshot);
    const emptied = recordPortfolio(snapshot().portfolioJournal, [], '2026-11-09');
    const sold = await refreshPortfolio({ ...first.snapshot, assetHoldings: [], portfolioJournal: emptied }, fetchWeek, false, now);
    expect(sold.snapshot.assetPerformanceHistory).toEqual(history);
  });
  it('断网不丢持仓基准，汇率或指数缺失不生成收益，恢复后补齐', async () => {
    const offline = await refreshPortfolio(snapshot(), async () => { throw Error('offline'); }, false, now);
    expect(offline.failed).toBe(true);
    expect(offline.snapshot.portfolioJournal).toHaveLength(2);
    const partial = await refreshPortfolio(offline.snapshot, async (...args) => (await fetchWeek(args[0],args[1],args[2])).slice(0,1), false, now);
    expect(partial.snapshot.assetPerformanceHistory).toHaveLength(0);
    const restored = await refreshPortfolio(partial.snapshot, fetchWeek, false, now);
    expect(restored.snapshot.assetPerformanceHistory).toHaveLength(2);
  });
});
