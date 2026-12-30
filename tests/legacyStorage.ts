import type { WalletSnapshot } from '../types';

export const STORAGE_KEYS = {
  transactions: 'smartwallet_transactions',
  captureLogs: 'smartwallet_capture_logs',
  categories: 'smartwallet_categories',
  recurringProfiles: 'smartwallet_recurring',
  assetHoldings: 'smartwallet_asset_holdings',
  assetQuoteCache: 'smartwallet_asset_quote_cache',
  portfolioJournal: 'smartwallet_portfolio_journal',
  assetRecurringPlans: 'smartwallet_asset_recurring_plans',
  assetPerformanceHistory: 'smartwallet_asset_performance_history',
  assetTradeRecords: 'smartwallet_asset_trade_records',
  llmConfig: 'smartwallet_llm_config',
  appSettings: 'smartwallet_app_settings',
  autoBookkeepingSettings: 'smartwallet_auto_bookkeeping',
} as const;

const SNAPSHOT_KEY = 'smartwallet_snapshot_v2';
const SNAPSHOT_PENDING_KEY = 'smartwallet_snapshot_v2_pending';

export const parseStoredValue = <T>(key: string, fallback: T): T => {
  const raw = localStorage.getItem(key);
  if (raw === null) return fallback;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`本地数据解析失败：${key}`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) !== Array.isArray(fallback)) {
    throw new Error(`本地数据格式异常：${key}`);
  }
  return parsed as T;
};

const snapshotToStorage = (snapshot: WalletSnapshot): Record<(typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS], unknown> => ({
  [STORAGE_KEYS.transactions]: snapshot.transactions,
  [STORAGE_KEYS.captureLogs]: snapshot.captureLogs,
  [STORAGE_KEYS.categories]: snapshot.categories,
  [STORAGE_KEYS.recurringProfiles]: snapshot.recurringProfiles,
  [STORAGE_KEYS.assetHoldings]: snapshot.assetHoldings,
  [STORAGE_KEYS.assetQuoteCache]: snapshot.assetQuoteCache,
  [STORAGE_KEYS.portfolioJournal]: snapshot.portfolioJournal ?? [],
  [STORAGE_KEYS.assetRecurringPlans]: snapshot.assetRecurringPlans,
  [STORAGE_KEYS.assetPerformanceHistory]: snapshot.assetPerformanceHistory,
  [STORAGE_KEYS.assetTradeRecords]: snapshot.assetTradeRecords,
  [STORAGE_KEYS.llmConfig]: snapshot.llmConfig,
  [STORAGE_KEYS.appSettings]: snapshot.appSettings,
  [STORAGE_KEYS.autoBookkeepingSettings]: snapshot.autoBookkeepingSettings,
});

const parseSnapshotEnvelope = (raw: string): Record<string, unknown> => {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error('本地数据解析失败：snapshot'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('本地数据格式异常：snapshot');
  const envelope = parsed as { version?: unknown; values?: unknown };
  if (envelope.version !== 2 || !envelope.values || typeof envelope.values !== 'object' || Array.isArray(envelope.values)) {
    throw new Error('本地数据格式异常：snapshot');
  }
  const values = envelope.values as Record<string, unknown>;
  for (const [field, key] of Object.entries(STORAGE_KEYS)) {
    if (field === 'portfolioJournal' && !(key in values)) continue;
    if (!(key in values)) throw new Error(`本地数据格式异常：snapshot.${field}`);
    const value = values[key];
    const shouldBeArray = ['portfolioJournal', 'transactions', 'captureLogs', 'categories', 'recurringProfiles', 'assetHoldings',
      'assetQuoteCache', 'assetRecurringPlans', 'assetPerformanceHistory', 'assetTradeRecords'].includes(field);
    if (shouldBeArray ? !Array.isArray(value) : !value || typeof value !== 'object' || Array.isArray(value) ||
      (field === 'llmConfig' && (!('apiKey' in value) || typeof value.apiKey !== 'string')) ||
      (field === 'autoBookkeepingSettings' && typeof (value as Record<string, unknown>).paymentAutoCapture !== 'boolean')) {
      throw new Error(`本地数据格式异常：snapshot.${field}`);
    }
  }
  return values;
};

export const readWebSnapshot = (): Partial<WalletSnapshot> | null => {
  const pendingEnvelope = localStorage.getItem(SNAPSHOT_PENDING_KEY);
  const committedEnvelope = localStorage.getItem(SNAPSHOT_KEY);
  let values: Record<string, unknown> | null = null;
  if (pendingEnvelope) {
    try { values = parseSnapshotEnvelope(pendingEnvelope); } catch { /* 暂存中断时回退到已提交的快照。 */ }
  }
  if (!values && committedEnvelope) values = parseSnapshotEnvelope(committedEnvelope);
  if (values) {
    return Object.fromEntries(Object.entries(STORAGE_KEYS).map(([field, key]) => [field, values![key]])) as Partial<WalletSnapshot>;
  }
  if (pendingEnvelope || committedEnvelope) throw new Error('本地数据格式异常：snapshot');
  return null;
};

export const writeWebSnapshot = (snapshot: WalletSnapshot) => {
  const values = snapshotToStorage(snapshot);
  const raw = JSON.stringify({ version: 2, values });
  localStorage.setItem(SNAPSHOT_PENDING_KEY, raw);
  localStorage.setItem(SNAPSHOT_KEY, raw);
  localStorage.removeItem(SNAPSHOT_PENDING_KEY);
  // 完整快照提交后再更新旧版兼容键。
  try {
    for (const [key, value] of Object.entries(values)) localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 兼容副本写入失败不影响已提交的快照。
  }
};

export const hasLegacyWebStorage = () =>
  localStorage.getItem(SNAPSHOT_KEY) !== null ||
  localStorage.getItem(SNAPSHOT_PENDING_KEY) !== null ||
  Object.values(STORAGE_KEYS).some((key) => localStorage.getItem(key) !== null);
