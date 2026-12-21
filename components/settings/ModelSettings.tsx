import React, { useLayoutEffect, useRef, useState } from 'react';
import { Bot, ChevronDown, ChevronUp } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { LLMConfig, LLMConfigTestResult } from '../../types';
import { DEFAULT_CAPTURE_PROMPT } from '../../services/walletStore';

interface ModelSettingsProps {
  llmConfig: LLMConfig;
  onUpdateLLMConfig: (config: LLMConfig) => void;
  onTestModelConfig: () => Promise<LLMConfigTestResult> | LLMConfigTestResult;
}

const ModelSettings: React.FC<ModelSettingsProps> = ({ llmConfig, onUpdateLLMConfig, onTestModelConfig }) => {
  const capturePromptRef = useRef<HTMLTextAreaElement>(null);
  const capturePromptSelectionRef = useRef<{
    start: number;
    end: number;
    direction: 'forward' | 'backward' | 'none';
  } | null>(null);
  const [isTestingModel, setIsTestingModel] = useState(false);
  const [modelTestResult, setModelTestResult] = useState<LLMConfigTestResult | null>(null);
  const [isAdvancedConfigOpen, setIsAdvancedConfigOpen] = useState(false);
  const [isModelTestDetailsOpen, setIsModelTestDetailsOpen] = useState(false);
  const isAndroidNative = Capacitor.getPlatform() === 'android';
  const llmConfigured = Boolean(llmConfig.apiKey && llmConfig.baseUrl && llmConfig.modelName);

  useLayoutEffect(() => {
    const textarea = capturePromptRef.current;
    const selection = capturePromptSelectionRef.current;
    if (!textarea || !selection || document.activeElement !== textarea) return;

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

  const handleTestModel = async () => {
    setIsTestingModel(true);
    setModelTestResult(null);
    setIsModelTestDetailsOpen(false);
    try {
      setModelTestResult(await onTestModelConfig());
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

  return (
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
                  <div className={`rounded-2xl border px-4 py-3 text-sm font-medium ${modelTestResult.ok ? 'border-emerald-100 bg-emerald-50 text-emerald-800' : 'border-amber-100 bg-amber-50 text-amber-800'}`}>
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
              <div><p className="text-sm font-semibold text-primary">高级配置</p></div>
              {isAdvancedConfigOpen ? <ChevronUp className="w-4 h-4 text-zinc-400" /> : <ChevronDown className="w-4 h-4 text-zinc-400" />}
            </button>

            {isAdvancedConfigOpen && (
              <div className="space-y-4 rounded-3xl border border-border bg-surface/30 p-4">
                <ConfigField label="请求超时（毫秒）">
                  <input
                    type="number"
                    min={1000}
                    step={1000}
                    value={llmConfig.timeoutMs}
                    onChange={(event) => onUpdateLLMConfig({ ...llmConfig, timeoutMs: Math.max(0, Number.parseInt(event.target.value || '0', 10) || 0) })}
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
  );
};

const InlineBadge = ({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'neutral' | 'success' | 'warning' }) => {
  const toneClass = tone === 'success' ? 'border-emerald-100 bg-emerald-50 text-emerald-700' : tone === 'warning' ? 'border-amber-100 bg-amber-50 text-amber-700' : 'border-border bg-surface text-secondary';
  return <span className={`rounded-full border px-3 py-1.5 text-xs font-medium ${toneClass}`}>{children}</span>;
};

const ConfigField = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="block"><span className="mb-2 block text-xs font-semibold uppercase tracking-wider text-secondary">{label}</span>{children}</label>
);

const LogMeta = ({ label, value }: { label: string; value: string }) => (
  <div className="rounded-2xl border border-border bg-white p-4"><p className="text-xs font-semibold text-secondary uppercase tracking-wider">{label}</p><p className="text-sm text-primary mt-2 break-words">{value}</p></div>
);

const LogPanel = ({ title, content }: { title: string; content: string }) => (
  <div><p className="text-xs font-semibold text-secondary uppercase tracking-wider mb-2">{title}</p><pre className="rounded-2xl border border-border bg-white p-4 text-xs text-primary whitespace-pre-wrap break-all overflow-x-auto">{content}</pre></div>
);

export default ModelSettings;
