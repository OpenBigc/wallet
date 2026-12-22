import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip, ComposedChart, Bar, Line, XAxis, CartesianGrid, YAxis } from 'recharts';
import { Transaction, Category, TransactionType } from '../types';
import type { AnalysisPeriod } from '../services/analysisEngine';
import { buildStatsPeriodData, buildStatsTrendData, getStatsPeriods } from '../services/statsPeriods';
import { billCategories } from '../services/billCategories';
import { billDate, billMoney as money } from '../services/billDisplay';
import { toLocalDateKey } from '../services/assetEngine';
import PeriodPicker, { dateLabel } from './PeriodPicker';
import { BillList } from './Dashboard';

interface StatsProps {
  transactions: Transaction[];
  categories: Category[];
  onEdit: (transaction: Transaction) => void;
}

type Trend = TransactionType | 'both';
const types = { expense: '支出', income: '收入' };
const modeLabels = { week: '周', month: '月', year: '年' };


function Switch<T extends string>({ labels, value, change }: { labels: Record<T, string>; value: T; change: (next: T) => void }) {
  return <div className="flex gap-1 rounded-xl bg-accent p-1">
    {(Object.keys(labels) as T[]).map(key => <button key={key} aria-pressed={key === value} onClick={() => change(key)}
      className={`min-h-9 flex-1 whitespace-nowrap rounded-lg px-2 text-sm ${key === value ? 'bg-white font-semibold shadow-sm' : 'text-secondary'}`}>{labels[key]}</button>)}
  </div>;
}

export default function Stats({ transactions, categories, onEdit }: StatsProps) {
  const [mode, setMode] = useState<AnalysisPeriod>('month');
  const [date, setDate] = useState(() => new Date());
  const [chart, setChart] = useState<TransactionType>('expense');
  const [trend, setTrend] = useState<Trend>('expense');
  const [detail, setDetail] = useState<{ title: string; filter: (t: Transaction) => boolean; scroll: number } | null>(null);
  const period = useMemo(() => getStatsPeriods(mode, date)[0], [mode, date]);
  const data = useMemo(() => buildStatsPeriodData(transactions, categories, mode, period), [transactions, categories, mode, period]);
  const today = toLocalDateKey(new Date());
  const points = useMemo(() => buildStatsTrendData(data.transactions, period, mode).map((point, index) => ({ ...point, index })).filter((point, index) => {
    const start = new Date(period.start);
    if (mode === 'year') start.setMonth(index, 1);
    else start.setDate(start.getDate() + index);
    return toLocalDateKey(start) <= today || !!(point.income || point.expense);
  }), [data, period, mode, today]);
  const allCategories = useMemo(() => billCategories(data.transactions, categories, chart, false), [data, categories, chart]);
  const slices = useMemo(() => billCategories(data.transactions, categories, chart), [data, categories, chart]);
  const total = chart === 'expense' ? data.totalExpense : data.totalIncome;
  const health = data.analysis?.financialHealth;

  function open(title: string, filter: (t: Transaction) => boolean) {
    setDetail({ title, filter, scroll: window.scrollY });
    window.scrollTo(0, 0);
  }
  function showPoint(index: number) {
    if (!points[index]) return;
    const day = new Date(period.start);
    const offset = points[index].index;
    if (mode === 'year') day.setMonth(offset, 1);
    else day.setDate(day.getDate() + offset);
    const key = toLocalDateKey(day).slice(0, mode === 'year' ? 7 : 10);
    const label = mode === 'year' ? `${day.getFullYear()}年${day.getMonth() + 1}月` : dateLabel(key);
    open(`${label} ${trend === 'both' ? '收支' : types[trend]}`, t => billDate(t.date).startsWith(key) && (trend === 'both' || t.type === trend));
  }
  function showSlice(index: number) {
    const slice = slices[index];
    if (slice) open(`${slice.name} ${types[chart]}`, t => t.type === chart && slice.ids.includes(t.categoryId));
  }
  if (detail) return <div className="space-y-4">
    <button className="flex min-h-11 items-center gap-2 font-semibold" aria-label="返回统计" onClick={() => {
      setDetail(null);
      requestAnimationFrame(() => window.scrollTo(0, detail.scroll));
    }}><ChevronLeft size={20} />{detail.title}</button>
    <BillList transactions={data.transactions.filter(detail.filter)} categories={categories} onEdit={onEdit} />
  </div>;

  return <div className="animate-slide-up space-y-4">
    <Switch labels={modeLabels} value={mode} change={setMode} />
    <PeriodPicker mode={mode} date={period.start} onChange={setDate} />
    <section className="grid grid-cols-2 gap-3 rounded-2xl bg-surface p-4">
      <Metric label="总支出" value={money(data.totalExpense)} large />
      <Metric label="总收入" value={money(data.totalIncome)} large color="text-success" />
      {health && <>
        <div className="col-span-2 border-t border-border" />
        <Metric label="净结余" value={money(health.netBalance)} color={health.netBalance < 0 ? 'text-danger' : 'text-success'} />
        <Metric label="储蓄率" value={`${health.savingsRate.toFixed(1)}%`} />
        <Metric label="日均支出" value={money(health.avgDailyExpense)} />
        <Metric label="支出增长" value={`${health.expenseGrowthRate > 0 ? '+' : ''}${health.expenseGrowthRate.toFixed(1)}%`} />
      </>}
    </section>
    <section className="rounded-2xl border border-border bg-white p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-1">
        <h3 className="font-semibold">收支趋势</h3>
        <Switch labels={{ ...types, both: '收支' }} value={trend} change={setTrend} />
      </div>
      <div className="h-48">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
            onClick={state => { if (state.activeTooltipIndex != null) showPoint(Number(state.activeTooltipIndex)); }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#52525b' }} axisLine={false} tickLine={false} />
            <YAxis width="auto" tickFormatter={v => Number(v).toFixed(2)} tick={{ fontSize: 10, fill: '#52525b' }} axisLine={false} tickLine={false} />
            <Tooltip formatter={money} />
            {(['expense', 'income'] as const).filter(type => trend === 'both' || trend === type).map(type => {
              const color = type === 'expense' ? '#27272a' : '#047857';
              if (trend !== 'both') return <Bar key={type} dataKey={type} name={types[type]} fill={color} radius={[3,3,0,0]} maxBarSize={32} isAnimationActive={false} />;
              return <Line key={type} type="linear" dataKey={type} name={types[type]} stroke={color}
                strokeWidth={2} dot={{ r: 2 }} isAnimationActive={false} />;
            })}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="flex gap-2 overflow-x-auto">
        {points.map((point, index) => <button key={index} onClick={() => showPoint(index)} className="min-h-11 shrink-0 rounded-xl bg-surface px-3 text-xs">
          {point.label} {trend !== 'income' && money(point.expense)} {trend !== 'expense' && <span className="text-success">+{money(point.income)}</span>}
        </button>)}
      </div>
    </section>
    <section className="rounded-2xl border border-border bg-white p-4">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">分类占比</h3>
        <Switch labels={types} value={chart} change={setChart} />
      </div>
      {slices.length ? <>
        <div className="relative h-48">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart><Pie data={slices} innerRadius={65} outerRadius={86} paddingAngle={2} dataKey="value" isAnimationActive={false}
              onClick={(_, index) => showSlice(index)}>{slices.map((entry, index) => <Cell key={index} fill={entry.color} />)}</Pie></PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 grid place-content-center text-center text-xs text-secondary">
            合计<strong className="max-w-[120px] break-all text-base text-primary">{money(total)}</strong>
          </div>
        </div>
        {allCategories.map(slice => <button key={slice.ids[0]} onClick={() => open(`${slice.name} ${types[chart]}`, t => t.type === chart && slice.ids.includes(t.categoryId))} className="flex min-h-11 w-full items-center gap-2 text-sm">
          <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: slice.color }} />
          <span className="flex-1 break-all text-left">{slice.name}
            <span className="mt-1 block h-1 overflow-hidden rounded-full bg-accent"><span className="block h-full" style={{ width: `${total ? slice.value / total * 100 : 0}%`, backgroundColor: slice.color }} /></span>
          </span>
          <strong>{money(slice.value)}</strong><span className="w-14 text-right text-secondary">{(total ? slice.value / total * 100 : 0).toFixed(1)}%</span><ChevronRight size={15} />
        </button>)}
      </> : <p className="py-8 text-center text-sm text-secondary">本周期暂无数据</p>}
    </section>
    <section className="rounded-2xl border border-border bg-white p-4">
      <h3 className="mb-2 font-semibold">支出排行</h3>
      {data.analysis?.topCategories.map((cat, i) => <button key={i} className="flex min-h-11 w-full items-center gap-3 text-sm"
        onClick={() => open(`${cat.name} 支出`, t => t.type === 'expense' && (categories.find(c => c.id === t.categoryId)?.name ?? '未知') === cat.name)}>
        <span>#{i + 1}</span><span className="flex-1 text-left">{cat.name}</span><span className="text-secondary">{cat.percentage.toFixed(1)}%</span><strong>{money(cat.amount)}</strong>
      </button>)}
      {!data.analysis?.topCategories.length && <p className="text-sm text-secondary">暂无支出</p>}
    </section>
  </div>;
}

function Metric({ label, value, large, color = 'text-primary' }: { label: string; value: string; large?: boolean; color?: string }) {
  return <div className="min-w-0 tabular-nums">
    <p className="text-xs text-secondary">{label}</p>
    <p className={`break-all font-bold ${large ? 'text-xl' : 'text-base'} ${color}`}>{value}</p>
  </div>;
}
