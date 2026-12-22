import { TradeRecordsPanel, RecurringPlansPanel, formatAssetKind, Field, recurringFrequencyOptions, formatAssetMoney, readOptionalAmount } from './analysis/AssetPanels';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ProfitAnalytics from './analysis/ProfitAnalytics';
import { DateField } from './PeriodPicker';
import { CalendarClock, Camera, ChevronDown, ChevronRight, ChevronUp, Eye, EyeOff, Plus, ReceiptText, RefreshCw, X } from 'lucide-react';

import {
  AssetHolding,
  AssetCurrency,
  AssetPerformanceSnapshot,
  AssetQuote,
  AssetRecurringFrequency,
  AssetRecurringPlan,
  AssetTradeRecord,
  AssetType,
  Transaction,
} from '../types';
import {
  aggregateWeeklyPerformanceHistory,
  buildAssetPositions,
  buildAssetSummary,
  convertAssetPositionsToCny,
  AssetCostSource,
  inferAssetMarket,
  inferAssetCurrency,
  getAssetCurrency,
  getAssetDisplayName,
  getUsdCnyRate,
  isDelayedSettlementFund,
  getLastCompletedWeekEnd,
  normalizeAssetCode,
  toLocalDateKey,
} from '../services/assetEngine';
import { getAssetTradeCashAmount } from '../services/cashBalance';
import { createAssetTrade } from '../services/assetTransactions';
import { calculateWealthFreedom } from '../services/wealthFreedom';

export interface AnalysisProps {
  transactions: Transaction[];
  expenseAverageMonths: number;
  assetHoldings: AssetHolding[];
  assetQuoteCache: AssetQuote[];
  assetRecurringPlans: AssetRecurringPlan[];
  assetPerformanceHistory: AssetPerformanceSnapshot[];
  assetTradeRecords: AssetTradeRecord[];
  cashBalance: Record<AssetCurrency, number> | null;
  onSetCashBalance: (amount: number) => Promise<void>;
  onAddAssetHolding: (holding: Omit<AssetHolding, 'id' | 'createdAt' | 'updatedAt'>) => Promise<void> | void;
  onUpdateAssetHolding: (
    id: string,
    holding: Omit<AssetHolding, 'id' | 'createdAt' | 'updatedAt'>,
    tradeRecord?: Omit<AssetTradeRecord, 'id' | 'createdAt'>,
    recurringPlan?: Omit<AssetRecurringPlan, 'id' | 'createdAt' | 'updatedAt'> | null,
  ) => Promise<void> | void;
  onDeleteAssetHolding: (id: string) => Promise<void> | void;
  onUpdateAssetTradeCash: (id: string, cashAmount: number | null) => Promise<void>;
  onSaveAssetRecurringPlan: (plan: Omit<AssetRecurringPlan, 'id' | 'createdAt' | 'updatedAt'>, existingId?: string) => Promise<void> | void;
  onDeleteAssetRecurringPlan: (id: string) => Promise<void> | void;
  assetSyncNotice: string;
  onSyncAssetQuotes: (force: boolean) => Promise<boolean>;
  onFetchTradeQuote: (holding: AssetHolding) => Promise<AssetQuote | null>;
  onAnalyzeAssetScreenshot: (imageBase64: string) => Promise<{ summary: string; appliedCount: number }>;
}

type AssetFormState = {
  assetKind: 'fund' | 'cn-stock' | 'us-stock';
  code: string;
  shares: string;
  costAmount: string;
  averageCost: string;
};

const positionSortLabels = {
  default: '默认排序',
  marketValue: '市值从高到低',
  profit: '收益从高到低',
  profitRate: '收益率从高到低',
  assetType: '资产类型',
  custom: '自定义排序',
};
const assetKindOrder = { 基金: 0, A股: 1, 美股: 2 };
const positionSortKey = 'assetPositionSort';
type PositionSort = { mode: keyof typeof positionSortLabels; order: string[] };

const readPositionSort = (): PositionSort => {
  try {
    const saved = JSON.parse(localStorage.getItem(positionSortKey) ?? 'null');
    if (typeof saved?.mode === 'string' && Object.hasOwn(positionSortLabels, saved.mode)
      && Array.isArray(saved.order) && saved.order.every(id => typeof id === 'string')) {
      return { mode: saved.mode, order: saved.order };
    }
  } catch {
    // 本地偏好损坏时按账本原顺序显示。
  }
  return { mode: 'default', order: [] };
};

type AssetOperationType = 'buy' | 'sell';
type TradeInputField = 'amount' | 'shares' | 'price';

const formatTradeNumber = (value: number) => {
  if (!Number.isFinite(value) || value <= 0) {
    return '';
  }
  return String(Number(value.toPrecision(10)));
};

const readPositiveInput = (value: string) => {
  const amount = Number(value);
  return value.trim() && Number.isFinite(amount) && amount > 0 ? amount : Number.NaN;
};

// 加减仓金额/份额/成交价三栏联动：以最近编辑的两个字段为输入，自动算出第三个（amount = shares × price）
export const linkTradeInputs = (
  values: { amount: string; shares: string; price: string },
  edited: TradeInputField,
  order: TradeInputField[],
) => {
  const partner = order.find((field) => field !== edited);
  if (!partner) {
    return values;
  }
  const third = (['amount', 'shares', 'price'] as TradeInputField[]).find((field) => field !== edited && field !== partner);
  if (!third) {
    return values;
  }
  const amount = readPositiveInput(values.amount);
  const shares = readPositiveInput(values.shares);
  const price = readPositiveInput(values.price);
  const next = { ...values };
  if (third === 'amount' && !Number.isNaN(shares) && !Number.isNaN(price)) {
    next.amount = formatTradeNumber(shares * price);
  } else if (third === 'shares' && !Number.isNaN(amount) && !Number.isNaN(price)) {
    next.shares = formatTradeNumber(amount / price);
  } else if (third === 'price' && !Number.isNaN(amount) && !Number.isNaN(shares)) {
    next.price = formatTradeNumber(amount / shares);
  }
  return next;
};

const emptyForm: AssetFormState = {
  assetKind: 'fund',
  code: '',
  shares: '',
  costAmount: '',
  averageCost: '',
};

const formatPositionMeta = (holding: AssetHolding) =>
  `${formatAssetKind(holding)}${getAssetCurrency(holding) === 'USD' ? '' : ` · ${holding.code}`}`;

const formatFreedomDays = (days: number) => {
  if (days < 1) {
    return '<1天';
  }
  return `${Math.floor(days).toLocaleString('zh-CN')}天`;
};

const Analysis: React.FC<AnalysisProps> = ({
  transactions,
  expenseAverageMonths,
  assetHoldings,
  assetQuoteCache,
  assetRecurringPlans,
  assetPerformanceHistory,
  assetTradeRecords,
  cashBalance: cash,
  onSetCashBalance,
  onAddAssetHolding,
  onUpdateAssetHolding,
  onDeleteAssetHolding,
  onUpdateAssetTradeCash,
  onSaveAssetRecurringPlan,
  onDeleteAssetRecurringPlan,
  assetSyncNotice,
  onSyncAssetQuotes,
  onFetchTradeQuote,
  onAnalyzeAssetScreenshot,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [amountsHidden, setAmountsHidden] = useState(() => localStorage.getItem('hideAssetAmounts') === 'true');
  const [positionSort, setPositionSort] = useState<PositionSort>(readPositionSort);
  const [adjustingOrder, setAdjustingOrder] = useState(false);
  const isReordering = positionSort.mode === 'custom' && adjustingOrder && assetHoldings.length > 1;
  const isSyncing = assetSyncNotice === '行情同步中';
  const [form, setForm] = useState<AssetFormState>(emptyForm);
  const [costMode, setCostMode] = useState<'total' | 'average'>('total');
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const initialDraft = useRef('');
  const [deletePlan, setDeletePlan] = useState(false);
  const [confirmation, setConfirmation] = useState<'discard' | 'delete' | null>(null);
  const [editingId, setEditingId] = useState('');
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isTradeRecordsOpen, setIsTradeRecordsOpen] = useState(false);
  const [isCashBalanceOpen, setIsCashBalanceOpen] = useState(false);
  const [isRecurringManagerOpen, setIsRecurringManagerOpen] = useState(false);
  const [isAnalyzingImage, setIsAnalyzingImage] = useState(false);
  const [screenshotResult, setScreenshotResult] = useState('');
  const [operationType, setOperationType] = useState<AssetOperationType>('buy');
  const [operationAmount, setOperationAmount] = useState('');
  const [operationShares, setOperationShares] = useState('');
  const [operationPrice, setOperationPrice] = useState('');
  const [priceEdited, setPriceEdited] = useState(false);
  const tradeInputOrder = useRef<TradeInputField[]>(['price']);
  const [recurringAmount, setRecurringAmount] = useState('');
  const [recurringFrequency, setRecurringFrequency] = useState<AssetRecurringFrequency>('monthly');
  const [recurringNextDate, setRecurringNextDate] = useState(() => toLocalDateKey(new Date()));
  const [recurringEnabled, setRecurringEnabled] = useState(false);

  const positions = useMemo(() => buildAssetPositions(assetHoldings, assetQuoteCache), [assetHoldings, assetQuoteCache]);
  const usdCnyRate = useMemo(() => getUsdCnyRate(assetQuoteCache), [assetQuoteCache]);
  const cnyPositions = useMemo(() => convertAssetPositionsToCny(
    positions.filter(position => (position.quote?.price ?? 0) > 0), usdCnyRate,
  ), [positions, usdCnyRate]);
  const summary = useMemo(() => buildAssetSummary(cnyPositions), [cnyPositions]);
  const cashValue = cash ? cash.CNY + cash.USD * usdCnyRate : null;
  const totalAssets = summary.totalMarketValue + (cashValue ?? 0);
  const freedom = useMemo(
    () => calculateWealthFreedom(totalAssets, transactions, expenseAverageMonths),
    [totalAssets, transactions, expenseAverageMonths],
  );
  const freedomProgress = freedom.fireProgressPercent === null ? '暂无' : `${freedom.fireProgressPercent.toFixed(1)}%`;
  const needsExchangeRate = Boolean(cash?.USD) || positions.some((position) => getAssetCurrency(position.holding) === 'USD');
  const displayValue = (value: string) => amountsHidden ? '••••' : value;
  const profitColor = (value?: number) => amountsHidden || !value ? 'text-primary' : value < 0 ? 'text-success' : 'text-danger';
  const confirmDetails = () => !amountsHidden || window.confirm('临时显示详情中的金额？');
  const positionRows = useMemo(() => {
    // 展示和排序用人民币，编辑仍使用原币持仓。
    const byId = new Map<string, typeof cnyPositions[number]>(cnyPositions.map(position => [position.holding.id, position]));
    const rows = positions.map(({ holding, quote, profitRate }) => {
      const cny = byId.get(holding.id);
      return { holding, quote, marketValue: cny?.marketValue, profit: cny?.profit, profitRate: cny ? profitRate : undefined };
    });
    const { mode, order } = positionSort;
    if (mode === 'default') return rows;
    if (mode === 'assetType') {
      return rows.sort((a, b) => assetKindOrder[formatAssetKind(a.holding)] - assetKindOrder[formatAssetKind(b.holding)]);
    }
    if (mode === 'custom') {
      // 只对展示行排序，新增持仓按原顺序排在已保存的持仓之后。
      const rank = new Map(order.map((id, index) => [id, index]));
      return rows.sort((a, b) => (rank.get(a.holding.id) ?? order.length) - (rank.get(b.holding.id) ?? order.length));
    }
    return rows.sort((a, b) => (b[mode] ?? -Infinity) - (a[mode] ?? -Infinity));
  }, [positions, cnyPositions, positionSort]);

  const savePositionSort = (next: PositionSort) => {
    setPositionSort(next);
    try {
      localStorage.setItem(positionSortKey, JSON.stringify(next));
    } catch {
      alert('排序未保存到本机');
    }
  };

  const movePosition = (index: number, step: -1 | 1) => {
    const order = positionRows.map(row => row.holding.id);
    const target = index + step;
    if (target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target], order[index]];
    savePositionSort({ mode: 'custom', order });
  };

  const hasQuotesToSync = positions.length > 0 || needsExchangeRate;
  const quoteStatus = useMemo(() => {
    const quotes = positions.map(position => position.quote);
    if (needsExchangeRate) quotes.push(assetQuoteCache.find(quote => quote.assetType === 'index' && quote.code === 'USDCNY'));
    const available = quotes.filter(quote => quote && !quote.error && quote.price > 0);
    if (!available.length) return assetSyncNotice || '暂无行情';
    const latest = available.reduce((time, quote) => {
      const synced = Date.parse(quote.syncedAt);
      return Number.isFinite(synced) ? Math.max(time, synced) : time;
    }, 0);
    const label = assetSyncNotice || (available.length < quotes.length ? '行情不全' : '行情同步');
    return latest ? `${label} ${new Date(latest).toLocaleString('zh-CN', {
      month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    })}` : '行情时间未知';
  }, [positions, needsExchangeRate, assetQuoteCache, assetSyncNotice]);
  const lastWeekEnd = getLastCompletedWeekEnd();
  const displayPerformanceHistory = useMemo(
    () => aggregateWeeklyPerformanceHistory(assetPerformanceHistory, lastWeekEnd),
    [assetPerformanceHistory, lastWeekEnd],
  );
  const lastWeekPerformance = displayPerformanceHistory.find((item) => item.date === lastWeekEnd);
  const editingHolding = useMemo(
    () => assetHoldings.find((holding) => holding.id === editingId) ?? null,
    [assetHoldings, editingId],
  );
  const editingRecurringPlan = useMemo(
    () => assetRecurringPlans.find((plan) => plan.holdingId === editingId) ?? null,
    [assetRecurringPlans, editingId],
  );

  useEffect(() => {
    if (hasQuotesToSync) void onSyncAssetQuotes(false);
  }, []);

  const openAddForm = () => {
    setCostMode('total');
    initialDraft.current = '';
    setEditingId('');
    setForm(emptyForm);
    setIsFormOpen(true);
  };

  const openEditForm = (holding: AssetHolding) => {
    if (!confirmDetails()) return;
    const existingPlan = assetRecurringPlans.find((plan) => plan.holdingId === holding.id);
    setCostMode('total');
    setDeletePlan(false);
    initialDraft.current = '';
    setEditingId(holding.id);
    setForm({
      assetKind: holding.assetType === 'fund' ? 'fund' : holding.market === 'us' ? 'us-stock' : 'cn-stock',
      code: holding.code,
      shares: String(holding.shares),
      costAmount: String(holding.costAmount),
      averageCost: '',
    });
    setRecurringAmount(existingPlan ? String(existingPlan.amount) : '');
    setRecurringFrequency(existingPlan?.frequency ?? 'monthly');
    setRecurringNextDate(existingPlan?.nextDueDate ?? toLocalDateKey(new Date()));
    setRecurringEnabled(existingPlan?.enabled ?? false);
    const cachedPrice = positions.find((position) => position.holding.id === holding.id)?.quote?.price ?? 0;
    setOperationType('buy');
    setOperationAmount('');
    setOperationShares('');
    setOperationPrice(formatTradeNumber(cachedPrice));
    setPriceEdited(false);
    tradeInputOrder.current = ['price'];
    setIsFormOpen(true);
  };

  const closeForm = () => {
    setConfirmation(null);
    setDeletePlan(false);
    setIsFormOpen(false);
    setEditingId('');
    setForm(emptyForm);
    setOperationType('buy');
    setOperationAmount('');
    setOperationShares('');
    setOperationPrice('');
    setPriceEdited(false);
    tradeInputOrder.current = ['price'];
    setRecurringAmount('');
    setRecurringFrequency('monthly');
    setRecurringNextDate(toLocalDateKey(new Date()));
    setRecurringEnabled(false);
  };

  const buildPayload = () => {
    const assetType: AssetType = form.assetKind === 'fund' ? 'fund' : 'stock';
    const domesticCode = normalizeAssetCode(form.code);
    const preferredMarket = form.assetKind === 'us-stock'
      ? 'us'
      : form.assetKind === 'fund'
        ? 'fund'
        : domesticCode.startsWith('6') || domesticCode.startsWith('5')
          ? 'sh'
          : 'sz';
    const market = inferAssetMarket(assetType, form.code, preferredMarket);
    const code = normalizeAssetCode(form.code, market);
    const shares = Number(form.shares || 0);
    const totalCost = readOptionalAmount(form.costAmount);
    const averageCost = readOptionalAmount(form.averageCost);
    const costAmount = costMode === 'total' ? totalCost ?? 0 : (averageCost ?? 0) * shares;
    if (editingHolding) {
      const { id, createdAt, updatedAt, ...identity } = editingHolding;
      return { ...identity, shares, costAmount };
    }
    return {
      assetType,
      code,
      market,
      currency: inferAssetCurrency(market),
      name: editingHolding?.assetType === assetType && editingHolding.code === code ? editingHolding.name : '',
      shares,
      costAmount,
    };
  };

  const applyTradeInput = (field: TradeInputField, value: string) => {
    if (field === 'amount') setOperationAmount(value);
    else if (field === 'shares') setOperationShares(value);
    else { setOperationPrice(value); setPriceEdited(true); }
    const order = [field, ...tradeInputOrder.current.filter((item) => item !== field)].slice(0, 2);
    tradeInputOrder.current = order;
    const current = {
      amount: field === 'amount' ? value : operationAmount,
      shares: field === 'shares' ? value : operationShares,
      price: field === 'price' ? value : operationPrice,
    };
    const next = linkTradeInputs(current, field, order);
    if (next.amount !== current.amount) setOperationAmount(next.amount);
    if (next.shares !== current.shares) setOperationShares(next.shares);
    if (next.price !== current.price) setOperationPrice(next.price);
  };

  const operationValue = operationShares.trim() || operationAmount.trim();
  const draftKey = JSON.stringify({ assetKind: form.assetKind, code: form.code, shares: form.shares,
    costAmount: Number(buildPayload().costAmount.toPrecision(12)), operationType: operationValue ? operationType : '',
    operationAmount, operationShares, operationPrice,
    recurringAmount, recurringFrequency, recurringNextDate, recurringEnabled, deletePlan });
  useEffect(() => {
    if (isFormOpen && !initialDraft.current) initialDraft.current = draftKey;
  }, [isFormOpen, draftKey]);

  const requestClose = () => {
    if (savingRef.current) return;
    if (draftKey !== initialDraft.current) setConfirmation('discard');
    else closeForm();
  };

  useEffect(() => {
    if (!isFormOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (confirmation) setConfirmation(null);
        else requestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFormOpen, draftKey, confirmation]);

  const switchCostMode = (mode: 'total' | 'average') => {
    if (mode === costMode) return;
    const shares = Number(form.shares);
    if (!(shares > 0)) { alert('请先填写份额'); return; }
    setForm(previous => mode === 'average'
      ? { ...previous, averageCost: previous.costAmount.trim() ? String(Number(previous.costAmount) / shares) : '' }
      : { ...previous, costAmount: previous.averageCost.trim() ? String(Number(previous.averageCost) * shares) : '' });
    setCostMode(mode);
  };

  const submitForm = async (event: React.FormEvent) => {
    event.preventDefault();
    if (savingRef.current) return;
    let payload = buildPayload();
    if (!payload.code || !Number.isFinite(payload.shares) || payload.shares < 0 || (!editingId && payload.shares === 0)) {
      alert('请填写完整持仓'); return;
    }
    if (!Number.isFinite(payload.costAmount) || payload.costAmount < 0) {
      alert('请检查成本'); return;
    }
    let plan: Omit<AssetRecurringPlan, 'id' | 'createdAt' | 'updatedAt'> | null | undefined;
    if (editingHolding?.assetType === 'fund') {
      if (deletePlan) plan = null;
      else if (editingRecurringPlan || recurringEnabled || recurringAmount.trim()) {
        const amount = Number(recurringAmount);
        if (!Number.isFinite(amount) || amount <= 0) { alert('请输入定投金额'); return; }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(recurringNextDate) || Number.isNaN(Date.parse(recurringNextDate))) {
          alert('请选择下次定投日期'); return;
        }
        plan = { holdingId: editingId, amount, frequency: recurringFrequency,
          startDate: editingRecurringPlan?.startDate ?? recurringNextDate,
          nextDueDate: recurringNextDate, enabled: recurringEnabled };
      }
    }
    let trade: Omit<AssetTradeRecord, 'id' | 'createdAt'> | undefined;
    if (editingHolding && operationValue) {
      const cachedQuote = positions.find(position => position.holding.id === editingId)?.quote;
      const delayed = isDelayedSettlementFund({ ...editingHolding, name: cachedQuote?.name || editingHolding.name });
      const inputMode = operationShares.trim() ? 'shares' : 'amount';
      const result = createAssetTrade(editingHolding, {
        tradeType: operationType, inputMode,
        value: Number(inputMode === 'shares' ? operationShares : operationAmount),
        price: Number(operationPrice), occurredAt: new Date().toISOString(),
        name: cachedQuote?.name || payload.name,
      }, delayed);
      if (result.ok === false) {
        alert(result.reason === 'insufficient-shares' ? '份额不足' : delayed
          ? (inputMode === 'shares' ? '请输入份额' : '请输入金额') : '请检查交易数量和成交价');
        return;
      }
      if (!delayed) {
        payload = { ...payload, ...result.holding };
        result.record.priceSource = priceEdited ? 'manual' : (cachedQuote?.priceSource ?? 'manual');
      }
      trade = result.record;
    }
    savingRef.current = true;
    setIsSaving(true);
    try {
      if (editingId) await onUpdateAssetHolding(editingId, payload, trade, plan);
      else await onAddAssetHolding(payload);
      closeForm();
    } catch (error) {
      alert(error instanceof Error ? error.message : '保存失败');
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const deleteAsset = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    try { await onDeleteAssetHolding(editingId); closeForm(); }
    catch (error) { alert(error instanceof Error ? error.message : '删除失败'); }
    finally { savingRef.current = false; setIsSaving(false); }
  };

  const handleImageSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    setIsAnalyzingImage(true);
    try {
      const imageBase64 = await readFileAsBase64(file);
      const { summary, appliedCount } = await onAnalyzeAssetScreenshot(imageBase64);
      if (appliedCount === 0) {
        alert('未识别到变化');
      } else {
        setScreenshotResult(summary);
      }
    } catch (error) {
      alert(error instanceof Error ? error.message : '识别失败');
    } finally {
      setIsAnalyzingImage(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  return (
    <div className="animate-slide-up space-y-3">
      <section className="rounded-2xl border border-border bg-white px-4 pt-2 tabular-nums">
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center">
            <h2 className="text-sm font-medium text-secondary">总资产</h2>
            <button type="button" aria-label={amountsHidden ? '显示金额' : '隐藏金额'}
              onClick={() => {
                localStorage.setItem('hideAssetAmounts', String(!amountsHidden));
                setAmountsHidden(!amountsHidden);
              }}
              className="flex h-11 w-11 items-center justify-center rounded-full text-secondary active:bg-accent">
              {amountsHidden ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
            </button>
          </div>
          {hasQuotesToSync && (
            <button type="button" onClick={() => void onSyncAssetQuotes(true)} disabled={isSyncing} aria-label="刷新行情"
              className="-mr-2 flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-xs text-secondary active:bg-accent">
              <span role="status">{isSyncing ? assetSyncNotice : quoteStatus}</span>
              <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>
        <p className="break-all text-[clamp(1.75rem,8vw,2.5rem)] font-bold leading-tight tracking-tight text-primary">
          {displayValue(formatAssetMoney(totalAssets, 'CNY'))}
          {(cnyPositions.length < positions.length || (Boolean(cash?.USD) && !usdCnyRate)) && (
            <span className="ml-2 text-xs font-normal text-warning">部分资产未计入</span>
          )}
        </p>
        {needsExchangeRate && (
          <p className="mt-1 text-xs text-secondary">{usdCnyRate > 0 ? `USD/CNY ${displayValue(usdCnyRate.toFixed(3))}` : '汇率暂不可用'}</p>
        )}
        <div className="grid grid-cols-2 gap-3 py-4">
          <div>
            <p className="text-xs text-secondary">持有收益</p>
            <p className={`mt-1 break-all text-lg font-semibold ${profitColor(summary.totalProfit)}`}>
              {displayValue(formatSignedAssetMoney(summary.totalProfit, 'CNY'))}
            </p>
            <p className="text-xs text-secondary">{displayValue(`${summary.totalProfitRate.toFixed(1)}%`)}</p>
          </div>
          <div className="border-l border-border pl-4">
            <p className="text-xs text-secondary">上周收益</p>
            <p className={`mt-1 break-all text-lg font-semibold ${profitColor(lastWeekPerformance?.dailyProfit)}`}>
              {displayValue(lastWeekPerformance ? formatSignedAssetMoney(lastWeekPerformance.dailyProfit, 'CNY') : '暂无')}
            </p>
            {lastWeekPerformance && <p className="text-xs text-secondary">{displayValue(formatSignedPercent(lastWeekPerformance.dailyProfitRate))}</p>}
          </div>
        </div>
        <button type="button" aria-haspopup="dialog" onClick={() => { if (confirmDetails()) setIsCashBalanceOpen(true); }}
          className="flex min-h-12 w-full items-center gap-2 border-t border-border text-sm active:bg-surface">
          <span className="shrink-0 text-secondary">现金余额</span>
          <span className="ml-auto break-all text-right font-semibold text-primary">
            {displayValue(cashValue === null ? '未设置' : formatAssetMoney(cashValue, 'CNY'))}
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-secondary" />
        </button>
      </section>

      <details className="group rounded-2xl border border-border bg-surface px-4 tabular-nums">
        <summary className="cursor-pointer list-none py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
          <span className="flex items-center gap-2">
            <span className="mr-auto">财务自由 · FIRE</span>
            <span className="group-open:hidden">{displayValue(freedomProgress)}</span>
            <ChevronDown className="h-4 w-4 shrink-0 text-secondary group-open:rotate-180" />
          </span>
          {!amountsHidden && freedom.fireProgressPercent !== null && (
            <span role="progressbar" aria-label="FIRE 进度" aria-valuemin={0} aria-valuemax={100}
              aria-valuenow={Math.min(100, freedom.fireProgressPercent)} aria-valuetext={freedomProgress}
              className="mt-2 block h-1.5 overflow-hidden rounded-full bg-zinc-200">
              <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.min(100, freedom.fireProgressPercent)}%` }} />
            </span>
          )}
        </summary>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 pb-3">
          {[
            ['当前资产', formatAssetMoney(totalAssets, 'CNY')],
            ['目标资产', freedom.fireTargetAssets === null ? '暂无' : formatAssetMoney(freedom.fireTargetAssets, 'CNY')],
            ['日均支出', freedom.days === null ? '暂无' : formatAssetMoney(freedom.avgDailyExpense, 'CNY')],
            ['可支撑天数', freedom.days === null ? '暂无' : formatFreedomDays(freedom.days)],
            ['年提取率', '2%'],
            ['目标进度', freedomProgress],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-secondary">{label}</dt>
              <dd className="break-all text-sm font-semibold text-primary">{displayValue(value)}</dd>
            </div>
          ))}
        </dl>
      </details>

      <div className="grid grid-cols-4 gap-2">
        <AssetActionButton icon={Plus} label="添加资产" primary onClick={openAddForm} />
        <AssetActionButton icon={ReceiptText} label="交易记录" onClick={() => { if (confirmDetails()) setIsTradeRecordsOpen(true); }} />
        <AssetActionButton icon={Camera} label="截图导入" disabled={isAnalyzingImage} onClick={() => fileInputRef.current?.click()} />
        <AssetActionButton icon={CalendarClock} label="定投管理" onClick={() => { if (confirmDetails()) setIsRecurringManagerOpen(true); }} />
        <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleImageSelected} />
      </div>

      {isAnalyzingImage && (
        <div className="text-sm text-secondary px-1">
          正在识别
        </div>
      )}

      {screenshotResult && !isAnalyzingImage && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3">
          <p className="text-sm text-primary">{amountsHidden ? '识别完成' : screenshotResult}</p>
          <button type="button" onClick={() => setScreenshotResult('')} className="min-h-11 shrink-0 text-xs text-secondary">知道了</button>
        </div>
      )}

      <section>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold">我的持仓 <span className="text-sm font-normal text-secondary">{positions.length}</span></h3>
          {positions.length > 1 && (
            <div className="flex items-center text-sm">
              <select aria-label="持仓排序" value={positionSort.mode} onChange={event => {
                const mode = event.target.value as PositionSort['mode'];
                savePositionSort({ ...positionSort, mode });
                setAdjustingOrder(mode === 'custom');
              }} className="h-11 bg-transparent px-1 text-secondary focus-visible:ring-2 focus-visible:ring-primary">
                {Object.entries(positionSortLabels).map(([mode, label]) => <option key={mode} value={mode}>{label}</option>)}
              </select>
              {positionSort.mode === 'custom' && (
                <button type="button" className="h-11 px-2 font-semibold text-primary" onClick={() => setAdjustingOrder(!isReordering)}>
                  {isReordering ? '完成' : '调整'}
                </button>
              )}
            </div>
          )}
        </div>
        {positions.length === 0 ? (
          <p className="py-8 text-center text-sm text-secondary">暂无持仓</p>
        ) : isReordering ? (
          <ol className="divide-y divide-border rounded-2xl border border-border bg-white">
            {positionRows.map(({ holding, quote }, index) => {
              const name = getAssetDisplayName(holding, quote);
              return (
                <li key={holding.id} className="flex items-center gap-1 py-1 pl-3 pr-1">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{name}</p>
                    <p className="text-xs text-secondary">{formatPositionMeta(holding)}</p>
                  </div>
                  <button type="button" aria-label={`上移${name}`} disabled={index === 0} onClick={() => movePosition(index, -1)}
                    className="grid h-11 w-11 place-items-center rounded-xl active:bg-surface disabled:opacity-25">
                    <ChevronUp className="h-5 w-5" />
                  </button>
                  <button type="button" aria-label={`下移${name}`} disabled={index === positionRows.length - 1} onClick={() => movePosition(index, 1)}
                    className="grid h-11 w-11 place-items-center rounded-xl active:bg-surface disabled:opacity-25">
                    <ChevronDown className="h-5 w-5" />
                  </button>
                </li>
              );
            })}
          </ol>
        ) : (
          <div className="divide-y divide-border rounded-2xl border border-border bg-white">
            <div className="grid grid-cols-3 gap-2 px-3 py-2 text-right text-xs text-secondary">
              <span className="text-left">资产</span><span>市值 / 占比</span><span>收益 / 收益率</span>
            </div>
            {positionRows.map(({ holding, quote, marketValue, profit, profitRate }) => (
              <button key={holding.id} type="button" aria-haspopup="dialog" onClick={() => openEditForm(holding)}
                className="grid w-full grid-cols-3 items-center gap-2 px-3 py-3 text-right text-sm tabular-nums active:bg-surface">
                <span className="min-w-0 text-left">
                  <span className="line-clamp-2 break-all font-semibold">{getAssetDisplayName(holding, quote)}</span>
                  <span className="mt-1 block text-xs text-secondary">{formatPositionMeta(holding)}</span>
                </span>
                <span className="break-all">
                  <span className="font-semibold">{displayValue(marketValue === undefined ? '暂无' : formatAssetMoney(marketValue, 'CNY'))}</span>
                  <span className="mt-1 block text-xs text-secondary">
                    {displayValue(marketValue !== undefined && totalAssets > 0 ? `${(marketValue / totalAssets * 100).toFixed(1)}%` : '暂无')}
                  </span>
                </span>
                <span className={`break-all ${profitColor(profitRate)}`}>
                  <span className="font-semibold">{displayValue(profit === undefined ? '暂无' : formatSignedAssetMoney(profit, 'CNY'))}</span>
                  <span className="mt-1 block text-xs">{displayValue(profitRate === undefined ? '暂无' : formatSignedPercent(profitRate))}</span>
                </span>
                {quote?.error && <span className="col-span-3 text-left text-xs text-danger">{amountsHidden ? '行情异常' : quote.error}</span>}
              </button>
            ))}
          </div>
        )}
      </section>

      {(assetHoldings.length > 0 || assetPerformanceHistory.length > 0) && !amountsHidden && (
        <ProfitAnalytics
          history={displayPerformanceHistory}
          positions={cnyPositions}
          usdDistribution={[]}
          showCnyHistory={cnyPositions.length > 0 || assetPerformanceHistory.length > 0}
        />
      )}

      {confirmation && createPortal(
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-6" style={{ zIndex: 110 }}>
          <div role="alertdialog" aria-modal="true" aria-labelledby="asset-confirm-title" className="w-full max-w-sm rounded-2xl bg-white p-6">
            <h3 id="asset-confirm-title" className="text-lg font-semibold text-primary">{confirmation === 'delete' ? '删除资产？' : '放弃修改？'}</h3>
            <p className="mt-3 text-sm text-secondary">{confirmation === 'delete'
              ? `将删除「${editingHolding?.name || editingHolding?.code}」的持仓和定投计划，保留交易与收益历史。`
              : '未保存的修改将丢失。'}</p>
            <div className="grid grid-cols-2 gap-3 mt-6">
              <button type="button" disabled={isSaving} onClick={() => setConfirmation(null)} className="h-11 rounded-xl border border-border">取消</button>
              <button type="button" disabled={isSaving} onClick={() => confirmation === 'delete' ? void deleteAsset() : closeForm()} className="h-11 rounded-xl bg-primary text-white">{confirmation === 'delete' ? '删除' : '放弃修改'}</button>
            </div>
          </div>
        </div>, document.body
      )}
      {isFormOpen && createPortal(
        <div className="fixed inset-0 bg-black/30 flex items-end justify-center" style={{ zIndex: 100 }} onClick={event => { if (event.target === event.currentTarget) requestClose(); }}>
          <form
            role="dialog"
            aria-modal="true"
            aria-label={editingId ? '编辑资产' : '添加资产'}
            onSubmit={submitForm}
            className="w-full max-w-2xl max-h-[calc(100dvh-4rem)] bg-white rounded-t-3xl flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-6 pt-6 pb-4 border-b border-border">
              <h2 className="text-lg font-semibold text-primary">{editingId ? '编辑资产' : '添加资产'}</h2>
              <button type="button" onClick={requestClose} disabled={isSaving} aria-label="关闭" className="w-11 h-11 -my-2 -mr-2 flex items-center justify-center text-secondary">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div inert={isSaving || !!confirmation} className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
              {editingHolding ? (
                <div className="space-y-1">
                  <p className="text-base font-semibold text-primary">{getAssetDisplayName(editingHolding, positions.find(position => position.holding.id === editingId)?.quote)}</p>
                  <p className="text-xs text-secondary">{getAssetCurrency(editingHolding) === 'USD' ? '' : `${editingHolding.code} · `}{formatAssetKind(editingHolding)}</p>
                </div>
              ) : <>
              <div className="flex bg-surface p-1 rounded-xl border border-border">
                {([
                  { value: 'fund', label: '基金' },
                  { value: 'cn-stock', label: 'A股' },
                  { value: 'us-stock', label: '美股' },
                ] as {value: AssetFormState['assetKind'];label:string}[]).map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setForm((previous) => ({ ...previous, assetKind: item.value, code: '' }))}
                    className={`flex-1 py-2 rounded-lg text-sm font-semibold ${
                      form.assetKind === item.value ? 'bg-primary text-white' : 'text-secondary'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <Field label="代码" value={form.code} onChange={(value) => setForm((previous) => ({ ...previous, code: value }))} inputMode={form.assetKind === 'us-stock' ? 'text' : 'numeric'} />
              </>}
              <Field label="份额" value={form.shares} onChange={(value) => setForm((previous) => ({ ...previous, shares: value }))} inputMode="decimal" />
              <div>
                <SegmentedControl value={costMode} options={[{ value: 'total', label: '总成本' }, { value: 'average', label: '平均成本' }]} onChange={value => switchCostMode(value as 'total' | 'average')} />
                <Field money={costMode === 'total'} label={`${costMode === 'total' ? '总成本' : '平均成本'}（${form.assetKind === 'us-stock' ? '美元' : '人民币'}）`}
                  value={costMode === 'total' ? form.costAmount : form.averageCost}
                  onChange={value => setForm(previous => ({ ...previous, [costMode === 'total' ? 'costAmount' : 'averageCost']: value }))} inputMode="decimal" />
              </div>

              {editingHolding && (
                <div className="rounded-2xl border border-border bg-surface/40 p-4 space-y-4">
                  <div className="flex bg-white p-1 rounded-xl border border-border">
                    {([
                      { value: 'buy', label: '加仓' },
                      { value: 'sell', label: '减仓' },
                    ] as { value: AssetOperationType; label: string }[]).map((item) => (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => setOperationType(item.value)}
                        className={`flex-1 py-2 rounded-lg text-sm font-semibold ${
                          operationType === item.value ? 'bg-primary text-white' : 'text-secondary'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <Field
                      label={`金额（${getAssetCurrency(editingHolding) === 'USD' ? '美元' : '人民币'}）`}
                      money value={operationAmount}
                      onChange={(value) => applyTradeInput('amount', value)}
                      inputMode="decimal"
                    />
                    <Field
                      label="份额"
                      value={operationShares}
                      onChange={(value) => applyTradeInput('shares', value)}
                      inputMode="decimal"
                    />
                    <Field
                      label="成交价"
                      value={operationPrice}
                      onChange={(value) => applyTradeInput('price', value)}
                      inputMode="decimal"
                    />
                  </div>
                  <p className="text-[11px] text-secondary">成交价默认带入最新行情，填任意两项自动算出第三项</p>
                </div>
              )}

              {editingHolding?.assetType === 'fund' && !deletePlan && (
                <div className="rounded-2xl border border-border bg-surface/40 p-4 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-primary">定投计划</h3>
                    <button
                      type="button"
                      onClick={() => setRecurringEnabled((previous) => !previous)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold ${
                        recurringEnabled ? 'bg-primary text-white' : 'bg-white text-secondary border border-border'
                      }`}
                    >
                      {recurringEnabled ? '已开启' : '已关闭'}
                    </button>
                  </div>
                  <Field money label="定投金额" value={recurringAmount} onChange={setRecurringAmount} inputMode="decimal" />
                  <label className="block">
                    <span className="block text-xs text-secondary mb-2">频率</span>
                    <div className="flex bg-white p-1 rounded-xl border border-border">
                      {recurringFrequencyOptions.map((item) => (
                        <button
                          key={item.value}
                          type="button"
                          onClick={() => setRecurringFrequency(item.value)}
                          className={`flex-1 py-2 rounded-lg text-sm font-semibold ${
                            recurringFrequency === item.value ? 'bg-primary text-white' : 'text-secondary'
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </label>
                  <label className="block">
                    <span className="block text-xs text-secondary mb-2">下次定投</span>
                    <DateField label="下次定投" value={recurringNextDate} onChange={setRecurringNextDate} />
                  </label>
                  {editingRecurringPlan && <button type="button" onClick={() => setDeletePlan(true)} className="h-10 text-sm text-danger">删除计划</button>}

                </div>
              )}
              {deletePlan && <button type="button" onClick={() => setDeletePlan(false)} className="h-11 text-sm text-secondary">恢复定投计划</button>}
              {editingHolding && <button type="button" onClick={() => setConfirmation('delete')} disabled={isSaving} className="w-full h-11 text-sm text-danger">删除资产</button>}

            </div>

            <div className="p-4 border-t border-border bg-white" style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}>
              <button type="submit" disabled={isSaving} className="w-full h-11 rounded-xl bg-primary text-white font-semibold disabled:opacity-50">
                {isSaving ? '保存中' : '保存'}
              </button>
            </div>
          </form>
        </div>,
        document.body,
      )}

      {isCashBalanceOpen && createPortal(
        <CashBalanceForm onSave={onSetCashBalance} onClose={() => setIsCashBalanceOpen(false)} />,
        document.body,
      )}

      {isTradeRecordsOpen && createPortal(
        <TradeRecordsPanel records={assetTradeRecords} onUpdateCash={onUpdateAssetTradeCash} onClose={() => setIsTradeRecordsOpen(false)} />,
        document.body,
      )}

      {isRecurringManagerOpen && createPortal(
        <RecurringPlansPanel
          holdings={assetHoldings}
          quotes={assetQuoteCache}
          plans={assetRecurringPlans}
          onSave={onSaveAssetRecurringPlan}
          onDelete={onDeleteAssetRecurringPlan}
          onClose={() => setIsRecurringManagerOpen(false)}
        />,
        document.body,
      )}
    </div>
  );
};


const CashBalanceForm = ({ onSave, onClose }: {
  onSave: AnalysisProps['onSetCashBalance'];
  onClose: () => void;
}) => {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const amount = readOptionalAmount(value);
    if (amount === null || !Number.isFinite(amount)) {
      setError('请输入有效金额');
      return;
    }

    setSaving(true);
    setError('');
    try {
      await onSave(amount);
      onClose();
    } catch {
      setError('保存失败');
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/30">
      <form role="dialog" aria-modal="true" aria-label="设置现金余额" onSubmit={submit}
        className="max-h-[90dvh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-t-3xl bg-white p-6" style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-primary">设置现金余额</h2>
          <button type="button" aria-label="关闭" disabled={saving} onClick={onClose} className="p-2 text-secondary">
            <X className="h-5 w-5" />
          </button>
        </div>
        <Field money label="人民币" value={value} onChange={setValue} inputMode="decimal" />
        {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        <button type="submit" disabled={saving} className="h-11 w-full rounded-xl bg-primary text-white">保存</button>
      </form>
    </div>
  );
};

const AssetActionButton = ({
  icon: Icon,
  label,
  onClick,
  disabled,
  primary,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  primary?: boolean;
}) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    className={`flex min-h-16 flex-col items-center justify-center gap-1.5 rounded-xl text-xs font-medium active:scale-[0.98] disabled:opacity-50 ${
      primary ? 'bg-primary text-white' : 'bg-accent text-primary'
    }`}
  >
    <Icon className="h-5 w-5" />
    <span>{label}</span>
  </button>
);

const SegmentedControl = ({
  value,
  options,
  onChange,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) => (
  <div className="flex bg-surface p-1 rounded-xl border border-border mb-4">
    {options.map((option) => (
      <button
        key={option.value}
        type="button"
        onClick={() => onChange(option.value)}
        className={`flex-1 h-8 rounded-lg text-xs font-semibold ${
          value === option.value ? 'bg-primary text-white' : 'text-secondary'
        }`}
      >
        {option.label}
      </button>
    ))}
  </div>
);

const formatCostSource = (costSource?: AssetCostSource) => {
  switch (costSource) {
    case 'unit_cost':
      return '按单位成本';
    case 'market_minus_profit':
      return '按收益反算';
    case 'market_by_rate':
      return '按收益率反算';
    case 'total_cost':
      return '总成本';
    default:
      return '成本待补';
  }
};

const formatSignedAssetMoney = (value: number, currency: AssetCurrency, digits = 2) =>
  `${value >= 0 ? '+' : '-'}${currency === 'USD' ? '$' : '¥'}${Math.abs(value).toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;



const formatSignedPercent = (value: number) => `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;

const readFileAsBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve(result.includes(',') ? result.split(',')[1] : result);
    };
    reader.onerror = () => reject(new Error('读取失败'));
    reader.readAsDataURL(file);
  });

export default Analysis;
