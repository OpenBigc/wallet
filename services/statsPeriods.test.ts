import { describe, expect, it } from 'vitest';
import { Transaction } from '../types';
import { buildStatsPeriodData, buildStatsTrendData, getStatsPeriods } from './statsPeriods';

const transaction = (date: string, type: 'income' | 'expense' = 'expense', amount = 12): Transaction => ({
  id: date,
  date,
  type,
  amount,
  categoryId: 'category',
  note: '',
});

describe('统计周期', () => {
  it('月末回退时不跳过目标月份', () => {
    const periods = getStatsPeriods('month', new Date(2025, 2, 31, 12));
    expect(new Set(periods.map(({ value }) => value)).size).toBe(12);
    expect(periods.slice(0, 4).map(({ value }) => value)).toEqual([
      'M-2025-2', 'M-2025-1', 'M-2025-0', 'M-2024-11',
    ]);
    expect(periods[1].start).toEqual(new Date(2025, 1, 1));
    expect(periods[1].end).toEqual(new Date(2025, 1, 28, 23, 59, 59, 999));
  });

  it('周周期按本地周一至周日生成', () => {
    const [period] = getStatsPeriods('week', new Date(2025, 0, 5, 12));
    expect(period.start).toEqual(new Date(2024, 11, 30));
    expect(period.end).toEqual(new Date(2025, 0, 5, 23, 59, 59, 999));
  });

  it('跨年周趋势按本地日期汇总纯日期和 UTC 时间戳', () => {
    const [period] = getStatsPeriods('week', new Date(2025, 0, 1));
    const trend = buildStatsTrendData([
      transaction('2024-12-30'),
      transaction(new Date(2025, 0, 1, 0, 30).toISOString(), 'income', 30),
      transaction(new Date(2025, 0, 1, 23, 30).toISOString()),
      transaction('2025-01-05'),
    ], period, 'week');

    expect(trend).toHaveLength(7);
    expect(trend[0]).toEqual({ label: '30日', income: 0, expense: 12 });
    expect(trend[1]).toEqual({ label: '31日', income: 0, expense: 0 });
    expect(trend[2]).toEqual({ label: '1日', income: 30, expense: 12 });
    expect(trend[6]).toEqual({ label: '5日', income: 0, expense: 12 });
  });

  it('闰月首尾的账单在汇总、分析和趋势中归入同一周期', () => {
    const [, period] = getStatsPeriods('month', new Date(2024, 2, 31));
    const data = buildStatsPeriodData([
      transaction('2024-01-31', 'expense', 6),
      transaction('2024-02-01', 'income', 30),
      transaction('2024-02-29T23:59:59.999'),
      transaction('2024-03-01'),
    ], [], 'month', period);
    const trend = buildStatsTrendData(data.transactions, period, 'month');

    expect(data).toMatchObject({ totalIncome: 30, totalExpense: 12 });
    expect(data.analysis?.financialHealth).toMatchObject({ netBalance: 18, expenseGrowthRate: 100 });
    expect(trend).toHaveLength(29);
    expect(trend[0]).toEqual({ label: '1日', income: 30, expense: 0 });
    expect(trend[28]).toEqual({ label: '29日', income: 0, expense: 12 });
  });

  it('最早可选月份的对比周期也止于上月月末', () => {
    const period = getStatsPeriods('month', new Date(2026, 1, 28))[11];
    expect(period.label).toBe('2025年3月');
    expect(period.previousRange.end).toEqual(new Date(2025, 1, 28, 23, 59, 59, 999));
  });

  it('年度趋势按月份汇总', () => {
    const [period] = getStatsPeriods('year', new Date(2025, 0, 1));
    const trend = buildStatsTrendData([
      transaction('2025-02-01', 'income', 30),
    ], period, 'year');
    expect(trend).toHaveLength(12);
    expect(trend[1]).toEqual({ label: '2月', income: 30, expense: 0 });
  });
});
