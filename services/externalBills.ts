import { AssetTradeRecord, Transaction, TransactionType } from '../types';

export const isExternalBillCategory = (type: TransactionType, categoryId: string) =>
  type !== 'income' || categoryId !== 'investment';

export const getExternalBills = (transactions: Transaction[], trades: AssetTradeRecord[]) => {
  const tradeIds = new Set(trades.map(trade => trade.id));
  return transactions.filter(bill =>
    isExternalBillCategory(bill.type, bill.categoryId) && !bill.assetTradeId && !tradeIds.has(bill.id),
  );
};
