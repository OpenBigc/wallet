import React, { useMemo, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { CheckCircle2, CircleAlert, ChevronDown, ChevronUp, Clock3 } from 'lucide-react';
import { CaptureAttemptLog, Category, Transaction } from '../types';
import { toLocalDateKey } from '../services/assetEngine';
import { billSummary } from '../services/billDisplay';
import { getRetryableCaptureLogIds } from './captureLogRetry';

const filters = { all: '全部', automatic: '自动', manual: '手动', failed: '失败' };
type LogFilter = keyof typeof filters;
const amounts = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function groupLogs(logs: CaptureAttemptLog[], filter: LogFilter) {
  const days = new Map<string, { log: CaptureAttemptLog; time: string }[]>();
  const entries = logs
    .filter(log => filter === 'all' || (filter === 'failed' ? log.status === 'failed' : log.triggerType === filter))
    .map(log => {
      const date = new Date(log.capturedAt);
      return { log, date: Number.isFinite(date.getTime()) ? date : null };
    })
    .sort((a, b) => (b.date?.getTime() ?? -Infinity) - (a.date?.getTime() ?? -Infinity));
  for (const { log, date } of entries) {
    const day = date ? toLocalDateKey(date) : '日期未知';
    const time = date ? `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}` : '--:--';
    if (!days.has(day)) days.set(day, []);
    days.get(day)!.push({ log, time });
  }
  return [...days];
}

interface CaptureLogsProps {
  logs: CaptureAttemptLog[];
  transactions: Transaction[];
  categories: Category[];
  lastError?: string | null;
  onRetryCaptureLog: (logId: string) => Promise<void> | void;
}

const CaptureLogs: React.FC<CaptureLogsProps> = ({ logs, transactions, categories, lastError, onRetryCaptureLog }) => {
  const [filter, setFilter] = useState<LogFilter>('all');
  const groups = useMemo(() => groupLogs(logs, filter), [logs, filter]);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [retryingLogIds, setRetryingLogIds] = useState<Record<string, boolean>>({});
  const transactionLookup = useMemo(
    () => new Map(transactions.map((transaction) => [transaction.id, transaction])),
    [transactions],
  );
  const retryableLogIds = useMemo(() => getRetryableCaptureLogIds(logs), [logs]);
  const isAndroidNative = Capacitor.getPlatform() === 'android';

  const resolveImagePreview = (imagePath: string) => {
    if (!imagePath) return '';
    return imagePath.startsWith('file://') ? Capacitor.convertFileSrc(imagePath) : imagePath;
  };

  const handleRetryCaptureLog = async (logId: string) => {
    if (retryingLogIds[logId]) return;
    setRetryingLogIds((current) => ({ ...current, [logId]: true }));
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

  return (
    <>
      <div role="group" aria-label="筛选识别记录" className="flex gap-1 rounded-xl bg-accent p-1">
        {(Object.keys(filters) as LogFilter[]).map(key => (
          <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}
            className={`min-h-9 flex-1 rounded-lg px-2 text-sm ${filter === key ? 'bg-white font-semibold shadow-sm' : 'text-secondary'}`}>
            {filters[key]}
          </button>
        ))}
      </div>
      {lastError && <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">{lastError}</p>}
      {groups.length === 0 && (
        <div className="p-6 text-center text-sm text-secondary">{logs.length ? '暂无符合条件的记录' : '暂无识别记录'}</div>
      )}
      {groups.map(([day, entries]) => (
        <section key={day} className="divide-y divide-border">
          <h3 className="pb-2 text-sm font-semibold text-primary">{day}</h3>
          {entries.map(({ log, time }) => {
            const relatedTransaction = log.transactionId ? transactionLookup.get(log.transactionId) : undefined;
            const relatedCategory = relatedTransaction
              ? categories.find((item) => item.id === relatedTransaction.categoryId)
              : undefined;
            const isExpanded = expandedLogId === log.id;
            const showRetryButton = isAndroidNative && retryableLogIds.has(log.id);
            const title = log.status === 'failed'
              ? log.failureReason || '截图识别失败'
              : billSummary(relatedTransaction ?? { merchantName: log.merchantName, captureSummary: log.summary, pickupCode: log.pickupCode }) || '截图识别';
            const trigger = log.triggerType === 'automatic' ? '自动识别' : log.triggerType === 'manual' ? '手动识别' : '未记录';
            const rule = log.triggerRule === 'payment-page' ? '支付成功页' : log.triggerRule === 'remembered-page' ? '已记住的页面' : log.triggerRule;
            const status = log.status === 'success' ? '已创建交易' : log.status === 'failed' ? '未入账' : '处理中';
            const detailLine = `${time} · ${log.status === 'success' ? relatedCategory?.name || status : status}`;

            return (
              <div key={log.id} className="py-4">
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
                          <span className="max-w-[50%] break-all text-right text-sm font-semibold text-primary">¥{amounts.format(log.amount)}</span>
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
                      className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-secondary transition-colors hover:bg-white hover:text-primary"
                      aria-label={isExpanded ? '收起日志详情' : '展开日志详情'}
                    >
                      {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="mt-4 space-y-4 border-t border-zinc-200 pt-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <LogMeta label="触发方式" value={trigger} />
                      {rule && <LogMeta label="触发规则" value={rule} />}
                      <LogMeta label="状态" value={status} />
                      <LogMeta label="时间" value={`${day} ${time}`} />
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
                        <img src={resolveImagePreview(log.imagePath)} alt="截图分析日志" className="max-h-[28rem] w-full rounded-2xl border border-border bg-white object-contain" />
                      </div>
                    )}
                    <LogPanel title="AI 原始回复" content={log.assistantReplyRaw || '没有拿到模型回复。'} />
                    <LogPanel
                      title="解析后的结构化结果"
                      content={log.assistantReplyParsed ? JSON.stringify(log.assistantReplyParsed, null, 2) : log.failureReason || '没有可解析的结构化结果。'}
                    />
                    <LogPanel title="HTTP 原始响应" content={log.responseBodyRaw || '没有返回 HTTP 响应正文。'} />
                    {log.transactionId ? (
                      <div className="rounded-2xl border border-emerald-100 bg-emerald-50 p-4 text-sm text-emerald-800">
                        已创建交易 {log.transactionId}{relatedTransaction && `，金额 ¥${amounts.format(relatedTransaction.amount)}`}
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
          })}
        </section>
      ))}
    </>
  );
};

const CaptureLogStatusBadge = ({ status }: { status: CaptureAttemptLog['status'] }) => {
  if (status === 'success') {
    return <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700"><CheckCircle2 className="w-3 h-3" />成功</span>;
  }
  if (status === 'failed') {
    return <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-700"><CircleAlert className="w-3 h-3" />失败</span>;
  }
  return <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600"><Clock3 className="w-3 h-3" />处理中</span>;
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
    <pre className="rounded-2xl border border-border bg-white p-4 text-xs text-primary whitespace-pre-wrap break-all overflow-x-auto">{content}</pre>
  </div>
);

export default CaptureLogs;
