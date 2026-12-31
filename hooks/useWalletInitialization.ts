import { useEffect, Dispatch, SetStateAction, MutableRefObject } from 'react';
import {
  addNativeCaptureListener,
  addNativeDeepLinkListener,
  addNativeStatusListener,
  consumePendingNativeDeepLink,
  getNativeAutoBookkeepingStatus,
  loadNativeSnapshot,
  loadWebSnapshot,
  normalizeSnapshot,
} from '../services/walletStore';
import { Cloud, getCloudStatus } from '../services/cloudSync';
import type { PluginListenerHandle } from '@capacitor/core';
import type { WalletSnapshot, AutoBookkeepingSettings, Transaction } from '../types';

interface Options {
  runningInAndroid: boolean;
  applySnapshot: (snapshot: WalletSnapshot) => void;
  mergeWithLegacyWebStorage: (snapshot: WalletSnapshot) => Promise<WalletSnapshot>;
  resolveSnapshotOnLoad: (snapshot: WalletSnapshot) => Promise<WalletSnapshot>;
  refreshNativeSnapshot: (signal?: AbortSignal) => Promise<void>;
  queueDeepLink: (url?: string) => void;
  setAutoBookkeepingSettings: Dispatch<SetStateAction<AutoBookkeepingSettings>>;
  setIsAddModalOpen: Dispatch<SetStateAction<boolean>>;
  setEditingTransaction: Dispatch<SetStateAction<Transaction | null>>;
  setPendingEditTransactionId: Dispatch<SetStateAction<string>>;
  setIsInitialized: Dispatch<SetStateAction<boolean>>;
  setStorageError: Dispatch<SetStateAction<string>>;
  isHydratingRef: MutableRefObject<boolean>;
}

export const useWalletInitialization = (options: Options) => {
  const {
    runningInAndroid, applySnapshot, mergeWithLegacyWebStorage, resolveSnapshotOnLoad,
    refreshNativeSnapshot, queueDeepLink,
    setAutoBookkeepingSettings, setIsAddModalOpen, setEditingTransaction,
    setPendingEditTransactionId, setIsInitialized, setStorageError, isHydratingRef,
  } = options;

  useEffect(() => {
    const onError = (event: PromiseRejectionEvent) => {
      event.preventDefault();
      setStorageError(event.reason instanceof Error ? event.reason.message : '操作失败');
    };
    window.addEventListener('unhandledrejection', onError);
    return () => window.removeEventListener('unhandledrejection', onError);
  }, [setStorageError]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const reportError = (error: unknown) => {
      if (!signal.aborted) setStorageError(error instanceof Error ? error.message : '数据读取失败');
    };
    const listen = async (registration: Promise<PluginListenerHandle | null>) => {
      const handle = await registration;
      if (!handle) return;
      const remove = () => { void handle.remove().catch(() => {}); };
      if (signal.aborted) remove();
      else signal.addEventListener('abort', remove, { once: true });
    };

    // 冷启动时首次读到的账号只用于建立基准，不能当成从本地账号切换。
    let previousAccount: string | undefined;
    const refreshAccount = async () => {
      const { accountId } = await getCloudStatus();
      if (signal.aborted) return;
      if (previousAccount !== undefined && previousAccount !== accountId) {
        setIsAddModalOpen(false);
        setEditingTransaction(null);
        setPendingEditTransactionId('');
      }
      previousAccount = accountId;
    };

    const startCloudSync = async () => {
      const update = async () => {
        await refreshAccount();
        if (signal.aborted) return;
        await refreshNativeSnapshot(signal);
      };
      void listen(Cloud.addListener('cloudChanged', event => {
        if (event.dataChanged && !signal.aborted) void update().catch(() => {});
      })).catch(reportError);
      const sync = () => {
        if (!signal.aborted && document.visibilityState === 'visible') void Cloud.syncNow().catch(() => {});
      };
      const timer = window.setInterval(sync, 60000);
      window.addEventListener('online', sync);
      document.addEventListener('visibilitychange', sync);
      signal.addEventListener('abort', () => {
        window.clearInterval(timer);
        window.removeEventListener('online', sync);
        document.removeEventListener('visibilitychange', sync);
      }, { once: true });
      await refreshAccount();
      sync();
    };

    const refreshAutoBookkeepingStatus = async () => {
      const status = await getNativeAutoBookkeepingStatus();
      if (!signal.aborted) setAutoBookkeepingSettings(previous => ({ ...previous, ...status }));
    };
    const initialize = async () => {
      // 等待 StrictMode 的首次清理，避免重复迁移、结算或注册监听。
      await Promise.resolve();
      if (signal.aborted) return;
      try {
        if (runningInAndroid) await startCloudSync().catch(reportError);
        if (signal.aborted) return;
        let initialSnapshot = runningInAndroid ? await loadNativeSnapshot() : normalizeSnapshot(loadWebSnapshot());
        if (signal.aborted) return;
        if (runningInAndroid) {
          previousAccount ??= initialSnapshot.cloudAccountId ?? 'local';
          initialSnapshot = await mergeWithLegacyWebStorage(initialSnapshot);
        }
        if (signal.aborted) return;
        const resolvedSnapshot = await resolveSnapshotOnLoad(initialSnapshot);
        if (signal.aborted) return;
        applySnapshot(resolvedSnapshot);
        if (!runningInAndroid) return;

        await refreshAutoBookkeepingStatus();
        if (signal.aborted) return;
        await listen(addNativeCaptureListener(async () => {
          if (signal.aborted) return;
          try {
            await refreshNativeSnapshot(signal);
            if (!signal.aborted) await refreshAutoBookkeepingStatus();
          } catch (error) {
            reportError(error);
          }
        }));
        if (signal.aborted) return;
        await listen(addNativeStatusListener(status => {
          if (!status || signal.aborted) return;
          setAutoBookkeepingSettings(previous => ({ ...previous, ...status }));
          void refreshNativeSnapshot(signal).catch(reportError);
        }));
        if (signal.aborted) return;
        await listen(addNativeDeepLinkListener(url => {
          if (!signal.aborted) queueDeepLink(typeof url === 'string' ? url : undefined);
        }));
        if (signal.aborted) return;
        const url = await consumePendingNativeDeepLink();
        if (!signal.aborted) queueDeepLink(url);
      } catch (error) {
        reportError(error);
      } finally {
        if (!signal.aborted) {
          isHydratingRef.current = false;
          setIsInitialized(true);
        }
      }
    };
    isHydratingRef.current = true;
    void initialize();
    return () => {
      controller.abort();
      isHydratingRef.current = false;
    };
  }, [applySnapshot, isHydratingRef, mergeWithLegacyWebStorage, queueDeepLink,
    refreshNativeSnapshot, resolveSnapshotOnLoad, runningInAndroid, setAutoBookkeepingSettings,
    setEditingTransaction, setIsAddModalOpen, setPendingEditTransactionId, setIsInitialized, setStorageError]);
};
