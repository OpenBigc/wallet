import { AssetCurrency, AssetTradeRecord, CashOpeningBalance, Transaction } from '../types';
import { getAssetCurrency, toLocalDateKey } from './assetEngine';

const dateKey = (value: string) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : toLocalDateKey(date);
};

export const normalizeCashOpeningBalance = (value: unknown): CashOpeningBalance | undefined => {
  if (!value || typeof value !== 'object') return undefined;
  const { date, CNY, USD } = value as Partial<CashOpeningBalance>;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      typeof CNY !== 'number' || !Number.isFinite(CNY) || typeof USD !== 'number' || !Number.isFinite(USD)) return undefined;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return undefined;
  return { date, CNY, USD };
};

export const assetTradeBillType = (trade: AssetTradeRecord) => trade.tradeType === 'sell' ? 'income' : 'expense';

export const getAssetTradeCashAmount = (trade: AssetTradeRecord) => trade.cashAmount ?? trade.amount;

const hasSettledAmount = (trade: AssetTradeRecord) => {
  const amount = getAssetTradeCashAmount(trade);
  return trade.status !== 'pending' && Number.isFinite(amount) && (trade.cashAmount !== undefined || amount > 0);
};

export const calculateCashBalance = (
  transactions: Transaction[],
  assetTradeRecords: AssetTradeRecord[],
  openingBalance?: CashOpeningBalance,
): Record<AssetCurrency, number> => {
  const balance = { CNY: openingBalance?.CNY ?? 0, USD: openingBalance?.USD ?? 0 };
  const includesDate = (date: string) => !openingBalance || dateKey(date) >= openingBalance.date;
  const trades = new Map(assetTradeRecords.map(trade => [trade.id, trade]));
  for (const trade of trades.values()) {
    if (!trade.cashVoided && hasSettledAmount(trade) && includesDate(trade.settledAt || trade.occurredAt)) {
      const amount = getAssetTradeCashAmount(trade);
      balance[getAssetCurrency(trade)] += assetTradeBillType(trade) === 'income' ? amount : -amount;
    }
  }

  const bills = new Map(transactions.map(transaction => [transaction.id, transaction]));
  for (const bill of bills.values()) {
    if (!includesDate(bill.date) || !Number.isFinite(bill.amount)) continue;
    const trade = trades.get(bill.assetTradeId ?? bill.id);
    // The trade supplies the cash flow once it has a settled amount.
    if (trade && (trade.cashVoided || hasSettledAmount(trade)) &&
        assetTradeBillType(trade) === bill.type) continue;
    balance.CNY += bill.type === 'income' ? bill.amount : -bill.amount;
  }
  return balance;
};
