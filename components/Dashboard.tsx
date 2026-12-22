import React, { useMemo, useState } from 'react';
import { Transaction, Category } from '../types';
import { getIconComponent } from '../constants';
import { toLocalDateKey } from '../services/assetEngine';
import { billDate, billMoney, billSummary } from '../services/billDisplay';
import PeriodPicker from './PeriodPicker';

interface DashboardProps {
  transactions: Transaction[];
  categories: Category[];
  onEdit: (transaction: Transaction) => void;
}

export function BillList({ transactions, categories, onEdit }: DashboardProps) {
  const groups = useMemo(() => {
    const days = new Map<string, Transaction[]>();
    for (const t of transactions) {
      const key = billDate(t.date);
      if (!days.has(key)) days.set(key, []);
      days.get(key)!.push(t);
    }
    return [...days].sort(([a], [b]) => b.localeCompare(a));
  }, [transactions]);
  if (!groups.length) return <p className="py-16 text-center text-secondary">暂无账单</p>;
  return <div className="space-y-5">
    {groups.map(([date, bills]) => {
      const day = new Date(`${date}T00:00:00`);
      const totals = sumBills(bills);
      return <section key={date}>
        <div className="flex flex-wrap items-center justify-between gap-1 border-b border-border pb-2 text-xs text-secondary">
          <h3 className="text-sm font-semibold text-primary">{day.getMonth() + 1}月{day.getDate()}日 · {day.toLocaleDateString('zh-CN', { weekday: 'short' })}</h3>
          <span>{totals.expense > 0 && `−${billMoney(totals.expense)} `}{totals.income > 0 && <span className="text-success">+{billMoney(totals.income)}</span>}</span>
        </div>
        {bills.map(t => {
          const category = categories.find(c => c.id === t.categoryId);
          const Icon = getIconComponent(category?.icon || 'MoreHorizontal');
          const summary = billSummary(t);
          return <button key={t.id} type="button" onClick={() => onEdit(t)} className="flex w-full items-center gap-3 py-3 text-left active:bg-surface">
            <Icon className="h-5 w-5 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block whitespace-pre-wrap break-all font-medium">{summary || category?.name || '未分类'}</span>
              {summary && <span className="block text-sm text-secondary">{category?.name ?? '未分类'}</span>}
            </span>
            <span className={`max-w-[50%] break-all text-right font-semibold ${t.type === 'income' ? 'text-success' : 'text-primary'}`}>
              {t.type === 'income' ? '+' : '−'}{billMoney(t.amount)}
            </span>
          </button>;
        })}
      </section>;
    })}
  </div>;
}

function sumBills(transactions: Transaction[]) {
  const totals = { income: 0, expense: 0 };
  for (const t of transactions) totals[t.type] += t.amount;
  return totals;
}

export default function Dashboard({ transactions, categories, onEdit }: DashboardProps) {
  const [date, setDate] = useState(() => new Date());
  const [query, setQuery] = useState('');
  const month = toLocalDateKey(date).slice(0, 7);
  const bills = useMemo(() => transactions.filter(t => billDate(t.date).startsWith(month))
    .sort((a, b) => b.date.localeCompare(a.date)), [transactions, month]);
  const totals = sumBills(bills);
  return <div className="animate-slide-up space-y-4">
    <div className="sticky z-20 bg-white" style={{ top: 'calc(env(safe-area-inset-top) + 4rem)' }}>
      <PeriodPicker date={date} onChange={setDate} />
    </div>
    <div className="grid grid-cols-2 gap-3 rounded-2xl bg-surface p-4">
      <div><p className="text-xs text-secondary">支出</p><p className="break-all text-xl font-bold">{billMoney(totals.expense)}</p></div>
      <div><p className="text-xs text-secondary">收入</p><p className="break-all text-xl font-bold text-success">{billMoney(totals.income)}</p></div>
    </div>
    <input type="search" aria-label="搜索本月账单" placeholder="搜索本月账单" value={query} onChange={e => setQuery(e.target.value)} className="h-11 w-full rounded-xl border border-border px-3 text-sm" />
    <BillList transactions={!query.trim() ? bills : bills.filter(t => [billSummary(t), categories.find(c => c.id === t.categoryId)?.name, t.amount.toFixed(2)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))} categories={categories} onEdit={onEdit} />
  </div>;
}
