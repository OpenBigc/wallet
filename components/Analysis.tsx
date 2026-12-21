import { TradeRecordsPanel, RecurringPlansPanel, formatAssetKind, Field, recurringFrequencyOptions, formatAssetMoney, readOptionalAmount } from './analysis/AssetPanels';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ProfitAnalytics from './analysis/ProfitAnalytics';
import { CalendarClock, Camera, Plus, ReceiptText, Trash2, X } from 'lucide-react';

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
  const [recurringNextDate, setRecurringNextDate] = useState(new Date().toISOString().split('T')[0]);
  const [recurringEnabled, setRecurringEnabled] = useState(false);

  const positions = useMemo(() => buildAssetPositions(assetHoldings, assetQuoteCache), [assetHoldings, assetQuoteCache]);
  const usdCnyRate = useMemo(() => getUsdCnyRate(assetQuoteCache), [assetQuoteCache]);
  const cnyPositions = useMemo(() => convertAssetPositionsToCny(positions, usdCnyRate), [positions, usdCnyRate]);
  const summary = useMemo(() => buildAssetSummary(cnyPositions), [cnyPositions]);
  const cashValue = cash ? cash.CNY + cash.USD * usdCnyRate : null;
  const totalAssets = summary.totalMarketValue + (cashValue ?? 0);
  const freedom = useMemo(
    () => calculateWealthFreedom(totalAssets, transactions, expenseAverageMonths),
    [totalAssets, transactions, expenseAverageMonths],
  );
  const needsExchangeRate = Boolean(cash?.USD) || positions.some((position) => getAssetCurrency(position.holding) === 'USD');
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
  const editingHolding = useMemo(
    () => assetHoldings.find((holding) => holding.id === editingId) ?? null,
    [assetHoldings, editingId],
  );
  const editingRecurringPlan = useMemo(
    () => assetRecurringPlans.find((plan) => plan.holdingId === editingId) ?? null,
    [assetRecurringPlans, editingId],
  );

  useEffect(() => {
    if (assetHoldings.length > 0 || cash?.USD) {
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

      <button type="button" aria-haspopup="dialog" onClick={() => setIsCashBalanceOpen(true)}
        className="block w-full rounded-2xl border border-border bg-white p-4 text-left">
        <span className="block text-[13px] font-medium text-secondary">现金余额</span>
        <span className="mt-1 block break-all text-2xl font-bold tabular-nums text-primary">
          {cashValue === null ? '未设置' : formatAssetMoney(cashValue, 'CNY')}
        </span>
      </button>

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
        className="w-full max-w-2xl space-y-4 rounded-t-3xl bg-white p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-primary">设置现金余额</h2>
          <button type="button" aria-label="关闭" disabled={saving} onClick={onClose} className="p-2 text-secondary">
            <X className="h-5 w-5" />
          </button>
        </div>
        <Field label="人民币" value={value} onChange={setValue} inputMode="decimal" />
        {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        <button type="submit" disabled={saving} className="h-11 w-full rounded-xl bg-primary text-white">保存</button>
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
