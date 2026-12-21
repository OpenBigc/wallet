import { afterEach, expect, it, vi } from 'vitest';
import type { AssetQuote } from '../types';
import { processAssetRecurringPlans } from './assetSettlement';
import { buildDefaultSnapshot, normalizeSnapshot, syncWebFundQuoteForTradeDate } from './walletStore';

const date = '2026-12-19';
const fund = { assetType: 'fund' as const, code: '123456', name: 'QDII' };
const nav = (confirmedDate: string, price = 2): AssetQuote => ({
  ...fund, price, changePercent: 0, quoteTime: confirmedDate, source: 'test', syncedAt: confirmedDate,
  confirmedDate, confirmedPrice: price, priceSource: 'confirmed',
});
function setup() {
  const snapshot = buildDefaultSnapshot();
  snapshot.assetHoldings = [{ ...fund, id: 'h', market: 'fund', shares: 10, costAmount: 10, createdAt: date, updatedAt: date }];
  snapshot.assetTradeRecords = [{ ...fund, id: 't', holdingId: 'h', tradeType: 'buy', source: 'manual', status: 'pending',
    shares: 0, amount: 20, price: 0, occurredAt: date, createdAt: date }];
  return snapshot;
}
const sources = {
  today: '2026-12-22', normalize: normalizeSnapshot,
  fetchQuote: async () => nav('2026-12-22', 5),
  fetchHistoricalQuote: async () => nav('2026-12-21'),
};
afterEach(() => vi.unstubAllGlobals());

it('周末待成交按首个历史净值结算，重复执行不再增仓', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ Data: { LSJZList: [
    { FSRQ: '2026-12-22', DWJZ: '5' }, { FSRQ: '2026-12-21', DWJZ: '2' },
  ] } }));
  const { snapshot } = await processAssetRecurringPlans(setup(), { ...sources,
    fetchHistoricalQuote: (holding, day) => syncWebFundQuoteForTradeDate(holding, day, 'eastmoney'),
  });
  expect(snapshot.assetHoldings[0]).toMatchObject({ shares: 20, costAmount: 30 });
  expect(snapshot.assetTradeRecords[0]).toMatchObject({ status: 'completed', price: 2, amount: 20 });
  expect((await processAssetRecurringPlans(snapshot, sources)).hasUpdates).toBe(false);
});

it.each([null, nav('2026-12-18'), nav('2026-12-23'), nav('2026-12-21', 0)])('拒绝无效历史报价，不以晚到的实时净值代替 %j', async quote => {
  const result = await processAssetRecurringPlans(setup(), { ...sources, fetchHistoricalQuote: async () => quote });
  expect(result.hasUpdates).toBe(false);
});

it('行情服务不可用时保留待成交', async () => {
  const offline = async () => { throw new Error('offline'); };
  const result = await processAssetRecurringPlans(setup(), { ...sources, fetchQuote: offline, fetchHistoricalQuote: offline });
  expect(result.snapshot.assetTradeRecords[0].status).toBe('pending');
});

it('延迟结算定投保留原计划日期，净值顺延不跳过下一期', async () => {
  const input = setup();
  input.assetTradeRecords = [];
  input.assetRecurringPlans = [{ id: 'p', holdingId: 'h', enabled: true, frequency: 'daily', amount: 20,
    startDate: date, nextDueDate: date, createdAt: date, updatedAt: date }];
  const { snapshot } = await processAssetRecurringPlans(input, sources);
  expect(snapshot.assetTradeRecords[0]).toMatchObject({ status: 'completed', price: 2, shares: 10 });
  expect(snapshot.assetRecurringPlans[0].nextDueDate).toBe('2026-12-20');
});
