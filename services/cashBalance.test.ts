import { describe, expect, it } from 'vitest';
import { AssetTradeRecord, Transaction } from '../types';
import { calculateCashBalance, normalizeCashBalanceSetting } from './cashBalance';
import { normalizeSnapshot } from './walletStore';

const setting = { amount: 0, setAt: '2026-12-09T11:00:00.000Z' };
const before = '2026-12-09T10:00:00.000Z';
const after = '2026-12-09T12:00:00.000Z';

const bill = (id: string, amount: number, type: Transaction['type'] = 'expense'): Transaction => ({
  id, amount, type, categoryId: 'other', date: '2026-12-09', note: '', createdAt: after,
});

const trade = (id: string, amount: number, tradeType: AssetTradeRecord['tradeType'] = 'buy'): AssetTradeRecord => ({
  id, amount, tradeType, holdingId: 'holding', assetType: 'stock', code: '600000', name: '测试持仓',
  source: 'manual', shares: 3, price: 10, occurredAt: after, createdAt: after,
});

const cny = (bills: Transaction[], trades: AssetTradeRecord[]) =>
  calculateCashBalance(bills, trades, setting)?.CNY;

describe('现金余额', () => {
  it('等待用户设置人民币余额，并以设置时刻为界', () => {
    const history = { ...bill('old', 90), createdAt: before, updatedAt: after };
    const sameTime = { ...bill('same-time', 25), createdAt: setting.setAt };
    const legacyBill = { ...bill('unknown-time', 400), createdAt: undefined };
    const oldTrade = { ...trade('old-trade', 100), createdAt: before, settledAt: before };
    expect(calculateCashBalance([history], [oldTrade])).toBeNull();
    expect(calculateCashBalance([history, sameTime, legacyBill], [oldTrade], setting)).toEqual({ CNY: 0, USD: 0 });

    const newBill = { ...bill('new', 15), date: '2026-12-08' };
    const initial = { ...setting, amount: 1000 };
    expect(calculateCashBalance([history, newBill], [oldTrade], initial)).toEqual({ CNY: 985, USD: 0 });
    expect(calculateCashBalance([history, newBill], [oldTrade], { amount: 800, setAt: after }))
      .toEqual({ CNY: 800, USD: 0 });
  });

  it('在设置后的账单编辑和删除时按当前记录重算', () => {
    const income = bill('salary', 600, 'income');
    const expense = bill('shopping', 250.25);
    expect(cny([income, expense], [])).toBe(349.75);
    expect(cny([income, { ...expense, amount: 300 }], [])).toBe(300);
    expect(cny([income], [])).toBe(600);
  });

  it('按记录金额处理截图加减仓和定投，待成交记录确认后只结算一次', () => {
    const buy = { ...trade('buy', 70), priceSource: 'estimated' as const };
    const sale = { ...trade('sale', 50.25, 'sell'), createdAt: before, status: 'pending' as const };
    const recurring = trade('recurring', 20, 'recurring');
    const completed = { ...sale, status: 'completed' as const, amount: 43.5, settledAt: after };
    expect(cny([], [buy, sale, recurring])).toBe(-90);
    expect(cny([], [buy, recurring, completed, completed])).toBe(-46.5);
  });

  it('旧的资产账单与理财收入留在历史数据中，现金只计资产交易本身', () => {
    const buy = trade('buy', 30);
    const linked = { ...bill('receipt', 31), assetTradeId: buy.id };
    expect(cny([bill('buy', 30), linked], [buy])).toBe(-30);
    expect(cny([linked], [{ ...buy, status: 'pending' }])).toBe(0);
    expect(cny([linked], [])).toBe(0);
    expect(cny([linked], [{ ...buy, createdAt: before }])).toBe(0);
    expect(cny([{ ...linked, assetTradeId: undefined }], [buy])).toBe(-61);
    expect(cny([bill('duplicate', 3), bill('duplicate', 3)], [])).toBe(-3);
    expect(cny([{ ...bill('legacy-investment', 80, 'income'), categoryId: 'investment' }], [])).toBe(0);
  });

  it('更正或删除持仓交易后立即调整现金，保留去重关联', () => {
    const sale = trade('sale', 50, 'sell');
    const linked = { ...bill('receipt', 50, 'income'), assetTradeId: sale.id };
    const corrected = { ...sale, cashAmount: 40 };
    expect(cny([linked], [sale])).toBe(50);
    expect(cny([linked], [corrected])).toBe(40);
    expect(cny([linked], [{ ...corrected, cashVoided: true }])).toBe(0);
    expect(cny([linked], [{ ...corrected, cashAmount: 0 }])).toBe(0);
    expect(normalizeSnapshot({ assetTradeRecords: [{ ...corrected, cashVoided: true }] }).assetTradeRecords[0])
      .toMatchObject({ amount: 50, cashAmount: 40, cashVoided: true });
  });

  it('把设置后入账的美股成交留在原币，旧记录缺少时间时不会当作新交易', () => {
    const sale = { ...trade('new-us-sale', 40, 'sell'), code: 'AAPL' };
    const oldTrade = { ...trade('old-us-buy', 500), code: 'AAPL', occurredAt: before, createdAt: '' };
    const undated = { ...trade('undated', 500), code: 'AAPL', occurredAt: '', createdAt: '' };
    const snapshot = normalizeSnapshot({ assetTradeRecords: [sale, oldTrade, undated] });
    expect(calculateCashBalance([], snapshot.assetTradeRecords, setting)).toEqual({ CNY: 0, USD: 40 });
  });

  it('保存明确输入的余额和设置时间，旧版按日配置不会作为新余额', () => {
    const appSettings = { expenseAverageMonths: 1, fundQuoteSource: 'eastmoney' as const };
    const legacy = { ...appSettings, cashOpeningBalance: { date: '2026-12-09', CNY: 50, USD: 0 } };
    expect(normalizeSnapshot({ appSettings: legacy }).appSettings.cashBalanceSetting).toBeUndefined();
    expect(normalizeSnapshot({ appSettings: { ...appSettings, cashBalanceSetting: setting } })
      .appSettings.cashBalanceSetting).toEqual(setting);
    expect(normalizeCashBalanceSetting({ ...setting, setAt: '2026-12-09' })).toBeUndefined();
    expect(normalizeCashBalanceSetting({ ...setting, amount: Infinity })).toBeUndefined();
  });
});
