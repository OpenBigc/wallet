import { signal, batch, host } from 'nsh';
import type { WalletSnapshot, AssetHolding, Transaction } from '../types';
import { setNativeAccountId } from './nativeScope';
import { buildDefaultSnapshot, loadNativeSnapshot, normalizeSnapshot, saveNativeSnapshot, syncNativeAssetQuotes, syncNativeWeeklyAssetQuotes, syncNativeFundQuoteForTradeDate, ScreenCaptureBookkeeping } from './walletStore';
import { Cloud, type CloudStatus } from './cloudSync';
import { processAssetRecurringPlans } from './assetSettlement';
import { refreshPortfolio } from './weeklyPortfolio';
import { toLocalDateKey } from './assetEngine';
import { toast } from './host';

export const tabs = ['账单', '资产', '统计', '设置'] as const;
export type Page = typeof tabs[number] | '记账' | '编辑账单' | '新建持仓' | '持仓详情' | '交易记录' | '定投计划' | '收益分析' | '现金余额' | '云账户' | '备份与恢复' | '自动记账' | '识别记录' | '模型设置' | '偏好设置' | '应用更新' | '只读 API' | '分类明细';
export const page = signal<Page>('账单');
export const billBackground = signal<Page>('账单');
export const assetBackground = signal<Page>('资产');
const history: Page[] = [];
export const wallet = signal<WalletSnapshot>(buildDefaultSnapshot());
export const cloud = signal<CloudStatus | null>(null);
export const ready = signal(false), visible = signal(true), busy = signal(false);
export const loadError = signal(''), quoteStatus = signal('');
export const date = signal(new Date());
export const selectedId = signal(''), filterHolding = signal('');
export const selectedBill = () => wallet().transactions.find(t => t.id === selectedId());
export const selectedHolding = () => wallet().assetHoldings.find(h => h.id === selectedId());
export const today = () => toLocalDateKey(new Date());
export const now = () => new Date().toISOString();
export const uid = () => crypto.randomUUID();
export function tab(next: typeof tabs[number]) {
  history.length = 0;
  selectedId.set('');
  filterHolding.set('');
  page.set(next);
}
export function go(next: Page) {
  if (next === page()) return;
  history.push(page());
  page.set(next);
}
export function back() {
  if (busy()) return true;
  const previous = history.pop();
  if (previous) page.set(previous);
  else if (page() !== '账单') tab('账单');
  else return false;
  return true;
}
export function editBill(t?: Transaction) {
  billBackground.set(t ? page() : (page() === '账单' || page() === '统计' ? page() : '账单'));
  selectedId.set(t?.id ?? '');
  go(t ? '编辑账单' : '记账');
}
export function editHolding(h?: AssetHolding) {
  assetBackground.set(page() === '资产' || page() === '持仓详情' ? '资产' : page());
  selectedId.set(h?.id ?? '');
  go(h ? '持仓详情' : '新建持仓');
}
export function report(error: unknown) { toast(error instanceof Error ? error.message : '操作失败'); }
export async function run(action: () => unknown, close = false) {
  if (busy()) return;
  const origin = page();
  busy.set(true);
  let ok = false;
  try { ok = await action() !== false; } catch (e) { report(e); }
  finally { busy.set(false); }
  if (ok && close && page() === origin) back();
}

// 账户只由成功读取的账本决定。过期请求不能覆盖新账户或较新的本地修订。
export function apply(next: WalletSnapshot, switching = false) {
  const prior = wallet();
  if (!next.cloudAccountId || !Number.isSafeInteger(next.localRevision)) throw Error('账本读取失败');
  if (prior.cloudAccountId !== next.cloudAccountId) {
    if (!switching) throw Error('账户已切换');
    if (prior.cloudAccountId) { tab('账单'); date.set(new Date()); }
  } else if ((next.localRevision ?? 0) < (prior.localRevision ?? 0)) return;
  if (!switching && !ready()) throw Error('账本尚未加载');
  setNativeAccountId(next.cloudAccountId);
  batch(() => { wallet.set(next); loadError.set(''); ready.set(true); });
}
export async function save(patch: Partial<WalletSnapshot>, base = wallet()) {
  if (!ready() || base.cloudAccountId !== wallet().cloudAccountId) throw Error('请重新打开账本');
  apply(await saveNativeSnapshot({ ...base, ...patch }));
}
let request = 0;
export async function reload() {
  const id = ++request;
  try {
    const next = await loadNativeSnapshot();
    if (id === request) apply(next, true);
  } catch (error) {
    if (id === request) {
      tab('账单');
      ready.set(false);
      loadError.set(error instanceof Error ? error.message : '账本读取失败');
    }
  }
}
export async function status() { cloud.set(await Cloud.getStatus()); }
export async function sync() {
  if (!visible() || cloud()?.syncing || !cloud()?.loggedIn) return;
  cloud.set(await Cloud.syncNow());
  await reload();
}
let syncing = false;
export async function quotes(force = false) {
  if (!ready() || syncing || !visible()) return;
  const base = wallet();
  const source = base.appSettings.fundQuoteSource;
  syncing = true;
  quoteStatus.set('行情同步中');
  try {
    const settled = await processAssetRecurringPlans(base, {
      today: today(), normalize: normalizeSnapshot,
      fetchQuote: async h => (await syncNativeAssetQuotes([h], source)).find(q => q.code === h.code && q.assetType === h.assetType) ?? null,
      fetchHistoricalQuote: (h, day) => syncNativeFundQuoteForTradeDate(h, day, source),
    });
    if (wallet().cloudAccountId !== base.cloudAccountId || wallet().localRevision !== base.localRevision) return;
    if (settled.hasUpdates) apply(await saveNativeSnapshot(settled.snapshot));
    const start = wallet();
    const result = await refreshPortfolio(start, syncNativeWeeklyAssetQuotes, force);
    if (start.cloudAccountId !== wallet().cloudAccountId || start.localRevision !== wallet().localRevision) return;
    if (result.snapshot !== start) apply(await saveNativeSnapshot(result.snapshot));
    if (result.failed) quoteStatus.set('行情不全');
  } catch { quoteStatus.set('行情同步失败'); }
  finally { syncing = false; if (quoteStatus() === '行情同步中') quoteStatus.set(''); }
}
export function initialize() {
  const start = async () => {
    await reload();
    if (!ready()) return;
    void ScreenCaptureBookkeeping.getStatus().catch(report);
    void quotes();
    await status();
    void sync().catch(() => {});
  };
  host.on<boolean>('visible', value => {
    if (visible() === value) return;
    visible.set(value);
    if (value) void start().catch(report);
  });
  host.on<{dataChanged: boolean}>('cloudChanged', event => {
    void status().catch(report);
    if (event.dataChanged) void reload().then(() => quotes());
  });
  host.on('captureRecorded', () => void reload());
  host.on('statusChanged', () => void reload());
  host.on<{url: string}>('deepLinkReceived', async ({ url }) => {
    await ScreenCaptureBookkeeping.consumePendingDeepLink().catch(report);
    await reload();
    if (!ready()) return;
    if (/^smartwallet:\/\/assets\/?$/i.test(url)) tab('资产');
    const id = url.match(/^smartwallet:\/\/transaction\/([^/]+)\/edit$/i)?.[1];
    if (id) {
      const bill = wallet().transactions.find(t => encodeURIComponent(t.id) === id || t.id === id);
      if (bill) { tab('账单'); editBill(bill); }
    }
  });
  setInterval(() => void sync().catch(() => {}), 60000);
  setInterval(() => void quotes(), 300000);
  void start().catch(report);
}
