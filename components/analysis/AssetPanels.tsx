import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarClock, Plus, ReceiptText, Trash2, X } from 'lucide-react';
import type { AnalysisProps } from '../Analysis';
import { DateField, dateLabel } from '../PeriodPicker';
import { cancelPendingAssetTrade } from '../../services/assetTransactions';
import type { AssetQuote, AssetType, AssetHolding, AssetRecurringPlan, AssetRecurringFrequency, AssetCurrency, AssetTradeRecord } from '../../types';
import { getAssetCurrency, getAssetDisplayName, toLocalDateKey } from '../../services/assetEngine';
import { getAssetTradeCashAmount } from '../../services/cashBalance';

export const recurringFrequencyOptions: { value: AssetRecurringFrequency; label: string }[] = [
  { value: 'daily', label: '每天' },
  { value: 'weekly', label: '每周' },
  { value: 'monthly', label: '每月' },
];

export const readOptionalAmount = (value: string) => {
  const normalized = value.trim();
  if (!normalized) {
    return null;
  }
  const amount = Number(normalized);
  return Number.isFinite(amount) ? amount : Number.NaN;
};

export const formatAssetKind = (asset: { assetType: AssetType; market?: AssetHolding['market']; code: string }) => {
  if (asset.assetType === 'fund') return '基金';
  return asset.market === 'us' || /[A-Za-z]/.test(asset.code) ? '美股' : 'A股';
};

const Meta = ({ label, value, tone }: { label: string; value: string; tone?: 'positive' | 'negative' }) => (
  <div>
    <p className="text-secondary mb-1">{label}</p>
    <p className={`font-medium ${tone === 'positive' ? 'text-danger' : tone === 'negative' ? 'text-success' : 'text-primary'}`}>{value}</p>
  </div>
);

export const TradeRecordsPanel = ({ records, onUpdateCash, onClose }: {
  records: AssetTradeRecord[];
  onUpdateCash: AnalysisProps['onUpdateAssetTradeCash'];
  onClose: () => void;
}) => {
  const [editingId, setEditingId] = useState('');
  const [cashInput, setCashInput] = useState('');
  const [saving, setSaving] = useState(false);
  const sortedRecords = records.filter(record => !record.cashVoided).sort(
    (left, right) => new Date(right.occurredAt).getTime() - new Date(left.occurredAt).getTime(),
  );
  const save = async (id: string, amount: number | null) => {
    if (saving) return;
    setSaving(true);
    try {
      await onUpdateCash(id, amount);
      setEditingId('');
    } catch (error) {
      alert(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/30 flex items-end justify-center" style={{ zIndex: 100 }}>
      <div role="dialog" aria-modal="true" aria-label="交易记录" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }} className="w-full max-w-2xl max-h-[calc(100dvh-4rem)] bg-white rounded-t-3xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 pt-6 pb-4 border-b border-border">
          <h2 className="text-lg font-semibold text-primary">交易记录</h2>
          <button type="button" onClick={onClose} className="text-sm font-semibold text-secondary">
            关闭
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3">
          {sortedRecords.length === 0 ? (
            <div className="h-40 flex items-center justify-center text-sm text-secondary">暂无记录</div>
          ) : (
            sortedRecords.map((record) => (
              <div key={record.id} className="rounded-2xl border border-border bg-white p-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`text-xs font-semibold ${tradeTone(record.tradeType)}`}>{formatTradeType(record.tradeType)}</span>
                      {record.status === 'pending' && <span className="text-xs font-semibold text-warning">待成交</span>}
                      <span className="text-xs text-secondary">{formatAssetKind(record)}{' '}{record.code}</span>
                    </div>
                    <p className="text-sm font-semibold text-primary truncate mt-1">{record.name || record.code}</p>
                    <p className="text-xs text-secondary mt-1">{formatDateTime(record.occurredAt)}</p>
                  </div>
                  <div className="max-w-[50%] break-all text-right">
                    <p className="text-sm font-semibold text-primary">{record.status === 'pending' && record.inputMode === 'shares' ? '金额待确认' : formatAssetMoney(getAssetTradeCashAmount(record), getAssetCurrency(record))}</p>
                    <p className="text-xs text-secondary mt-1">
                      {record.status === 'pending' && record.inputMode !== 'shares' ? '份额待确认' : `${record.shares.toFixed(4)}份`}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3 mt-4 text-xs">
                  <Meta label="成交价" value={record.status === 'pending' ? '待确认' : formatAssetMoney(record.price, getAssetCurrency(record), 4)} />
                  <Meta label="来源" value={record.source === 'recurring' ? '定投' : '手动'} />
                  <Meta label="状态" value={record.status === 'pending' ? '待成交' : '已成交'} />
                </div>
                {editingId === record.id ? (
                  <form className="mt-4 space-y-2" ref={node => { node?.scrollIntoView({ block: 'nearest' }); }} onSubmit={(event) => {
                    event.preventDefault();
                    const amount = readOptionalAmount(cashInput);
                    if (amount === null || !Number.isFinite(amount) || amount < 0) { alert('请检查实际金额'); return; }
                    void save(record.id, amount);
                  }}>
                    <Field money label={getAssetCurrency(record) === 'USD' ? '实际金额（美元）' : '实际金额（人民币）'} value={cashInput} onChange={setCashInput} inputMode="decimal" />
                    <div className="flex justify-end gap-4 text-sm">
                      <button type="button" disabled={saving} onClick={() => setEditingId('')} className="py-2 text-secondary">取消</button>
                      <button type="submit" disabled={saving} className="py-2 font-semibold">保存</button>
                    </div>
                  </form>
                ) : (
                  <div className="mt-2 flex justify-end gap-4 text-sm">
                    {record.status === 'pending' ? (
                      <button type="button" disabled={saving} className="py-2 text-danger" onClick={() => {
                        if (cancelPendingAssetTrade(record) && window.confirm('撤销这笔待成交交易？')) void save(record.id, null);
                      }}>撤销交易</button>
                    ) : <>
                      <button type="button" disabled={saving} className="py-2 text-primary" onClick={() => {
                        setCashInput(String(getAssetTradeCashAmount(record)));
                        setEditingId(record.id);
                      }}>更正金额</button>
                      <button type="button" disabled={saving} className="py-2 text-danger" onClick={() => {
                        if (window.confirm('删除这笔交易记录？如需修正份额，请编辑资产。')) void save(record.id, null);
                      }}>删除</button>
                    </>}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

type RecurringPlanDraft = {
  existingId?: string;
  holdingId: string;
  amount: string;
  frequency: AssetRecurringFrequency;
  nextDueDate: string;
  enabled: boolean;
  startDate?: string;
};

export const RecurringPlansPanel = ({
  holdings,
  quotes,
  plans,
  onSave,
  onDelete,
  onClose,
}: {
  holdings: AssetHolding[];
  quotes: AssetQuote[];
  plans: AssetRecurringPlan[];
  onSave: AnalysisProps['onSaveAssetRecurringPlan'];
  onDelete: AnalysisProps['onDeleteAssetRecurringPlan'];
  onClose: () => void;
}) => {
  const [draft, setDraft] = useState<RecurringPlanDraft | null>(null);
  const today = toLocalDateKey(new Date());
  const fundHoldings = holdings.filter((holding) => holding.assetType === 'fund');
  const planRows = plans
    .map((plan) => {
      const holding = fundHoldings.find((item) => item.id === plan.holdingId);
      if (!holding) {
        return null;
      }
      const quote = quotes.find((item) => item.assetType === holding.assetType && item.code === holding.code);
      return { plan, holding, name: quote?.name || holding.name || holding.code };
    })
    .filter((item): item is { plan: AssetRecurringPlan; holding: AssetHolding; name: string } => Boolean(item))
    .sort((left, right) => {
      if (left.plan.enabled !== right.plan.enabled) {
        return left.plan.enabled ? -1 : 1;
      }
      return left.plan.nextDueDate.localeCompare(right.plan.nextDueDate);
    });
  const holdingsWithoutPlan = fundHoldings.filter((holding) => !plans.some((plan) => plan.holdingId === holding.id));
  const enabledCount = planRows.filter(({ plan }) => plan.enabled).length;
  const dueCount = planRows.filter(({ plan }) => plan.enabled && plan.nextDueDate <= today).length;
  const nearestDate = planRows
    .filter(({ plan }) => plan.enabled)
    .map(({ plan }) => plan.nextDueDate)
    .sort()[0] ?? '暂无';

  const getHoldingName = (holding: AssetHolding) => {
    const quote = quotes.find((item) => item.assetType === holding.assetType && item.code === holding.code);
    return quote?.name || holding.name || holding.code;
  };

  const startCreate = () => {
    const holding = holdingsWithoutPlan[0];
    if (!holding) {
      return;
    }
    setDraft({
      holdingId: holding.id,
      amount: '',
      frequency: 'monthly',
      nextDueDate: today,
      enabled: false,
    });
  };

  const startEdit = (plan: AssetRecurringPlan) => {
    setDraft({
      existingId: plan.id,
      holdingId: plan.holdingId,
      amount: String(plan.amount),
      frequency: plan.frequency,
      nextDueDate: plan.nextDueDate,
      enabled: plan.enabled,
      startDate: plan.startDate,
    });
  };

  const saveDraft = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft) {
      return;
    }
    const holding = fundHoldings.find((item) => item.id === draft.holdingId);
    const amount = Number(draft.amount || 0);
    if (!holding || amount <= 0 || !draft.nextDueDate) {
      alert('请填写完整计划');
      return;
    }
    await onSave(
      {
        holdingId: holding.id,
        amount,
        frequency: draft.frequency,
        startDate: draft.startDate ?? draft.nextDueDate,
        nextDueDate: draft.nextDueDate,
        enabled: draft.enabled,
      },
      draft.existingId,
    );
    setDraft(null);
  };

  const togglePlan = async (plan: AssetRecurringPlan) => {
    await onSave(
      {
        holdingId: plan.holdingId,
        amount: plan.amount,
        frequency: plan.frequency,
        startDate: plan.startDate,
        nextDueDate: plan.nextDueDate,
        enabled: !plan.enabled,
      },
      plan.id,
    );
  };

  const deletePlan = async (plan: AssetRecurringPlan) => {
    if (!window.confirm('删除定投计划？')) {
      return;
    }
    await onDelete(plan.id);
    if (draft?.existingId === plan.id) {
      setDraft(null);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/30 flex items-end justify-center" style={{ zIndex: 100 }}>
      <div role="dialog" aria-modal="true" aria-label="定投管理" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }} className="w-full max-w-2xl max-h-[calc(100dvh-4rem)] bg-white rounded-t-3xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 pt-6 pb-4 border-b border-border">
          <h2 className="text-lg font-semibold text-primary">{draft ? (draft.existingId ? '编辑计划' : '新增计划') : '定投管理'}</h2>
          {draft ? <div className="flex items-center gap-4 text-sm font-semibold">
            <button type="button" onClick={() => setDraft(null)} className="h-11 text-secondary">取消</button>
            <button type="submit" form="recurring-plan" className="h-11 rounded-xl bg-primary px-4 text-white">保存</button>
          </div> : <button type="button" onClick={onClose} className="h-11 text-sm font-semibold text-secondary">关闭</button>}
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {!draft && <><div className="grid grid-cols-3 gap-2">
            <RecurringSummaryCard label="计划" value={String(planRows.length)} />
            <RecurringSummaryCard label="开启" value={String(enabledCount)} />
            <RecurringSummaryCard label="待执行" value={String(dueCount)} />
          </div>
          <div className="rounded-2xl border border-border bg-surface/40 p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs text-secondary mb-1">最近定投</p>
              <p className="text-base font-semibold text-primary">{dateLabel(nearestDate)}</p>
            </div>
            {holdingsWithoutPlan.length > 0 && (
              <button
                type="button"
                onClick={startCreate}
                className="h-10 px-4 rounded-xl bg-primary text-white text-sm font-semibold"
              >
                新增计划
              </button>
            )}
          </div></>}

          {draft && (
            <form id="recurring-plan" onSubmit={saveDraft} className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-primary">定投状态</h3>
                <button
                  type="button"
                  onClick={() => setDraft((previous) => previous ? { ...previous, enabled: !previous.enabled } : previous)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold ${
                    draft.enabled ? 'bg-primary text-white' : 'bg-white text-secondary border border-border'
                  }`}
                >
                  {draft.enabled ? '已开启' : '已关闭'}
                </button>
              </div>

              {!draft.existingId && (
                <label className="block">
                  <span className="block text-xs text-secondary mb-2">基金</span>
                  <select
                    value={draft.holdingId}
                    onChange={(event) => setDraft((previous) => previous ? { ...previous, holdingId: event.target.value } : previous)}
                    className="w-full h-12 rounded-xl border border-border px-4 text-primary bg-white outline-none focus:border-primary"
                  >
                    {holdingsWithoutPlan.map((holding) => (
                      <option key={holding.id} value={holding.id}>
                        {getHoldingName(holding)}{' '}{holding.code}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <Field money label="定投金额" value={draft.amount} onChange={(value) => setDraft((previous) => previous ? { ...previous, amount: value } : previous)} inputMode="decimal" />
              <label className="block">
                <span className="block text-xs text-secondary mb-2">频率</span>
                <div className="flex bg-surface p-1 rounded-xl border border-border">
                  {recurringFrequencyOptions.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => setDraft((previous) => previous ? { ...previous, frequency: item.value } : previous)}
                      className={`flex-1 py-2 rounded-lg text-sm font-semibold ${
                        draft.frequency === item.value ? 'bg-primary text-white' : 'text-secondary'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </label>
              <label className="block">
                <span className="block text-xs text-secondary mb-2">下次定投</span>
                <DateField label="下次定投" value={draft.nextDueDate}
                  onChange={nextDueDate => setDraft(previous => previous ? { ...previous, nextDueDate } : previous)} />
              </label>
            </form>
          )}

          {draft ? null : planRows.length === 0 ? (
            <div className="h-40 flex flex-col items-center justify-center text-sm text-secondary">
              <p>{fundHoldings.length > 0 ? '暂无计划' : '暂无基金持仓'}</p>
            </div>
          ) : (
            <div className="space-y-3">
              {planRows.map(({ plan, holding, name }) => {
                const status = plan.enabled ? (plan.nextDueDate <= today ? '待执行' : '已开启') : '已关闭';
                return (
                  <div key={plan.id} className="rounded-2xl border border-border bg-white p-4">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-primary truncate">{name}</p>
                        <p className="text-xs text-secondary mt-1">基金 {holding.code}</p>
                      </div>
                      <span className={`px-2.5 py-1 rounded-full text-xs font-semibold flex-shrink-0 ${
                        plan.enabled ? 'bg-primary text-white' : 'bg-surface text-secondary border border-border'
                      }`}>
                        {status}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-3 mt-4 text-xs">
                      <Meta label="金额" value={`¥${plan.amount.toFixed(2)}`} />
                      <Meta label="频率" value={formatRecurringFrequency(plan.frequency)} />
                      <Meta label="下次" value={dateLabel(plan.nextDueDate)} />
                    </div>
                    <div className="grid grid-cols-3 gap-2 mt-4">
                      <button type="button" onClick={() => startEdit(plan)} className="h-9 rounded-xl border border-border text-sm font-semibold text-primary">
                        修改
                      </button>
                      <button type="button" onClick={() => togglePlan(plan)} className="h-9 rounded-xl border border-border text-sm font-semibold text-primary">
                        {plan.enabled ? '暂停' : '开启'}
                      </button>
                      <button type="button" onClick={() => deletePlan(plan)} className="h-9 rounded-xl border border-border text-sm font-semibold text-danger">
                        删除
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const RecurringSummaryCard = ({ label, value }: { label: string; value: string }) => (
  <div className="rounded-2xl border border-border bg-white p-4">
    <p className="text-xs text-secondary mb-2">{label}</p>
    <p className="text-xl font-bold text-primary">{value}</p>
  </div>
);

const formatTradeType = (tradeType: AssetTradeRecord['tradeType']) => {
  if (tradeType === 'recurring') {
    return '定投';
  }
  return tradeType === 'sell' ? '减仓' : '加仓';
};

const formatRecurringFrequency = (frequency: AssetRecurringFrequency) =>
  recurringFrequencyOptions.find((item) => item.value === frequency)?.label ?? '每月';

const tradeTone = (tradeType: AssetTradeRecord['tradeType']) =>
  tradeType === 'sell' ? 'text-success' : 'text-danger';

const formatDateTime = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const formatAssetMoney = (value: number, currency: AssetCurrency, digits = 2) =>
  `${value <= -0.5 * 10 ** -digits ? '-' : ''}${currency === 'USD' ? '$' : '¥'}${Math.abs(value).toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

export const Field = ({
  label,
  value,
  onChange,
  inputMode,
  money = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
  money?: boolean;
}) => {
  const [focused, setFocused] = useState(false);
  // 仅格式化展示，保留输入值和原始成本精度。
  const formatted = money && !focused && value.trim() && Number.isFinite(Number(value));
  return <label className="block">
    <span className="block text-xs text-secondary mb-2">{label}</span>
    <input
      value={formatted ? Number(value).toFixed(2) : value}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onChange={(event) => onChange(event.target.value)}
      inputMode={inputMode}
      className="w-full h-12 rounded-xl border border-border px-4 text-primary outline-none focus:border-primary"
    />
  </label>;
};
