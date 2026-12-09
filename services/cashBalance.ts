import { AssetCurrency, AssetTradeRecord, CashBalanceSetting, Transaction } from '../types';
import { getAssetCurrency } from './assetEngine';
import { getExternalBills } from './externalBills';

const timestamp = (value: unknown) =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) ? Date.parse(value) : Number.NaN;

export const normalizeCashBalanceSetting = (value: unknown): CashBalanceSetting | undefined => {
  if (!value || typeof value !== 'object') return undefined;
  const { amount, setAt } = value as Partial<CashBalanceSetting>;
  const time = timestamp(setAt);
  if (typeof amount !== 'number' || !Number.isFinite(amount) || !Number.isFinite(time)) return undefined;
  return { amount, setAt: new Date(time).toISOString() };
};

export const getAssetTradeCashAmount = (trade: AssetTradeRecord) => trade.cashAmount ?? trade.amount;

const hasSettledAmount = (trade: AssetTradeRecord) => {
  const amount = getAssetTradeCashAmount(trade);
  return trade.status !== 'pending' && Number.isFinite(amount) && (trade.cashAmount !== undefined || amount > 0);
};

export const calculateCashBalance = (
  transactions: Transaction[],
  assetTradeRecords: AssetTradeRecord[],
  setting?: CashBalanceSetting,
): Record<AssetCurrency, number> | null => {
  if (!setting) return null;

  const balance = { CNY: setting.amount, USD: 0 };
  const cutoff = timestamp(setting.setAt);
  const trades = new Map(assetTradeRecords.map(trade => [trade.id, trade]));
  for (const trade of trades.values()) {
    if (!trade.cashVoided && hasSettledAmount(trade) && timestamp(trade.settledAt || trade.createdAt) > cutoff) {
      const amount = getAssetTradeCashAmount(trade);
      balance[getAssetCurrency(trade)] += trade.tradeType === 'sell' ? amount : -amount;
    }
  }

  const bills = new Map(getExternalBills(transactions, assetTradeRecords).map(bill => [bill.id, bill]));
  for (const bill of bills.values()) {
    if (!(timestamp(bill.createdAt) > cutoff) || !Number.isFinite(bill.amount)) continue;
    balance.CNY += bill.type === 'income' ? bill.amount : -bill.amount;
  }
  return balance;
};
