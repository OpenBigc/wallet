import { getNativeAccountId } from './services/nativeScope';
import { refreshPortfolio } from './services/weeklyPortfolio';
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LayoutDashboard, PieChart, Plus, BarChart3, Settings as SettingsIcon } from 'lucide-react';
import { v4 as uuidv4 } from 'uuid';

import {
  AppTab,
  AppSettings,
  AssetHolding,
  AssetImportCandidate,
  AssetRecurringPlan,
  AssetTradeRecord,
  Category,
  FundQuoteSourceOption,
  FundQuoteSourceTestResult,
  LLMConfig,
  LLMConfigTestResult,
  Transaction,
  WalletBackupData,
  WalletSnapshot,
} from './types';
const Dashboard = lazy(() => import('./components/Dashboard'));
const Stats = lazy(() => import('./components/Stats'));
const Analysis = lazy(() => import('./components/Analysis'));
import AddTransaction from './components/AddTransaction';
const Settings = lazy(() => import('./components/Settings'));
import AppUpdate from './components/AppUpdate';
import {
  deleteNativeTransaction,
  hasLegacyWebStorage,
  isAndroidNative,
  loadNativeSnapshot,
  loadWebSnapshot,
  normalizeSnapshot,
  openNativeAccessibilitySettings,
  setNativePaymentAutoCapture,
  removeNativeRememberedPage,
  saveNativeCategory,
  saveNativeLlmConfig,
  saveNativeSnapshot,
  saveNativeTransaction,
  saveWebSnapshot,
  testNativeModelConfig,
  retryNativeCaptureLog,
  analyzeNativeAssetScreenshot,
  deleteNativeAssetHolding,
  deleteNativeAssetRecurringPlan,
  saveNativeAssetHolding,
  saveNativeAssetRecurringPlan,
  syncNativeAssetQuotes,
  syncNativeFundQuoteForTradeDate,
  syncNativeWeeklyAssetQuotes,
  syncWebAssetQuotes,
  syncWebFundQuoteForTradeDate,
  syncWebWeeklyAssetQuotes,
  testNativeFundQuoteSource,
  updateNativeAssetTradeCash,
} from './services/walletStore';
import { mergeBackupData } from './services/dataBackup';
import { calculateCashBalance } from './services/cashBalance';
import { getExternalBills } from './services/externalBills';
import { Cloud, getCloudStatus } from './services/cloudSync';
import { useWalletState } from './hooks/useWalletState';
import { useWalletInitialization } from './hooks/useWalletInitialization';
import {
  getAssetCurrency,
  normalizeAssetImportCandidate,
  planAssetScreenshotChanges,
  summarizeAssetScreenshotChanges,
  toLocalDateKey,
} from './services/assetEngine';
import { processAssetRecurringPlans as processAssetRecurringPlansService } from './services/assetSettlement';

const App: React.FC = () => {
  const runningInAndroid = isAndroidNative();
  const [activeTab, setActiveTab] = useState<AppTab>(AppTab.DASHBOARD);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [pendingEditTransactionId, setPendingEditTransactionId] = useState('');

  const webAssetRevision = useRef(0);
  const onSnapshotApplied = useCallback(() => {
    webAssetRevision.current += 1;
  }, []);
  const {
    transactions, setTransactions, captureLogs, categories, recurringProfiles,
    assetHoldings, setAssetHoldings, assetQuoteCache, setAssetQuoteCache,
    assetRecurringPlans, setAssetRecurringPlans, assetPerformanceHistory, setAssetPerformanceHistory,
    assetTradeRecords, setAssetTradeRecords, setPortfolioJournal,
    llmConfig, setLlmConfig, appSettings, autoBookkeepingSettings, setAutoBookkeepingSettings,
    isInitialized, setIsInitialized, storageError, setStorageError, isHydratingRef,
    llmConfigSaveRequestRef, llmConfigPendingRef, hasLoadedRef, applySnapshot, buildCurrentSnapshot,
  } = useWalletState(onSnapshotApplied);
  const externalBills = useMemo(() => getExternalBills(transactions, assetTradeRecords), [transactions, assetTradeRecords]);
  const cashBalance = useMemo(
    () => calculateCashBalance(transactions, assetTradeRecords, appSettings.cashBalanceSetting),
    [transactions, assetTradeRecords, appSettings.cashBalanceSetting],
  );
  const syncingAssetsRef = useRef(false);
  const [assetSyncNotice, setAssetSyncNotice] = useState('');

  const getTodayKey = () => toLocalDateKey(new Date());

  const refreshNativeSnapshot = useCallback(async (signal?: AbortSignal) => {
    const snapshot = normalizeSnapshot(await loadNativeSnapshot());
    if (!signal?.aborted) applySnapshot(snapshot);
  }, [applySnapshot]);

  const mergeWithLegacyWebStorage = useCallback(
    async (nativeSnapshot: WalletSnapshot) => {
      if (!hasLegacyWebStorage() || nativeSnapshot.migratedFromWebStorage) {
        return nativeSnapshot;
      }

      const webSnapshot = loadWebSnapshot();
      const migratedSnapshot = normalizeSnapshot({
        ...nativeSnapshot,
        transactions: webSnapshot.transactions.length ? webSnapshot.transactions : nativeSnapshot.transactions,
        categories: webSnapshot.categories.length ? webSnapshot.categories : nativeSnapshot.categories,
        recurringProfiles: webSnapshot.recurringProfiles.length ? webSnapshot.recurringProfiles : nativeSnapshot.recurringProfiles,
        assetHoldings: webSnapshot.assetHoldings.length ? webSnapshot.assetHoldings : nativeSnapshot.assetHoldings,
        assetQuoteCache: webSnapshot.assetQuoteCache.length ? webSnapshot.assetQuoteCache : nativeSnapshot.assetQuoteCache,
        assetRecurringPlans: webSnapshot.assetRecurringPlans.length ? webSnapshot.assetRecurringPlans : nativeSnapshot.assetRecurringPlans,
        assetPerformanceHistory: webSnapshot.assetPerformanceHistory.length
          ? webSnapshot.assetPerformanceHistory
          : nativeSnapshot.assetPerformanceHistory,
        assetTradeRecords: webSnapshot.assetTradeRecords.length
          ? webSnapshot.assetTradeRecords
          : nativeSnapshot.assetTradeRecords,
        llmConfig: webSnapshot.llmConfig,
        appSettings: webSnapshot.appSettings,
        migratedFromWebStorage: true,
        autoBookkeepingSettings: {
          ...nativeSnapshot.autoBookkeepingSettings,
          ...webSnapshot.autoBookkeepingSettings,
        },
      });

      return saveNativeSnapshot(migratedSnapshot);
    },
    [],
  );

  const processAssetRecurringPlans = useCallback(
    (snapshot: WalletSnapshot): Promise<{ snapshot: WalletSnapshot; hasUpdates: boolean }> =>
      processAssetRecurringPlansService(snapshot, {
        today: getTodayKey(),
        normalize: normalizeSnapshot,
        fetchQuote: async (holding) => {
          try {
            const quotes = runningInAndroid
              ? await syncNativeAssetQuotes([holding], snapshot.appSettings.fundQuoteSource)
              : await syncWebAssetQuotes([holding], snapshot.appSettings.fundQuoteSource);
            return quotes.find((item) => item.assetType === holding.assetType && item.code === holding.code) ?? null;
          } catch {
            return null;
          }
        },
        fetchHistoricalQuote: async (holding, date) => {
          try {
            return runningInAndroid
              ? await syncNativeFundQuoteForTradeDate(holding, date, snapshot.appSettings.fundQuoteSource)
              : await syncWebFundQuoteForTradeDate(holding, date, snapshot.appSettings.fundQuoteSource);
          } catch {
            return null;
          }
        },
      }),
    [runningInAndroid],
  );

  const resolveSnapshotOnLoad = useCallback(
    async (snapshot: WalletSnapshot) => {
      const assetRecurringResult = await processAssetRecurringPlans(snapshot);
      if (!assetRecurringResult.hasUpdates) {
        return snapshot;
      }

      if (runningInAndroid) {
        return saveNativeSnapshot(assetRecurringResult.snapshot);
      }

      saveWebSnapshot(assetRecurringResult.snapshot);
      return assetRecurringResult.snapshot;
    },
    [processAssetRecurringPlans, runningInAndroid],
  );

  const queueDeepLink = useCallback((url?: string) => {
    if (!url) {
      return;
    }

    const match = url.match(/^smartwallet:\/\/transaction\/([^/]+)\/edit$/i);
    if (match?.[1]) {
      setPendingEditTransactionId(decodeURIComponent(match[1]));
      setActiveTab(AppTab.DASHBOARD);
      return;
    }

    if (/^smartwallet:\/\/assets\/?$/i.test(url)) {
      setActiveTab(AppTab.ANALYSIS);
    }
  }, []);

  const openTransactionDetails = useCallback(
    async (transaction: Transaction) => {
      let transactionToOpen = transaction;

      if (transaction.needsReview) {
        const reviewedTransaction: Transaction = {
          ...transaction,
          needsReview: false,
          updatedAt: new Date().toISOString(),
        };

        try {
          if (runningInAndroid) {
            const nextSnapshot = await saveNativeTransaction(reviewedTransaction);
            applySnapshot(nextSnapshot);
            transactionToOpen =
              nextSnapshot.transactions.find((item) => item.id === reviewedTransaction.id) ?? reviewedTransaction;
          } else {
            const nextSnapshot = normalizeSnapshot({
              ...buildCurrentSnapshot(),
              transactions: transactions.map((item) => (item.id === reviewedTransaction.id ? reviewedTransaction : item)),
            });
            applySnapshot(nextSnapshot);
            transactionToOpen =
              nextSnapshot.transactions.find((item) => item.id === reviewedTransaction.id) ?? reviewedTransaction;
          }
        } catch (error) {
          console.error('Failed to clear review state before opening transaction', error);
        }
      }

      setEditingTransaction(transactionToOpen);
      setIsAddModalOpen(true);
    },
    [applySnapshot, buildCurrentSnapshot, runningInAndroid, transactions],
  );

  useWalletInitialization({
    runningInAndroid,
    applySnapshot,
    mergeWithLegacyWebStorage,
    resolveSnapshotOnLoad,
    refreshNativeSnapshot,
    queueDeepLink,
    setAutoBookkeepingSettings,
    setIsAddModalOpen,
    setEditingTransaction,
    setPendingEditTransactionId,
    setIsInitialized,
    setStorageError,
    isHydratingRef,
  });

  useEffect(() => {
    if (!pendingEditTransactionId) {
      return;
    }

    const targetTransaction = transactions.find((transaction) => transaction.id === pendingEditTransactionId);
    if (!targetTransaction) {
      return;
    }

    setPendingEditTransactionId('');
    if (externalBills.includes(targetTransaction)) void openTransactionDetails(targetTransaction);
  }, [externalBills, openTransactionDetails, pendingEditTransactionId, transactions]);

  useEffect(() => {
    if (!assetSyncNotice) {
      return;
    }

    const timer = window.setTimeout(() => {
      setAssetSyncNotice('');
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [assetSyncNotice]);

  useEffect(() => {
    if (!isInitialized || !hasLoadedRef.current || isHydratingRef.current || runningInAndroid) {
      return;
    }

    saveWebSnapshot(buildCurrentSnapshot());
  }, [buildCurrentSnapshot, isInitialized, runningInAndroid]);

  const handleAddTransaction = async (data: Omit<Transaction, 'id'>, id: string) => {
    const now = new Date().toISOString();
    const newTransaction: Transaction = {
      id,
      createdBy: 'manual',
      createdAt: now,
      updatedAt: now,
      ...data,
    };

    if (runningInAndroid) {
      applySnapshot(await saveNativeTransaction(newTransaction));
      return;
    }

    setTransactions((previous) => {
      const existing = previous.find(transaction => transaction.id === id);
      const transaction = existing ? { ...newTransaction, createdAt: existing.createdAt } : newTransaction;
      return [transaction, ...previous.filter(item => item.id !== id)];
    });
  };

  const handleUpdateTransaction = async (id: string, data: Partial<Transaction>) => {
    const originalTransaction = transactions.find((transaction) => transaction.id === id);
    if (!originalTransaction) {
      return;
    }

    const updatedTransaction: Transaction = {
      ...originalTransaction,
      ...data,
      createdAt: originalTransaction.createdAt,
      updatedAt: new Date().toISOString(),
    };

    if (runningInAndroid) {
      applySnapshot(await saveNativeTransaction(updatedTransaction));
      return;
    }

    setTransactions((previous) =>
      previous.map((transaction) => (transaction.id === id ? updatedTransaction : transaction)),
    );
  };

  const handleEditRequest = (transaction: Transaction) => {
    void openTransactionDetails(transaction);
  };

  const handleCloseAddModal = () => {
    setIsAddModalOpen(false);
    setEditingTransaction(null);
  };

  const handleDeleteTransaction = async (id: string) => {
    if (!window.confirm('确认删除？')) {
      return;
    }

    if (runningInAndroid) {
      applySnapshot(await deleteNativeTransaction(id));
      return;
    }

    setTransactions((previous) => previous.filter((transaction) => transaction.id !== id));
  };

  const handleAddCategory = async (category: Category) => {
    if (runningInAndroid) {
      applySnapshot(await saveNativeCategory(category));
      return;
    }

    applySnapshot(
      normalizeSnapshot({
        ...buildCurrentSnapshot(),
        categories: [...categories, category],
      }),
    );
  };

  const handleImportBackup = async (importedData: WalletBackupData, mode: 'append' | 'overwrite') => {
    if (runningInAndroid && mode === 'overwrite' && (await getCloudStatus()).loggedIn) {
      const ticket = await Cloud.prepareRestore();
      if (!window.confirm('将替换此账户所有设备的账本。继续？')) return;
      await Cloud.restore({ticket, data: importedData});
      await refreshNativeSnapshot();
      alert('恢复完成');
      return;
    }
    if (mode === 'overwrite' && !window.confirm('将替换本机账本。继续？')) return;

    const mergedData = mergeBackupData(
      {
        transactions,
        categories,
        recurringProfiles,
        assetHoldings,
        assetRecurringPlans,
        assetPerformanceHistory,
        assetTradeRecords,
      },
      importedData,
      mode,
    );

    const nextSnapshot = normalizeSnapshot({
      ...buildCurrentSnapshot(),
      transactions: mergedData.transactions,
      categories: mergedData.categories,
      recurringProfiles: mergedData.recurringProfiles,
      assetHoldings: mergedData.assetHoldings,
      assetRecurringPlans: mergedData.assetRecurringPlans,
      assetPerformanceHistory: mergedData.assetPerformanceHistory,
      assetTradeRecords: mergedData.assetTradeRecords,
    });

    if (runningInAndroid) {
      applySnapshot(await saveNativeSnapshot(nextSnapshot, 'append'));
    } else {
      applySnapshot(nextSnapshot);
    }

    alert(
      mode === 'overwrite'
        ? `成功恢复 ${mergedData.transactions.length} 条交易和 ${mergedData.assetHoldings.length} 个持仓。`
        : `成功追加 ${importedData.transactions.length} 条交易和 ${importedData.assetHoldings.length} 个持仓。`,
    );
  };

  const handleUpdateLLMConfig = async (config: LLMConfig) => {
    setLlmConfig(config);

    if (!runningInAndroid) {
      return;
    }

    const requestId = ++llmConfigSaveRequestRef.current;
    llmConfigPendingRef.current++;
    try {
      const savedSnapshot = await saveNativeLlmConfig(config);
      if (requestId === llmConfigSaveRequestRef.current) setLlmConfig(savedSnapshot.llmConfig);
    } finally {
      llmConfigPendingRef.current--;
    }
  };

  const handleOpenAccessibilitySettings = async () => {
    if (!runningInAndroid) {
      return;
    }

    const status = await openNativeAccessibilitySettings();
    setAutoBookkeepingSettings((previous) => ({
      ...previous,
      ...status,
    }));
  };

  const handleTogglePaymentAutoCapture = async (enabled: boolean) => {
    if (!runningInAndroid) {
      return;
    }

    const status = await setNativePaymentAutoCapture(enabled);
    setAutoBookkeepingSettings((previous) => ({
      ...previous,
      ...status,
    }));
  };

  const handleRemoveRememberedPage = async (key: string) => {
    if (!runningInAndroid) {
      return;
    }

    const status = await removeNativeRememberedPage(key);
    setAutoBookkeepingSettings((previous) => ({
      ...previous,
      ...status,
    }));
  };

  const handleTestModelConfig = async (): Promise<LLMConfigTestResult> => testNativeModelConfig();

  const handleRetryCaptureLog = async (logId: string) => {
    if (!runningInAndroid) {
      return;
    }

    const status = await retryNativeCaptureLog(logId);
    setAutoBookkeepingSettings((previous) => ({
      ...previous,
      ...status,
    }));
  };

  const syncAssetQuotesForSnapshot = useCallback(
    async (baseSnapshot: WalletSnapshot, force = false): Promise<boolean> => {
      // 只有当前快照的行情完整同步后，才能记为已完成。
      if (syncingAssetsRef.current) return false;
      const revision = webAssetRevision.current;
      syncingAssetsRef.current = true;
      try {
        const recurring = await processAssetRecurringPlans(baseSnapshot);
        const result = await refreshPortfolio(recurring.snapshot,
          runningInAndroid ? syncNativeWeeklyAssetQuotes : syncWebWeeklyAssetQuotes, force);
        if (webAssetRevision.current !== revision) return false;
        setAssetSyncNotice(result.failed ? '行情未补齐' : '');
        if (result.snapshot === baseSnapshot) return !result.failed;
        const next = normalizeSnapshot(result.snapshot);
        if (runningInAndroid) {
          const saved = await saveNativeSnapshot(next);
          if (webAssetRevision.current !== revision) return false;
          applySnapshot(saved);
        } else {
          setAssetHoldings(next.assetHoldings);
          setAssetQuoteCache(next.assetQuoteCache);
          setAssetRecurringPlans(next.assetRecurringPlans);
          setAssetPerformanceHistory(next.assetPerformanceHistory);
          setAssetTradeRecords(next.assetTradeRecords);
          setPortfolioJournal(next.portfolioJournal);
        }
        return !result.failed;
      } catch (error) {
        console.error('Failed to sync asset quotes', error);
        if (webAssetRevision.current === revision) setAssetSyncNotice('行情同步失败');
        return false;
      } finally {
        syncingAssetsRef.current = false;
      }
    },
    [applySnapshot, processAssetRecurringPlans, runningInAndroid],
  );

  const lastAssetRequest = useRef('');
  useEffect(() => {
    if (!isInitialized || !hasLoadedRef.current) return;
    const refresh = () => {
      if (document.visibilityState === 'hidden') return;
      const key = JSON.stringify([toLocalDateKey(new Date()), getNativeAccountId(),
        assetHoldings.map(h => [h.id, h.code, h.shares, h.costAmount]),
        assetRecurringPlans, assetTradeRecords, appSettings.fundQuoteSource, Boolean(cashBalance?.USD)]);
      if (key === lastAssetRequest.current || syncingAssetsRef.current) return;
      void syncAssetQuotesForSnapshot(buildCurrentSnapshot()).then(completed => {
        if (completed) lastAssetRequest.current = key;
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 5 * 60 * 1000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [buildCurrentSnapshot, isInitialized, syncAssetQuotesForSnapshot, cashBalance?.USD]);

  const handleFetchTradeQuote = useCallback(
    async (holding: AssetHolding) => {
      const quotes = runningInAndroid
        ? await syncNativeAssetQuotes([holding], appSettings.fundQuoteSource)
        : await syncWebAssetQuotes([holding], appSettings.fundQuoteSource);
      return quotes.find((item) => item.assetType === holding.assetType && item.code === holding.code) ?? null;
    },
    [appSettings.fundQuoteSource, runningInAndroid],
  );

  const handleAddAssetHolding = async (data: Omit<AssetHolding, 'id' | 'createdAt' | 'updatedAt'>) => {
    const now = new Date().toISOString();
    const assetHolding: AssetHolding = {
      id: uuidv4(),
      createdAt: now,
      updatedAt: now,
      ...data,
    };

    if (runningInAndroid) {
      const nextSnapshot = await saveNativeAssetHolding(assetHolding);
      applySnapshot(nextSnapshot);
      void syncAssetQuotesForSnapshot(nextSnapshot);
      return;
    }

    const nextSnapshot = normalizeSnapshot({
      ...buildCurrentSnapshot(),
      assetHoldings: [assetHolding, ...assetHoldings],
    });
    applySnapshot(nextSnapshot);
    void syncAssetQuotesForSnapshot(nextSnapshot);
  };

  const handleUpdateAssetHolding = async (
    id: string,
    data: Omit<AssetHolding, 'id' | 'createdAt' | 'updatedAt'>,
    tradeRecord?: Omit<AssetTradeRecord, 'id' | 'createdAt'>,
    recurringPlan?: Omit<AssetRecurringPlan, 'id' | 'createdAt' | 'updatedAt'> | null,
  ) => {
    const original = assetHoldings.find((holding) => holding.id === id);
    if (!original) {
      return;
    }

    const assetHolding: AssetHolding = {
      ...original,
      ...data,
      updatedAt: new Date().toISOString(),
    };
    const nextTradeRecord: AssetTradeRecord | null = tradeRecord
      ? {
          id: uuidv4(),
          createdAt: new Date().toISOString(),
          ...tradeRecord,
        }
      : null;

    const existingPlan = assetRecurringPlans.find(plan => plan.holdingId === id);
    const nextPlan: AssetRecurringPlan | null = recurringPlan ? {
      ...recurringPlan, id: existingPlan?.id ?? uuidv4(),
      createdAt: existingPlan?.createdAt ?? new Date().toISOString(), updatedAt: new Date().toISOString(),
    } : null;
    const nextSnapshot = normalizeSnapshot({
      ...buildCurrentSnapshot(),
      assetHoldings: assetHoldings.map(holding => holding.id === id ? assetHolding : holding),
      assetTradeRecords: nextTradeRecord ? [nextTradeRecord, ...assetTradeRecords] : assetTradeRecords,
      assetRecurringPlans: recurringPlan === undefined ? assetRecurringPlans
        : [...assetRecurringPlans.filter(plan => plan.holdingId !== id), ...(nextPlan ? [nextPlan] : [])],
    });
    const savedSnapshot = runningInAndroid ? await saveNativeSnapshot(nextSnapshot) : nextSnapshot;
    applySnapshot(savedSnapshot);
    void syncAssetQuotesForSnapshot(savedSnapshot);
  };

  const handleDeleteAssetHolding = async (id: string) => {
    if (runningInAndroid) {
      applySnapshot(await deleteNativeAssetHolding(id));
      return;
    }

    webAssetRevision.current += 1;
    setAssetHoldings((previous) => previous.filter((holding) => holding.id !== id));
    setAssetRecurringPlans((previous) => previous.filter((plan) => plan.holdingId !== id));
    setAssetQuoteCache((previous) => {
      const deleted = assetHoldings.find((holding) => holding.id === id);
      if (!deleted) {
        return previous;
      }
      return previous.filter((quote) => quote.assetType !== deleted.assetType || quote.code !== deleted.code);
    });
  };

  const handleUpdateAssetTradeCash = async (id: string, cashAmount: number | null) => {
    if (runningInAndroid) {
      applySnapshot(await updateNativeAssetTradeCash(id, cashAmount));
      return;
    }
    webAssetRevision.current += 1;
    setAssetTradeRecords(previous => previous.map(trade => {
      if (trade.id !== id || trade.cashVoided) return trade;
      return cashAmount === null ? { ...trade, cashVoided: true } : { ...trade, cashAmount };
    }));
  };

  const handleSaveAssetRecurringPlan = async (data: Omit<AssetRecurringPlan, 'id' | 'createdAt' | 'updatedAt'>, existingId?: string) => {
    const now = new Date().toISOString();
    const existingPlan = existingId ? assetRecurringPlans.find((plan) => plan.id === existingId) : null;
    const plan: AssetRecurringPlan = {
      id: existingPlan?.id ?? uuidv4(),
      createdAt: existingPlan?.createdAt ?? now,
      updatedAt: now,
      ...data,
    };
    const nextSnapshot = normalizeSnapshot({
      ...buildCurrentSnapshot(),
      assetRecurringPlans: existingPlan
        ? assetRecurringPlans.map((item) => (item.id === existingPlan.id ? plan : item))
        : [plan, ...assetRecurringPlans],
    });

    if (runningInAndroid) {
      const savedSnapshot = await saveNativeAssetRecurringPlan(plan);
      applySnapshot(savedSnapshot);
      void syncAssetQuotesForSnapshot(savedSnapshot);
      return;
    }

    applySnapshot(nextSnapshot);
    void syncAssetQuotesForSnapshot(nextSnapshot);
  };

  const handleDeleteAssetRecurringPlan = async (id: string) => {
    const nextSnapshot = normalizeSnapshot({
      ...buildCurrentSnapshot(),
      assetRecurringPlans: assetRecurringPlans.filter((plan) => plan.id !== id),
    });

    if (runningInAndroid) {
      applySnapshot(await deleteNativeAssetRecurringPlan(id));
      return;
    }

    applySnapshot(nextSnapshot);
  };

  const handleSyncAssetQuotes = useCallback(async () => {
    await syncAssetQuotesForSnapshot(buildCurrentSnapshot());
  }, [buildCurrentSnapshot, syncAssetQuotesForSnapshot]);

  const handleAnalyzeAssetScreenshot = async (
    imageBase64: string,
  ): Promise<{ summary: string; appliedCount: number }> => {
    if (!runningInAndroid) {
      throw new Error('当前环境不支持截图识别');
    }

    const result = await analyzeNativeAssetScreenshot(imageBase64);
    if (!result.ok) {
      throw new Error(result.message || '识别失败');
    }

    const candidates = result.holdings
      .map(normalizeAssetImportCandidate)
      .filter((item): item is AssetImportCandidate => Boolean(item));
    const changes = planAssetScreenshotChanges(assetHoldings, candidates)
      .filter((change) => change.type !== 'unchanged');
    if (changes.length === 0) {
      return { summary: '', appliedCount: 0 };
    }

    const now = new Date().toISOString();
    const nextHoldings = [...assetHoldings];
    const newTradeRecords: AssetTradeRecord[] = [];

    for (const change of changes) {
      if (change.type === 'create') {
        const candidate = change.candidate;
        const holding: AssetHolding = {
          id: uuidv4(),
          createdAt: now,
          updatedAt: now,
          assetType: candidate.assetType,
          code: candidate.code,
          market: candidate.market,
          currency: getAssetCurrency(candidate),
          name: candidate.name,
          shares: candidate.shares,
          costAmount: candidate.costAmount,
        };
        nextHoldings.unshift(holding);
        newTradeRecords.unshift({
          id: uuidv4(),
          createdAt: now,
          holdingId: holding.id,
          assetType: holding.assetType,
          code: holding.code,
          name: holding.name,
          currency: holding.currency,
          tradeType: 'buy',
          source: 'manual',
          status: 'completed',
          inputMode: 'shares',
          shares: change.deltaShares,
          amount: change.tradeAmount,
          price: change.price,
          priceSource: 'estimated',
          occurredAt: now,
        });
        continue;
      }

      const index = nextHoldings.findIndex((item) => item.id === change.holdingId);
      if (index < 0) {
        continue;
      }
      const current = nextHoldings[index];
      nextHoldings[index] = {
        ...current,
        name: change.name || current.name,
        shares: change.nextShares,
        costAmount: change.nextCost,
        updatedAt: now,
      };
      if (change.type === 'buy' || change.type === 'sell') {
        newTradeRecords.unshift({
          id: uuidv4(),
          createdAt: now,
          holdingId: current.id,
          assetType: current.assetType,
          code: current.code,
          name: change.name || current.name,
          currency: getAssetCurrency(current),
          tradeType: change.type,
          source: 'manual',
          status: 'completed',
          inputMode: 'shares',
          shares: Math.abs(change.deltaShares),
          amount: change.tradeAmount,
          price: change.price,
          priceSource: 'estimated',
          occurredAt: now,
        });
      }
    }

    const nextSnapshot = normalizeSnapshot({
      ...buildCurrentSnapshot(),
      assetHoldings: nextHoldings,
      assetTradeRecords: [...newTradeRecords, ...assetTradeRecords],
    });
    const savedSnapshot = runningInAndroid ? await saveNativeSnapshot(nextSnapshot) : nextSnapshot;
    applySnapshot(savedSnapshot);
    void syncAssetQuotesForSnapshot(savedSnapshot);

    return { summary: summarizeAssetScreenshotChanges(changes), appliedCount: changes.length };
  };

  const handleUpdateAppSettings = async (settings: AppSettings) => {
    const fundQuoteSourceChanged = settings.fundQuoteSource !== appSettings.fundQuoteSource;
    const nextSnapshot = normalizeSnapshot({
      ...buildCurrentSnapshot(),
      appSettings: settings,
    });

    if (runningInAndroid) {
      const savedSnapshot = await saveNativeSnapshot(nextSnapshot);
      applySnapshot(savedSnapshot);
      if (fundQuoteSourceChanged) {
        await syncAssetQuotesForSnapshot(savedSnapshot, true);
      }
      return;
    }

    applySnapshot(nextSnapshot);
    if (fundQuoteSourceChanged) {
      await syncAssetQuotesForSnapshot(nextSnapshot, true);
    }
  };

  const handleSetCashBalance = (amount: number) => handleUpdateAppSettings({
    ...appSettings,
    cashBalanceSetting: { amount, setAt: new Date().toISOString() },
  });

  const handleTestFundQuoteSource = async (
    source: FundQuoteSourceOption,
  ): Promise<FundQuoteSourceTestResult> => {
    if (!runningInAndroid) {
      return { source, ok: false, message: '当前环境不可检测' };
    }
    const target = assetHoldings.find((holding) => holding.assetType === 'fund');
    return testNativeFundQuoteSource(source, target?.code || '004388', target?.name || '');
  };

  const renderContent = () => {
    switch (activeTab) {
      case AppTab.DASHBOARD:
        return (
          <Dashboard
            transactions={externalBills}
            categories={categories}
            onEdit={handleEditRequest}
            onDelete={handleDeleteTransaction}
          />
        );
      case AppTab.STATS:
        return <Stats transactions={externalBills} categories={categories} />;
      case AppTab.ANALYSIS:
        return (
          <Analysis
            transactions={externalBills}
            expenseAverageMonths={appSettings.expenseAverageMonths}
            assetHoldings={assetHoldings}
            assetQuoteCache={assetQuoteCache}
            assetRecurringPlans={assetRecurringPlans}
            assetPerformanceHistory={assetPerformanceHistory}
            assetTradeRecords={assetTradeRecords}
            cashBalance={cashBalance}
            onSetCashBalance={handleSetCashBalance}
            onAddAssetHolding={handleAddAssetHolding}
            onUpdateAssetHolding={handleUpdateAssetHolding}
            onDeleteAssetHolding={handleDeleteAssetHolding}
            onUpdateAssetTradeCash={handleUpdateAssetTradeCash}
            onSaveAssetRecurringPlan={handleSaveAssetRecurringPlan}
            onDeleteAssetRecurringPlan={handleDeleteAssetRecurringPlan}
            onSyncAssetQuotes={handleSyncAssetQuotes}
            onFetchTradeQuote={handleFetchTradeQuote}
            onAnalyzeAssetScreenshot={handleAnalyzeAssetScreenshot}
          />
        );
      case AppTab.SETTINGS:
        return (
          <Settings
            transactions={transactions}
            categories={categories}
            recurringProfiles={recurringProfiles}
            assetHoldings={assetHoldings}
            assetRecurringPlans={assetRecurringPlans}
            assetPerformanceHistory={assetPerformanceHistory}
            assetTradeRecords={assetTradeRecords}
            llmConfig={llmConfig}
            autoBookkeepingSettings={autoBookkeepingSettings}
            appSettings={appSettings}
            captureLogs={captureLogs}
            onUpdateLLMConfig={handleUpdateLLMConfig}
            onUpdateAppSettings={handleUpdateAppSettings}
            onTestFundQuoteSource={handleTestFundQuoteSource}
            onImport={handleImportBackup}
            onOpenAccessibilitySettings={handleOpenAccessibilitySettings}
            onTogglePaymentAutoCapture={handleTogglePaymentAutoCapture}
            onRemoveRememberedPage={handleRemoveRememberedPage}
            onTestModelConfig={handleTestModelConfig}
            onRetryCaptureLog={handleRetryCaptureLog}
          />
        );
      default:
        return (
          <Dashboard
            transactions={externalBills}
            categories={categories}
            onEdit={handleEditRequest}
            onDelete={handleDeleteTransaction}
          />
        );
    }
  };

  const getHeaderTitle = () => {
    switch (activeTab) {
      case AppTab.DASHBOARD:
        return '我的账本';
      case AppTab.STATS:
        return '数据统计';
      case AppTab.ANALYSIS:
        return '资产管理';
      case AppTab.SETTINGS:
        return '设置';
      default:
        return '记账';
    }
  };

  if (storageError && !hasLoadedRef.current) {
    return <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-background p-6">
      <p role="alert" className="text-danger">{storageError}</p>
      <button onClick={() => window.location.reload()} className="rounded-xl bg-primary px-6 py-3 text-white">重试</button>
    </div>;
  }

  return (
    <div className="min-h-screen bg-background text-primary font-sans relative">
      <AppUpdate />
      <header className="sticky z-30 bg-background/80 backdrop-blur-xl border-b border-border px-6 h-16 flex items-center justify-between" style={{ top: 'env(safe-area-inset-top)' }}>
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bg-background" style={{ bottom: '100%', height: 'env(safe-area-inset-top)' }} />
        <h1 className="text-2xl font-bold tracking-tight text-primary">{getHeaderTitle()}</h1>
      </header>

      <main
        className="max-w-2xl mx-auto p-4 pb-20 min-h-screen animate-fade-in"
        style={{ paddingBottom: 'calc(5rem + env(safe-area-inset-bottom))' }}
      >
        {storageError && <div role="alert" className="mb-4 flex items-center justify-between rounded-xl bg-red-50 px-4 py-3 text-sm text-danger">
          <span>{storageError}</span><button onClick={() => setStorageError('')} className="ml-3">关闭</button>
        </div>}
        <Suspense fallback={<div className="py-16 text-center text-secondary" role="status">正在加载</div>}>
          {renderContent()}
        </Suspense>
      </main>

      {assetSyncNotice && (
        <div className="fixed left-1/2 top-20 z-50 -translate-x-1/2 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-white shadow-lg" role="status">
          {assetSyncNotice}
        </div>
      )}

      <nav
        className="fixed bottom-0 left-0 right-0 z-40 bg-background/90 backdrop-blur-lg border-t border-border"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="max-w-2xl mx-auto grid grid-cols-5 h-16 items-center">
          <NavButton active={activeTab === AppTab.DASHBOARD} onClick={() => setActiveTab(AppTab.DASHBOARD)} icon={LayoutDashboard} />
          <NavButton active={activeTab === AppTab.STATS} onClick={() => setActiveTab(AppTab.STATS)} icon={PieChart} />

          <div className="relative flex items-center justify-center">
            <button
              onClick={() => {
                setEditingTransaction(null);
                setIsAddModalOpen(true);
              }}
              className="absolute -top-6 w-14 h-14 bg-primary text-white rounded-full shadow-lg shadow-zinc-200 flex items-center justify-center hover:scale-105 active:scale-95 transition-all"
            >
              <Plus className="w-7 h-7" />
            </button>
          </div>

          <NavButton active={activeTab === AppTab.ANALYSIS} onClick={() => setActiveTab(AppTab.ANALYSIS)} icon={BarChart3} />
          <NavButton active={activeTab === AppTab.SETTINGS} onClick={() => setActiveTab(AppTab.SETTINGS)} icon={SettingsIcon} />
        </div>
      </nav>

      <AddTransaction
        isOpen={isAddModalOpen}
        onClose={handleCloseAddModal}
        onAdd={handleAddTransaction}
        onUpdate={handleUpdateTransaction}
        onDelete={handleDeleteTransaction}
        categories={categories}
        onAddCategory={handleAddCategory}
        editData={editingTransaction}
      />
    </div>
  );
};

const NavButton = ({ active, onClick, icon: Icon }: any) => (
  <button
    onClick={onClick}
    className={`flex flex-col items-center justify-center w-full h-full transition-all duration-300 ${
      active ? 'text-primary' : 'text-zinc-300 hover:text-zinc-500'
    }`}
  >
    <Icon className="w-6 h-6" strokeWidth={active ? 2.5 : 2} />
    {active && <span className="w-1 h-1 bg-primary rounded-full mt-1"></span>}
  </button>
);

export default App;
