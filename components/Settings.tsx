import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  Clock3,
  Download,
  RefreshCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';

import {
  AutoBookkeepingSettings,
  AppSettings,
  AssetHolding,
  AssetPerformanceSnapshot,
  AssetRecurringPlan,
  AssetTradeRecord,
  CaptureAttemptLog,
  Category,
  FundQuoteSource,
  FundQuoteSourceOption,
  FundQuoteSourceTestResult,
  LLMConfig,
  LLMConfigTestResult,
  RecurringProfile,
  Transaction,
  WalletBackupData,
} from '../types';
import { buildBackupPayload, parseBackupFile } from '../services/dataBackup';
import { isExternalBillCategory } from '../services/externalBills';
import { DEFAULT_CAPTURE_PROMPT } from '../services/walletStore';
import AccessibilityRecoverySetup from './AccessibilityRecoverySetup';
import { getRetryableCaptureLogIds } from './captureLogRetry';
import CloudAccount from './CloudAccount';
import { requestUpdateCheck } from '../services/appUpdate';

const FUND_QUOTE_SOURCES: Array<{
  id: FundQuoteSourceOption;
  name: string;
}> = [
  { id: 'eastmoney', name: '东方财富' },
  { id: 'sina', name: '新浪财经' },
  { id: 'tencent', name: '腾讯财经' },
  { id: 'legacy', name: '天天基金' },
];

type FundSourceCheck = {
  status: 'testing' | 'available' | 'unavailable';
};

interface SettingsProps {
  transactions: Transaction[];
  categories: Category[];
  recurringProfiles: RecurringProfile[];
  assetHoldings: AssetHolding[];
  assetRecurringPlans: AssetRecurringPlan[];
  assetPerformanceHistory: AssetPerformanceSnapshot[];
  assetTradeRecords: AssetTradeRecord[];
  llmConfig: LLMConfig;
  autoBookkeepingSettings: AutoBookkeepingSettings;
  appSettings: AppSettings;
  captureLogs: CaptureAttemptLog[];
  onImport: (data: WalletBackupData, mode: 'append' | 'overwrite') => Promise<void>;
  onDeleteRecurring: (id: string) => void;
  onUpdateLLMConfig: (config: LLMConfig) => void;
  onUpdateAppSettings: (settings: AppSettings) => Promise<void> | void;
  onTestFundQuoteSource: (source: FundQuoteSourceOption) => Promise<FundQuoteSourceTestResult>;
  onOpenAccessibilitySettings: () => Promise<void> | void;
  onTogglePaymentAutoCapture: (enabled: boolean) => Promise<void> | void;
  onRemoveRememberedPage: (key: string) => Promise<void> | void;
  onTestModelConfig: () => Promise<LLMConfigTestResult> | LLMConfigTestResult;
  onRetryCaptureLog: (logId: string) => Promise<void> | void;
}

const Settings: React.FC<SettingsProps> = ({
  transactions,
  categories,
  recurringProfiles,
  assetHoldings,
  assetRecurringPlans,
  assetPerformanceHistory,
  assetTradeRecords,
  llmConfig,
  autoBookkeepingSettings,
  appSettings,
  captureLogs,
  onImport,
  onDeleteRecurring,
  onUpdateLLMConfig,
  onUpdateAppSettings,
  onTestFundQuoteSource,
  onOpenAccessibilitySettings,
  onTogglePaymentAutoCapture,
  onRemoveRememberedPage,
  onTestModelConfig,
  onRetryCaptureLog,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const capturePromptRef = useRef<HTMLTextAreaElement>(null);
  const capturePromptSelectionRef = useRef<{
    start: number;
    end: number;
    direction: 'forward' | 'backward' | 'none';
  } | null>(null);
  const [importMode, setImportMode] = useState<'append' | 'overwrite'>('append');
  const [isUpdatingPaymentAutoCapture, setIsUpdatingPaymentAutoCapture] = useState(false);
  const [removingPageKeys, setRemovingPageKeys] = useState<Record<string, boolean>>({});
  const rememberedPages = autoBookkeepingSettings.rememberedPages ?? [];
  const [isTestingModel, setIsTestingModel] = useState(false);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [modelTestResult, setModelTestResult] = useState<LLMConfigTestResult | null>(null);
  const [isAdvancedConfigOpen, setIsAdvancedConfigOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const toggleSection = (section: string) => setActiveSection(current => current === section ? null : section);
  const [isModelTestDetailsOpen, setIsModelTestDetailsOpen] = useState(false);
  const [retryingLogIds, setRetryingLogIds] = useState<Record<string, boolean>>({});
  const [fundSourceChecks, setFundSourceChecks] = useState<Partial<Record<FundQuoteSourceOption, FundSourceCheck>>>({});

  const isAndroidNative = Capacitor.getPlatform() === 'android';
  const llmConfigured = Boolean(llmConfig.apiKey && llmConfig.baseUrl && llmConfig.modelName);
  const transactionLookup = useMemo(
    () => new Map(transactions.map((transaction) => [transaction.id, transaction])),
    [transactions],
  );
  const externalRecurringProfiles = recurringProfiles.filter(profile => isExternalBillCategory(profile.type, profile.categoryId));
  const retryableLogIds = useMemo(() => getRetryableCaptureLogIds(captureLogs), [captureLogs]);

  useLayoutEffect(() => {
    const textarea = capturePromptRef.current;
    const selection = capturePromptSelectionRef.current;
    if (!textarea || !selection || document.activeElement !== textarea) {
      return;
    }

    const textLength = textarea.value.length;
    textarea.setSelectionRange(
      Math.min(selection.start, textLength),
      Math.min(selection.end, textLength),
      selection.direction,
    );
  }, [llmConfig.capturePrompt]);

  const rememberCapturePromptSelection = (textarea: HTMLTextAreaElement) => {
    capturePromptSelectionRef.current = {
      start: textarea.selectionStart,
      end: textarea.selectionEnd,
      direction: textarea.selectionDirection,
    };
  };

  const resolveImagePreview = (imagePath: string) => {
    if (!imagePath) {
      return '';
    }
    return imagePath.startsWith('file://') ? Capacitor.convertFileSrc(imagePath) : imagePath;
  };

  const handleExport = async () => {
    const backupContent = JSON.stringify(
      buildBackupPayload({
        transactions,
        categories,
        recurringProfiles,
        assetHoldings,
        assetRecurringPlans,
        assetPerformanceHistory,
        assetTradeRecords,
      }),
      null,
      2,
    );
    const fileName = `smartwallet_backup_${new Date().toISOString().split('T')[0]}.json`;

    try {
      if (Capacitor.isNativePlatform()) {
        const result = await Filesystem.writeFile({
          path: fileName,
          data: backupContent,
          directory: Directory.Documents,
          encoding: Encoding.UTF8,
        });

        alert(`JSON备份已导出到: ${result.uri}`);
        return;
      }

      const blob = new Blob([backupContent], { type: 'application/json;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', fileName);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Export failed:', error);
      alert('导出 JSON 备份失败，请重试');
    }
  };

  const processImport = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    const reader = new FileReader();
    reader.onload = async (loadEvent) => {
      const content = loadEvent.target?.result as string;
      if (!content) {
        return;
      }

      try {
        const importedBackup = parseBackupFile(content);
        if (Object.values(importedBackup).every(records => records.length === 0)) {
          alert('备份文件中没有可导入的数据。');
          return;
        }

        await onImport(importedBackup, importMode);
      } catch (error) {
        console.error('Import failed:', error);
        alert(error instanceof Error ? error.message : '未能解析备份文件，请检查 JSON 格式。');
      }
    };

    reader.readAsText(file);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleTogglePaymentAutoCapture = async () => {
    setIsUpdatingPaymentAutoCapture(true);
    try {
      await onTogglePaymentAutoCapture(!autoBookkeepingSettings.paymentAutoCapture);
    } finally {
      setIsUpdatingPaymentAutoCapture(false);
    }
  };

  const handleRemoveRememberedPage = async (key: string) => {
    setRemovingPageKeys((current) => ({ ...current, [key]: true }));
    try {
      await onRemoveRememberedPage(key);
    } finally {
      setRemovingPageKeys((current) => {
        const nextState = { ...current };
        delete nextState[key];
        return nextState;
      });
    }
  };

  const handleTestModel = async () => {
    setIsTestingModel(true);
    setModelTestResult(null);
    setIsModelTestDetailsOpen(false);
    try {
      const result = await onTestModelConfig();
      setModelTestResult(result);
    } catch (error) {
      setModelTestResult({
        ok: false,
        message: error instanceof Error ? error.message : '模型测试失败',
        elapsedMs: 0,
        httpStatus: 0,
        endpoint: llmConfig.baseUrl,
        modelName: llmConfig.modelName,
        assistantReplyRaw: '',
        responseBodyRaw: '',
        failureStage: 'client',
      });
    } finally {
      setIsTestingModel(false);
    }
  };

  const handleRetryCaptureLog = async (logId: string) => {
    if (retryingLogIds[logId]) {
      return;
    }

    setRetryingLogIds((current) => ({
      ...current,
      [logId]: true,
    }));

    try {
      await onRetryCaptureLog(logId);
    } finally {
      setRetryingLogIds((current) => {
        const nextState = { ...current };
        delete nextState[logId];
        return nextState;
      });
    }
  };

  const handleSelectFundQuoteSource = async (source: FundQuoteSourceOption) => {
    if (fundSourceChecks[source]?.status === 'testing') {
      return;
    }
    setFundSourceChecks((current) => ({
      ...current,
      [source]: { status: 'testing' },
    }));
    try {
      const result = await onTestFundQuoteSource(source);
      setFundSourceChecks((current) => ({
        ...current,
        [source]: {
          status: result.ok ? 'available' : 'unavailable',
        },
      }));
      if (result.ok) {
        await onUpdateAppSettings({
          ...appSettings,
          fundQuoteSource: source as FundQuoteSource,
        });
      }
    } catch {
      setFundSourceChecks((current) => ({
        ...current,
        [source]: { status: 'unavailable' },
      }));
    }
  };

  return (
    <div className="space-y-6 pb-12">
      <section>
        <SectionHeader title="记账" />
        <div className="overflow-hidden rounded-3xl border border-border bg-white divide-y divide-border">
          <SettingsPanel id="setup" title="使用设置" open={activeSection === 'setup'} onToggle={toggleSection}>
            {isAndroidNative && <AccessibilityRecoverySetup onOpenAccessibilitySettings={onOpenAccessibilitySettings} />}
            <details className="rounded-2xl border border-border">
              <summary className="flex cursor-pointer items-center justify-between gap-3 px-4 py-4 text-sm font-semibold text-primary">
                识别模型<span className="text-xs font-normal text-secondary">{llmConfigured ? '已配置' : '未配置'}</span>
              </summary>
              <div className="border-t border-border p-4">
            <div className="pt-2">
              <div className="flex flex-col gap-4">
                <div className="grid gap-4">
                  <ConfigField label="API 密钥">
                    <input
                      type="password"
                      value={llmConfig.apiKey}
                      onChange={(event) => onUpdateLLMConfig({ ...llmConfig, apiKey: event.target.value })}
                      placeholder="sk-..."
                      className="w-full rounded-2xl border border-border bg-surface px-4 py-3 text-sm text-primary"
                    />
                  </ConfigField>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <ConfigField label="接口地址">
                      <input
                        type="text"
                        value={llmConfig.baseUrl}
                        onChange={(event) => onUpdateLLMConfig({ ...llmConfig, baseUrl: event.target.value })}
                        placeholder="https://api.openai.com/v1"
                        className="w-full rounded-2xl border border-border bg-surface px-4 py-3 text-sm text-primary"
                      />
                    </ConfigField>
                    <ConfigField label="模型名称">
                      <input
                        type="text"
                        value={llmConfig.modelName}
                        onChange={(event) => onUpdateLLMConfig({ ...llmConfig, modelName: event.target.value })}
                        placeholder="填写支持图片输入的模型"
                        className="w-full rounded-2xl border border-border bg-surface px-4 py-3 text-sm text-primary"
                      />
                    </ConfigField>
                  </div>
                </div>

                <div className="rounded-3xl border border-border bg-surface/40 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-primary">模型连通性测试</span>
                      {!llmConfigured && <InlineBadge tone="warning">未完成配置</InlineBadge>}
                    </div>
                    <button
                      onClick={handleTestModel}
                      disabled={isTestingModel || !isAndroidNative || !llmConfigured}
                      className="inline-flex min-w-[8rem] items-center justify-center gap-2 rounded-2xl bg-zinc-900 px-4 py-3 text-sm font-semibold text-white transition-colors disabled:cursor-not-allowed disabled:bg-zinc-200 disabled:text-zinc-400"
                    >
                      <Bot className="w-4 h-4" />
                      {isTestingModel ? '测试中...' : '测试模型'}
                    </button>
                  </div>

                  {modelTestResult && (
                    <div className="mt-4 space-y-4">
                      <div
                        className={`rounded-2xl border px-4 py-3 text-sm font-medium ${
                          modelTestResult.ok
                            ? 'border-emerald-100 bg-emerald-50 text-emerald-800'
                            : 'border-amber-100 bg-amber-50 text-amber-800'
                        }`}
                      >
                        {modelTestResult.message}
                      </div>

                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <LogMeta label="测试结果" value={modelTestResult.ok ? '成功' : '失败'} />
                        <LogMeta label="耗时" value={`${modelTestResult.elapsedMs} ms`} />
                        <LogMeta label="HTTP 状态" value={String(modelTestResult.httpStatus || 0)} />
                        <LogMeta label="失败阶段" value={modelTestResult.failureStage || '无'} />
                      </div>

                      <button
                        type="button"
                        onClick={() => setIsModelTestDetailsOpen((current) => !current)}
                        className="inline-flex items-center gap-2 text-sm font-medium text-secondary transition-colors hover:text-primary"
                      >
                        {isModelTestDetailsOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                        查看响应详情
                      </button>

                      {isModelTestDetailsOpen && (
                        <div className="space-y-3">
                          <LogPanel title="模型原始回复" content={modelTestResult.assistantReplyRaw || '没有拿到模型回复。'} />
                          <LogPanel title="HTTP 原始响应" content={modelTestResult.responseBodyRaw || '没有返回 HTTP 响应正文。'} />
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setIsAdvancedConfigOpen((current) => !current)}
                  className="flex w-full items-center justify-between rounded-3xl border border-border bg-white px-4 py-4 text-left transition-colors hover:bg-surface/50"
                >
                  <div>
                    <p className="text-sm font-semibold text-primary">高级配置</p>

                  </div>
                  {isAdvancedConfigOpen ? (
                    <ChevronUp className="w-4 h-4 text-zinc-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-zinc-400" />
                  )}
                </button>

                {isAdvancedConfigOpen && (
                  <div className="space-y-4 rounded-3xl border border-border bg-surface/30 p-4">
                    <ConfigField label="请求超时（毫秒）">
                      <input
                        type="number"
                        min={1000}
                        step={1000}
                        value={llmConfig.timeoutMs}
                        onChange={(event) =>
                          onUpdateLLMConfig({
                            ...llmConfig,
                            timeoutMs: Math.max(0, Number.parseInt(event.target.value || '0', 10) || 0),
                          })
                        }
                        placeholder="20000"
                        className="w-full rounded-2xl border border-border bg-white px-4 py-3 text-sm text-primary"
                      />
                    </ConfigField>

                    <ConfigField label="截图分析提示词">
                      <textarea
                        ref={capturePromptRef}
                        value={llmConfig.capturePrompt}
                        onChange={(event) => {
                          rememberCapturePromptSelection(event.currentTarget);
                          onUpdateLLMConfig({ ...llmConfig, capturePrompt: event.currentTarget.value });
                        }}
                        onSelect={(event) => rememberCapturePromptSelection(event.currentTarget)}
                        rows={8}
                        className="w-full rounded-2xl border border-border bg-white px-4 py-3 text-sm leading-6 text-primary"
                      />
                    </ConfigField>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => onUpdateLLMConfig({ ...llmConfig, capturePrompt: DEFAULT_CAPTURE_PROMPT })}
                        disabled={llmConfig.capturePrompt === DEFAULT_CAPTURE_PROMPT}
                        className="inline-flex items-center justify-center rounded-2xl border border-border bg-white px-4 py-2.5 text-sm font-medium text-primary transition-colors disabled:cursor-not-allowed disabled:text-zinc-400"
                      >
                        恢复默认提示词
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>


              </div>
            </details>
          </SettingsPanel>
          <SettingsPanel id="automatic" title="自动识别" value={autoBookkeepingSettings.paymentAutoCapture ? '已开启' : '已关闭'} open={activeSection === 'automatic'} onToggle={toggleSection}>
              <div className="mt-4 flex items-center justify-between gap-3 rounded-3xl border border-border bg-surface/40 px-4 py-3">
                <div className="min-w-0">
                  <p id="payment-auto-capture-label" className="text-sm font-semibold text-primary">自动识别</p>

                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoBookkeepingSettings.paymentAutoCapture}
                  aria-labelledby="payment-auto-capture-label"
                  onClick={handleTogglePaymentAutoCapture}
                  disabled={isUpdatingPaymentAutoCapture || !isAndroidNative}
                  className={`relative inline-flex h-7 w-12 flex-shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                    autoBookkeepingSettings.paymentAutoCapture ? 'bg-primary' : 'bg-zinc-200'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                      autoBookkeepingSettings.paymentAutoCapture ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>


              {rememberedPages.length > 0 && (
                <details className="mt-4 rounded-2xl border border-border">
                  <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-primary">已记住页面 · {rememberedPages.length}</summary>
                <ul className="divide-y divide-zinc-100 border-t border-border bg-white">
                  {rememberedPages.map((page) => (
                    <li key={page.key} className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-primary">{page.appLabel}</p>
                        {page.activityName && (
                          <p className="truncate text-xs text-secondary">{page.activityName.split('.').pop()}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveRememberedPage(page.key)}
                        disabled={Boolean(removingPageKeys[page.key])}
                        aria-label={`移除 ${page.appLabel}`}
                        className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-2xl text-secondary transition-colors hover:bg-zinc-100 hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
                </details>
              )}


          </SettingsPanel>
          <SettingsPanel id="logs" title="识别记录" value={String(captureLogs.length)} open={activeSection === 'logs'} onToggle={toggleSection}>
            {autoBookkeepingSettings.lastError && <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">{autoBookkeepingSettings.lastError}</p>}
                <div className="overflow-hidden rounded-[28px] border border-zinc-200 bg-zinc-50/70 shadow-sm divide-y divide-zinc-200">
                  {captureLogs.length === 0 ? (
                    <div className="p-6 text-center text-sm text-zinc-400">暂无分析日志</div>
                  ) : (
                    captureLogs.map((log) => {
                      const relatedTransaction = log.transactionId ? transactionLookup.get(log.transactionId) : undefined;
                      const relatedCategory = relatedTransaction
                        ? categories.find((item) => item.id === relatedTransaction.categoryId)
                        : undefined;
                      const isExpanded = expandedLogId === log.id;
                      const showRetryButton = isAndroidNative && retryableLogIds.has(log.id);
                      const title =
                        log.status === 'failed'
                          ? log.failureReason || '截图识别失败'
                          : log.merchantName || log.summary || '截图识别';
                      const trigger = log.triggerType === 'automatic' ? '自动识别' : log.triggerType === 'manual' ? '手动识别' : '未记录';
                      const rule = log.triggerRule === 'payment-page' ? '支付成功页' : log.triggerRule === 'remembered-page' ? '已记住的页面' : log.triggerRule;
                      const detailLine =
                        log.status === 'failed'
                          ? `${new Date(log.capturedAt).toLocaleString('zh-CN')} · 未入账`
                          : `${new Date(log.capturedAt).toLocaleString('zh-CN')} · ${relatedCategory?.name || '已创建交易'}`;

                      return (
                        <div key={log.id} className="px-5 py-4">
                          <div className="flex items-start gap-3">
                            <button
                              type="button"
                              onClick={() => setExpandedLogId((current) => (current === log.id ? null : log.id))}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="space-y-1">
                                <div className="flex items-start justify-between gap-4">
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <CaptureLogStatusBadge status={log.status} />
                                      <span className="text-sm font-semibold text-primary break-words">{title}</span>
                                    </div>
                                  </div>
                                  {typeof log.amount === 'number' && (
                                    <span className="whitespace-nowrap text-sm font-semibold text-primary">¥{log.amount.toFixed(2)}</span>
                                  )}
                                </div>
                                <p className="text-xs text-secondary break-words">{detailLine}</p>
                                {log.triggerType && <p className="text-xs text-secondary">{[trigger, rule || log.pageInfo?.appLabel].filter(Boolean).join(' · ')}</p>}
                              </div>
                            </button>
                            <div className="flex flex-shrink-0 items-center gap-2">
                              {showRetryButton && (
                                <button
                                  type="button"
                                  onClick={() => void handleRetryCaptureLog(log.id)}
                                  disabled={retryingLogIds[log.id]}
                                  className="inline-flex items-center justify-center rounded-xl border border-border bg-white px-3 py-2 text-xs font-semibold text-primary transition-colors hover:bg-surface disabled:cursor-not-allowed disabled:text-zinc-400"
                                >
                                  {retryingLogIds[log.id] ? '重试中' : '重试'}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setExpandedLogId((current) => (current === log.id ? null : log.id))}
                                className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-zinc-400 transition-colors hover:bg-white hover:text-primary"
                                aria-label={isExpanded ? '收起日志详情' : '展开日志详情'}
                              >
                                {isExpanded ? (
                                  <ChevronUp className="w-4 h-4" />
                                ) : (
                                  <ChevronDown className="w-4 h-4" />
                                )}
                              </button>
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="mt-4 space-y-4 border-t border-zinc-200 pt-4">
                              <div className="grid gap-3 sm:grid-cols-2">
                                <LogMeta label="触发方式" value={trigger} />
                                {rule && <LogMeta label="触发规则" value={rule} />}
                                <LogMeta
                                  label="状态"
                                  value={log.status === 'success' ? '已创建交易' : log.status === 'failed' ? '未入账' : '处理中'}
                                />
                                <LogMeta label="时间" value={new Date(log.capturedAt).toLocaleString('zh-CN')} />
                                {typeof log.httpStatus === 'number' && <LogMeta label="HTTP 状态" value={String(log.httpStatus)} />}
                                {log.failureStage && <LogMeta label="失败阶段" value={log.failureStage} />}
                              </div>

                              {log.pageInfo && (
                                <details>
                                  <summary className="cursor-pointer text-sm font-semibold text-primary">页面诊断</summary>
                                  <LogPanel title="页面快照" content={JSON.stringify(log.pageInfo, null, 2)} />
                                </details>
                              )}
                              {log.imagePath && (
                                <div>
                                  <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-secondary">截图</p>
                                  <img
                                    src={resolveImagePreview(log.imagePath)}
                                    alt="截图分析日志"
                                    className="max-h-[28rem] w-full rounded-2xl border border-border bg-white object-contain"
                                  />
                                </div>
                              )}

                              <LogPanel title="AI 原始回复" content={log.assistantReplyRaw || '没有拿到模型回复。'} />
                              <LogPanel
                                title="解析后的结构化结果"
                                content={
                                  log.assistantReplyParsed
                                    ? JSON.stringify(log.assistantReplyParsed, null, 2)
                                    : log.failureReason || '没有可解析的结构化结果。'
                                }
                              />
                              <LogPanel title="HTTP 原始响应" content={log.responseBodyRaw || '没有返回 HTTP 响应正文。'} />

                              {log.transactionId ? (
                                <div className="rounded-2xl border border-emerald-100 bg-emerald-50 p-4 text-sm text-emerald-800">
                                  已创建交易 {log.transactionId}
                                  {relatedTransaction && `，金额 ¥${relatedTransaction.amount.toFixed(2)}`}
                                </div>
                              ) : (
                                <div className="rounded-2xl border border-amber-100 bg-amber-50 p-4 text-sm text-amber-800">
                                  本次截图未入账。{log.failureReason ? `失败原因：${log.failureReason}` : ''}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
          </SettingsPanel>
        </div>
      </section>
      <section>
        <SectionHeader title="账户与数据" />
        <div className="overflow-hidden rounded-3xl border border-border bg-white divide-y divide-border">
          {isAndroidNative && <SettingsPanel id="account" title="云端账户" open={activeSection === 'account'} onToggle={toggleSection}><CloudAccount embedded /></SettingsPanel>}
          <SettingsPanel id="backup" title="备份与恢复" open={activeSection === 'backup'} onToggle={toggleSection}>
      <section>
        <div className="grid gap-4">
          <button
            onClick={handleExport}
            className="flex items-center justify-between rounded-[28px] border border-border bg-white px-5 py-5 text-left shadow-sm transition-colors hover:bg-surface/40"
          >
            <div className="flex items-center gap-4">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-surface text-primary">
                <Download className="w-5 h-5" />
              </div>
              <div>
                <p className="text-base font-semibold text-primary">导出备份</p>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-zinc-300" />
          </button>

          <div className="rounded-[28px] border border-border bg-white p-5 shadow-sm">
            <div className="flex items-center gap-4">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-surface text-primary">
                <Upload className="w-5 h-5" />
              </div>
              <p className="text-base font-semibold text-primary">导入备份</p>
            </div>

            <div className="mt-5 flex gap-3 rounded-2xl bg-surface p-1">
              <button
                onClick={() => setImportMode('append')}
                className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-medium transition-colors ${
                  importMode === 'append' ? 'bg-white text-primary shadow-sm' : 'text-secondary'
                }`}
              >
                追加模式
              </button>
              <button
                onClick={() => setImportMode('overwrite')}
                className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-medium transition-colors ${
                  importMode === 'overwrite' ? 'bg-danger text-white shadow-sm' : 'text-secondary'
                }`}
              >
                覆盖模式
              </button>
            </div>

            <input type="file" ref={fileInputRef} accept=".json,application/json" onChange={processImport} className="hidden" />
            <button
              onClick={() => fileInputRef.current?.click()}
              className="mt-4 w-full rounded-2xl bg-primary py-3 text-sm font-semibold text-white transition-colors hover:bg-zinc-800"
            >
              选择 JSON 文件
            </button>
          </div>
        </div>
      </section>


          </SettingsPanel>
          <SettingsPanel id="recurring" title="周期记账" value={String(externalRecurringProfiles.length)} open={activeSection === 'recurring'} onToggle={toggleSection}>
      <section>
        <div className="overflow-hidden rounded-[28px] border border-border bg-white shadow-sm divide-y divide-border">
          {externalRecurringProfiles.length === 0 ? (
            <div className="p-6 text-center text-base text-zinc-400">暂无生效规则</div>
          ) : (
            externalRecurringProfiles.map((profile) => {
              const category = categories.find((item) => item.id === profile.categoryId);
              return (
                <div key={profile.id} className="flex items-center justify-between px-5 py-4">
                  <div className="flex items-center gap-4">
                    <div className="h-2.5 w-2.5 rounded-full bg-primary"></div>
                    <div className="flex flex-col gap-0.5">
                      <span className="text-base font-medium text-primary">{category?.name}</span>
                      <span className="text-xs uppercase tracking-wider text-secondary">
                        {profile.frequency === 'daily' && '每天'}
                        {profile.frequency === 'weekly' && '每周'}
                        {profile.frequency === 'monthly' && '每月'}
                        {profile.frequency === 'yearly' && '每年'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className="font-mono text-base text-primary">¥{profile.amount}</span>
                    <button onClick={() => onDeleteRecurring(profile.id)} className="text-zinc-300 transition-colors hover:text-danger">
                      <Trash2 className="w-5 h-5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>


          </SettingsPanel>
        </div>
      </section>
      <section>
        <SectionHeader title="通用" />
        <div className="overflow-hidden rounded-3xl border border-border bg-white divide-y divide-border">
          <SettingsPanel id="preferences" title="统计与行情" open={activeSection === 'preferences'} onToggle={toggleSection}>
            <div className="space-y-5">
      <section>
        <SectionHeader title="基金数据源" />
        <div className="overflow-hidden rounded-[28px] border border-border bg-white shadow-sm divide-y divide-border">
          {FUND_QUOTE_SOURCES.map((source) => {
            const check = fundSourceChecks[source.id];
            const isSelected = appSettings.fundQuoteSource === source.id;
            const isTesting = check?.status === 'testing';
            const statusLabel = isTesting
              ? '检测中'
              : check?.status === 'available'
                ? '可用'
                : check?.status === 'unavailable'
                  ? '不可用'
                  : isSelected
                    ? '使用中'
                    : '未检测';
            const statusClass =
              check?.status === 'available'
                ? 'bg-emerald-50 text-emerald-700'
                : check?.status === 'unavailable'
                  ? 'bg-amber-50 text-amber-700'
                  : 'bg-surface text-secondary';

            return (
              <button
                key={source.id}
                type="button"
                onClick={() => void handleSelectFundQuoteSource(source.id)}
                disabled={isTesting}
                aria-pressed={isSelected}
                className={`flex w-full items-center gap-4 px-5 py-5 text-left transition-[background-color,transform] duration-150 active:scale-[0.99] motion-reduce:transition-none ${
                  isSelected ? 'bg-zinc-50/80' : 'hover:bg-surface/40'
                }`}
              >
                <p className="min-w-0 flex-1 text-base font-semibold text-primary">{source.name}</p>
                <span className={`inline-flex min-w-[4.5rem] items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold ${statusClass}`}>
                  {isTesting ? (
                    <RefreshCcw className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
                  ) : check?.status === 'available' ? (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  ) : check?.status === 'unavailable' ? (
                    <CircleAlert className="h-3.5 w-3.5" />
                  ) : null}
                  {statusLabel}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section>
        <SectionHeader title="资产统计" />
        <div className="flex items-center justify-between rounded-[28px] border border-border bg-white px-5 py-5 shadow-sm">
          <div className="flex items-center gap-4">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-surface text-primary">
              <Clock3 className="h-5 w-5" />
            </div>
            <div>
              <p className="text-base font-semibold text-primary">日均支出周期</p>
            </div>
          </div>
          <select
            aria-label="日均支出统计周期"
            value={appSettings.expenseAverageMonths}
            onChange={(event) =>
              onUpdateAppSettings({
                ...appSettings,
                expenseAverageMonths: Number(event.target.value),
              })
            }
            className="rounded-2xl border border-border bg-surface px-4 py-2.5 text-sm font-semibold text-primary outline-none"
          >
            {Array.from({ length: 12 }, (_, index) => index + 1).map((months) => (
              <option key={months} value={months}>
                {months === 12 ? '1年' : `${months}个月`}
              </option>
            ))}
          </select>
        </div>
      </section>


            </div>
          </SettingsPanel>
          {isAndroidNative && <button type="button" onClick={requestUpdateCheck} className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left">
            <span className="text-sm font-semibold text-primary">检查更新</span><ChevronRight className="h-4 w-4 text-secondary" />
          </button>}
        </div>
      </section>
    </div>
  );
};

const SettingsPanel = ({ id, title, value, open, onToggle, children }: {
  id: string; title: string; value?: string; open: boolean;
  onToggle: (id: string) => void; children: React.ReactNode;
}) => (
  <div>
    <button type="button" aria-expanded={open} aria-controls={`settings-${id}`} onClick={() => onToggle(id)} className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left transition-colors hover:bg-surface/40">
      <span className="text-sm font-semibold text-primary">{title}</span>
      <span className="flex items-center gap-2 text-xs text-secondary">{value}{open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</span>
    </button>
    {open && <div id={`settings-${id}`} className="space-y-4 border-t border-border px-4 py-4">{children}</div>}
  </div>
);

const SectionHeader = ({
  title,
  meta,
  action,
}: {
  title: string;
  meta?: string;
  action?: React.ReactNode;
}) => (
  <div className="mb-4 flex items-center justify-between gap-4 px-1">
    <div className="flex items-center gap-3">
      <h3 className="text-sm font-bold uppercase tracking-wider text-secondary">{title}</h3>
      {meta && <span className="rounded-full bg-surface px-2.5 py-1 text-[11px] font-medium text-zinc-500">{meta}</span>}
    </div>
    {action}
  </div>
);

const InlineBadge = ({
  children,
  tone = 'neutral',
}: {
  children: React.ReactNode;
  tone?: 'neutral' | 'success' | 'warning';
}) => {
  const toneClass =
    tone === 'success'
      ? 'border-emerald-100 bg-emerald-50 text-emerald-700'
      : tone === 'warning'
        ? 'border-amber-100 bg-amber-50 text-amber-700'
        : 'border-border bg-surface text-secondary';

  return <span className={`rounded-full border px-3 py-1.5 text-xs font-medium ${toneClass}`}>{children}</span>;
};

const ConfigField = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="block">
    <span className="mb-2 block text-xs font-semibold uppercase tracking-wider text-secondary">{label}</span>
    {children}
  </label>
);

const CaptureLogStatusBadge = ({ status }: { status: CaptureAttemptLog['status'] }) => {
  if (status === 'success') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
        <CheckCircle2 className="w-3 h-3" />
        成功
      </span>
    );
  }

  if (status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">
        <CircleAlert className="w-3 h-3" />
        失败
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600">
      <Clock3 className="w-3 h-3" />
      处理中
    </span>
  );
};

const LogMeta = ({ label, value }: { label: string; value: string }) => (
  <div className="rounded-2xl border border-border bg-white p-4">
    <p className="text-xs font-semibold text-secondary uppercase tracking-wider">{label}</p>
    <p className="text-sm text-primary mt-2 break-words">{value}</p>
  </div>
);

const LogPanel = ({ title, content }: { title: string; content: string }) => (
  <div>
    <p className="text-xs font-semibold text-secondary uppercase tracking-wider mb-2">{title}</p>
    <pre className="rounded-2xl border border-border bg-white p-4 text-xs text-primary whitespace-pre-wrap break-all overflow-x-auto">
      {content}
    </pre>
  </div>
);

export default Settings;
