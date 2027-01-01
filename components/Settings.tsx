import React, { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  AutoBookkeepingSettings as AutoBookkeepingSettingsData,
  AppSettings,
  AssetHolding,
  AssetPerformanceSnapshot,
  AssetRecurringPlan,
  AssetTradeRecord,
  CaptureAttemptLog,
  Category,
  FundQuoteSourceOption,
  FundQuoteSourceTestResult,
  LLMConfig,
  LLMConfigTestResult,
  RecurringProfile,
  Transaction,
  WalletBackupData,
} from '../types';
import { RecoveryAccess, recoveryServiceLabel } from '../services/accessibilityRecovery';
import AccessibilityRecoverySetup from './AccessibilityRecoverySetup';
import CaptureLogs from './CaptureLogs';
import CloudSyncSettings from './settings/CloudSyncSettings';
import AutoBookkeepingSettings from './settings/AutoBookkeepingSettings';
import BackupSettings from './settings/BackupSettings';
import ModelSettings from './settings/ModelSettings';
import PreferencesSettings from './settings/PreferencesSettings';
import RecentsSetting from './settings/RecentsSetting';
import UpdateSettings from './settings/UpdateSettings';
import SettingsPanel, { SectionHeader } from './settings/SettingsPanel';

interface SettingsProps {
  transactions: Transaction[];
  categories: Category[];
  recurringProfiles: RecurringProfile[];
  assetHoldings: AssetHolding[];
  assetRecurringPlans: AssetRecurringPlan[];
  assetPerformanceHistory: AssetPerformanceSnapshot[];
  assetTradeRecords: AssetTradeRecord[];
  llmConfig: LLMConfig;
  autoBookkeepingSettings: AutoBookkeepingSettingsData;
  appSettings: AppSettings;
  captureLogs: CaptureAttemptLog[];
  onImport: (data: WalletBackupData, mode: 'append' | 'overwrite') => Promise<void>;
  onUpdateLLMConfig: (config: LLMConfig) => void;
  onUpdateAppSettings: (settings: AppSettings) => Promise<void> | void;
  onTestFundQuoteSource: (source: FundQuoteSourceOption) => Promise<FundQuoteSourceTestResult>;
  onOpenAccessibilitySettings: () => Promise<void> | void;
  onTogglePaymentAutoCapture: (enabled: boolean) => Promise<void> | void;
  onRemoveRememberedPage: (key: string) => Promise<void> | void;
  onTestModelConfig: () => Promise<LLMConfigTestResult> | LLMConfigTestResult;
  onRetryCaptureLog: (logId: string) => Promise<void> | void;
}

function useAccessibilityLabel(isAndroidNative: boolean, activeSection: string | null) {
  const [label, setLabel] = useState('检测中');
  useEffect(() => {
    if (!isAndroidNative || (activeSection && activeSection !== 'automatic')) return;
    let requestId = 0;
    const refresh = async () => {
      const id = ++requestId;
      if (document.visibilityState !== 'visible') return;
      try {
        const status = await RecoveryAccess.getRecoveryStatus();
        if (id !== requestId) return;
        const valid = typeof status.accessibilityEnabled === 'boolean' && typeof status.accessibilityConnected === 'boolean';
        setLabel(valid ? recoveryServiceLabel(status) : '状态未知');
      } catch {
        if (id === requestId) setLabel('状态未知');
      }
    };
    const resume = () => {
      setLabel('检测中');
      void refresh();
    };
    resume();
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    const interval = window.setInterval(refresh, 5000);
    return () => {
      requestId++;
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', resume);
      window.clearInterval(interval);
    };
  }, [isAndroidNative, activeSection]);
  return label;
}

const Settings: React.FC<SettingsProps> = (props) => {
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const toggleSection = (section: string) => {
    if (activeSection) {
      if (history.state?.settings === activeSection) history.back();
      else setActiveSection(null);
    } else {
      history.pushState({ settings: section }, '');
      setActiveSection(section);
    }
  };
  useEffect(() => {
    const back = () => setActiveSection(null);
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  const isAndroidNative = Capacitor.getPlatform() === 'android';
  const accessibilityLabel = useAccessibilityLabel(isAndroidNative, activeSection);
  const autoCaptureLabel = props.autoBookkeepingSettings.paymentAutoCapture ? '已开启' : '已关闭';

  return (
    <div className="space-y-6 pb-12">
      <section>
        <SectionHeader title="记账" />
        <div className="overflow-hidden rounded-3xl border border-border bg-white divide-y divide-border">
          {isAndroidNative && <SettingsPanel id="setup" title="使用设置" open={activeSection === 'setup'} onToggle={toggleSection}>
            <AccessibilityRecoverySetup onOpenAccessibilitySettings={props.onOpenAccessibilitySettings} />
          </SettingsPanel>}
          <SettingsPanel id="model" title="识别模型" open={activeSection === 'model'} onToggle={toggleSection}>
            <ModelSettings llmConfig={props.llmConfig} onUpdateLLMConfig={props.onUpdateLLMConfig} onTestModelConfig={props.onTestModelConfig} />
          </SettingsPanel>
          <SettingsPanel id="automatic" title="自动识别" open={activeSection === 'automatic'} onToggle={toggleSection}
            value={isAndroidNative ? `${autoCaptureLabel} 无障碍${accessibilityLabel}` : '仅限 Android'}>
            <AutoBookkeepingSettings
              settings={props.autoBookkeepingSettings}
              isAndroidNative={isAndroidNative}
              accessibilityLabel={accessibilityLabel}
              onTogglePaymentAutoCapture={props.onTogglePaymentAutoCapture}
              onRemoveRememberedPage={props.onRemoveRememberedPage}
            />
          </SettingsPanel>
          <SettingsPanel id="logs" title="识别记录" value={String(props.captureLogs.length)} open={activeSection === 'logs'} onToggle={toggleSection}>
            <CaptureLogs logs={props.captureLogs} transactions={props.transactions} categories={props.categories} lastError={props.autoBookkeepingSettings.lastError} onRetryCaptureLog={props.onRetryCaptureLog} />
          </SettingsPanel>
        </div>
      </section>

      <section>
        <SectionHeader title="账户与数据" />
        <div className="overflow-hidden rounded-3xl border border-border bg-white divide-y divide-border">
          {isAndroidNative && <SettingsPanel id="account" title="云端账户" open={activeSection === 'account'} onToggle={toggleSection}><CloudSyncSettings /></SettingsPanel>}
          <SettingsPanel id="backup" title="备份与恢复" open={activeSection === 'backup'} onToggle={toggleSection}>
            <BackupSettings
              transactions={props.transactions}
              categories={props.categories}
              recurringProfiles={props.recurringProfiles}
              assetHoldings={props.assetHoldings}
              assetRecurringPlans={props.assetRecurringPlans}
              assetPerformanceHistory={props.assetPerformanceHistory}
              assetTradeRecords={props.assetTradeRecords}
              onImport={props.onImport}
            />
          </SettingsPanel>
        </div>
      </section>

      <section>
        <SectionHeader title="通用" />
        <div className="overflow-hidden rounded-3xl border border-border bg-white divide-y divide-border">
          <SettingsPanel id="preferences" title="统计与行情" open={activeSection === 'preferences'} onToggle={toggleSection}>
            <PreferencesSettings appSettings={props.appSettings} onUpdateAppSettings={props.onUpdateAppSettings} onTestFundQuoteSource={props.onTestFundQuoteSource} />
          </SettingsPanel>
          {isAndroidNative && <RecentsSetting />}
          {isAndroidNative && <UpdateSettings />}
        </div>
      </section>
    </div>
  );
};

export default Settings;
