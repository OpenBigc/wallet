// 手机端与只读接口共用的纯计算逻辑，不依赖数据库或平台 API。
type AssetCurrency = 'CNY' | 'USD';
type TransactionType = 'expense' | 'income';
interface CashBalanceSetting { amount: number; setAt: string }
interface Transaction {
  id: string; amount: number; type: TransactionType; categoryId: string; createdAt?: string; assetTradeId?: string;
}
interface AssetTradeRecord {
  id: string; amount: number; currency?: AssetCurrency; code: string; tradeType: 'buy' | 'sell' | 'recurring';
  createdAt: string; settledAt?: string; status?: 'pending' | 'completed'; cashAmount?: number; cashVoided?: boolean;
}

export const getAssetCurrency = (asset: { market?: string; currency?: AssetCurrency; code?: string }): AssetCurrency =>
  asset.currency === 'USD' || asset.market === 'us' || /[A-Za-z]/.test(asset.code ?? '') ? 'USD' : 'CNY';

export const getAssetTradeCashImpact = (trade: AssetTradeRecord): number => {
  if (trade.status === 'pending' || trade.cashVoided) return 0;
  const amount = trade.cashAmount ?? trade.amount;
  if (!Number.isFinite(amount)) return 0;
  return trade.tradeType === 'sell' ? amount : -amount;
};

export const isExternalBillCategory = (type: TransactionType, categoryId: string) =>
  type !== 'income' || categoryId !== 'investment';

export const getExternalBills = <T extends Transaction>(transactions: T[], trades: AssetTradeRecord[]) => {
  const tradeIds = new Set(trades.map(trade => trade.id));
  return transactions.filter(bill =>
    isExternalBillCategory(bill.type, bill.categoryId) && !bill.assetTradeId && !tradeIds.has(bill.id),
  );
};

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
      balance[getAssetCurrency(trade)] += getAssetTradeCashImpact(trade);
    }
  }

  const bills = new Map(getExternalBills(transactions, assetTradeRecords).map(bill => [bill.id, bill]));
  for (const bill of bills.values()) {
    if (!(timestamp(bill.createdAt) > cutoff) || !Number.isFinite(bill.amount)) continue;
    balance.CNY += bill.type === 'income' ? bill.amount : -bill.amount;
  }
  return balance;
};
