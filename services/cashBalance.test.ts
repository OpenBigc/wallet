import { describe, expect, it } from 'vitest';
import { AssetTradeRecord, Transaction } from '../types';
import { calculateCashBalance, normalizeCashOpeningBalance } from './cashBalance';
import { normalizeSnapshot } from './walletStore';

const bill = (id: string, amount: number, type: Transaction['type'] = 'expense'): Transaction => ({
  id, amount, type, categoryId: 'other', date: '2026-12-09', note: '',
});

const trade = (id: string, amount: number, tradeType: AssetTradeRecord['tradeType'] = 'buy'): AssetTradeRecord => ({
  id, amount, tradeType, holdingId: 'holding', assetType: 'stock', code: '600000', name: '测试持仓',
  source: 'manual', shares: 3, price: 10, occurredAt: '2026-12-09T12:00:00Z', createdAt: '2026-12-09T12:00:00Z',
});

describe('现金余额', () => {
  it('在账单编辑和删除后根据当前记录重算', () => {
    const income = bill('salary', 600, 'income');
    const expense = bill('shopping', 250.25);
    expect(calculateCashBalance([income, expense], []).CNY).toBe(349.75);
    expect(calculateCashBalance([income, { ...expense, amount: 300 }], []).CNY).toBe(300);
    expect(calculateCashBalance([income], []).CNY).toBe(600);
  });

  it('按记录金额处理截图加减仓和定投，待成交记录确认后只结算一次', () => {
    const buy = { ...trade('buy', 70), priceSource: 'estimated' as const };
    const sale = { ...trade('sale', 50.25, 'sell'), status: 'pending' as const };
    const recurring = trade('recurring', 20, 'recurring');
    const completed = { ...sale, status: 'completed' as const, amount: 43.5 };
    expect(calculateCashBalance([], [buy, sale, recurring]).CNY).toBe(-90);
    expect(calculateCashBalance([], [buy, recurring, completed, completed]).CNY).toBe(-46.5);
  });

  it('同编号或已关联的账单与成交只计一次，取消关联后按两笔处理', () => {
    const buy = trade('buy', 30);
    const linked = { ...bill('receipt', 31), assetTradeId: buy.id };
    expect(calculateCashBalance([bill('buy', 30), linked], [buy]).CNY).toBe(-30);
    expect(calculateCashBalance([linked], [{ ...buy, status: 'pending' }]).CNY).toBe(-31);
    expect(calculateCashBalance([linked], []).CNY).toBe(-31);
    expect(calculateCashBalance([{ ...linked, assetTradeId: undefined }], [buy]).CNY).toBe(-61);
    expect(calculateCashBalance([bill('duplicate', 3), bill('duplicate', 3)], []).CNY).toBe(-3);
  });

  it('更正或删除持仓交易后立即调整现金，保留去重关联', () => {
    const sale = trade('sale', 50, 'sell');
    const linked = { ...bill('receipt', 50, 'income'), assetTradeId: sale.id };
    const corrected = { ...sale, cashAmount: 40 };
    expect(calculateCashBalance([linked], [sale]).CNY).toBe(50);
    expect(calculateCashBalance([linked], [corrected]).CNY).toBe(40);
    expect(calculateCashBalance([linked], [{ ...corrected, cashVoided: true }]).CNY).toBe(0);
    expect(calculateCashBalance([linked], [{ ...corrected, cashAmount: 0 }]).CNY).toBe(0);
    expect(normalizeSnapshot({ assetTradeRecords: [{ ...corrected, cashVoided: true }] }).assetTradeRecords[0])
      .toMatchObject({ amount: 50, cashAmount: 40, cashVoided: true });
  });

  it('计入起算日，旧账排除，美元保持原币且按实际结算时间归属', () => {
    const opening = { date: '2026-12-09', CNY: 1000, USD: 50 };
    const oldBill = { ...bill('old', 90), date: '2026-12-08' };
    const oldBuy = { ...trade('old-buy', 100), occurredAt: '2026-12-08' };
    const usSale = {
      ...trade('us-sell', 40, 'sell'), code: 'AAPL', occurredAt: '2026-12-08', settledAt: '2026-12-09T12:00:00Z',
    };
    expect(calculateCashBalance([oldBill, bill('new', 15)], [oldBuy, usSale], opening)).toEqual({ CNY: 985, USD: 90 });
    expect(normalizeSnapshot({ appSettings: { expenseAverageMonths: 1, fundQuoteSource: 'eastmoney', cashOpeningBalance: opening } }).appSettings.cashOpeningBalance).toEqual(opening);
    expect(normalizeCashOpeningBalance({ ...opening, date: '2026-02-30' })).toBeUndefined();
    expect(normalizeCashOpeningBalance({ ...opening, USD: Infinity })).toBeUndefined();
  });
});
