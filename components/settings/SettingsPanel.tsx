import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

export interface PanelControls {
  open: boolean;
  onToggle: (id: string) => void;
}

interface SettingsPanelProps extends PanelControls {
  id: string;
  title: string;
  value?: string;
  children: React.ReactNode;
}

export const SectionHeader = ({ title }: { title: string }) => (
  <div className="mb-4 flex items-center justify-between gap-4 px-1">
    <div className="flex items-center gap-3">
      <h3 className="text-sm font-bold uppercase tracking-wider text-secondary">{title}</h3>
    </div>
  </div>
);

export default function SettingsPanel({ id, title, value, open, onToggle, children }: SettingsPanelProps) {
  const [hasOpened, setHasOpened] = useState(open);
  const handleToggle = () => {
    if (!open) setHasOpened(true);
    onToggle(id);
  };

  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`settings-${id}`}
        onClick={handleToggle}
        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left transition-colors hover:bg-surface/40"
      >
        <span className="text-sm font-semibold text-primary">{title}</span>
        <span className="flex items-center gap-2 text-xs text-secondary">
          {value}
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </span>
      </button>
      {hasOpened && <div id={`settings-${id}`} hidden={!open} className="space-y-4 border-t border-border px-4 py-4">{children}</div>}
    </div>
  );
}
