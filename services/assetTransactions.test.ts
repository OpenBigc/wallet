import { describe, expect, it } from 'vitest';
import { AssetHolding, AssetTradeRecord } from '../types';
import { calculateCashBalance } from './cashBalance';
import { cancelPendingAssetTrade, createAssetTrade } from './assetTransactions';

const holding: AssetHolding = {
  id: 'h1', assetType: 'fund', code: '000001', market: 'fund', currency: 'CNY', name: '测试基金',
  shares: 10, costAmount: 100, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
};
const at = '2026-12-10T00:00:00.000Z';
const trade = (id: string, amount: number, tradeType: AssetTradeRecord['tradeType'] = 'buy'): AssetTradeRecord => ({
  id, holdingId: holding.id, assetType: 'fund', code: holding.code, name: holding.name, currency: 'CNY',
  tradeType, source: 'manual', status: 'completed', shares: amount / 10, amount, price: 10,
  occurredAt: at, createdAt: at, settledAt: at,
});

describe('资产交易业务', () => {
  it('统一按实际金额和份额更新已成交买卖持仓', () => {
    const buy = createAssetTrade(holding, { tradeType: 'buy', inputMode: 'shares', value: 2, price: 12, occurredAt: at }, false);
    expect(buy).toMatchObject({ ok: true, holding: { shares: 12, costAmount: 124 } });
    const sell = createAssetTrade(holding, { tradeType: 'sell', inputMode: 'amount', value: 25, price: 10, occurredAt: at }, false);
    expect(sell).toMatchObject({ ok: true, holding: { shares: 7.5, costAmount: 75 }, record: { shares: 2.5, amount: 25 } });
    expect(createAssetTrade(holding, { tradeType: 'sell', inputMode: 'shares', value: 11, price: 10, occurredAt: at }, false))
      .toEqual({ ok: false, reason: 'insufficient-shares' });
  });

  it('待确认交易不立即改仓或计入现金，撤销幂等且不发生资金流', () => {
    const pending = createAssetTrade(holding, { tradeType: 'buy', inputMode: 'amount', value: 30, occurredAt: at }, true);
    expect(pending).toMatchObject({ ok: true, holding: { shares: 10, costAmount: 100 }, record: { status: 'pending' } });
    if (!pending.ok) throw new Error('expected pending trade');
    const record = { ...pending.record, id: 'pending-1', createdAt: at } as AssetTradeRecord;
    const cancelled = cancelPendingAssetTrade(record);
    expect(cancelled?.cashVoided).toBe(true);
    expect(cancelPendingAssetTrade(cancelled!)).toBeNull();
    expect(cancelPendingAssetTrade({ ...record, status: 'completed' })).toBeNull();
    expect(calculateCashBalance([], [record], { amount: 100, setAt: '2026-12-09T00:00:00.000Z' }))
      .toEqual({ CNY: 100, USD: 0 });
    expect(calculateCashBalance([], [cancelled!], { amount: 100, setAt: '2026-12-09T00:00:00.000Z' }))
      .toEqual({ CNY: 100, USD: 0 });
  });

  it('已成交买卖与更正金额只计算一次现金影响', () => {
    const setting = { amount: 100, setAt: '2026-12-09T00:00:00.000Z' };
    const buy = trade('buy', 30);
    const sell = trade('sell', 20, 'sell');
    expect(calculateCashBalance([], [buy, sell], setting)).toEqual({ CNY: 90, USD: 0 });
    expect(calculateCashBalance([], [buy, sell, { ...sell, cashAmount: 25 }], setting)).toEqual({ CNY: 95, USD: 0 });
  });
});
