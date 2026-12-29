import React, { useEffect, useState } from 'react';
import { Cloud } from '../services/cloudSync';

const buttonClass = 'rounded-xl bg-surface px-4 py-2 text-sm text-primary disabled:opacity-40';

export default function ReadApiKey({ accountId, disabled, scope }: {
  accountId: string; disabled: boolean; scope: 'bill' | 'finance';
}) {
  const finance = scope === 'finance';
  const [active, setActive] = useState<boolean | null>(null);
  const [key, setKey] = useState('');
  const [copied, setCopied] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const hide = () => setVisible(false);
    const timeout = window.setTimeout(hide, 30000);
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('blur', hide);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('blur', hide);
    };
  }, [visible]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let disposed = false;
    void Cloud.getReadApiKeyStatus({ accountId, scope }).then(result => {
      if (!disposed) {
        setActive(result.active);
        setKey(result.key ?? '');
      }
    }).catch(() => {
      if (!disposed) setError('密钥状态读取失败');
    }).finally(() => {
      if (!disposed) setBusy(false);
    });
    return () => { disposed = true; };
  }, [accountId, scope]);

  const update = async (action: 'status' | 'generate' | 'revoke') => {
    setBusy(true);
    setError('');
    setKey('');
    setVisible(false);
    setCopied(false);
    try {
      if (action === 'generate') {
        const result = await Cloud.generateReadApiKey({ accountId, scope });
        setKey(result.key);
        setActive(true);
      } else if (action === 'revoke') {
        const result = await Cloud.revokeReadApiKey({ accountId, scope });
        setActive(result.active);
      } else {
        const result = await Cloud.getReadApiKeyStatus({ accountId, scope });
        setActive(result.active);
        setKey(result.key ?? '');
      }
    } catch {
      setActive(null);
      setError('密钥操作失败');
    } finally {
      setBusy(false);
    }
  };

  return <div className="mt-5 border-t border-border pt-4">
    <div className="flex items-center justify-between gap-3">
      <h3 className="text-sm font-semibold text-primary">{finance ? '财务只读 API 密钥' : '账单 API 密钥'}</h3>
      <span className="text-sm text-secondary">{active === null ? (busy ? '读取中' : '') : active ? '已启用' : '未启用'}</span>
    </div>
    {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
    {key && <p className="mt-3 select-all break-all rounded-xl border border-border bg-surface px-3 py-2 font-mono text-sm text-primary">{visible ? key : '•••• •••• •••• ••••'}</p>}
    {finance && key && <p className="mt-2 text-xs text-secondary">密钥仅显示一次</p>}
    {!finance && active && !key && !busy && <p className="mt-2 text-xs text-secondary">更换旧密钥后可查看完整密钥。</p>}
    <div className="mt-3 flex flex-wrap gap-2">
      {active === null ? (!busy && <button disabled={disabled} className={buttonClass}
        onClick={() => void update('status')}>重试</button>) : <>
        {key && <button disabled={disabled || busy} className={buttonClass} onClick={() => setVisible(!visible)}>{visible ? '隐藏' : '显示'}</button>}
        {key && <button disabled={disabled || busy} className={buttonClass} onClick={async () => {
          setError('');
          try { await Cloud.copyReadApiKey({ accountId, scope, key }); setCopied(true); }
          catch { setError('复制失败，请选中密钥复制'); }
        }}>{copied ? '已复制' : '复制'}</button>}
        <button disabled={disabled || busy} className={buttonClass} onClick={() => {
          if (active ? window.confirm('更换后，旧密钥立即失效。')
            : !finance || window.confirm('持有此密钥即可读取现金、持仓和全部收支。确认生成？')) void update('generate');
        }}>{active ? '更换密钥' : '生成密钥'}</button>
        {active && <button disabled={disabled || busy} className={buttonClass} onClick={() => {
          if (window.confirm('撤销后，当前密钥立即失效。')) void update('revoke');
        }}>撤销密钥</button>}
      </>}
    </div>
  </div>;
}
