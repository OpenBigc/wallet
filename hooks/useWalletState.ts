import { useCallback, useRef, useState } from 'react';
import {
  AppSettings,
  AssetHolding,
  AssetPerformanceSnapshot,
  AssetQuote,
  AssetRecurringPlan,
  AssetTradeRecord,
  AutoBookkeepingSettings,
  CaptureAttemptLog,
  Category,
  LLMConfig,
  RecurringProfile,
  Transaction,
  WalletSnapshot,
} from '../types';
import {
  buildDefaultSnapshot,
  defaultAutoBookkeepingSettings,
  normalizeSnapshot,
} from '../services/walletStore';
import { getNativeAccountId } from '../services/nativeScope';

export const useWalletState = (onSnapshotApplied?: () => void) => {
  const [snapshotMeta, setSnapshotMeta] = useState<Pick<WalletSnapshot, 'storeVersion' | 'migratedFromWebStorage' | 'localRevision' | 'cloudAccountId'>>({
    storeVersion: 1,
    migratedFromWebStorage: false,
  });
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [captureLogs, setCaptureLogs] = useState<CaptureAttemptLog[]>([]);
  const [categories, setCategories] = useState<Category[]>(buildDefaultSnapshot().categories);
  const [recurringProfiles, setRecurringProfiles] = useState<RecurringProfile[]>([]);
  const [assetHoldings, setAssetHoldings] = useState<AssetHolding[]>([]);
  const [assetQuoteCache, setAssetQuoteCache] = useState<AssetQuote[]>([]);
  const [assetRecurringPlans, setAssetRecurringPlans] = useState<AssetRecurringPlan[]>([]);
  const [assetPerformanceHistory, setAssetPerformanceHistory] = useState<AssetPerformanceSnapshot[]>([]);
  const [assetTradeRecords, setAssetTradeRecords] = useState<AssetTradeRecord[]>([]);
  const [portfolioJournal, setPortfolioJournal] = useState<WalletSnapshot['portfolioJournal']>(undefined);
  const [llmConfig, setLlmConfig] = useState<LLMConfig>(buildDefaultSnapshot().llmConfig);
  const [appSettings, setAppSettings] = useState<AppSettings>(buildDefaultSnapshot().appSettings);
  const [autoBookkeepingSettings, setAutoBookkeepingSettings] = useState<AutoBookkeepingSettings>(defaultAutoBookkeepingSettings());
  const [isInitialized, setIsInitialized] = useState(false);
  const [storageError, setStorageError] = useState('');
  const isHydratingRef = useRef(false);
  const llmConfigSaveRequestRef = useRef(0);
  const llmConfigPendingRef = useRef(0);
  const appliedRevisionRef = useRef({accountId: '', revision: 0});
  const hasLoadedRef = useRef(false);

  const applySnapshot = useCallback((snapshot: WalletSnapshot) => {
    if (snapshot.cloudAccountId) {
      if (snapshot.cloudAccountId !== getNativeAccountId()) return;
      if (appliedRevisionRef.current.accountId === snapshot.cloudAccountId &&
          (snapshot.localRevision ?? 0) < appliedRevisionRef.current.revision) return;
      appliedRevisionRef.current = {accountId: snapshot.cloudAccountId, revision: snapshot.localRevision ?? 0};
    }
    hasLoadedRef.current = true;
    onSnapshotApplied?.();
    setSnapshotMeta({
      storeVersion: snapshot.storeVersion,
      migratedFromWebStorage: snapshot.migratedFromWebStorage,
      localRevision: snapshot.localRevision,
      cloudAccountId: snapshot.cloudAccountId,
    });
    setTransactions(snapshot.transactions);
    setCaptureLogs(snapshot.captureLogs);
    setCategories(snapshot.categories);
    setRecurringProfiles(snapshot.recurringProfiles);
    setAssetHoldings(snapshot.assetHoldings);
    setAssetQuoteCache(snapshot.assetQuoteCache);
    setAssetRecurringPlans(snapshot.assetRecurringPlans);
    setAssetPerformanceHistory(snapshot.assetPerformanceHistory);
    setAssetTradeRecords(snapshot.assetTradeRecords);
    setPortfolioJournal(snapshot.portfolioJournal);
    if (llmConfigPendingRef.current === 0) setLlmConfig(snapshot.llmConfig);
    setAppSettings(snapshot.appSettings);
    setAutoBookkeepingSettings(snapshot.autoBookkeepingSettings);
  }, [onSnapshotApplied]);

  const buildCurrentSnapshot = useCallback(
    (): WalletSnapshot => normalizeSnapshot({
      storeVersion: snapshotMeta.storeVersion,
      migratedFromWebStorage: snapshotMeta.migratedFromWebStorage,
      localRevision: snapshotMeta.localRevision,
      cloudAccountId: snapshotMeta.cloudAccountId,
      transactions,
      captureLogs,
      categories,
      recurringProfiles,
      assetHoldings,
      assetQuoteCache,
      assetRecurringPlans,
      assetPerformanceHistory,
      assetTradeRecords,
      portfolioJournal,
      llmConfig,
      appSettings,
      autoBookkeepingSettings,
    }),
    [assetHoldings, assetPerformanceHistory, assetTradeRecords, assetQuoteCache, assetRecurringPlans,
      autoBookkeepingSettings, captureLogs, categories, llmConfig, appSettings, recurringProfiles,
      snapshotMeta, transactions, portfolioJournal],
  );

  return {
    snapshotMeta, setSnapshotMeta, transactions, setTransactions, captureLogs, setCaptureLogs,
    categories, setCategories, recurringProfiles, setRecurringProfiles, assetHoldings, setAssetHoldings,
    assetQuoteCache, setAssetQuoteCache, assetRecurringPlans, setAssetRecurringPlans,
    assetPerformanceHistory, setAssetPerformanceHistory, assetTradeRecords, setAssetTradeRecords,
    portfolioJournal, setPortfolioJournal, llmConfig, setLlmConfig, appSettings, setAppSettings,
    autoBookkeepingSettings, setAutoBookkeepingSettings, isInitialized, setIsInitialized,
    storageError, setStorageError, isHydratingRef, llmConfigSaveRequestRef, llmConfigPendingRef,
    appliedRevisionRef, hasLoadedRef, applySnapshot, buildCurrentSnapshot,
  };
};
