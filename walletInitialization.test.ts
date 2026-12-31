import { afterEach, expect, it, vi } from 'vitest';
import { useWalletInitialization } from './hooks/useWalletInitialization';
import { setNativeAccountId } from './services/nativeScope';

const { cleanups, native } = vi.hoisted(() => ({
  cleanups: [] as Array<() => void>,
  native: {
    addListener: vi.fn(async (_name: string, _listener: (event: { dataChanged: boolean }) => void) => ({ remove: async () => {} })),
    getStatus: vi.fn(),
    loadSnapshot: vi.fn(),
    syncNow: vi.fn(async () => ({})),
    consumePendingDeepLink: async () => ({}),
  },
}));

vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: (effect: () => () => void) => cleanups.push(effect()),
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'android' },
  registerPlugin: () => native,
}));

afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup());
  setNativeAccountId('local');
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each(['account-a', 'local'])('启动账号 %s 首次同步保留记账页，切换账号才关闭', async accountId => {
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setInterval, clearInterval }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  native.getStatus.mockResolvedValue({ accountId });
  native.loadSnapshot.mockResolvedValue({ cloudAccountId: accountId });
  const setIsAddModalOpen = vi.fn();
  const setEditingTransaction = vi.fn();
  const setPendingEditTransactionId = vi.fn();
  const refreshNativeSnapshot = vi.fn(async () => {});
  const setIsInitialized = vi.fn();
  const setStorageError = vi.fn();
  useWalletInitialization({
    runningInAndroid: true, applySnapshot: vi.fn(), refreshNativeSnapshot,
    mergeWithLegacyWebStorage: async snapshot => snapshot,
    resolveSnapshotOnLoad: async snapshot => snapshot,
    queueDeepLink: vi.fn(), setAutoBookkeepingSettings: vi.fn(),
    setIsAddModalOpen, setEditingTransaction, setPendingEditTransactionId,
    setIsInitialized, setStorageError, isHydratingRef: { current: false },
  });
  await vi.waitFor(() => expect(setIsInitialized).toHaveBeenCalledWith(true));
  expect(setStorageError).not.toHaveBeenCalled();
  const notify = native.addListener.mock.calls.find(([name]) => name === 'cloudChanged')![1];
  notify({ dataChanged: true });
  await vi.waitFor(() => expect(refreshNativeSnapshot).toHaveBeenCalledTimes(1));
  expect(setIsAddModalOpen).not.toHaveBeenCalled();
  expect(setEditingTransaction).not.toHaveBeenCalled();
  expect(setPendingEditTransactionId).not.toHaveBeenCalled();

  native.getStatus.mockResolvedValue({ accountId: 'account-b' });
  notify({ dataChanged: true });
  await vi.waitFor(() => expect(refreshNativeSnapshot).toHaveBeenCalledTimes(2));
  expect(setIsAddModalOpen).toHaveBeenCalledWith(false);
  expect(setEditingTransaction).toHaveBeenCalledWith(null);
  expect(setPendingEditTransactionId).toHaveBeenCalledWith('');
});
