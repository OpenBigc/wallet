import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface SettingsPanelProps {
  id: string;
  title: string;
  value?: string;
  children: React.ReactNode;
  open: boolean;
  onToggle: (id: string) => void;
}

export const SectionHeader = ({ title }: { title: string }) => (
  <h3 className="mb-2 px-1 text-sm font-semibold text-secondary">{title}</h3>
);

export default function SettingsPanel({ id, title, value, open, onToggle, children }: SettingsPanelProps) {
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [open]);

  return <div>
    <button type="button" onClick={() => onToggle(id)} className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left active:bg-surface">
      <span className="text-sm font-semibold">{title}</span>
      <span className="flex items-center gap-2 text-xs text-secondary">{value}<ChevronRight size={16} /></span>
    </button>
    {open && createPortal(<section role="dialog" aria-modal="true" aria-label={title}
      className="fixed inset-0 z-50 flex flex-col bg-white" style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}>
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-2">
        <button type="button" aria-label="返回设置" className="grid h-11 w-11 place-items-center" onClick={() => onToggle(id)}><ChevronLeft /></button>
        <h2 className="text-lg font-semibold">{title}</h2>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain"><div className="mx-auto max-w-2xl space-y-4 p-4">{children}</div></div>
    </section>, document.body)}
  </div>;
}
