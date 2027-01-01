import React, { useEffect, useState } from 'react';
import { registerPlugin } from '@capacitor/core';

interface RecentsState {
  hidden: boolean;
}

const Recents = registerPlugin<{
  getHidden(): Promise<RecentsState>;
  setHidden(state: RecentsState): Promise<RecentsState>;
}>('Recents');

export default function RecentsSetting() {
  const [hidden, setHidden] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);

  const update = async (next?: boolean) => {
    setBusy(true);
    setFailed(false);
    try {
      const state = next === undefined ? await Recents.getHidden() : await Recents.setHidden({ hidden: next });
      setHidden(state.hidden);
    } catch {
      setHidden(null);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => { void update(); }, []);

  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3">
      <span id="recents-label" className="text-sm font-semibold text-primary">在最近任务中隐藏</span>
      {hidden === null ? (
        failed
          ? <button type="button" className="h-7 text-xs text-amber-700" onClick={() => void update()}>重试</button>
          : <span role="status" className="h-7 text-xs leading-7 text-secondary">读取中</span>
      ) : (
        <button
          type="button"
          role="switch"
          aria-checked={hidden}
          aria-labelledby="recents-label"
          disabled={busy}
          onClick={() => void update(!hidden)}
          className={`inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${hidden ? 'bg-primary' : 'bg-zinc-200'}`}
        >
          <span className={`h-5 w-5 rounded-full bg-white shadow transition-transform ${hidden ? 'translate-x-6' : 'translate-x-1'}`} />
        </button>
      )}
    </div>
  );
}
