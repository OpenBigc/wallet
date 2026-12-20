import type { Category, Transaction } from '../types';
import { buildAnalysisSnapshot, getAnalysisPeriodRange, type AnalysisPeriod, type AnalysisPeriodRange } from './analysisEngine';
import { toLocalDateKey } from './assetEngine';

interface StatsPeriod extends AnalysisPeriodRange {
  label: string;
  value: string;
  previousRange: AnalysisPeriodRange;
}

const describePeriod = (mode: AnalysisPeriod, { start, end }: AnalysisPeriodRange, current: boolean) => {
  if (mode === 'week') {
    const label = `${start.getMonth() + 1}/${start.getDate()}-${end.getMonth() + 1}/${end.getDate()}`;
    return { label: current ? '本周' : label, value: `W-${start.getTime()}` };
  }
  const year = start.getFullYear();
  const month = start.getMonth();
  return mode === 'month'
    ? { label: current ? '本月' : `${year}年${month + 1}月`, value: `M-${year}-${month}` }
    : { label: current ? '今年' : `${year}年`, value: `Y-${year}` };
};

export const getStatsPeriods = (mode: AnalysisPeriod, today = new Date()): StatsPeriod[] => {
  const periods: StatsPeriod[] = [];
  let range = getAnalysisPeriodRange(mode, today);
  for (let i = 0; i < 12; i += 1) {
    // 从周期起点的前一毫秒定位上个周期，避免月末回退时日期溢出。
    const previousRange = getAnalysisPeriodRange(mode, new Date(range.start.getTime() - 1));
    periods.push({ ...range, ...describePeriod(mode, range, i === 0), previousRange });
    range = previousRange;
  }
  return periods;
};

// 纯日期是本地记账日；带时间的记录保留原时区信息。
const localDateTime = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date}T00:00:00` : date;

export const buildStatsPeriodData = (
  transactions: Transaction[],
  categories: Category[],
  mode: AnalysisPeriod,
  period?: StatsPeriod,
) => {
  if (!period) return { transactions: [], totalIncome: 0, totalExpense: 0, analysis: null };

  const filtered: Transaction[] = [];
  const comparison: Transaction[] = [];
  const totals = { income: 0, expense: 0 };
  for (const transaction of transactions) {
    const date = localDateTime(transaction.date);
    const time = new Date(date);
    if (time >= period.previousRange.start && time <= period.end) {
      comparison.push(date === transaction.date ? transaction : { ...transaction, date });
      if (time >= period.start) {
        filtered.push(transaction);
        totals[transaction.type] += transaction.amount;
      }
    }
  }

  const analysis = buildAnalysisSnapshot({
    transactions: comparison,
    categories,
    period: mode,
    range: period,
    previousRange: period.previousRange,
  });
  return { transactions: filtered, totalIncome: totals.income, totalExpense: totals.expense, analysis };
};

export const buildStatsTrendData = (transactions: Transaction[], period: AnalysisPeriodRange, mode: AnalysisPeriod) => {
  const points = new Map<string, { label: string; income: number; expense: number }>();
  const yearly = mode === 'year';
  const key = (date: Date) => yearly ? toLocalDateKey(date).slice(0, 7) : toLocalDateKey(date);
  const current = new Date(period.start);
  while (current <= period.end) {
    const label = yearly ? `${current.getMonth() + 1}月` : `${current.getDate()}日`;
    points.set(key(current), { label, income: 0, expense: 0 });
    if (yearly) current.setMonth(current.getMonth() + 1, 1);
    else current.setDate(current.getDate() + 1);
  }

  for (const transaction of transactions) {
    const point = points.get(key(new Date(localDateTime(transaction.date))));
    if (point) point[transaction.type] += transaction.amount;
  }
  return [...points.values()];
};
