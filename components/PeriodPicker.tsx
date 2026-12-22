import React from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { toLocalDateKey } from '../services/assetEngine';
import type { AnalysisPeriod } from '../services/analysisEngine';

export function dateLabel(value: string) {
  const match = /^(\d{4})-0?(\d{1,2})-0?(\d{1,2})$/.exec(value);
  return match ? `${match[1]}年${Number(match[2])}月${Number(match[3])}日` : value;
}

export function DateField({ label, value, onChange }: {
  label: string; value: string; onChange: (date: string) => void;
}) {
  return <span className="relative flex h-11 min-w-0 flex-1 items-center justify-between rounded-xl border border-border px-3 text-sm focus-within:border-primary">
    {dateLabel(value) || '选择日期'}<CalendarDays size={17} className="text-secondary" />
    <input aria-label={label} type="date" value={value} onChange={event => onChange(event.target.value)}
      className="absolute inset-0 h-full w-full opacity-0" />
  </span>;
}

export default function PeriodPicker({ date, mode = 'month', onChange }: {
  date: Date; mode?: AnalysisPeriod; onChange: (date: Date) => void;
}) {
  const year = date.getFullYear(), month = date.getMonth();
  const shift = (step: number) => mode === 'year' ? new Date(year + step, 0, 1)
    : mode === 'month' ? new Date(year, month + step, 1) : new Date(year, month, date.getDate() + step * 7);
  const end = new Date(year, month, date.getDate() + 6);
  const label = mode === 'year' ? `${year}年` : mode === 'month' ? `${year}年${month + 1}月`
    : `${year}年${month + 1}月${date.getDate()}日–${end.getMonth() + 1}月${end.getDate()}日`;
  const touch = React.useRef<{ x: number; y: number } | null>(null);
  const today = new Date();
  const current = mode === 'week' ? today >= date && today < shift(1)
    : year === today.getFullYear() && (mode === 'year' || month === today.getMonth());
  return <div className="flex min-h-11 flex-wrap items-center justify-between touch-pan-y"
    onTouchStart={e => {
      const finger = e.touches[0];
      touch.current = e.touches.length === 1 ? { x: finger.clientX, y: finger.clientY } : null;
    }}
    onTouchEnd={e => {
      const start = touch.current;
      touch.current = null;
      if (!start) return;
      const finger = e.changedTouches[0];
      const dx = finger.clientX - start.x;
      if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(finger.clientY - start.y)) onChange(shift(dx < 0 ? 1 : -1));
    }}>
    <button aria-label="上一期" onClick={() => onChange(shift(-1))} className="grid h-11 w-11 place-items-center"><ChevronLeft size={20} /></button>
    <label className="relative flex min-h-11 items-center text-base font-semibold">{label}
      {mode === 'year' ? <select aria-label="选择年份" className="absolute inset-0 h-full w-full opacity-0" value={year} onChange={e => onChange(new Date(Number(e.target.value), 0, 1))}>
        {Array.from({ length: 101 }, (_, i) => year + 50 - i).map(y => <option key={y} value={y}>{y}年</option>)}
      </select> : <input aria-label={mode === 'month' ? '选择月份' : '选择周日期'} type={mode === 'month' ? 'month' : 'date'}
        value={toLocalDateKey(date).slice(0, mode === 'month' ? 7 : 10)} className="absolute inset-0 h-full w-full opacity-0"
        onChange={e => { if (e.target.value) onChange(new Date(`${e.target.value}${mode === 'month' ? '-01' : ''}T00:00:00`)); }} />}
    </label>
    {!current && <button type="button" className="min-h-11 px-1 text-xs font-semibold" onClick={() => onChange(new Date())}>
      {mode === 'month' ? '回到本月' : mode === 'week' ? '本周' : '今年'}
    </button>}
    <button aria-label="下一期" onClick={() => onChange(shift(1))} className="grid h-11 w-11 place-items-center"><ChevronRight size={20} /></button>
  </div>;
}
