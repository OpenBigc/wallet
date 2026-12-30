import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildDefaultSnapshot, DEFAULT_CAPTURE_PROMPT, normalizeSnapshot } from './walletStore';
import { readWebSnapshot, writeWebSnapshot as saveWebSnapshot, STORAGE_KEYS, parseStoredValue } from '../tests/legacyStorage';

const loadWebSnapshot = () => {
  const defaults = buildDefaultSnapshot();
  return normalizeSnapshot(readWebSnapshot() ?? Object.fromEntries(Object.entries(STORAGE_KEYS).map(([key, storage]) =>
    [key, parseStoredValue(storage, defaults[key as keyof typeof defaults])])));
};

describe('本机旧账本读取', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each(['', '{', 'null', '{}'])('损坏的集合不能回退为空账本：%s', raw => {
    vi.stubGlobal('localStorage', { getItem: () => raw });
    expect(loadWebSnapshot).toThrow('本地数据');
  });

  it('从未保存时允许初始化', () => {
    vi.stubGlobal('localStorage', { getItem: () => null });
    expect(loadWebSnapshot().transactions).toEqual([]);
  });

  it('将完整快照作为单一提交点并从暂存记录恢复', () => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
    const original = loadWebSnapshot();
    original.transactions = [{ id: 'before', amount: 10, categoryId: 'food', date: '2026-12-20', type: 'expense', note: '', createdBy: 'manual' }];
    saveWebSnapshot(original);
    expect(loadWebSnapshot().transactions).toEqual(original.transactions);
    const staged = JSON.parse(values.get('smartwallet_snapshot_v2')!);
    staged.values.smartwallet_transactions = [{ ...original.transactions[0], id: 'after' }];
    values.set('smartwallet_snapshot_v2_pending', JSON.stringify(staged));
    values.delete('smartwallet_snapshot_v2');
    expect(loadWebSnapshot().transactions[0].id).toBe('after');
  });

  it('结构不完整的快照不替换已提交账本', () => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
    const snapshot = loadWebSnapshot();
    snapshot.transactions = [{ id: 'safe', amount: 12, categoryId: 'food', date: '2026-12-20', type: 'expense', note: '', createdBy: 'manual' }];
    saveWebSnapshot(snapshot);
    values.set('smartwallet_snapshot_v2_pending', values.get('smartwallet_snapshot_v2')!);
    values.set('smartwallet_snapshot_v2', JSON.stringify({ version: 2, values: { smartwallet_transactions: [] } }));
    expect(loadWebSnapshot().transactions[0].id).toBe('safe');
  });

  it('部分暂存快照回退到完整已提交快照', () => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
    const snapshot = loadWebSnapshot();
    snapshot.transactions = [{ id: 'safe', amount: 12, categoryId: 'food', date: '2026-12-20', type: 'expense', note: '', createdBy: 'manual' }];
    saveWebSnapshot(snapshot);
    values.set('smartwallet_snapshot_v2_pending', JSON.stringify({ version: 2, values: { smartwallet_transactions: [] } }));
    expect(loadWebSnapshot().transactions[0].id).toBe('safe');
  });
});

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

describe('DEFAULT_CAPTURE_PROMPT', () => {
  it('要求多笔支出时优先记录最新的一条', () => {
    expect(DEFAULT_CAPTURE_PROMPT).toContain('如果截图里同时出现多笔支出记录，优先记录最新的一条，不要同时输出两条或多条记录。');
  });

  it('使用取餐码替代截图摘要字段', () => {
    expect(DEFAULT_CAPTURE_PROMPT).toContain('pickupCode');
    expect(DEFAULT_CAPTURE_PROMPT).toContain('note 是唯一摘要');
    expect(DEFAULT_CAPTURE_PROMPT).not.toContain('"merchantName"');
    expect(DEFAULT_CAPTURE_PROMPT).not.toContain('"summary"');
    expect(DEFAULT_CAPTURE_PROMPT).not.toContain('"summary":"..."');
  });

  it('先用后付按后续实际扣款金额记为支出', () => {
    expect(DEFAULT_CAPTURE_PROMPT).toContain('先用后付');
    expect(DEFAULT_CAPTURE_PROMPT).toContain('即使当前支付金额为0');
    expect(DEFAULT_CAPTURE_PROMPT).toContain('订单应付金额、待扣金额、合计金额或商品成交价');
    expect(DEFAULT_CAPTURE_PROMPT).toContain('将该金额作为 amount 并记为 expense');
    expect(DEFAULT_CAPTURE_PROMPT).not.toContain('截图不足以确认是一笔有效入账记录');
  });

  it('会把旧默认提示词迁移到新版本', () => {
    const snapshot = normalizeSnapshot({
      llmConfig: {
        apiKey: 'test-key',
        baseUrl: 'https://example.com/v1',
        modelName: 'demo-model',
        timeoutMs: 20000,
        capturePrompt: PREVIOUS_DEFAULT_CAPTURE_PROMPT,
      },
    });

    expect(snapshot.llmConfig.capturePrompt).toBe(DEFAULT_CAPTURE_PROMPT);
  });

  it('会把上一版取餐码提示词迁移到新版本', () => {
    const snapshot = normalizeSnapshot({
      llmConfig: {
        apiKey: 'test-key',
        baseUrl: 'https://example.com/v1',
        modelName: 'demo-model',
        timeoutMs: 20000,
        capturePrompt: PICKUP_CODE_CAPTURE_PROMPT,
      },
    });

    expect(snapshot.llmConfig.capturePrompt).toBe(DEFAULT_CAPTURE_PROMPT);
  });
});

describe('AppSettings', () => {
  it('旧快照默认使用东方财富基金数据源', () => {
    expect(normalizeSnapshot({}).appSettings.fundQuoteSource).toBe('eastmoney');
  });

  it('无效基金数据源回退到东方财富', () => {
    const snapshot = normalizeSnapshot({
      appSettings: {
        expenseAverageMonths: 3,
        fundQuoteSource: 'invalid',
      } as never,
    });

    expect(snapshot.appSettings).toEqual({ expenseAverageMonths: 3, fundQuoteSource: 'eastmoney' });
  });
});
