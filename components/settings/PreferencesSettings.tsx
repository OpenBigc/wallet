import React, { useState } from 'react';
import { CheckCircle2, CircleAlert, Clock3, RefreshCcw } from 'lucide-react';
import { AppSettings, FundQuoteSource, FundQuoteSourceOption, FundQuoteSourceTestResult } from '../../types';

const FUND_QUOTE_SOURCES: Array<{ id: FundQuoteSourceOption; name: string }> = [
  { id: 'eastmoney', name: '东方财富' },
  { id: 'sina', name: '新浪财经' },
  { id: 'tencent', name: '腾讯财经' },
  { id: 'legacy', name: '天天基金' },
];
type FundSourceCheck = { status: 'testing' | 'available' | 'unavailable' };

interface PreferencesSettingsProps {
  appSettings: AppSettings;
  onUpdateAppSettings: (settings: AppSettings) => Promise<void> | void;
  onTestFundQuoteSource: (source: FundQuoteSourceOption) => Promise<FundQuoteSourceTestResult>;
}

const PreferencesSettings: React.FC<PreferencesSettingsProps> = ({ appSettings, onUpdateAppSettings, onTestFundQuoteSource }) => {
  const [fundSourceChecks, setFundSourceChecks] = useState<Partial<Record<FundQuoteSourceOption, FundSourceCheck>>>({});

  const handleSelectFundQuoteSource = async (source: FundQuoteSourceOption) => {
    if (fundSourceChecks[source]?.status === 'testing') return;
    setFundSourceChecks((current) => ({ ...current, [source]: { status: 'testing' } }));
    try {
      const result = await onTestFundQuoteSource(source);
      setFundSourceChecks((current) => ({ ...current, [source]: { status: result.ok ? 'available' : 'unavailable' } }));
      if (result.ok) await onUpdateAppSettings({ ...appSettings, fundQuoteSource: source as FundQuoteSource });
    } catch {
      setFundSourceChecks((current) => ({ ...current, [source]: { status: 'unavailable' } }));
    }
  };

  return (
    <div className="space-y-5">
      <section>
        <SectionHeader title="基金数据源" />
        <div className="overflow-hidden rounded-[28px] border border-border bg-white shadow-sm divide-y divide-border">
          {FUND_QUOTE_SOURCES.map((source) => {
            const check = fundSourceChecks[source.id];
            const isSelected = appSettings.fundQuoteSource === source.id;
            const isTesting = check?.status === 'testing';
            const statusLabel = isTesting ? '检测中' : check?.status === 'available' ? '可用' : check?.status === 'unavailable' ? '不可用' : isSelected ? '使用中' : '未检测';
            const statusClass = check?.status === 'available' ? 'bg-emerald-50 text-emerald-700' : check?.status === 'unavailable' ? 'bg-amber-50 text-amber-700' : 'bg-surface text-secondary';
            return (
              <button key={source.id} type="button" onClick={() => void handleSelectFundQuoteSource(source.id)} disabled={isTesting} aria-pressed={isSelected} className={`flex w-full items-center gap-4 px-5 py-5 text-left transition-[background-color,transform] duration-150 active:scale-[0.99] motion-reduce:transition-none ${isSelected ? 'bg-zinc-50/80' : 'hover:bg-surface/40'}`}>
                <p className="min-w-0 flex-1 text-base font-semibold text-primary">{source.name}</p>
                <span className={`inline-flex min-w-[4.5rem] items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold ${statusClass}`}>
                  {isTesting ? <RefreshCcw className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : check?.status === 'available' ? <CheckCircle2 className="h-3.5 w-3.5" /> : check?.status === 'unavailable' ? <CircleAlert className="h-3.5 w-3.5" /> : null}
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
          <div className="flex items-center gap-4"><div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-surface text-primary"><Clock3 className="h-5 w-5" /></div><div><p className="text-base font-semibold text-primary">日均支出周期</p></div></div>
          <select aria-label="日均支出统计周期" value={appSettings.expenseAverageMonths} onChange={(event) => void onUpdateAppSettings({ ...appSettings, expenseAverageMonths: Number(event.target.value) })} className="rounded-2xl border border-border bg-surface px-4 py-2.5 text-sm font-semibold text-primary outline-none">
            {Array.from({ length: 12 }, (_, index) => index + 1).map((months) => <option key={months} value={months}>{months === 12 ? '1年' : `${months}个月`}</option>)}
          </select>
        </div>
      </section>
    </div>
  );
};

const SectionHeader = ({ title }: { title: string }) => <div className="mb-4 flex items-center justify-between gap-4 px-1"><div className="flex items-center gap-3"><h3 className="text-sm font-bold uppercase tracking-wider text-secondary">{title}</h3></div></div>;
export default PreferencesSettings;
