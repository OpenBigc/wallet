import { describe, expect, it } from 'vitest';

import { buildDefaultSnapshot } from './walletStore';
import { buildBackupPayload, mergeBackupData, parseBackupFile } from './dataBackup';
import { AssetHolding, Category, Transaction, WalletSnapshot } from '../types';

describe('dataBackup', () => {
  it('补默认分类前拒绝空文件，仅分类备份不能覆盖账本', () => {
    expect(() => parseBackupFile('{"transactions":[]}')).toThrow('没有可导入');
    const empty = JSON.stringify(buildBackupPayload(buildDefaultSnapshot()));
    expect(() => parseBackupFile(empty, 'overwrite')).toThrow('无法覆盖');
  });

  it('旧版局部数据只允许追加，完整账本可以覆盖并保留历史周期账单', () => {
    const bill: Transaction = { id: 'recurring:old:2026-04-01', type: 'expense', amount: 10,
      categoryId: 'food', date: '2026-04-01', note: '', createdBy: 'recurring' };
    const partial = JSON.stringify({ transactions: [bill] });
    expect(parseBackupFile(partial).transactions).toEqual([bill]);
    expect(() => parseBackupFile(partial, 'overwrite')).toThrow('不完整');
    const full = buildBackupPayload({ transactions: [bill] });
    expect(parseBackupFile(JSON.stringify(full), 'overwrite').transactions).toEqual([bill]);
    full.data.assetHoldings.push({ id: 'missing-code', assetType: 'fund', shares: 1, costAmount: 1 } as AssetHolding);
    expect(() => parseBackupFile(JSON.stringify(full), 'overwrite')).toThrow('无效持仓');
  });
  it('新备份使用版本 2，拒绝未知版本和重复编号', () => {
    const payload = buildBackupPayload(buildDefaultSnapshot());
    expect(payload.version).toBe(2);
    expect(() => parseBackupFile(JSON.stringify({...payload, version:99}))).toThrow();
    expect(() => parseBackupFile(JSON.stringify({transactions:[
      {id:'duplicate',amount:1,type:'expense',categoryId:'food'},
      {id:'duplicate',amount:2,type:'expense',categoryId:'food'},
    ]}))).toThrow();
  });

  it('解析完整文件前校验所有集合，不丢弃无效持仓', () => {
    expect(() => parseBackupFile(JSON.stringify({assetHoldings:[
      {id:'broken',assetType:'fund',shares:-1,costAmount:10},
    ]}))).toThrow();
  });
  it('keeps capture logs out of JSON backups', () => {
    const payload = buildBackupPayload({
      ...buildDefaultSnapshot(),
      transactions: [],
      categories: buildDefaultSnapshot().categories,
      recurringProfiles: [],
    });

    expect((payload.data as unknown as Record<string, unknown>).captureLogs).toBeUndefined();
  });

  it('exports and parses custom categories alongside transactions', () => {
    const customCategory: Category = {
      id: 'custom-fuel',
      name: '加油',
      icon: 'Star',
      color: '#111827',
      type: 'expense',
    };
    const transaction: Transaction = {
      id: 'tx-custom-1',
      amount: 300,
      type: 'expense',
      categoryId: customCategory.id,
      date: '2026-04-05',
      note: '高速服务区',
    };
    const snapshot: WalletSnapshot = {
      ...buildDefaultSnapshot(),
      transactions: [transaction],
      categories: [...buildDefaultSnapshot().categories, customCategory],
    };

    const fileContent = JSON.stringify(buildBackupPayload(snapshot, '2026-04-05T12:00:00.000Z'));
    const parsed = parseBackupFile(fileContent);

    expect(parsed.categories.some((category) => category.id === customCategory.id && category.name === '加油')).toBe(true);
    expect(parsed.transactions[0]).toMatchObject({
      id: transaction.id,
      categoryId: customCategory.id,
    });
  });

  it('keeps category-only backups valid even without transactions', () => {
    const customCategory: Category = {
      id: 'custom-books',
      name: '藏书',
      icon: 'Star',
      color: '#4f46e5',
      type: 'expense',
    };

    const payload = buildBackupPayload({
      transactions: [],
      categories: [...buildDefaultSnapshot().categories, customCategory],
      recurringProfiles: [],
    });
    const parsed = parseBackupFile(JSON.stringify(payload));

    expect(parsed.transactions).toHaveLength(0);
    expect(parsed.categories.some((category) => category.id === customCategory.id)).toBe(true);
  });

  it('merges append imports without dropping categories or duplicating existing transaction ids', () => {
    const existingCategory: Category = {
      id: 'custom-coffee',
      name: '咖啡豆',
      icon: 'Coffee',
      color: '#92400e',
      type: 'expense',
    };
    const importedCategory: Category = {
      id: 'custom-sport',
      name: '羽毛球',
      icon: 'Star',
      color: '#2563eb',
      type: 'expense',
    };
    const duplicateTransaction: Transaction = {
      id: 'tx-shared',
      amount: 48,
      type: 'expense',
      categoryId: existingCategory.id,
      date: '2026-04-02',
      note: '咖啡豆',
    };
    const importedTransaction: Transaction = {
      id: 'tx-imported',
      amount: 88,
      type: 'expense',
      categoryId: importedCategory.id,
      date: '2026-04-03',
      note: '场地费',
    };

    const merged = mergeBackupData(
      {
        transactions: [duplicateTransaction],
        categories: [...buildDefaultSnapshot().categories, existingCategory],
        recurringProfiles: [],
      },
      {
        transactions: [duplicateTransaction, importedTransaction],
        categories: [importedCategory],
        recurringProfiles: [],
      },
      'append',
    );

    expect(merged.transactions).toHaveLength(2);
    expect(merged.transactions.filter((transaction) => transaction.id === duplicateTransaction.id)).toHaveLength(1);
    expect(merged.categories.some((category) => category.id === existingCategory.id)).toBe(true);
    expect(merged.categories.some((category) => category.id === importedCategory.id)).toBe(true);
  });

  it('exports and parses asset holdings', () => {
    const holding: AssetHolding = {
      id: 'asset-1',
      assetType: 'fund',
      code: '000001',
      market: 'fund',
      name: '华夏成长混合',
      shares: 1200,
      costAmount: 1800,
      createdAt: '2026-06-18T08:00:00.000Z',
      updatedAt: '2026-06-18T08:00:00.000Z',
    };

    const payload = buildBackupPayload({
      ...buildDefaultSnapshot(),
      assetHoldings: [holding],
      assetPerformanceHistory: [
        {
          date: '2026-06-18',
          marketValue: 2400,
          costAmount: 1800,
          totalProfit: 600,
          totalProfitRate: 33.3333,
          dailyProfit: 24,
          dailyProfitRate: 1,
          benchmarkName: '上证指数',
          benchmarkChangePercent: 0.5,
          capturedAt: '2026-06-18T08:00:00.000Z',
        },
      ],
      assetTradeRecords: [
        {
          id: 'trade-1',
          holdingId: holding.id,
          assetType: 'fund',
          code: holding.code,
          name: holding.name,
          tradeType: 'buy',
          source: 'manual',
          shares: 1200,
          amount: 1800,
          price: 1.5,
          occurredAt: '2026-06-18T08:00:00.000Z',
          createdAt: '2026-06-18T08:00:00.000Z',
        },
      ],
    });
    const parsed = parseBackupFile(JSON.stringify(payload));

    expect(parsed.assetHoldings[0]).toMatchObject({
      id: holding.id,
      code: holding.code,
      shares: holding.shares,
    });
    expect(parsed.assetPerformanceHistory[0]).toMatchObject({
      date: '2026-06-18',
      totalProfit: 600,
    });
    expect(parsed.assetTradeRecords[0]).toMatchObject({
      id: 'trade-1',
      tradeType: 'buy',
      amount: 1800,
    });
  });
});
