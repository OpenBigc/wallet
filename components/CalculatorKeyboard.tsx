import React from 'react';

const keys = ['7', '8', '9', '÷', '清空', '4', '5', '6', '×', '⌫', '1', '2', '3', '−', '=', '0', '.', '+'];

export default function CalculatorKeyboard({ onKey }: { onKey: (key: string) => void }) {
  return <div aria-label="金额键盘" className="grid shrink-0 grid-cols-5 gap-1.5 border-t border-border p-2">
    {keys.map(key => <button key={key} type="button" aria-label={key === '⌫' ? '退格' : key}
      onClick={() => { navigator.vibrate?.(10); onKey(key); }}
      className={`rounded-xl font-semibold active:bg-zinc-300 ${key === '=' ? 'row-span-2 bg-primary text-xl text-white' : 'h-[clamp(40px,6.4dvh,56px)] bg-surface'} ${key === '0' ? 'col-span-2' : ''} ${key === '清空' ? 'text-sm' : 'text-xl'}`}>
      {key}
    </button>)}
  </div>;
}
