import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { AutoBookkeepingSettings as AutoBookkeepingSettingsData } from '../../types';

interface AutoBookkeepingSettingsProps {
  settings: AutoBookkeepingSettingsData;
  isAndroidNative: boolean;
  accessibilityLabel: string;
  onTogglePaymentAutoCapture: (enabled: boolean) => Promise<void> | void;
  onRemoveRememberedPage: (key: string) => Promise<void> | void;
}

const AutoBookkeepingSettings: React.FC<AutoBookkeepingSettingsProps> = ({
  settings,
  isAndroidNative,
  accessibilityLabel,
  onTogglePaymentAutoCapture,
  onRemoveRememberedPage,
}) => {
  const [isUpdatingPaymentAutoCapture, setIsUpdatingPaymentAutoCapture] = useState(false);
  const [removingPageKeys, setRemovingPageKeys] = useState<Record<string, boolean>>({});
  const rememberedPages = settings.rememberedPages ?? [];

  const handleTogglePaymentAutoCapture = async () => {
    setIsUpdatingPaymentAutoCapture(true);
    try {
      await onTogglePaymentAutoCapture(!settings.paymentAutoCapture);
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

  return (
    <>
      <div className="mt-4 flex items-center justify-between gap-3 rounded-3xl border border-border bg-surface/40 px-4 py-3">
        <div className="min-w-0">
          <p id="payment-auto-capture-label" className="text-sm font-semibold text-primary">自动识别</p>
          <p role="status" className="mt-1 text-xs text-secondary">
            {isAndroidNative ? `无障碍服务 · ${accessibilityLabel}` : '仅限 Android'}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.paymentAutoCapture}
          aria-labelledby="payment-auto-capture-label"
          onClick={handleTogglePaymentAutoCapture}
          disabled={isUpdatingPaymentAutoCapture || !isAndroidNative}
          className={`relative inline-flex h-7 w-12 flex-shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${settings.paymentAutoCapture ? 'bg-primary' : 'bg-zinc-200'}`}
        >
          <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${settings.paymentAutoCapture ? 'translate-x-6' : 'translate-x-1'}`} />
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
                  {page.activityName && <p className="truncate text-xs text-secondary">{page.activityName.split('.').pop()}</p>}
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
    </>
  );
};

export default AutoBookkeepingSettings;
