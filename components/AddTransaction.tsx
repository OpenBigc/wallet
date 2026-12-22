import React, { useEffect, useRef, useState } from 'react';
import { X, Plus, ChevronLeft, Trash2 } from 'lucide-react';
import { TransactionType, Category, Transaction } from '../types';
import { getIconComponent, COLORS } from '../constants';
import { v4 as uuidv4 } from 'uuid';
import { toLocalDateKey } from '../services/assetEngine';
import { isExternalBillCategory } from '../services/externalBills';
import { billDate, billMoney, billSummary, editSummary } from '../services/billDisplay';
import { appendBillKey, calculateBill } from '../services/billCalculator';
import CalculatorKeyboard from './CalculatorKeyboard';
import { DateField } from './PeriodPicker';

interface AddTransactionProps {
  isOpen: boolean;
  onClose: () => void;
  onAdd: (data: Omit<Transaction, 'id'>, id: string) => Promise<void> | void;
  onUpdate?: (id: string, data: Partial<Transaction>) => Promise<void> | void;
  onDelete?: (id: string) => Promise<boolean | void> | boolean | void;
  categories: Category[];
  onAddCategory: (category: Category) => Promise<void> | void;
  editData?: Transaction | null;
}

const AddTransaction: React.FC<AddTransactionProps> = ({ isOpen, onClose, onAdd, onUpdate, onDelete, categories, onAddCategory, editData }) => {
  const [type, setType] = useState<TransactionType>('expense');
  const [expression, setExpression] = useState('');
  const [replace, setReplace] = useState(false);
  const [categoryId, setCategoryId] = useState('');
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState(COLORS[0]);
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const draftId = useRef('');

  useEffect(() => {
    if (!isOpen) return;
    draftId.current = uuidv4();
    setType(editData?.type ?? 'expense');
    setExpression(editData?.amount.toFixed(2) ?? '');
    setReplace(!!editData);
    setCategoryId(editData?.categoryId ?? '');
    setNote(editData ? billSummary(editData) : '');
    setDate(editData ? billDate(editData.date) : toLocalDateKey(new Date()));
    setCreating(false);
    setName('');
    setTyping(false);
    setError('');
  }, [isOpen, editData]);

  if (!isOpen) return null;
  const options = categories.filter(c => c.type === type && isExternalBillCategory(type, c.id));
  const result = calculateBill(expression);
  const handleKey = (key: string) => {
    setError('');
    if (key === '=') {
      if (!result || Number(result) < 0) return setError('请检查算式');
      setExpression(result);
      setReplace(true);
    } else {
      setExpression(appendBillKey(replace && /[0-9.]/.test(key) ? '' : expression, key));
      setReplace(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      if (creating) {
        if (!name.trim()) return setError('请填写分类名称');
        const id = uuidv4();
        await onAddCategory({ id, type, name: name.trim(), color, icon: 'Star' });
        setCategoryId(id);
        setName('');
        setCreating(false);
        setError('');
        return;
      }
      if (!result || Number(result) <= 0) return setError('请输入有效金额');
      if (!options.some(c => c.id === categoryId)) return setError('请选择分类');
      if (!date) return setError('请选择日期');
      const amount = editData && editData.amount.toFixed(2) === expression ? editData.amount : Number(result);
      const data = { type, categoryId, amount, date };
      if (editData && onUpdate) {
        await onUpdate(editData.id, { ...data, date: date === billDate(editData.date) ? editData.date : date, ...editSummary(editData, note) });
      } else {
        await onAdd({ ...data, note }, draftId.current);
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败');
    } finally {
      setBusy(false);
    }
  };

  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
    <form onSubmit={submit} role="dialog" aria-modal="true" aria-label={creating ? '新建分类' : editData ? '编辑账单' : '记账'}
      className="flex h-full max-h-[850px] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-white"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-2">
        <button type="button" disabled={busy} aria-label={creating ? '返回' : '关闭'} className="grid h-11 w-11 place-items-center"
          onClick={() => { setError(''); creating ? setCreating(false) : onClose(); }}>{creating ? <ChevronLeft /> : <X />}</button>
        {creating ? <h2 className="font-semibold">新建分类</h2> : <div className="flex rounded-xl bg-accent p-1">
          {(['expense', 'income'] as const).map(kind => <button key={kind} type="button" aria-pressed={kind === type}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${kind === type ? 'bg-white shadow-sm' : 'text-secondary'}`}
            onClick={() => { if (type !== kind) setCategoryId(''); setType(kind); setError(''); }}>{kind === 'expense' ? '支出' : '收入'}</button>)}
        </div>}
        <button disabled={busy} className="h-11 rounded-xl bg-primary px-4 text-sm font-bold text-white disabled:opacity-50">{creating ? '创建' : editData ? '更新' : '保存'}</button>
      </div>
      {error && <p role="alert" className="px-4 text-center text-sm text-danger">{error}</p>}
      {creating ? <div className="space-y-6 overflow-y-auto p-5">
        <input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="分类名称" className="w-full rounded-xl border border-border p-3" />
        <div className="grid grid-cols-6 gap-3">{COLORS.map(c => <button key={c} type="button" aria-label={c} onClick={() => setColor(c)}
          className={`aspect-square rounded-full ${color === c ? 'ring-2 ring-primary ring-offset-2' : ''}`} style={{ backgroundColor: c }} />)}</div>
      </div> : <>
        <button type="button" aria-label="金额" onClick={() => setTyping(false)} className="shrink-0 px-4 pb-2 text-right tabular-nums">
          <span className="block truncate text-xs text-secondary" dir="rtl"><bdi dir="ltr">{replace ? '' : expression || '金额'}</bdi></span>
          <span className="block break-all text-3xl font-bold">{result ? billMoney(Number(result)) : expression ? '—' : '¥0.00'}</span>
        </button>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-3">
          <div className="flex items-center gap-2">
            <DateField label="日期" value={date} onChange={setDate} />
            {editData && onDelete && <button type="button" disabled={busy} onClick={async () => {
              setBusy(true);
              try {
                const deleted = await onDelete(editData.id);
                if (deleted === false) setBusy(false);
              } catch {
                setError('删除失败');
                setBusy(false);
              }
            }} className="flex h-11 items-center gap-1 px-2 text-sm text-danger"><Trash2 size={16} />删除</button>}
          </div>
          <textarea aria-label="摘要" rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="摘要" onFocus={() => setTyping(true)} onBlur={() => setTyping(false)}
            className="block w-full resize-none rounded-xl border border-border px-3 py-2 text-base" />
          <div className="grid grid-cols-5 gap-x-1 gap-y-2">
            {options.map(cat => {
              const Icon = getIconComponent(cat.icon);
              return <button key={cat.id} type="button" aria-pressed={categoryId === cat.id} onClick={() => { setCategoryId(cat.id); setError(''); }}
                className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl text-xs ${categoryId === cat.id ? 'bg-primary text-white' : 'bg-surface'}`}>
                <Icon size={20} /><span className="w-full truncate">{cat.name}</span>
              </button>;
            })}
            <button type="button" onClick={() => { setCreating(true); setError(''); }} className="flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border text-xs"><Plus size={20} />添加</button>
          </div>
          {editData?.sourcePackage && <p className="break-all text-xs text-secondary">来源：{editData.sourcePackage}</p>}
        </div>
        {!typing && <CalculatorKeyboard onKey={handleKey} />}
      </>}
    </form>
  </div>;
};

export default AddTransaction;
