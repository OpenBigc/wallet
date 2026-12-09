import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarClock, Camera, Plus, ReceiptText, Trash2, X } from 'lucide-react';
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

import {
  AssetHolding,
  AssetCurrency,
  AssetPerformanceSnapshot,
  AssetQuote,
  AssetRecurringFrequency,
  AssetRecurringPlan,
  AssetTradeRecord,
  AssetType,
  CashOpeningBalance,
  Transaction,
} from '../types';
import {
  buildAssetHoldingDistribution,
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
  mergeAssetHoldingDistribution,
  normalizeAssetCode,
  toLocalDateKey,
} from '../services/assetEngine';
import { calculateCashBalance, getAssetTradeCashAmount, normalizeCashOpeningBalance } from '../services/cashBalance';
import { calculateWealthFreedom } from '../services/wealthFreedom';

interface AnalysisProps {
  transactions: Transaction[];
  expenseAverageMonths: number;
  assetHoldings: AssetHolding[];
  assetQuoteCache: AssetQuote[];
  assetRecurringPlans: AssetRecurringPlan[];
  assetPerformanceHistory: AssetPerformanceSnapshot[];
  assetTradeRecords: AssetTradeRecord[];
  cashOpeningBalance?: CashOpeningBalance;
  onSaveCashOpeningBalance: (balance?: CashOpeningBalance) => Promise<void>;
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
  onSyncAssetQuotes: () => Promise<void> | void;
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

const recurringFrequencyOptions: { value: AssetRecurringFrequency; label: string }[] = [
  { value: 'daily', label: '每天' },
  { value: 'weekly', label: '每周' },
  { value: 'monthly', label: '每月' },
];

const readOptionalAmount = (value: string) => {
  const normalized = value.trim();
  if (!normalized) {
    return null;
  }
  const amount = Number(normalized);
  return Number.isFinite(amount) ? amount : Number.NaN;
};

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
  cashOpeningBalance,
  onSaveCashOpeningBalance,
  onAddAssetHolding,
  onUpdateAssetHolding,
  onDeleteAssetHolding,
  onUpdateAssetTradeCash,
  onSaveAssetRecurringPlan,
  onDeleteAssetRecurringPlan,
  onSyncAssetQuotes,
  onFetchTradeQuote,
  onAnalyzeAssetScreenshot,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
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
  const [isCashOpeningOpen, setIsCashOpeningOpen] = useState(false);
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
  const [recurringNextDate, setRecurringNextDate] = useState(new Date().toISOString().split('T')[0]);
  const [recurringEnabled, setRecurringEnabled] = useState(false);

  const positions = useMemo(() => buildAssetPositions(assetHoldings, assetQuoteCache), [assetHoldings, assetQuoteCache]);
  const usdCnyRate = useMemo(() => getUsdCnyRate(assetQuoteCache), [assetQuoteCache]);
  const cnyPositions = useMemo(() => convertAssetPositionsToCny(positions, usdCnyRate), [positions, usdCnyRate]);
  const summary = useMemo(() => buildAssetSummary(cnyPositions), [cnyPositions]);
  const cash = useMemo(
    () => calculateCashBalance(transactions, assetTradeRecords, cashOpeningBalance),
    [transactions, assetTradeRecords, cashOpeningBalance],
  );
  const cashValue = cash.CNY + cash.USD * usdCnyRate;
  const totalAssets = summary.totalMarketValue + cashValue;
  const freedom = useMemo(
    () => calculateWealthFreedom(totalAssets, transactions, expenseAverageMonths),
    [totalAssets, transactions, expenseAverageMonths],
  );
  const needsExchangeRate = cash.USD !== 0 || positions.some((position) => getAssetCurrency(position.holding) === 'USD');
  const positionConversionRate = (holding: AssetHolding) => getAssetCurrency(holding) === 'USD' ? usdCnyRate : 1;
  const formatPositionMoney = (amount: number, holding: AssetHolding) => {
    const rate = positionConversionRate(holding);
    return rate > 0 ? formatAssetMoney(amount * rate, 'CNY') : '暂无';
  };
  const formatPositionProfit = (amount: number, holding: AssetHolding) => {
    const rate = positionConversionRate(holding);
    return rate > 0 ? formatSignedAssetMoney(amount * rate, 'CNY') : '暂无';
  };
  const lastWeekEnd = getLastCompletedWeekEnd();
  const displayPerformanceHistory = useMemo(
    () => aggregateWeeklyPerformanceHistory(assetPerformanceHistory, lastWeekEnd),
    [assetPerformanceHistory, lastWeekEnd],
  );
  const lastWeekPerformance = displayPerformanceHistory.find((item) => item.date === lastWeekEnd);
  const distribution = useMemo(() => buildAssetHoldingDistribution(cnyPositions), [cnyPositions]);
  const editingHolding = useMemo(
    () => assetHoldings.find((holding) => holding.id === editingId) ?? null,
    [assetHoldings, editingId],
  );
  const editingRecurringPlan = useMemo(
    () => assetRecurringPlans.find((plan) => plan.holdingId === editingId) ?? null,
    [assetRecurringPlans, editingId],
  );

  useEffect(() => {
    if (assetHoldings.length > 0 || cash.USD !== 0) {
      void onSyncAssetQuotes();
    }
  }, []);

  const openAddForm = () => {
    setCostMode('total');
    initialDraft.current = '';
    setEditingId('');
    setForm(emptyForm);
    setIsFormOpen(true);
  };

  const openEditForm = (holding: AssetHolding) => {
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
    setRecurringNextDate(existingPlan?.nextDueDate ?? new Date().toISOString().split('T')[0]);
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
    setRecurringNextDate(new Date().toISOString().split('T')[0]);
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
      const now = new Date().toISOString();
      if (delayed) {
        // 延迟确认基金：价格待确认，按金额或份额记待成交
        const inputMode: 'amount' | 'shares' = operationShares.trim() ? 'shares' : 'amount';
        const value = Number(inputMode === 'shares' ? operationShares : operationAmount);
        if (!Number.isFinite(value) || value <= 0) { alert(inputMode === 'shares' ? '请输入份额' : '请输入金额'); return; }
        if (operationType === 'sell' && inputMode === 'shares' && value > payload.shares) { alert('份额不足'); return; }
        trade = { holdingId: editingId, assetType: payload.assetType, code: payload.code,
          name: cachedQuote?.name || payload.name, currency: getAssetCurrency(editingHolding),
          tradeType: operationType, source: 'manual', status: 'pending',
          inputMode, shares: inputMode === 'shares' ? value : 0, amount: inputMode === 'amount' ? value : 0, price: 0, occurredAt: now };
      } else {
        const shares = Number(operationShares);
        const price = Number(operationPrice);
        const amount = Number(operationAmount);
        if (!Number.isFinite(price) || price <= 0) { alert('请输入成交价'); return; }
        if (!Number.isFinite(shares) || shares <= 0) { alert('请输入份额或金额'); return; }
        if (!Number.isFinite(amount) || amount <= 0) { alert('请检查金额'); return; }
        if (operationType === 'sell' && shares > payload.shares) { alert('份额不足'); return; }
        const nextShares = operationType === 'sell' ? Math.max(0, payload.shares - shares) : payload.shares + shares;
        const nextCost = operationType === 'sell'
          ? (nextShares === 0 ? 0 : payload.costAmount * nextShares / payload.shares)
          : payload.costAmount + amount;
        payload = { ...payload, shares: nextShares, costAmount: nextCost };
        trade = { holdingId: editingId, assetType: payload.assetType, code: payload.code,
          name: cachedQuote?.name || payload.name, currency: getAssetCurrency(editingHolding),
          tradeType: operationType, source: 'manual', status: 'completed',
          inputMode: operationShares.trim() ? 'shares' : 'amount', shares, amount, price,
          priceSource: priceEdited ? 'manual' : (cachedQuote?.priceSource ?? 'manual'), occurredAt: now, settledAt: now };
      }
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
    <div className="flex flex-col h-full animate-slide-up pb-24 space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <SummaryCard
          label="总资产"
          value={formatAssetMoney(totalAssets, 'CNY')}
          subValue={needsExchangeRate ? (usdCnyRate > 0 ? `USD/CNY ${usdCnyRate.toFixed(3)}` : '汇率暂不可用') : `${positions.length}项资产`}
        />
        <SummaryCard
          label="持有收益"
          value={formatAssetMoney(summary.totalProfit, 'CNY')}
          tone={summary.totalProfit >= 0 ? 'positive' : 'negative'}
          subValue={`${summary.totalProfitRate.toFixed(1)}%`}
        />
        <SummaryCard
          label="上周收益"
          value={lastWeekPerformance ? formatSignedAssetMoney(lastWeekPerformance.dailyProfit, 'CNY') : '暂无'}
          tone={(lastWeekPerformance?.dailyProfit ?? 0) >= 0 ? 'positive' : 'negative'}
          subValue={lastWeekPerformance ? formatSignedPercent(lastWeekPerformance.dailyProfitRate) : undefined}
        />
        <SummaryCard
          label="不用上班天数"
          value={freedom.days === null ? '暂无' : formatFreedomDays(freedom.days)}
          subValue={freedom.days === null ? '暂无日均支出' : `¥${freedom.avgDailyExpense.toFixed(2)}/天`}
        />
      </div>

      <div className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-white p-4">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-secondary">现金余额</p>
          <p className="mt-1 break-all text-2xl font-bold tabular-nums text-primary">{formatAssetMoney(cashValue, 'CNY')}</p>
          {cash.USD !== 0 && <p className="mt-1 text-xs tabular-nums text-secondary">{formatAssetMoney(cash.CNY, 'CNY')} · {formatAssetMoney(cash.USD, 'USD')}</p>}
        </div>
        <button type="button" onClick={() => setIsCashOpeningOpen(true)} className="shrink-0 rounded-xl border border-border px-3 py-2 text-sm font-semibold text-primary">
          期初余额
        </button>
      </div>

      <div className="rounded-2xl border border-border bg-surface p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-base font-semibold text-primary">FIRE 进度</h3>
          <span className="text-lg font-semibold tabular-nums text-primary">
            {freedom.fireProgressPercent === null ? '暂无' : `${freedom.fireProgressPercent.toFixed(1)}%`}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="FIRE 进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={freedom.fireProgressPercent === null ? undefined : Math.min(100, freedom.fireProgressPercent)}
          aria-valuetext={freedom.fireProgressPercent === null ? '暂无日均支出' : `${freedom.fireProgressPercent.toFixed(1)}%`}
          className="h-2.5 overflow-hidden rounded-full bg-zinc-100"
        >
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-500 motion-reduce:transition-none"
            style={{ width: `${Math.min(100, freedom.fireProgressPercent ?? 0)}%` }}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <p className="text-xs text-secondary">现有资产</p>
            <p className="mt-1 text-sm font-semibold tabular-nums text-primary break-all">{formatAssetMoney(totalAssets, 'CNY')}</p>
          </div>
          <div className="min-w-0 text-right">
            <p className="text-xs text-secondary">目标资产</p>
            <p className="mt-1 text-sm font-semibold tabular-nums text-primary break-all">
              {freedom.fireTargetAssets === null ? '暂无' : formatAssetMoney(freedom.fireTargetAssets, 'CNY')}
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-1 rounded-2xl border border-border bg-surface p-1">
        <AssetActionButton icon={Plus} label="添加资产" onClick={openAddForm} />
        <AssetActionButton icon={ReceiptText} label="交易记录" onClick={() => setIsTradeRecordsOpen(true)} />
        <AssetActionButton icon={Camera} label="截图导入" onClick={() => fileInputRef.current?.click()} />
        <AssetActionButton icon={CalendarClock} label="定投管理" onClick={() => setIsRecurringManagerOpen(true)} />
        <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleImageSelected} />
      </div>

      {isAnalyzingImage && (
        <div className="text-sm text-secondary px-1">
          正在识别
        </div>
      )}

      {screenshotResult && !isAnalyzingImage && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3">
          <p className="text-sm text-primary">{screenshotResult}</p>
          <button onClick={() => setScreenshotResult('')} className="text-xs text-secondary">知道了</button>
        </div>
      )}

      {assetHoldings.length === 0 ? (
        <div className="h-56 flex flex-col items-center justify-center text-zinc-300">
          <p className="text-lg font-light">暂无持仓</p>
        </div>
      ) : (
        <div className="space-y-2">
          {positions.map((position) => (
            <button
              key={position.holding.id}
              onClick={() => openEditForm(position.holding)}
              className="w-full rounded-xl border border-border bg-white p-4 text-left"
            >
              <p className="line-clamp-2 text-[15px] font-semibold leading-5 text-primary">
                {getAssetDisplayName(position.holding, position.quote)}
              </p>
              <p className="text-xs text-secondary mt-1">
                {formatAssetKind(position.holding)}{getAssetCurrency(position.holding) === 'USD' ? '' : ` · ${position.holding.code}`}
              </p>
              <div className="grid grid-cols-[1.2fr_1.2fr_1fr] gap-2 mt-4">
                <PositionStat label="市值" value={formatPositionMoney(position.marketValue, position.holding)} />
                <PositionStat
                  label="持有收益"
                  value={position.quote ? formatPositionProfit(position.profit, position.holding) : '暂无'}
                  tone={position.quote ? (position.profit < 0 ? 'negative' : 'positive') : undefined}
                />
                <PositionStat
                  label="收益率"
                  value={position.quote ? formatSignedPercent(position.profitRate) : '暂无'}
                  tone={position.quote ? (position.profit < 0 ? 'negative' : 'positive') : undefined}
                  align="right"
                />
              </div>
              {position.quote?.error && <p className="text-xs text-danger mt-3">{position.quote.error}</p>}
            </button>
          ))}
        </div>
      )}

      {assetHoldings.length > 0 && (
        <ProfitAnalytics
          history={displayPerformanceHistory}
          distribution={distribution}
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
      {isCashOpeningOpen && createPortal(
        <CashOpeningForm value={cashOpeningBalance} onSave={onSaveCashOpeningBalance} onClose={() => setIsCashOpeningOpen(false)} />,
        document.body,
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
                <Field label={`${costMode === 'total' ? '总成本' : '平均成本'}（${form.assetKind === 'us-stock' ? '美元' : '人民币'}）`}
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
                      value={operationAmount}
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
                  <Field label="定投金额" value={recurringAmount} onChange={setRecurringAmount} inputMode="decimal" />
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
                    <input
                      type="date"
                      value={recurringNextDate}
                      onChange={(event) => setRecurringNextDate(event.target.value)}
                      className="w-full h-12 rounded-xl border border-border px-4 text-primary outline-none focus:border-primary"
                    />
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

const CashOpeningForm = ({ value, onSave, onClose }: {
  value?: CashOpeningBalance;
  onSave: AnalysisProps['onSaveCashOpeningBalance'];
  onClose: () => void;
}) => {
  const today = toLocalDateKey(new Date());
  const [date, setDate] = useState(value?.date ?? today);
  const [cny, setCny] = useState(value ? String(value.CNY) : '');
  const [usd, setUsd] = useState(value ? String(value.USD) : '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async (clear = false) => {
    if (saving) return;
    if (!clear && !cny.trim() && !usd.trim()) {
      setError('请输入期初余额');
      return;
    }
    const balance = normalizeCashOpeningBalance({ date, CNY: Number(cny), USD: Number(usd) });
    if (!clear && (!balance || date > today)) {
      setError('请检查起算日和金额');
      return;
    }
    setSaving(true);
    try {
      await onSave(clear ? undefined : balance);
      onClose();
    } catch {
      setError('保存失败');
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/30">
      <form role="dialog" aria-modal="true" aria-label="期初余额" onSubmit={(event) => { event.preventDefault(); void submit(); }}
        className="w-full max-w-2xl space-y-4 rounded-t-3xl bg-white p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-primary">期初余额</h2>
          <button type="button" aria-label="关闭" disabled={saving} onClick={onClose} className="p-2 text-secondary"><X className="h-5 w-5" /></button>
        </div>
        <label className="block">
          <span className="mb-2 block text-xs text-secondary">起算日</span>
          <input type="date" value={date} max={today} required onChange={(event) => setDate(event.target.value)} className="h-12 w-full rounded-xl border border-border px-4 text-primary" />
        </label>
        <p className="text-xs text-secondary">填写起算日开始时的余额。当日起的账单和成交另行计入。</p>
        <Field label="人民币" value={cny} onChange={setCny} inputMode="decimal" />
        <Field label="美元" value={usd} onChange={setUsd} inputMode="decimal" />
        {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        <div className="flex gap-3">
          {value && <button type="button" disabled={saving} onClick={() => void submit(true)} className="h-11 rounded-xl border border-border px-4">清除</button>}
          <button type="submit" disabled={saving} className="h-11 flex-1 rounded-xl bg-primary text-white">保存</button>
        </div>
      </form>
    </div>
  );
};

const SummaryCard = ({ label, value, subValue, tone }: { label: string; value: string; subValue?: string; tone?: 'positive' | 'negative' }) => (
  <div className="flex h-28 min-w-0 flex-col justify-between rounded-2xl border border-border bg-white p-4">
    <p className="text-[13px] font-medium text-secondary">{label}</p>
    <div className="min-w-0">
      <p className={`whitespace-nowrap text-[1.7rem] font-bold leading-tight tracking-tight ${tone === 'positive' ? 'text-danger' : tone === 'negative' ? 'text-success' : 'text-primary'}`}>
        {value}
      </p>
      <p className="mt-1 h-4 truncate text-xs leading-4 text-secondary">{subValue || '\u00a0'}</p>
    </div>
  </div>
);

const AssetActionButton = ({
  icon: Icon,
  label,
  onClick,
  disabled,
  active,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
}) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    title={label}
    className="flex h-12 min-w-0 items-center justify-center gap-1 rounded-xl text-[11px] font-semibold text-primary transition active:scale-[0.98] active:bg-white disabled:opacity-50"
  >
    <Icon className={`h-4 w-4 shrink-0 ${active ? 'animate-spin' : ''}`} />
    <span className="truncate">{label}</span>
  </button>
);

const PositionStat = ({ label, value, tone, align }: { label: string; value: string; tone?: 'positive' | 'negative'; align?: 'right' }) => (
  <div className={`min-w-0 ${align === 'right' ? 'text-right' : ''}`}>
    <p className="text-[11px] text-zinc-400 mb-1">{label}</p>
    <p className={`truncate text-[15px] font-semibold tabular-nums ${tone === 'positive' ? 'text-danger' : tone === 'negative' ? 'text-success' : 'text-primary'}`}>{value}</p>
  </div>
);

const Meta = ({ label, value, tone }: { label: string; value: string; tone?: 'positive' | 'negative' }) => (
  <div>
    <p className="text-zinc-400 mb-1">{label}</p>
    <p className={`font-medium ${tone === 'positive' ? 'text-danger' : tone === 'negative' ? 'text-success' : 'text-primary'}`}>{value}</p>
  </div>
);

const TradeRecordsPanel = ({ records, onUpdateCash, onClose }: {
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
      <div role="dialog" aria-modal="true" aria-label="交易记录" className="w-full max-w-2xl max-h-[calc(100dvh-4rem)] bg-white rounded-t-3xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 pt-6 pb-4 border-b border-border">
          <h2 className="text-lg font-semibold text-primary">交易记录</h2>
          <button type="button" onClick={onClose} className="text-sm font-semibold text-secondary">
            关闭
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3">
          {sortedRecords.length === 0 ? (
            <div className="h-40 flex items-center justify-center text-sm text-zinc-300">暂无记录</div>
          ) : (
            sortedRecords.map((record) => (
              <div key={record.id} className="rounded-2xl border border-border bg-white p-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`text-xs font-semibold ${tradeTone(record.tradeType)}`}>{formatTradeType(record.tradeType)}</span>
                      {record.status === 'pending' && <span className="text-xs font-semibold text-warning">待成交</span>}
                      <span className="text-xs text-secondary">{formatAssetKind(record)} · {record.code}</span>
                    </div>
                    <p className="text-sm font-semibold text-primary truncate mt-1">{record.name || record.code}</p>
                    <p className="text-xs text-zinc-400 mt-1">{formatDateTime(record.occurredAt)}</p>
                  </div>
                  <div className="text-right flex-shrink-0">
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
                  <form className="mt-4 space-y-2" onSubmit={(event) => {
                    event.preventDefault();
                    const amount = readOptionalAmount(cashInput);
                    if (amount === null || !Number.isFinite(amount) || amount < 0) { alert('请检查实际金额'); return; }
                    void save(record.id, amount);
                  }}>
                    <Field label={getAssetCurrency(record) === 'USD' ? '实际金额（美元）' : '实际金额（人民币）'} value={cashInput} onChange={setCashInput} inputMode="decimal" />
                    <div className="flex justify-end gap-4 text-sm">
                      <button type="button" disabled={saving} onClick={() => setEditingId('')} className="py-2 text-secondary">取消</button>
                      <button type="submit" disabled={saving} className="py-2 font-semibold">保存</button>
                    </div>
                  </form>
                ) : (
                  <div className="mt-2 flex justify-end gap-4 text-sm">
                    {record.status !== 'pending' && <button type="button" disabled={saving} className="py-2 text-primary" onClick={() => {
                      setCashInput(String(getAssetTradeCashAmount(record)));
                      setEditingId(record.id);
                    }}>更正金额</button>}
                    <button type="button" disabled={saving} className="py-2 text-danger" onClick={() => {
                      if (window.confirm('删除这笔交易记录？如需修正份额，请编辑资产。')) void save(record.id, null);
                    }}>删除</button>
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

const RecurringPlansPanel = ({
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
  const today = new Date().toISOString().split('T')[0];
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
      <div className="w-full max-w-2xl max-h-[calc(100dvh-4rem)] bg-white rounded-t-3xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 pt-6 pb-4 border-b border-border">
          <h2 className="text-lg font-semibold text-primary">定投管理</h2>
          <button type="button" onClick={onClose} className="text-sm font-semibold text-secondary">
            关闭
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          <div className="grid grid-cols-3 gap-2">
            <RecurringSummaryCard label="计划" value={String(planRows.length)} />
            <RecurringSummaryCard label="开启" value={String(enabledCount)} />
            <RecurringSummaryCard label="待执行" value={String(dueCount)} />
          </div>
          <div className="rounded-2xl border border-border bg-surface/40 p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs text-secondary mb-1">最近定投</p>
              <p className="text-base font-semibold text-primary">{nearestDate}</p>
            </div>
            {holdingsWithoutPlan.length > 0 && !draft && (
              <button
                type="button"
                onClick={startCreate}
                className="h-10 px-4 rounded-xl bg-primary text-white text-sm font-semibold"
              >
                新增计划
              </button>
            )}
          </div>

          {draft && (
            <form onSubmit={saveDraft} className="rounded-2xl border border-border bg-white p-4 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-primary">{draft.existingId ? '编辑计划' : '新增计划'}</h3>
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
                        {getHoldingName(holding)} · {holding.code}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <Field label="定投金额" value={draft.amount} onChange={(value) => setDraft((previous) => previous ? { ...previous, amount: value } : previous)} inputMode="decimal" />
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
                <input
                  type="date"
                  value={draft.nextDueDate}
                  onChange={(event) => setDraft((previous) => previous ? { ...previous, nextDueDate: event.target.value } : previous)}
                  className="w-full h-12 rounded-xl border border-border px-4 text-primary outline-none focus:border-primary"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <button type="button" onClick={() => setDraft(null)} className="h-10 rounded-xl border border-border text-primary font-semibold">
                  取消
                </button>
                <button type="submit" className="h-10 rounded-xl bg-primary text-white font-semibold">
                  保存
                </button>
              </div>
            </form>
          )}

          {planRows.length === 0 ? (
            <div className="h-40 flex flex-col items-center justify-center text-sm text-zinc-300">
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
                        <p className="text-xs text-secondary mt-1">基金 · {holding.code}</p>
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
                      <Meta label="下次" value={plan.nextDueDate} />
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

type AssetTrendRange = 'month' | 'year' | 'all';
type AssetCalendarMode = 'month' | 'year';

const ProfitAnalytics = ({
  history,
  distribution,
  usdDistribution,
  showCnyHistory,
}: {
  history: AssetPerformanceSnapshot[];
  distribution: ReturnType<typeof buildAssetHoldingDistribution>;
  usdDistribution: ReturnType<typeof buildAssetHoldingDistribution>;
  showCnyHistory: boolean;
}) => {
  const [trendRange, setTrendRange] = useState<AssetTrendRange>('month');
  const [calendarMode, setCalendarMode] = useState<AssetCalendarMode>('month');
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
  const calendarYear = latest?.date.slice(0, 4) ?? String(new Date().getFullYear());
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
        <SegmentedControl
          value={trendRange}
          options={[
            { value: 'month', label: '本月' },
            { value: 'year', label: '今年' },
            { value: 'all', label: '全部' },
          ]}
          onChange={(value) => setTrendRange(value as AssetTrendRange)}
        />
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
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#a1a1aa' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 10, fill: '#a1a1aa' }} axisLine={false} tickLine={false} width={48} />
                <Tooltip
                  formatter={(value: number, name) => [
                    formatSignedPercent(value),
                    String(name),
                  ]}
                  labelFormatter={(label) => String(label)}
                  contentStyle={{ borderRadius: '12px', border: '1px solid #e4e4e7', fontSize: '12px', boxShadow: 'none' }}
                />
                <Area
                  type="monotone"
                  dataKey="cumulativeProfitRate"
                  stroke="#ef4444"
                  strokeWidth={2}
                  fill="url(#assetProfitTrend)"
                  name="我的收益"
                />
                <Line
                  type="monotone"
                  dataKey="cumulativeBenchmarkChangePercent"
                  stroke="#6384e8"
                  strokeWidth={1.8}
                  dot={false}
                  name="上证指数"
                />
              </ComposedChart>
            </ResponsiveContainer>
          ) : (
            <EmptyPanel label="暂无走势" />
          )}
        </div>
      </section>

      <section className="bg-white border border-border p-5 rounded-2xl">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h3 className="text-base font-semibold text-primary">{usdDistribution.length > 0 ? '人民币盈亏日历' : '盈亏日历'}</h3>
            <p className={`text-sm mt-1 ${profitTone(calendarProfit)}`}>{formatSignedCurrency(calendarProfit)}</p>
          </div>
          {calendarMode === 'month' && <span className="text-xs text-secondary">{calendarYear}年</span>}
        </div>
        <SegmentedControl
          value={calendarMode}
          options={[
            { value: 'month', label: '月' },
            { value: 'year', label: '年' },
          ]}
          onChange={(value) => setCalendarMode(value as AssetCalendarMode)}
        />
        {calendarMode === 'month' && (
          <div className="grid grid-cols-3 gap-2">
            {calendarMonths.map((item) => (
              <ProfitCell key={item.label} label={item.label} value={item.value} />
            ))}
          </div>
        )}
        {calendarMode === 'year' && (
          <div className="grid grid-cols-2 gap-2">
            {calendarYears.length > 0 ? (
              calendarYears.map((item) => (
                <ProfitCell key={item.label} label={item.label} value={item.value} />
              ))
            ) : (
              <div className="col-span-2">
                <EmptyPanel label="暂无盈亏" />
              </div>
            )}
          </div>
        )}
      </section>
      </>}

      {(distribution.length > 0 || usdDistribution.length === 0) && <HoldingDistribution
        title={usdDistribution.length > 0 ? '人民币持仓分布' : '持仓分布'}
        distribution={distribution}
      />}
      {usdDistribution.length > 0 && <HoldingDistribution title="美元持仓分布" distribution={usdDistribution} />}
    </div>
  );
};

const HoldingDistribution = ({ title, distribution }: {
  title: string;
  distribution: ReturnType<typeof buildAssetHoldingDistribution>;
}) => {
  const [mode, setMode] = useState('merged');
  const mergedDistribution = useMemo(() => mergeAssetHoldingDistribution(distribution), [distribution]);
  const visibleDistribution = mode === 'merged' ? mergedDistribution : distribution;
  const pieData = visibleDistribution.map((item) => ({ ...item })) as Array<Record<string, string | number>>;
  return (
    <section className="bg-white border border-border p-5 rounded-2xl">
      <h3 className="text-base font-semibold text-primary mb-4">{title}</h3>
      <SegmentedControl
        value={mode}
        options={[{ value: 'merged', label: '合并' }, { value: 'holdings', label: '明细' }]}
        onChange={setMode}
      />
      {distribution.length > 0 ? (
        <div className="grid grid-cols-[7rem_1fr] gap-4 items-center">
          <div className="relative h-28">
            <ResponsiveContainer width="100%" height="100%">
              <RechartsPieChart>
                <Pie data={pieData} dataKey="value" innerRadius={34} outerRadius={52} paddingAngle={2}>
                  {visibleDistribution.map((item) => <Cell key={item.id} fill={item.color} />)}
                </Pie>
                <Tooltip formatter={(value: number) => formatAssetMoney(value, 'CNY')} contentStyle={{ borderRadius: '12px', border: '1px solid #e4e4e7', fontSize: '12px' }} />
              </RechartsPieChart>
            </ResponsiveContainer>
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
              <span className="text-lg font-semibold text-primary">{visibleDistribution.length}</span>
              <span className="text-xs text-secondary">持仓</span>
            </div>
          </div>
          <div className="space-y-3 min-w-0 max-h-64 overflow-y-auto">
            {visibleDistribution.map((item) => (
              <div key={item.id} className="grid grid-cols-[0.5rem_1fr_auto] gap-2 items-center text-xs">
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: item.color }} />
                <span className="text-primary min-w-0">
                  <span className="block break-words">{item.name}</span>
                  <span className="block mt-1 text-secondary tabular-nums">{formatAssetMoney(item.value, 'CNY')}</span>
                </span>
                <span className="text-secondary">{item.percent.toFixed(1)}%</span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <EmptyPanel label="暂无分布" />
      )}
    </section>
  );
};

const EmptyPanel = ({ label }: { label: string }) => (
  <div className="h-full min-h-32 flex items-center justify-center text-sm text-zinc-300">{label}</div>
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

const ProfitCell: React.FC<{ label: string; value?: number; square?: boolean }> = ({ label, value, square = false }) => (
  <div
    className={`${square ? 'aspect-square' : 'h-16'} rounded-lg flex flex-col items-center justify-center text-[10px] ${
      !label
        ? 'bg-transparent'
        : typeof value === 'number'
          ? value >= 0
            ? 'bg-red-50 text-danger'
            : 'bg-emerald-50 text-success'
          : 'bg-surface text-zinc-400'
    }`}
  >
    {label && (
      <>
        <span className="text-[11px] text-primary/70">{label}</span>
        {typeof value === 'number' && <span>{formatCompactSigned(value)}</span>}
      </>
    )}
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

const profitTone = (value: number) => (value >= 0 ? 'text-danger' : 'text-success');

const formatAssetMoney = (value: number, currency: AssetCurrency, digits = 2) =>
  `${value <= -0.5 * 10 ** -digits ? '-' : ''}${currency === 'USD' ? '$' : '¥'}${Math.abs(value).toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

const formatSignedAssetMoney = (value: number, currency: AssetCurrency, digits = 2) =>
  `${value >= 0 ? '+' : '-'}${currency === 'USD' ? '$' : '¥'}${Math.abs(value).toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

const formatAssetKind = (asset: { assetType: AssetType; market?: AssetHolding['market']; code: string }) => {
  if (asset.assetType === 'fund') {
    return '基金';
  }
  return asset.market === 'us' || /[A-Za-z]/.test(asset.code) ? '美股' : 'A股';
};

const formatSignedCurrency = (value: number) => `${value >= 0 ? '+' : '-'}¥${Math.abs(value).toFixed(2)}`;

const formatSignedPercent = (value: number) => `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;

const formatCompactSigned = (value: number) => {
  const prefix = value >= 0 ? '+' : '-';
  const amount = Math.abs(value);
  if (amount >= 10000) {
    return `${prefix}${(amount / 10000).toFixed(1)}万`;
  }
  return `${prefix}${amount.toFixed(0)}`;
};

type CumulativeAssetTrend = AssetPerformanceSnapshot & {
  cumulativeProfitRate: number;
  cumulativeBenchmarkChangePercent: number;
};

const buildCumulativeTrendHistory = (history: AssetPerformanceSnapshot[]): CumulativeAssetTrend[] => {
  let profitMultiplier = 1;
  let benchmarkMultiplier = 1;

  return [...history]
    .sort((left, right) => left.date.localeCompare(right.date))
    .map((item) => {
      profitMultiplier *= 1 + item.dailyProfitRate / 100;
      benchmarkMultiplier *= 1 + item.benchmarkChangePercent / 100;

      return {
        ...item,
        cumulativeProfitRate: (profitMultiplier - 1) * 100,
        cumulativeBenchmarkChangePercent: (benchmarkMultiplier - 1) * 100,
      };
    });
};

const filterPerformanceHistory = <T extends AssetPerformanceSnapshot>(history: T[], range: AssetTrendRange) => {
  if (range === 'all' || history.length === 0) {
    return history;
  }

  const latestDate = parseDateKey(history.at(-1)?.date ?? new Date().toISOString().split('T')[0]);
  const start = new Date(latestDate);

  if (range === 'month') {
    start.setDate(1);
  } else {
    start.setMonth(0, 1);
  }

  const startKey = toDateKey(start);
  return history.filter((item) => item.date >= startKey);
};

const buildCalendarMonths = (year: string, history: AssetPerformanceSnapshot[]) => {
  const monthMap = new Map<string, number>();
  history
    .filter((item) => item.date.startsWith(year))
    .forEach((item) => {
      const month = item.date.slice(5, 7);
      monthMap.set(month, (monthMap.get(month) ?? 0) + item.dailyProfit);
    });

  return Array.from({ length: 12 }, (_, index) => {
    const month = String(index + 1).padStart(2, '0');
    return {
      label: `${index + 1}月`,
      value: monthMap.has(month) ? monthMap.get(month) : undefined,
    };
  });
};

const buildCalendarYears = (history: AssetPerformanceSnapshot[]) => {
  const yearMap = new Map<string, number>();
  history.forEach((item) => {
    const year = item.date.slice(0, 4);
    yearMap.set(year, (yearMap.get(year) ?? 0) + item.dailyProfit);
  });

  return Array.from(yearMap.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([year, value]) => ({ label: `${year}年`, value }));
};

const parseDateKey = (date: string) => {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year, month - 1, day);
};

const toDateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const Field = ({
  label,
  value,
  onChange,
  inputMode,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
}) => (
  <label className="block">
    <span className="block text-xs text-secondary mb-2">{label}</span>
    <input
      value={value}
      onChange={(event) => onChange(event.target.value)}
      inputMode={inputMode}
      className="w-full h-12 rounded-xl border border-border px-4 text-primary outline-none focus:border-primary"
    />
  </label>
);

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
