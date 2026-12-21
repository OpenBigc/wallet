import { getNativeAccountId, setNativeAccountId } from './nativeScope';
import { Capacitor, PluginListenerHandle, registerPlugin } from '@capacitor/core';

import { DEFAULT_CATEGORIES, mergeDefaultCategories } from '../constants';
import {
  AutoBookkeepingSettings,
  AppSettings,
  AssetHolding,
  AssetPerformanceSnapshot,
  AssetQuote,
  AssetRecurringPlan,
  AssetScreenshotAnalysisResult,
  AssetTradeRecord,
  CaptureAttemptLog,
  Category,
  FundQuoteSource,
  FundQuoteSourceOption,
  FundQuoteSourceTestResult,
  LLMConfig,
  LLMConfigTestResult,
  RecurringProfile,
  RememberedCapturePage,
  Transaction,
  WalletSnapshot,
} from '../types';
import {
  normalizeAssetHolding,
  normalizeAssetPerformanceSnapshot,
  normalizeAssetQuote,
  getAssetCurrency,
  parseEastmoneyFundQuoteResponse,
  parseFundQuoteResponse,
  parseSinaFundQuoteResponse,
  parseTencentFundQuoteResponse,
  parseTencentStockQuoteResponse,
  selectFundNavForTradeDate,
  parseUsdCnyRateResponse,
} from './assetEngine';
import { normalizeCategoryState } from './categoryState';
import { normalizeCashBalanceSetting } from './cashBalance';

const STORAGE_KEYS = {
  transactions: 'smartwallet_transactions',
  captureLogs: 'smartwallet_capture_logs',
  categories: 'smartwallet_categories',
  recurringProfiles: 'smartwallet_recurring',
  assetHoldings: 'smartwallet_asset_holdings',
  assetQuoteCache: 'smartwallet_asset_quote_cache',
  assetRecurringPlans: 'smartwallet_asset_recurring_plans',
  assetPerformanceHistory: 'smartwallet_asset_performance_history',
  assetTradeRecords: 'smartwallet_asset_trade_records',
  llmConfig: 'smartwallet_llm_config',
  appSettings: 'smartwallet_app_settings',
  autoBookkeepingSettings: 'smartwallet_auto_bookkeeping',
} as const;

interface WalletDataPlugin {
  loadSnapshot(): Promise<WalletSnapshot>;
  saveSnapshot(options: { accountId?: string; snapshot: WalletSnapshot; mode?: string }): Promise<WalletSnapshot>;
  upsertTransaction(options: { accountId?: string; transaction: Transaction }): Promise<WalletSnapshot>;
  deleteTransaction(options: { accountId?: string; id: string }): Promise<WalletSnapshot>;
  replaceTransactions(options: { accountId?: string; transactions: Transaction[] }): Promise<WalletSnapshot>;
  upsertCategory(options: { accountId?: string; category: Category }): Promise<WalletSnapshot>;
  saveLlmConfig(options: { accountId?: string; llmConfig: LLMConfig }): Promise<WalletSnapshot>;
  upsertAssetHolding(options: { accountId?: string; assetHolding: AssetHolding }): Promise<WalletSnapshot>;
  deleteAssetHolding(options: { accountId?: string; id: string }): Promise<WalletSnapshot>;
  updateAssetTradeCash(options: { accountId?: string; id: string; cashAmount: number | null }): Promise<WalletSnapshot>;
  upsertAssetRecurringPlan(options: { accountId?: string; assetRecurringPlan: AssetRecurringPlan }): Promise<WalletSnapshot>;
  deleteAssetRecurringPlan(options: { accountId?: string; id: string }): Promise<WalletSnapshot>;
  syncAssetQuotes(options: { accountId?: string; assetHoldings: AssetHolding[]; fundQuoteSource: FundQuoteSource }): Promise<{ quotes: AssetQuote[] }>;
  syncFundQuoteForTradeDate(options: { accountId?: string; holding: AssetHolding; tradeDate: string; fundQuoteSource: FundQuoteSource }): Promise<{ quote: AssetQuote | null }>;
  syncWeeklyAssetQuotes(options: {
    accountId?: string;
    assetHoldings: AssetHolding[];
    fundQuoteSource: FundQuoteSource;
    weekEnd: string;
    needsUsdCashRate: boolean;
  }): Promise<{ quotes: AssetQuote[] }>;
  testFundQuoteSource(options: { accountId?: string;
    source: FundQuoteSourceOption;
    code: string;
    name: string;
  }): Promise<FundQuoteSourceTestResult>;
  analyzeAssetScreenshot(options: { accountId?: string; imageBase64: string }): Promise<AssetScreenshotAnalysisResult>;
}

interface ScreenCaptureBookkeepingPlugin {
  getStatus(): Promise<AutoBookkeepingSettings>;
  openAccessibilitySettings(): Promise<AutoBookkeepingSettings>;
  captureNow(): Promise<AutoBookkeepingSettings>;
  setPaymentAutoCapture(options: { enabled: boolean }): Promise<AutoBookkeepingSettings>;
  removeRememberedPage(options: { key: string }): Promise<AutoBookkeepingSettings>;
  retryCaptureLog(options: { logId: string }): Promise<AutoBookkeepingSettings>;
  testModelConfig(): Promise<LLMConfigTestResult>;
  consumePendingDeepLink(): Promise<{ url?: string }>;
  isIgnoringBatteryOptimizations(): Promise<{ ignoring: boolean }>;
  requestIgnoreBatteryOptimization(): Promise<{ ignoring?: boolean }>;
  addListener(
    eventName: 'captureRecorded' | 'statusChanged' | 'deepLinkReceived',
    listenerFunc: (payload: { transaction?: Transaction; status?: AutoBookkeepingSettings; url?: string }) => void,
  ): Promise<PluginListenerHandle>;
}

const WalletData = registerPlugin<WalletDataPlugin>('WalletData');
const ScreenCaptureBookkeeping = registerPlugin<ScreenCaptureBookkeepingPlugin>('ScreenCaptureBookkeeping');

export const isAndroidNative = () => Capacitor.getPlatform() === 'android';

const LEGACY_CAPTURE_PROMPT = [
  '你正在分析一张支付结果页截图。',
  '今天的本地日期是 {{today_date}}。在推断 occurredAt 时优先使用这个日期；只有截图里明确出现其他日期时，才使用截图中的日期。',
  '只支持“支出类支付成功页”。如果截图不是支付成功结果页，或者是收入、退款、转账等非支出场景，请返回 supported=false。',
  '必须且只能从这些支出分类中选择一个 categoryId：{{expense_categories}}。',
  '只返回 JSON，不要输出 Markdown、解释或额外文本。返回格式固定为 {"supported":true|false,"transactionType":"expense|income|refund|unknown","amount":number,"merchantName":"...","occurredAt":"YYYY-MM-DD","categoryId":"...","note":"...","confidence":0-1,"summary":"..."}。',
].join('\n');

const PREVIOUS_DEFAULT_CAPTURE_PROMPT = [
  '你正在分析一张付款、收款或退款结果截图。',
  '今天的本地日期是 {{today_date}}。在推断 occurredAt 时优先使用这个日期；只有截图里明确出现其他日期时，才使用截图中的日期。',
  '你只能识别两种交易类型：expense 或 income。',
  '付款成功、消费支出、扣款成功等记为 expense。',
  '收款到账、退款到账、报销到账等记为 income。',
  '如果截图不足以确认是一笔有效入账记录，或者无法确认金额，就仍然只返回 JSON，并将 amount 设为 0，categoryId 设为空字符串，summary 写明原因。',
  '如果 transactionType=expense，categoryId 必须且只能从这些支出分类中选择：{{expense_categories}}。',
  '如果 transactionType=income，categoryId 必须且只能从这些收入分类中选择：{{income_categories}}。',
  '只返回 JSON，不要输出 Markdown、解释或额外文本。返回格式固定为 {"transactionType":"expense|income","amount":number,"merchantName":"...","occurredAt":"YYYY-MM-DD","categoryId":"...","note":"...","summary":"..."}。',
].join('\n');

const SUMMARY_CAPTURE_PROMPT = [
  '你正在分析一张付款、收款或退款结果截图。',
  '今天的本地日期是 {{today_date}}。在推断 occurredAt 时优先使用这个日期；只有截图里明确出现其他日期时，才使用截图中的日期。',
  '你只能识别两种交易类型：expense 或 income。',
  '付款成功、消费支出、扣款成功等记为 expense。',
  '收款到账、退款到账、报销到账等记为 income。',
  '如果截图不足以确认是一笔有效入账记录，或者无法确认金额，就仍然只返回 JSON，并将 amount 设为 0，categoryId 设为空字符串，summary 写明原因。',
  '如果截图里同时出现多笔支出记录，优先记录最新的一条，不要同时输出两条或多条记录。',
  '如果 transactionType=expense，categoryId 必须且只能从这些支出分类中选择：{{expense_categories}}。',
  '如果 transactionType=income，categoryId 必须且只能从这些收入分类中选择：{{income_categories}}。',
  '只返回 JSON，不要输出 Markdown、解释或额外文本。返回格式固定为 {"transactionType":"expense|income","amount":number,"merchantName":"...","occurredAt":"YYYY-MM-DD","categoryId":"...","note":"...","summary":"..."}。',
].join('\n');

const PICKUP_CODE_CAPTURE_PROMPT = [
  '你正在分析一张付款、收款或退款结果截图。',
  '今天的本地日期是 {{today_date}}。在推断 occurredAt 时优先使用这个日期；只有截图里明确出现其他日期时，才使用截图中的日期。',
  '你只能识别两种交易类型：expense 或 income。',
  '付款成功、消费支出、扣款成功等记为 expense。',
  '收款到账、退款到账、报销到账等记为 income。',
  'note 只写一条简短备注，包含原来需要放在摘要里的关键信息，不要再额外输出 summary。',
  '如果截图里出现取餐号、取餐码、餐号、柜号、口令等用于取餐的号码或短码，写入 pickupCode；没有就写空字符串。',
  '如果截图不足以确认是一笔有效入账记录，或者无法确认金额，就仍然只返回 JSON，并将 amount 设为 0，categoryId 设为空字符串，note 写明原因。',
  '如果截图里同时出现多笔支出记录，优先记录最新的一条，不要同时输出两条或多条记录。',
  '如果 transactionType=expense，categoryId 必须且只能从这些支出分类中选择：{{expense_categories}}。',
  '如果 transactionType=income，categoryId 必须且只能从这些收入分类中选择：{{income_categories}}。',
  '只返回 JSON，不要输出 Markdown、解释或额外文本。返回格式固定为 {"transactionType":"expense|income","amount":number,"merchantName":"...","occurredAt":"YYYY-MM-DD","categoryId":"...","note":"...","pickupCode":"..."}。',
].join('\n');

export const DEFAULT_CAPTURE_PROMPT = [
  '你正在分析一张付款、收款或退款结果截图。',
  '今天的本地日期是 {{today_date}}。在推断 occurredAt 时优先使用这个日期；只有截图里明确出现其他日期时，才使用截图中的日期。',
  '你只能识别两种交易类型：expense 或 income。',
  '付款成功、消费支出、扣款成功等记为 expense。',
  '收款到账、退款到账、报销到账等记为 income。',
  'note 只写一条简短备注，包含原来需要放在摘要里的关键信息，不要再额外输出 summary。',
  '如果截图里出现取餐号、取餐码、餐号、柜号、口令等用于取餐的号码或短码，写入 pickupCode；没有就写空字符串。',
  '如果截图显示“先用后付”“0元下单”“本次支付0元”等延后扣款场景，即使当前支付金额为0，只要能从订单应付金额、待扣金额、合计金额或商品成交价中确认后续实际需要扣款的金额，就将该金额作为 amount 并记为 expense；不要将 amount 设为0，也不要判定为无法确认金额。',
  '如果截图无法确认金额，就仍然只返回 JSON，并将 amount 设为 0，categoryId 设为空字符串，note 写明原因。',
  '如果截图里同时出现多笔支出记录，优先记录最新的一条，不要同时输出两条或多条记录。',
  '如果 transactionType=expense，categoryId 必须且只能从这些支出分类中选择：{{expense_categories}}。',
  '如果 transactionType=income，categoryId 必须且只能从这些收入分类中选择：{{income_categories}}。',
  '只返回 JSON，不要输出 Markdown、解释或额外文本。返回格式固定为 {"transactionType":"expense|income","amount":number,"merchantName":"...","occurredAt":"YYYY-MM-DD","categoryId":"...","note":"...","pickupCode":"..."}。',
].join('\n');

export const defaultLlmConfig = (): LLMConfig => ({
  apiKey: '',
  baseUrl: '',
  modelName: '',
  timeoutMs: 20000,
  capturePrompt: DEFAULT_CAPTURE_PROMPT,
});

export const defaultAutoBookkeepingSettings = (): AutoBookkeepingSettings => ({
  accessibilityEnabled: false,
  notificationPermissionGranted: false,
  lastCaptureAt: 0,
  lastError: '',
  paymentAutoCapture: true,
  rememberedPages: [],
});

const normalizeRememberedPages = (pages: unknown): RememberedCapturePage[] =>
  Array.isArray(pages)
    ? pages
        .filter((page): page is Record<string, unknown> => Boolean(page) && typeof page === 'object')
        .filter((page) => typeof page.key === 'string' && page.key !== '' && typeof page.packageName === 'string')
        .map((page) => ({
          key: page.key as string,
          packageName: page.packageName as string,
          activityName: typeof page.activityName === 'string' ? page.activityName : '',
          appLabel: typeof page.appLabel === 'string' && page.appLabel ? page.appLabel : (page.packageName as string),
          addedAt: typeof page.addedAt === 'number' ? page.addedAt : 0,
        }))
    : [];

export const defaultAppSettings = (): AppSettings => ({
  expenseAverageMonths: 1,
  fundQuoteSource: 'eastmoney',
});

export const buildDefaultSnapshot = (): WalletSnapshot => ({
  storeVersion: 1,
  migratedFromWebStorage: false,
  transactions: [],
  captureLogs: [],
  categories: DEFAULT_CATEGORIES,
  recurringProfiles: [],
  assetHoldings: [],
  assetQuoteCache: [],
  assetRecurringPlans: [],
  assetPerformanceHistory: [],
  assetTradeRecords: [],
  llmConfig: defaultLlmConfig(),
  appSettings: defaultAppSettings(),
  autoBookkeepingSettings: defaultAutoBookkeepingSettings(),
});

const normalizeLlmConfig = (llmConfig?: Partial<LLMConfig> | null): LLMConfig => {
  const defaults = defaultLlmConfig();
  const merged = llmConfig ?? {};
  const capturePrompt =
    typeof merged.capturePrompt === 'string' && merged.capturePrompt.trim().length > 0
      ? merged.capturePrompt
      : DEFAULT_CAPTURE_PROMPT;
  const normalizedCapturePrompt = capturePrompt.trim();

  return {
    apiKey: typeof merged.apiKey === 'string' ? merged.apiKey : defaults.apiKey,
    baseUrl: typeof merged.baseUrl === 'string' ? merged.baseUrl : defaults.baseUrl,
    modelName: typeof merged.modelName === 'string' ? merged.modelName : defaults.modelName,
    timeoutMs: typeof merged.timeoutMs === 'number' ? merged.timeoutMs : defaults.timeoutMs,
    capturePrompt:
      normalizedCapturePrompt === LEGACY_CAPTURE_PROMPT ||
      normalizedCapturePrompt === PREVIOUS_DEFAULT_CAPTURE_PROMPT ||
      normalizedCapturePrompt === SUMMARY_CAPTURE_PROMPT ||
      normalizedCapturePrompt === PICKUP_CODE_CAPTURE_PROMPT
        ? DEFAULT_CAPTURE_PROMPT
        : capturePrompt,
  };
};

const normalizeCaptureLogs = (captureLogs?: CaptureAttemptLog[] | null) =>
  Array.isArray(captureLogs)
    ? [...captureLogs].sort(
        (left, right) => new Date(right.capturedAt).getTime() - new Date(left.capturedAt).getTime(),
      )
    : [];

const normalizeAssetHoldings = (assetHoldings?: AssetHolding[] | null) =>
  Array.isArray(assetHoldings)
    ? assetHoldings.map((holding) => normalizeAssetHolding(holding)).filter((holding): holding is AssetHolding => Boolean(holding))
    : [];

const normalizeAssetQuotes = (assetQuotes?: AssetQuote[] | null) =>
  Array.isArray(assetQuotes)
    ? assetQuotes.map((quote) => normalizeAssetQuote(quote)).filter((quote): quote is AssetQuote => Boolean(quote))
    : [];

const normalizeAssetRecurringPlans = (assetRecurringPlans?: AssetRecurringPlan[] | null) =>
  Array.isArray(assetRecurringPlans)
    ? assetRecurringPlans
        .filter((plan) => plan && typeof plan.holdingId === 'string' && plan.holdingId)
        .map((plan) => ({
          id: typeof plan.id === 'string' && plan.id ? plan.id : `${plan.holdingId}-${Date.now()}`,
          holdingId: plan.holdingId,
          amount: typeof plan.amount === 'number' && Number.isFinite(plan.amount) ? Math.max(0, plan.amount) : 0,
          frequency: plan.frequency === 'daily' || plan.frequency === 'weekly' || plan.frequency === 'monthly' ? plan.frequency : 'monthly',
          startDate: typeof plan.startDate === 'string' && plan.startDate ? plan.startDate : new Date().toISOString().split('T')[0],
          nextDueDate: typeof plan.nextDueDate === 'string' && plan.nextDueDate ? plan.nextDueDate : new Date().toISOString().split('T')[0],
          enabled: typeof plan.enabled === 'boolean' ? plan.enabled : true,
          createdAt: typeof plan.createdAt === 'string' && plan.createdAt ? plan.createdAt : new Date().toISOString(),
          updatedAt: typeof plan.updatedAt === 'string' && plan.updatedAt ? plan.updatedAt : new Date().toISOString(),
        }))
    : [];

const normalizeAssetPerformanceHistory = (assetPerformanceHistory?: AssetPerformanceSnapshot[] | null) =>
  Array.isArray(assetPerformanceHistory)
    ? assetPerformanceHistory
        .map((snapshot) => normalizeAssetPerformanceSnapshot(snapshot))
        .filter((snapshot): snapshot is AssetPerformanceSnapshot => Boolean(snapshot))
        .sort((left, right) => left.date.localeCompare(right.date))
        .slice(-370)
    : [];

const normalizeAssetTradeRecords = (assetTradeRecords?: AssetTradeRecord[] | null) =>
  Array.isArray(assetTradeRecords)
    ? assetTradeRecords
        .filter((record) => record && typeof record.holdingId === 'string' && record.holdingId)
        .map((record) => {
          const shares = typeof record.shares === 'number' && Number.isFinite(record.shares) ? Math.max(0, record.shares) : 0;
          const amount = typeof record.amount === 'number' && Number.isFinite(record.amount) ? Math.max(0, record.amount) : 0;
          const createdAt = typeof record.createdAt === 'string' ? record.createdAt : '';
          const occurredAt = typeof record.occurredAt === 'string' && record.occurredAt
            ? record.occurredAt : createdAt || '1970-01-01';
          return {
            id: typeof record.id === 'string' && record.id ? record.id : `${record.holdingId}-${Date.now()}`,
            holdingId: record.holdingId,
            assetType: record.assetType === 'stock' ? 'stock' : 'fund',
            code: typeof record.code === 'string' ? record.code : '',
            name: typeof record.name === 'string' ? record.name : '',
            currency: record.currency === 'USD' ? 'USD' : record.currency === 'CNY' ? 'CNY' : undefined,
            tradeType:
              record.tradeType === 'sell' || record.tradeType === 'recurring' || record.tradeType === 'buy'
                ? record.tradeType
                : 'buy',
            source: record.source === 'recurring' ? 'recurring' : 'manual',
            status: record.status === 'pending' ? 'pending' : 'completed',
            inputMode: record.inputMode === 'shares' ? 'shares' : 'amount',
            recurringPlanId: typeof record.recurringPlanId === 'string' && record.recurringPlanId ? record.recurringPlanId : undefined,
            shares,
            amount,
            cashAmount: typeof record.cashAmount === 'number' && Number.isFinite(record.cashAmount) && record.cashAmount >= 0
              ? record.cashAmount : undefined,
            cashVoided: record.cashVoided === true ? true : undefined,
            price:
              typeof record.price === 'number' && Number.isFinite(record.price)
                ? Math.max(0, record.price)
                : shares > 0
                  ? amount / shares
                  : 0,
            occurredAt,
            createdAt: createdAt || occurredAt,
            settledAt:
              typeof record.settledAt === 'string' && record.settledAt ? record.settledAt : undefined,
            priceSource:
              record.priceSource === 'estimated' || record.priceSource === 'confirmed' || record.priceSource === 'manual'
                ? record.priceSource
                : undefined,
          } satisfies AssetTradeRecord;
        })
        .sort((left, right) => new Date(right.occurredAt).getTime() - new Date(left.occurredAt).getTime())
    : [];

const normalizeAutoBookkeepingSettings = (
  autoBookkeepingSettings?: Partial<AutoBookkeepingSettings> | Record<string, unknown> | null,
): AutoBookkeepingSettings => {
  const defaults = defaultAutoBookkeepingSettings();
  const merged = autoBookkeepingSettings ?? {};

  return {
    accessibilityEnabled:
      typeof merged.accessibilityEnabled === 'boolean' ? merged.accessibilityEnabled : defaults.accessibilityEnabled,
    notificationPermissionGranted:
      typeof merged.notificationPermissionGranted === 'boolean'
        ? merged.notificationPermissionGranted
        : defaults.notificationPermissionGranted,
    lastCaptureAt: typeof merged.lastCaptureAt === 'number' ? merged.lastCaptureAt : defaults.lastCaptureAt,
    lastError: typeof merged.lastError === 'string' ? merged.lastError : defaults.lastError,
    paymentAutoCapture:
      typeof merged.paymentAutoCapture === 'boolean' ? merged.paymentAutoCapture : defaults.paymentAutoCapture,
    rememberedPages: normalizeRememberedPages(merged.rememberedPages),
  };
};

const normalizeAppSettings = (appSettings?: Partial<AppSettings> | Record<string, unknown> | null): AppSettings => {
  const months = appSettings?.expenseAverageMonths;
  const fundQuoteSource = appSettings?.fundQuoteSource;
  const cashBalanceSetting = normalizeCashBalanceSetting(appSettings?.cashBalanceSetting);
  return {
    ...(cashBalanceSetting ? { cashBalanceSetting } : {}),
    expenseAverageMonths:
      typeof months === 'number' && Number.isInteger(months) ? Math.min(12, Math.max(1, months)) : 1,
    fundQuoteSource:
      fundQuoteSource === 'sina' ||
      fundQuoteSource === 'tencent' ||
      fundQuoteSource === 'legacy' ||
      fundQuoteSource === 'eastmoney'
        ? fundQuoteSource
        : 'eastmoney',
  };
};

const parseStoredValue = <T>(key: string, fallback: T): T => {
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

export const loadWebSnapshot = (): WalletSnapshot => {
  const pendingEnvelope = localStorage.getItem(SNAPSHOT_PENDING_KEY);
  const committedEnvelope = localStorage.getItem(SNAPSHOT_KEY);
  let values: Record<string, unknown> | null = null;
  if (pendingEnvelope) {
    try { values = parseSnapshotEnvelope(pendingEnvelope); } catch { /* Preserve a valid committed snapshot when staging was interrupted. */ }
  }
  if (!values && committedEnvelope) values = parseSnapshotEnvelope(committedEnvelope);
  if (values) {
    return normalizeSnapshot(Object.fromEntries(Object.entries(STORAGE_KEYS).map(([field, key]) => [field, values![key]])) as Partial<WalletSnapshot>);
  }
  if (pendingEnvelope || committedEnvelope) throw new Error('本地数据格式异常：snapshot');
  const snapshot = buildDefaultSnapshot();
  const storedCategories = parseStoredValue<Category[]>(STORAGE_KEYS.categories, snapshot.categories);

  return {
    ...snapshot,
    migratedFromWebStorage: true,
    transactions: parseStoredValue<Transaction[]>(STORAGE_KEYS.transactions, []),
    captureLogs: normalizeCaptureLogs(parseStoredValue<CaptureAttemptLog[]>(STORAGE_KEYS.captureLogs, [])),
    categories: mergeDefaultCategories(storedCategories),
    recurringProfiles: parseStoredValue<RecurringProfile[]>(STORAGE_KEYS.recurringProfiles, []),
    assetHoldings: normalizeAssetHoldings(parseStoredValue<AssetHolding[]>(STORAGE_KEYS.assetHoldings, [])),
    assetQuoteCache: normalizeAssetQuotes(parseStoredValue<AssetQuote[]>(STORAGE_KEYS.assetQuoteCache, [])),
    assetRecurringPlans: normalizeAssetRecurringPlans(parseStoredValue<AssetRecurringPlan[]>(STORAGE_KEYS.assetRecurringPlans, [])),
    assetPerformanceHistory: normalizeAssetPerformanceHistory(
      parseStoredValue<AssetPerformanceSnapshot[]>(STORAGE_KEYS.assetPerformanceHistory, []),
    ),
    assetTradeRecords: normalizeAssetTradeRecords(parseStoredValue<AssetTradeRecord[]>(STORAGE_KEYS.assetTradeRecords, [])),
    llmConfig: normalizeLlmConfig(parseStoredValue<Partial<LLMConfig>>(STORAGE_KEYS.llmConfig, {})),
    appSettings: normalizeAppSettings(parseStoredValue<Record<string, unknown>>(STORAGE_KEYS.appSettings, {})),
    autoBookkeepingSettings: normalizeAutoBookkeepingSettings(
      parseStoredValue<Record<string, unknown>>(STORAGE_KEYS.autoBookkeepingSettings, {}),
    ),
  };
};

const SNAPSHOT_KEY = 'smartwallet_snapshot_v2';
const SNAPSHOT_PENDING_KEY = 'smartwallet_snapshot_v2_pending';

const snapshotToStorage = (snapshot: WalletSnapshot): Record<(typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS], unknown> => ({
  [STORAGE_KEYS.transactions]: snapshot.transactions,
  [STORAGE_KEYS.captureLogs]: snapshot.captureLogs,
  [STORAGE_KEYS.categories]: snapshot.categories,
  [STORAGE_KEYS.recurringProfiles]: snapshot.recurringProfiles,
  [STORAGE_KEYS.assetHoldings]: snapshot.assetHoldings,
  [STORAGE_KEYS.assetQuoteCache]: snapshot.assetQuoteCache,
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
    if (!(key in values)) throw new Error(`本地数据格式异常：snapshot.${field}`);
    const value = values[key];
    const shouldBeArray = ['transactions', 'captureLogs', 'categories', 'recurringProfiles', 'assetHoldings',
      'assetQuoteCache', 'assetRecurringPlans', 'assetPerformanceHistory', 'assetTradeRecords'].includes(field);
    if (shouldBeArray ? !Array.isArray(value) : !value || typeof value !== 'object' || Array.isArray(value) ||
      (field === 'llmConfig' && (!('apiKey' in value) || typeof value.apiKey !== 'string')) ||
      (field === 'autoBookkeepingSettings' && typeof (value as Record<string, unknown>).paymentAutoCapture !== 'boolean')) {
      throw new Error(`本地数据格式异常：snapshot.${field}`);
    }
  }
  return values;
};

export const saveWebSnapshot = (snapshot: WalletSnapshot) => {
  const raw = JSON.stringify({ version: 2, values: snapshotToStorage(snapshot) });
  localStorage.setItem(SNAPSHOT_PENDING_KEY, raw);
  localStorage.setItem(SNAPSHOT_KEY, raw);
  localStorage.removeItem(SNAPSHOT_PENDING_KEY);
  // 维持旧版可读副本，完整快照已提交后再逐项更新兼容键。
  const legacyValues = snapshotToStorage(snapshot);
  try {
    for (const [key, value] of Object.entries(legacyValues)) localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The committed envelope is authoritative; an exhausted quota must not make a saved ledger appear failed.
  }
};

export const hasLegacyWebStorage = () =>
  localStorage.getItem(SNAPSHOT_KEY) !== null ||
  localStorage.getItem(SNAPSHOT_PENDING_KEY) !== null ||
  Object.values(STORAGE_KEYS).some((key) => localStorage.getItem(key) !== null);

export const normalizeSnapshot = (snapshot?: Partial<WalletSnapshot> | null): WalletSnapshot => {
  const defaults = buildDefaultSnapshot();
  const normalizedCategoryState = normalizeCategoryState({
    categories: snapshot?.categories ?? defaults.categories,
    transactions: snapshot?.transactions ?? defaults.transactions,
    recurringProfiles: snapshot?.recurringProfiles ?? defaults.recurringProfiles,
  });

  return {
    ...defaults,
    ...snapshot,
    transactions: normalizedCategoryState.transactions,
    captureLogs: normalizeCaptureLogs(snapshot?.captureLogs ?? defaults.captureLogs),
    categories: normalizedCategoryState.categories,
    recurringProfiles: normalizedCategoryState.recurringProfiles,
    assetHoldings: normalizeAssetHoldings(snapshot?.assetHoldings ?? defaults.assetHoldings),
    assetQuoteCache: normalizeAssetQuotes(snapshot?.assetQuoteCache ?? defaults.assetQuoteCache),
    assetRecurringPlans: normalizeAssetRecurringPlans(snapshot?.assetRecurringPlans ?? defaults.assetRecurringPlans),
    assetPerformanceHistory: normalizeAssetPerformanceHistory(
      snapshot?.assetPerformanceHistory ?? defaults.assetPerformanceHistory,
    ),
    assetTradeRecords: normalizeAssetTradeRecords(snapshot?.assetTradeRecords ?? defaults.assetTradeRecords),
    llmConfig: normalizeLlmConfig(snapshot?.llmConfig ?? {}),
    appSettings: normalizeAppSettings(snapshot?.appSettings ?? {}),
    autoBookkeepingSettings: normalizeAutoBookkeepingSettings(snapshot?.autoBookkeepingSettings ?? {}),
  };
};

export const loadNativeSnapshot = async () => {
  const snapshot = normalizeSnapshot(await WalletData.loadSnapshot());
  setNativeAccountId(snapshot.cloudAccountId ?? 'local');
  return snapshot;
};

export const saveNativeSnapshot = async (snapshot: WalletSnapshot, mode: "mutate" | "append" = "mutate") =>
  normalizeSnapshot(await WalletData.saveSnapshot({ accountId: getNativeAccountId(), snapshot, mode }));

export const saveNativeTransaction = async (transaction: Transaction) =>
  normalizeSnapshot(await WalletData.upsertTransaction({ accountId: getNativeAccountId(), transaction }));

export const deleteNativeTransaction = async (id: string) =>
  normalizeSnapshot(await WalletData.deleteTransaction({ accountId: getNativeAccountId(), id }));

export const replaceNativeTransactions = async (transactions: Transaction[]) =>
  normalizeSnapshot(await WalletData.replaceTransactions({ accountId: getNativeAccountId(), transactions }));

export const saveNativeCategory = async (category: Category) =>
  normalizeSnapshot(await WalletData.upsertCategory({ accountId: getNativeAccountId(), category }));

export const saveNativeLlmConfig = async (llmConfig: LLMConfig) =>
  normalizeSnapshot(await WalletData.saveLlmConfig({ accountId: getNativeAccountId(), llmConfig }));

export const saveNativeAssetHolding = async (assetHolding: AssetHolding) =>
  normalizeSnapshot(await WalletData.upsertAssetHolding({ accountId: getNativeAccountId(), assetHolding }));

export const deleteNativeAssetHolding = async (id: string) =>
  normalizeSnapshot(await WalletData.deleteAssetHolding({ accountId: getNativeAccountId(), id }));

export const updateNativeAssetTradeCash = async (id: string, cashAmount: number | null) =>
  normalizeSnapshot(await WalletData.updateAssetTradeCash({ accountId: getNativeAccountId(), id, cashAmount }));

export const saveNativeAssetRecurringPlan = async (assetRecurringPlan: AssetRecurringPlan) =>
  normalizeSnapshot(await WalletData.upsertAssetRecurringPlan({ accountId: getNativeAccountId(), assetRecurringPlan }));

export const deleteNativeAssetRecurringPlan = async (id: string) =>
  normalizeSnapshot(await WalletData.deleteAssetRecurringPlan({ accountId: getNativeAccountId(), id }));

export const syncNativeAssetQuotes = async (assetHoldings: AssetHolding[], fundQuoteSource: FundQuoteSource) => {
  const result = await WalletData.syncAssetQuotes({ accountId: getNativeAccountId(), assetHoldings, fundQuoteSource });
  return normalizeAssetQuotes(result.quotes);
};

export const syncNativeWeeklyAssetQuotes = async (
  assetHoldings: AssetHolding[],
  fundQuoteSource: FundQuoteSource,
  weekEnd: string,
  needsUsdCashRate = false,
) => {
  const result = await WalletData.syncWeeklyAssetQuotes({
    accountId: getNativeAccountId(),
    assetHoldings,
    fundQuoteSource,
    weekEnd,
    needsUsdCashRate,
  });
  return normalizeAssetQuotes(result.quotes);
};

export const syncNativeFundQuoteForTradeDate = async (
  holding: AssetHolding,
  tradeDate: string,
  fundQuoteSource: FundQuoteSource,
) => {
  const result = await WalletData.syncFundQuoteForTradeDate({ accountId: getNativeAccountId(), holding, tradeDate, fundQuoteSource });
  return result.quote ? normalizeAssetQuotes([result.quote])[0] ?? null : null;
};

export const testNativeFundQuoteSource = async (
  source: FundQuoteSourceOption,
  code: string,
  name: string,
): Promise<FundQuoteSourceTestResult> => WalletData.testFundQuoteSource({ accountId: getNativeAccountId(), source, code, name });

export const analyzeNativeAssetScreenshot = async (imageBase64: string): Promise<AssetScreenshotAnalysisResult> =>
  WalletData.analyzeAssetScreenshot({ accountId: getNativeAccountId(), imageBase64 });

export const syncWebAssetQuotes = async (
  assetHoldings: AssetHolding[],
  fundQuoteSource: FundQuoteSource = 'eastmoney',
) => {
  const syncedAt = new Date().toISOString();
  const quotes: AssetQuote[] = [];
  const stocks = assetHoldings.filter((holding) => holding.assetType === 'stock');
  const funds = assetHoldings.filter((holding) => holding.assetType === 'fund');

  if (stocks.length > 0 || assetHoldings.length > 0) {
    const stockTargets = stocks.map((holding) => holding.market === 'us' ? `us${holding.code}` : `${holding.market}${holding.code}`);
    const query = [...stockTargets, 'sh000001'].join(',');
    const response = await fetch(`https://qt.gtimg.cn/q=${encodeURIComponent(query)}`);
    quotes.push(...parseTencentStockQuoteResponse(await response.text(), syncedAt));
  }

  if (assetHoldings.some((holding) => getAssetCurrency(holding) === 'USD')) {
    const response = await fetch('https://wallet.kaida.sbs/api/v1/market/exchange-rate?base=USD&quote=CNY');
    const quote = parseUsdCnyRateResponse(await response.text(), syncedAt);
    if (quote) {
      quotes.push(quote);
    }
  }

  for (const holding of funds) {
    let quote: AssetQuote | null = null;
    if (fundQuoteSource === 'legacy') {
      const response = await fetch(`https://fundgz.1234567.com.cn/js/${holding.code}.js?rt=${Date.now()}`);
      quote = parseFundQuoteResponse(await response.text(), syncedAt);
    } else if (fundQuoteSource === 'sina') {
      const response = await fetch(
        `https://stock.finance.sina.com.cn/fundInfo/api/openapi.php/CaihuiFundInfoService.getNav?symbol=${holding.code}&page=1&num=2`,
      );
      quote = parseSinaFundQuoteResponse(await response.text(), holding.code, holding.name, syncedAt);
    } else if (fundQuoteSource === 'tencent') {
      const response = await fetch(`https://qt.gtimg.cn/q=jj${holding.code}`);
      const content = new TextDecoder('gbk').decode(await response.arrayBuffer());
      quote = parseTencentFundQuoteResponse(content, holding.code, holding.name, syncedAt);
    } else {
      const response = await fetch(
        `https://api.fund.eastmoney.com/f10/lsjz?fundCode=${holding.code}&pageIndex=1&pageSize=2`,
      );
      quote = parseEastmoneyFundQuoteResponse(await response.text(), holding.code, holding.name, syncedAt);
    }
    if (quote) {
      quotes.push(quote);
    }
  }

  return normalizeAssetQuotes(quotes);
};

export const syncWebFundQuoteForTradeDate = async (
  holding: AssetHolding,
  tradeDate: string,
  fundQuoteSource: FundQuoteSource,
): Promise<AssetQuote | null> => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tradeDate) || !['sina', 'eastmoney'].includes(fundQuoteSource)) return null;
  const endDate = shiftDateKey(tradeDate, 14);
  const url = fundQuoteSource === 'sina'
    ? `https://stock.finance.sina.com.cn/fundInfo/api/openapi.php/CaihuiFundInfoService.getNav?symbol=${holding.code}&datefrom=${tradeDate}&dateto=${endDate}&page=1&num=100`
    : `https://api.fund.eastmoney.com/f10/lsjz?fundCode=${holding.code}&pageIndex=1&pageSize=100&startDate=${tradeDate}&endDate=${endDate}`;
  const response = await fetch(url);
  if (!response.ok) return null;
  const payload = await response.json() as {
    result?: { data?: { data?: { fbrq?: string; jjjz?: string }[] } };
    Data?: { LSJZList?: { FSRQ?: string; DWJZ?: string }[] };
  };
  const rows: { date: string; price: number }[] = fundQuoteSource === 'sina'
    ? (payload.result?.data?.data ?? []).map(row => ({ date: (row.fbrq ?? '').split(' ')[0], price: Number(row.jjjz) }))
    : (payload.Data?.LSJZList ?? []).map(row => ({ date: row.FSRQ ?? '', price: Number(row.DWJZ) }));
  const nav = selectFundNavForTradeDate(rows, tradeDate, endDate);
  if (!nav) return null;
  return {
    assetType: 'fund', code: holding.code, name: holding.name, price: nav.price, changePercent: 0,
    quoteTime: nav.date, source: fundQuoteSource === 'sina' ? 'sina-fund' : 'eastmoney-f10',
    syncedAt: new Date().toISOString(), currency: 'CNY', priceSource: 'confirmed',
    confirmedPrice: nav.price, confirmedDate: nav.date,
  };
};

const shiftDateKey = (dateKey: string, days: number) => {
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().split('T')[0];
};

const pickWeeklyClose = (rows: { date: string; price: number }[], weekEnd: string, previousWeekEnd: string) => {
  const valid = rows
    .filter((row) => row.price > 0 && /^\d{4}-\d{2}-\d{2}$/.test(row.date) && row.date <= weekEnd)
    .sort((left, right) => left.date.localeCompare(right.date));
  const latest = valid.at(-1);
  const previous = valid.filter((row) => row.date <= previousWeekEnd).at(-1);
  if (!latest) {
    return null;
  }
  return {
    date: latest.date,
    price: latest.price,
    changePercent: previous ? ((latest.price - previous.price) / previous.price) * 100 : 0,
  };
};

const fetchWebKline = async (symbol: string, startDate: string, weekEnd: string) => {
  const response = await fetch(
    `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${encodeURIComponent(`${symbol},day,${startDate},${weekEnd},40,`)}`,
  );
  const payload = await response.json() as { data?: Record<string, { day?: string[][]; qt?: Record<string, string[]> }> };
  return payload.data?.[symbol];
};

export const syncWebWeeklyAssetQuotes = async (
  assetHoldings: AssetHolding[],
  fundQuoteSource: FundQuoteSource = 'eastmoney',
  weekEnd: string,
  needsUsdCashRate = false,
) => {
  const syncedAt = new Date().toISOString();
  const startDate = shiftDateKey(weekEnd, -40);
  const previousWeekEnd = shiftDateKey(weekEnd, -7);
  const quotes: AssetQuote[] = [];
  const klineTargets = [
    ...assetHoldings
      .filter((holding) => holding.assetType === 'stock')
      .map((holding) => ({
        holding,
        symbol: holding.market === 'us' ? `us${holding.code}` : `${holding.market === 'sh' ? 'sh' : 'sz'}${holding.code}`,
      })),
    ...(assetHoldings.length ? [{ holding: null, symbol: 'sh000001' }] : []),
  ];

  for (const { holding, symbol } of klineTargets) {
    try {
      let resolvedSymbol = symbol;
      let item = await fetchWebKline(symbol, startDate, weekEnd);
      if (!item?.day?.length && symbol.startsWith('us') && item?.qt?.[symbol]?.[2]) {
        resolvedSymbol = `us${item.qt[symbol][2]}`;
        item = await fetchWebKline(resolvedSymbol, startDate, weekEnd);
      }
      const close = pickWeeklyClose(
        (item?.day ?? []).map((row) => ({ date: row[0], price: Number(row[2]) })),
        weekEnd,
        previousWeekEnd,
      );
      if (!close) {
        continue;
      }
      quotes.push({
        assetType: holding ? 'stock' : 'index',
        code: holding ? holding.code : '000001',
        name: item?.qt?.[resolvedSymbol]?.[1] ?? holding?.name ?? '',
        price: close.price,
        changePercent: close.changePercent,
        quoteTime: close.date,
        source: holding ? `tencent-${holding.market}` : 'tencent-index-sh',
        syncedAt,
        currency: holding ? getAssetCurrency(holding) : 'CNY',
        periodEnd: weekEnd,
      });
    } catch (error) {
      console.error('Failed to fetch weekly quote', symbol, error);
    }
  }

  for (const holding of assetHoldings.filter((item) => item.assetType === 'fund')) {
    try {
      let rows: { date: string; price: number }[];
      if (fundQuoteSource === 'sina') {
        const response = await fetch(
          `https://stock.finance.sina.com.cn/fundInfo/api/openapi.php/CaihuiFundInfoService.getNav?symbol=${holding.code}&datefrom=${startDate}&dateto=${weekEnd}&page=1&num=40`,
        );
        const payload = await response.json() as { result?: { data?: { data?: { fbrq?: string; jjjz?: string }[] } } };
        rows = (payload.result?.data?.data ?? []).map((row) => ({ date: (row.fbrq ?? '').split(' ')[0], price: Number(row.jjjz) }));
      } else {
        const response = await fetch(
          `https://api.fund.eastmoney.com/f10/lsjz?fundCode=${holding.code}&pageIndex=1&pageSize=40&startDate=${startDate}&endDate=${weekEnd}`,
        );
        const payload = await response.json() as { Data?: { LSJZList?: { FSRQ?: string; DWJZ?: string }[] } };
        rows = (payload.Data?.LSJZList ?? []).map((row) => ({ date: row.FSRQ ?? '', price: Number(row.DWJZ) }));
      }
      const close = pickWeeklyClose(rows, weekEnd, previousWeekEnd);
      if (!close) {
        continue;
      }
      quotes.push({
        assetType: 'fund',
        code: holding.code,
        name: holding.name,
        price: close.price,
        changePercent: close.changePercent,
        quoteTime: close.date,
        source: fundQuoteSource === 'sina' ? 'sina-fund' : 'eastmoney-f10',
        syncedAt,
        currency: 'CNY',
        priceSource: 'confirmed',
        confirmedPrice: close.price,
        confirmedDate: close.date,
        periodEnd: weekEnd,
      });
    } catch (error) {
      console.error('Failed to fetch weekly fund quote', holding.code, error);
    }
  }

  if (needsUsdCashRate || assetHoldings.some((holding) => getAssetCurrency(holding) === 'USD')) {
    try {
      const response = await fetch(`https://api.frankfurter.dev/v2/rate/USD/CNY?date=${weekEnd}`);
      const quote = parseUsdCnyRateResponse(await response.text(), syncedAt);
      if (quote) {
        quotes.push({ ...quote, source: 'frankfurter', periodEnd: weekEnd });
      }
    } catch (error) {
      console.error('Failed to fetch weekly exchange rate', error);
    }
  }

  return normalizeAssetQuotes(quotes);
};

export const getNativeAutoBookkeepingStatus = async () => {
  if (!isAndroidNative()) {
    return defaultAutoBookkeepingSettings();
  }

  return {
    ...defaultAutoBookkeepingSettings(),
    ...(await ScreenCaptureBookkeeping.getStatus()),
  };
};

export const openNativeAccessibilitySettings = async () => {
  if (!isAndroidNative()) {
    return defaultAutoBookkeepingSettings();
  }

  return {
    ...defaultAutoBookkeepingSettings(),
    ...(await ScreenCaptureBookkeeping.openAccessibilitySettings()),
  };
};

export const setNativePaymentAutoCapture = async (enabled: boolean) => {
  if (!isAndroidNative()) {
    return { ...defaultAutoBookkeepingSettings(), paymentAutoCapture: enabled };
  }

  return {
    ...defaultAutoBookkeepingSettings(),
    ...(await ScreenCaptureBookkeeping.setPaymentAutoCapture({ enabled })),
  };
};

export const removeNativeRememberedPage = async (key: string) => {
  if (!isAndroidNative()) {
    return defaultAutoBookkeepingSettings();
  }

  return normalizeAutoBookkeepingSettings(await ScreenCaptureBookkeeping.removeRememberedPage({ key }));
};

export const captureNativeNow = async () => {
  if (!isAndroidNative()) {
    return defaultAutoBookkeepingSettings();
  }

  return {
    ...defaultAutoBookkeepingSettings(),
    ...(await ScreenCaptureBookkeeping.captureNow()),
  };
};

export const retryNativeCaptureLog = async (logId: string) => {
  if (!isAndroidNative()) {
    return defaultAutoBookkeepingSettings();
  }

  return {
    ...defaultAutoBookkeepingSettings(),
    ...(await ScreenCaptureBookkeeping.retryCaptureLog({ logId })),
  };
};

export const testNativeModelConfig = async (): Promise<LLMConfigTestResult> => {
  if (!isAndroidNative()) {
    return {
      ok: false,
      message: '当前环境不支持原生模型测试',
      elapsedMs: 0,
      httpStatus: 0,
      endpoint: '',
      modelName: '',
      assistantReplyRaw: '',
      responseBodyRaw: '',
      failureStage: 'platform',
    };
  }

  const result = await ScreenCaptureBookkeeping.testModelConfig();
  return {
    ok: false,
    message: '',
    elapsedMs: 0,
    httpStatus: 0,
    endpoint: '',
    modelName: '',
    assistantReplyRaw: '',
    responseBodyRaw: '',
    failureStage: '',
    ...result,
  };
};

export const consumePendingNativeDeepLink = async () => {
  if (!isAndroidNative()) {
    return '';
  }

  const { url } = await ScreenCaptureBookkeeping.consumePendingDeepLink();
  return url ?? '';
};

export const isNativeIgnoringBatteryOptimizations = async (): Promise<boolean> => {
  if (!isAndroidNative()) {
    return true;
  }

  const { ignoring } = await ScreenCaptureBookkeeping.isIgnoringBatteryOptimizations();
  return ignoring;
};

export const requestNativeIgnoreBatteryOptimization = async (): Promise<boolean> => {
  if (!isAndroidNative()) {
    return true;
  }

  await ScreenCaptureBookkeeping.requestIgnoreBatteryOptimization();
  return isNativeIgnoringBatteryOptimizations();
};

export const addNativeCaptureListener = async (
  listener: (transaction?: Transaction) => void,
): Promise<PluginListenerHandle | null> => {
  if (!isAndroidNative()) {
    return null;
  }

  return ScreenCaptureBookkeeping.addListener('captureRecorded', ({ transaction }) => listener(transaction));
};

export const addNativeStatusListener = async (
  listener: (status?: AutoBookkeepingSettings) => void,
): Promise<PluginListenerHandle | null> => {
  if (!isAndroidNative()) {
    return null;
  }

  return ScreenCaptureBookkeeping.addListener('statusChanged', ({ status }) => listener(status));
};

export const addNativeDeepLinkListener = async (
  listener: (url?: string) => void,
): Promise<PluginListenerHandle | null> => {
  if (!isAndroidNative()) {
    return null;
  }

  return ScreenCaptureBookkeeping.addListener('deepLinkReceived', ({ url }) => listener(url));
};
