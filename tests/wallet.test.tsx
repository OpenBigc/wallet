import { expect, open, test } from 'nsh/test';
import type { Transaction } from '../types';

const initial = {
  cloudAccountId: 'local', localRevision: 4, transactions: [] as Transaction[], categories: [],
  assetHoldings: [], assetTradeRecords: [], assetPerformanceHistory: [], captureLogs: [],
};
function launch(snapshot: object = initial, handlers: Record<string, unknown> = {}) {
  return open('../App.tsx', { platform: 'android', host: { handlers: {
    'WalletData.loadSnapshot': snapshot,
    'WalletData.upsertTransaction': (data: {transaction: Transaction}) => ({ ...initial, localRevision: 5, transactions: [data.transaction] }),
    'WalletData.saveSnapshot': (data: {snapshot: object}) => data.snapshot,
    'CloudSync.getStatus': { accountId: 'local', loggedIn: false },
    'AppUpdate.checkUpdate': { available: false, currentVersion: '2.5.0' },
    'ScreenCaptureBookkeeping.getStatus': { paymentAutoCapture: true, rememberedPages: [] },
    'ScreenCaptureBookkeeping.consumePendingDeepLink': {},
    'Android.toast': null,
    'Android.confirm': true,
    ...handlers,
  } } });
}
test('读取失败时不进入可写页面', async () => {
  const app = await launch({});
  expect(app.texts()).toContain('账本数据不完整');
  expect(app.texts()).not.toContain('＋记账');
});
test('四个原生页签与二级页面返回', async () => {
  const app = await launch();
  expect(app.texts()).toContain('暂无账单');
  await app.press('统计');
  expect(app.texts()).toContain('收支趋势');
  await app.press('资产');
  expect(app.texts()).toContain('我的持仓 · 0');
  await app.press('设置');
  await app.press('模型设置');
  expect(app.texts()).toContain('模型名称');
  await app.press('返回');
  expect(app.texts()).toContain('应用更新');
});
test('计算器保存账单，写入当前账户', async () => {
  const app = await launch();
  await app.press('＋记账');
  await app.press('餐饮');
  await app.press('6');
  await app.press('×');
  await app.press('2');
  await app.press('保存账单');
  const call = app.host.calls().find(c => c.name === 'WalletData.upsertTransaction');
  expect((call?.data as {accountId:string})?.accountId).toBe('local');
  expect(app.texts()).toContain('¥12.00');
});

test('原账本的持仓、交易、周收益和定投', async () => {
  const app = await launch({ ...initial,
    assetHoldings: [{id:'h', code:'004388', market:'fund', assetType:'fund', shares:130, costAmount:213.203, name:'测试基金'}],
    assetTradeRecords: [{id:'t', holdingId:'h', code:'004388', assetType:'fund', name:'测试基金', price:1.3203, shares:10, amount:13.203, tradeType:'buy', occurredAt:'2025-01-02'}],
    assetRecurringPlans: [{ id:'p', holdingId:'h', amount:50, frequency:'weekly', enabled:false, nextDueDate:'2027-01-01' }],
    assetPerformanceHistory: [{ date:'2025-01-03', dailyProfit:12.34, period:'week', marketValue:175.44, dailyProfitRate:4.5 }],
  }, { 'WalletData.syncWeeklyAssetQuotes': {quotes:[]} });
  await app.press('资产');
  await app.press('周收益');
  expect(app.texts()).toContain('¥12.34');
  await app.press('返回');
  await app.press('交易记录');
  expect(app.texts()).toContain('测试基金 · 加仓');
  expect(app.texts()).toContain('¥13.20');
  await app.press('返回');
  await app.press('定投计划');
  expect(app.value('id:定投金额')).toBe('50');
});

test('账户切换时退出编辑页，允许新账户较低的修订号', async () => {
  let current = { ...initial };
  const app = await launch(initial, { 'WalletData.loadSnapshot': () => current });
  await app.press('＋记账');
  current = { ...initial, localRevision: 1, cloudAccountId: 'second' };
  await app.host.send('cloudChanged', {dataChanged:true});
  expect(app.texts()).toContain('我的账本');
  expect(app.texts()).not.toContain('保存账单');
});

test('备份只导出允许的集合，坏文件不能覆盖账本', async () => {
  const app = await launch({ ...initial, llmConfig:{apiKey:'test-only'} }, { 'Android.export': true, 'Android.import': '{' });
  await app.press('设置');
  await app.press('备份与恢复');
  await app.press('导出备份');
  const exported = app.host.calls().find(c => c.name === 'Android.export')!;
  expect(JSON.parse(String(exported.data)).format).toBe('smartwallet-backup');
  expect(String(exported.data)).not.toContain('test-only');
  await app.press('覆盖恢复');
  expect(app.host.calls().filter(c => c.name === 'WalletData.saveSnapshot').length).toBe(0);
});

test('通知深链定位账单，未改摘要时保留原有商户和备注', async () => {
  const bill = { id:'a', categoryId:'food', type:'expense', amount:18, date:'2026-01-05', merchantName:'餐厅', note:'午餐' };
  const app = await launch({ ...initial, transactions:[bill] });
  await app.host.send('deepLinkReceived', {url:'smartwallet://transaction/a/edit'});
  expect(app.texts()).toContain('编辑账单');
  await app.press('保存账单');
  const call = app.host.calls().find(c => c.name === 'WalletData.upsertTransaction')!;
  const value = (call.data as {transaction: Transaction}).transaction;
  expect(value.note).toBe('午餐');
  expect(value.merchantName).toBe('餐厅');
});
