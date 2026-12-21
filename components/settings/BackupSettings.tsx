import React, { useRef, useState } from 'react';
import { ChevronRight, Download, Upload } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { AssetHolding, AssetPerformanceSnapshot, AssetRecurringPlan, AssetTradeRecord, Category, RecurringProfile, Transaction, WalletBackupData } from '../../types';
import { buildBackupPayload, parseBackupFile } from '../../services/dataBackup';

interface BackupSettingsProps {
  transactions: Transaction[];
  categories: Category[];
  recurringProfiles: RecurringProfile[];
  assetHoldings: AssetHolding[];
  assetRecurringPlans: AssetRecurringPlan[];
  assetPerformanceHistory: AssetPerformanceSnapshot[];
  assetTradeRecords: AssetTradeRecord[];
  onImport: (data: WalletBackupData, mode: 'append' | 'overwrite') => Promise<void>;
}

const BackupSettings: React.FC<BackupSettingsProps> = ({
  transactions, categories, recurringProfiles, assetHoldings, assetRecurringPlans, assetPerformanceHistory, assetTradeRecords, onImport,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importMode, setImportMode] = useState<'append' | 'overwrite'>('append');

  const handleExport = async () => {
    const backupContent = JSON.stringify(buildBackupPayload({ transactions, categories, recurringProfiles, assetHoldings, assetRecurringPlans, assetPerformanceHistory, assetTradeRecords }), null, 2);
    const fileName = `smartwallet_backup_${new Date().toISOString().split('T')[0]}.json`;
    try {
      if (Capacitor.isNativePlatform()) {
        const result = await Filesystem.writeFile({ path: fileName, data: backupContent, directory: Directory.Documents, encoding: Encoding.UTF8 });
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
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (loadEvent) => {
      const content = loadEvent.target?.result as string;
      if (!content) return;
      try {
        await onImport(parseBackupFile(content, importMode), importMode);
      } catch (error) {
        console.error('Import failed:', error);
        alert(error instanceof Error ? error.message : '未能解析备份文件，请检查 JSON 格式。');
      }
    };
    reader.readAsText(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <section>
      <div className="grid gap-4">
        <button onClick={handleExport} className="flex items-center justify-between rounded-[28px] border border-border bg-white px-5 py-5 text-left shadow-sm transition-colors hover:bg-surface/40">
          <div className="flex items-center gap-4"><div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-surface text-primary"><Download className="w-5 h-5" /></div><div><p className="text-base font-semibold text-primary">导出备份</p></div></div>
          <ChevronRight className="w-5 h-5 text-zinc-300" />
        </button>
        <div className="rounded-[28px] border border-border bg-white p-5 shadow-sm">
          <div className="flex items-center gap-4"><div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-surface text-primary"><Upload className="w-5 h-5" /></div><p className="text-base font-semibold text-primary">导入备份</p></div>
          <div className="mt-5 flex gap-3 rounded-2xl bg-surface p-1">
            <button onClick={() => setImportMode('append')} className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-medium transition-colors ${importMode === 'append' ? 'bg-white text-primary shadow-sm' : 'text-secondary'}`}>追加模式</button>
            <button onClick={() => setImportMode('overwrite')} className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-medium transition-colors ${importMode === 'overwrite' ? 'bg-danger text-white shadow-sm' : 'text-secondary'}`}>覆盖模式</button>
          </div>
          <input type="file" ref={fileInputRef} accept=".json,application/json" onChange={processImport} className="hidden" />
          <button onClick={() => fileInputRef.current?.click()} className="mt-4 w-full rounded-2xl bg-primary py-3 text-sm font-semibold text-white transition-colors hover:bg-zinc-800">选择 JSON 文件</button>
        </div>
      </div>
    </section>
  );
};

export default BackupSettings;
