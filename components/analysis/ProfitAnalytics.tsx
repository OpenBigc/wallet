import React, { useMemo, useState } from 'react';
import {
  Area,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart as RechartsPieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import PeriodPicker from '../PeriodPicker';
import { AssetPerformanceSnapshot } from '../../types';
import {
  AssetPositionView,
  buildAssetHoldingDistribution,
  mergeAssetHoldingDistribution,
} from '../../services/assetEngine';

type AssetTrendRange = 'month' | 'year' | 'all';
type AssetCalendarMode = 'month' | 'year';
type CumulativeAssetTrend = AssetPerformanceSnapshot & {
  cumulativeProfitRate: number;
  cumulativeBenchmarkChangePercent: number;
};

type Distribution = ReturnType<typeof buildAssetHoldingDistribution>;

const ProfitAnalytics = ({
  history,
  positions,
  usdDistribution,
  showCnyHistory,
}: {
  history: AssetPerformanceSnapshot[];
  positions: AssetPositionView[];
  usdDistribution: Distribution;
  showCnyHistory: boolean;
}) => {
  const [trendRange, setTrendRange] = useState<AssetTrendRange>('month');
  const [calendarMode, setCalendarMode] = useState<AssetCalendarMode>('month');
  const distribution = useMemo(() => buildAssetHoldingDistribution(positions), [positions]);
  const latest = history.at(-1);
  const cumulativeTrendHistory = useMemo(() => buildCumulativeTrendHistory(history), [history]);
  const filteredHistory = useMemo(() => filterPerformanceHistory(history, trendRange), [history, trendRange]);
  const filteredTrendHistory = useMemo(
    () => filterPerformanceHistory(cumulativeTrendHistory, trendRange),
    [cumulativeTrendHistory, trendRange],
  );
  const trendData = filteredTrendHistory.map((item) => ({
    ...item,
    label: `${Number(item.date.slice(5, 7))}/${Number(item.date.slice(8, 10))}`,
  }));
  const [selectedYear, setSelectedYear] = useState<Date | null>(null);
  const calendarYear = String(selectedYear?.getFullYear() ?? latest?.date.slice(0, 4) ?? new Date().getFullYear());
  const calendarMonths = buildCalendarMonths(calendarYear, history);
  const calendarYears = buildCalendarYears(history);
  const calendarProfit = (calendarMode === 'month' ? calendarMonths : calendarYears)
    .reduce((sum, item) => sum + (item.value ?? 0), 0);
  const rangeProfit = filteredHistory.reduce((sum, item) => sum + item.dailyProfit, 0);
  const latestTrend = filteredTrendHistory.at(-1);
  const cumulativeProfitRate = latestTrend?.cumulativeProfitRate ?? 0;
  const cumulativeBenchmark = latestTrend?.cumulativeBenchmarkChangePercent ?? 0;

  return (
    <div className="space-y-4">
      {showCnyHistory && <>
      <section className="bg-white border border-border p-5 rounded-2xl">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h3 className="text-base font-semibold text-primary">{usdDistribution.length > 0 ? '人民币收益走势' : '收益走势'}</h3>
            {filteredTrendHistory.length > 0 && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs mt-2">
                <span className={profitTone(rangeProfit)}>区间收益 {formatSignedCurrency(rangeProfit)}</span>
                <span className={profitTone(cumulativeProfitRate)}>我的收益 {formatSignedPercent(cumulativeProfitRate)}</span>
                <span className={profitTone(cumulativeBenchmark)}>上证指数 {formatSignedPercent(cumulativeBenchmark)}</span>
              </div>
            )}
          </div>
        </div>
        <SegmentedControl value={trendRange} options={[
          { value: 'month', label: '本月' }, { value: 'year', label: '今年' }, { value: 'all', label: '全部' },
        ]} onChange={(value) => setTrendRange(value as AssetTrendRange)} />
        <div className="h-48">
          {trendData.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={trendData} margin={{ top: 12, right: 4, left: -18, bottom: 0 }}>
                <defs>
                  <linearGradient id="assetProfitTrend" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#ef4444" stopOpacity={0.16} />
                    <stop offset="95%" stopColor="#ef4444" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#52525b' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 10, fill: '#52525b' }} axisLine={false} tickLine={false} width={48} />
                <Tooltip formatter={(value: number, name) => [formatSignedPercent(value), String(name)]}
                  labelFormatter={(label) => String(label)}
                  contentStyle={{ borderRadius: '12px', border: '1px solid #e4e4e7', fontSize: '12px', boxShadow: 'none' }} />
                <Area type="monotone" dataKey="cumulativeProfitRate" stroke="#ef4444" strokeWidth={2}
                  fill="url(#assetProfitTrend)" name="我的收益" />
                <Line type="monotone" dataKey="cumulativeBenchmarkChangePercent" stroke="#6384e8"
                  strokeWidth={1.8} dot={false} name="上证指数" />
              </ComposedChart>
            </ResponsiveContainer>
          ) : <EmptyPanel label="暂无走势" />}
        </div>
      </section>

      <section className="bg-white border border-border p-5 rounded-2xl">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h3 className="text-base font-semibold text-primary">{usdDistribution.length > 0 ? '人民币盈亏日历' : '盈亏日历'}</h3>
            <p className={`text-sm mt-1 ${profitTone(calendarProfit)}`}>{formatSignedCurrency(calendarProfit)}</p>
          </div>
          {calendarMode === 'month' && <PeriodPicker date={new Date(Number(calendarYear), 0, 1)} mode="year" onChange={setSelectedYear} />}
        </div>
        <SegmentedControl value={calendarMode} options={[{ value: 'month', label: '月' }, { value: 'year', label: '年' }]}
          onChange={(value) => setCalendarMode(value as AssetCalendarMode)} />
        {calendarMode === 'month' && <div className="grid grid-cols-3 gap-2">
          {calendarMonths.map((item) => <ProfitCell key={item.label} label={item.label} value={item.value} />)}
        </div>}
        {calendarMode === 'year' && <div className="grid grid-cols-2 gap-2">
          {calendarYears.length > 0 ? calendarYears.map((item) => <ProfitCell key={item.label} label={item.label} value={item.value} />)
            : <div className="col-span-2"><EmptyPanel label="暂无盈亏" /></div>}
        </div>}
      </section>
      </>}
      {(distribution.length > 0 || usdDistribution.length === 0) && <HoldingDistribution
        title={usdDistribution.length > 0 ? '人民币持仓分布' : '持仓分布'} distribution={distribution} />}
      {usdDistribution.length > 0 && <HoldingDistribution title="美元持仓分布" distribution={usdDistribution} />}
    </div>
  );
};

const HoldingDistribution = ({ title, distribution }: { title: string; distribution: Distribution }) => {
  const [mode, setMode] = useState('merged');
  const mergedDistribution = useMemo(() => mergeAssetHoldingDistribution(distribution), [distribution]);
  const visibleDistribution = mode === 'merged' ? mergedDistribution : distribution;
  const pieData = visibleDistribution.map((item) => ({ ...item })) as Array<Record<string, string | number>>;
  return <section className="bg-white border border-border p-5 rounded-2xl">
    <h3 className="text-base font-semibold text-primary mb-4">{title}</h3>
    <SegmentedControl value={mode} options={[{ value: 'merged', label: '合并' }, { value: 'holdings', label: '明细' }]} onChange={setMode} />
    {distribution.length > 0 ? <div className="grid grid-cols-[7rem_1fr] gap-4 items-center">
      <div className="relative h-28">
        <ResponsiveContainer width="100%" height="100%"><RechartsPieChart>
          <Pie data={pieData} dataKey="value" innerRadius={34} outerRadius={52} paddingAngle={2}>
            {visibleDistribution.map((item) => <Cell key={item.id} fill={item.color} />)}
          </Pie>
          <Tooltip formatter={(value: number) => formatAssetMoney(value)} contentStyle={{ borderRadius: '12px', border: '1px solid #e4e4e7', fontSize: '12px' }} />
        </RechartsPieChart></ResponsiveContainer>
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
          <span className="text-lg font-semibold text-primary">{visibleDistribution.length}</span><span className="text-xs text-secondary">持仓</span>
        </div>
      </div>
      <div className="space-y-3 min-w-0 max-h-64 overflow-y-auto">
        {visibleDistribution.map((item) => <div key={item.id} className="grid grid-cols-[0.5rem_1fr_auto] gap-2 items-center text-xs">
          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: item.color }} />
          <span className="text-primary min-w-0"><span className="block break-words">{item.name}</span>
            <span className="block mt-1 break-all text-secondary tabular-nums">{formatAssetMoney(item.value)}</span></span>
          <span className="text-secondary">{item.percent.toFixed(1)}%</span>
        </div>)}
      </div>
    </div> : <EmptyPanel label="暂无分布" />}
  </section>;
};

const SegmentedControl = ({ value, options, onChange }: {
  value: string; options: { value: string; label: string }[]; onChange: (value: string) => void;
}) => <div className="flex bg-surface p-1 rounded-xl border border-border mb-4">
  {options.map((option) => <button key={option.value} type="button" onClick={() => onChange(option.value)}
    className={`flex-1 h-8 rounded-lg text-xs font-semibold ${value === option.value ? 'bg-primary text-white' : 'text-secondary'}`}>
    {option.label}
  </button>)}
</div>;

const EmptyPanel = ({ label }: { label: string }) =>
  <div className="h-full min-h-32 flex items-center justify-center text-sm text-secondary">{label}</div>;

const ProfitCell: React.FC<{ label: string; value?: number; square?: boolean }> = ({ label, value, square = false }) =>
  <div className={`${square ? 'aspect-square' : 'h-16'} rounded-lg flex flex-col items-center justify-center text-[10px] ${
    !label ? 'bg-transparent' : typeof value === 'number' ? value >= 0 ? 'bg-red-50 text-danger' : 'bg-emerald-50 text-success' : 'bg-surface text-secondary'}`}>
    {label && <><span className="text-[11px] text-primary/70">{label}</span>{typeof value === 'number' && <span className="break-all text-center text-xs">{formatSignedCurrency(value)}</span>}</>}
  </div>;

const profitTone = (value: number) => (value >= 0 ? 'text-danger' : 'text-success');
const formatAssetMoney = (value: number) =>
  `${value <= -0.005 ? '-' : ''}¥${Math.abs(value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const formatSignedCurrency = (value: number) => `${value >= 0 ? '+' : '-'}¥${Math.abs(value).toFixed(2)}`;
const formatSignedPercent = (value: number) => `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;

const buildCumulativeTrendHistory = (history: AssetPerformanceSnapshot[]): CumulativeAssetTrend[] => {
  let profitMultiplier = 1;
  let benchmarkMultiplier = 1;
  return [...history].sort((left, right) => left.date.localeCompare(right.date)).map((item) => {
    profitMultiplier *= 1 + item.dailyProfitRate / 100;
    benchmarkMultiplier *= 1 + item.benchmarkChangePercent / 100;
    return { ...item, cumulativeProfitRate: (profitMultiplier - 1) * 100,
      cumulativeBenchmarkChangePercent: (benchmarkMultiplier - 1) * 100 };
  });
};

const filterPerformanceHistory = <T extends AssetPerformanceSnapshot>(history: T[], range: AssetTrendRange) => {
  if (range === 'all' || history.length === 0) return history;
  const latestDate = parseDateKey(history.at(-1)?.date ?? new Date().toISOString().split('T')[0]);
  const start = new Date(latestDate);
  if (range === 'month') start.setDate(1);
  else start.setMonth(0, 1);
  const startKey = toDateKey(start);
  return history.filter((item) => item.date >= startKey);
};

const buildCalendarMonths = (year: string, history: AssetPerformanceSnapshot[]) => {
  const monthMap = new Map<string, number>();
  history.filter((item) => item.date.startsWith(year)).forEach((item) => {
    const month = item.date.slice(5, 7);
    monthMap.set(month, (monthMap.get(month) ?? 0) + item.dailyProfit);
  });
  return Array.from({ length: 12 }, (_, index) => {
    const month = String(index + 1).padStart(2, '0');
    return { label: `${index + 1}月`, value: monthMap.has(month) ? monthMap.get(month) : undefined };
  });
};

const buildCalendarYears = (history: AssetPerformanceSnapshot[]) => {
  const yearMap = new Map<string, number>();
  history.forEach((item) => {
    const year = item.date.slice(0, 4);
    yearMap.set(year, (yearMap.get(year) ?? 0) + item.dailyProfit);
  });
  return Array.from(yearMap.entries()).sort(([left], [right]) => left.localeCompare(right))
    .map(([year, value]) => ({ label: `${year}年`, value }));
};

const parseDateKey = (date: string) => {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year, month - 1, day);
};
const toDateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export default ProfitAnalytics;
