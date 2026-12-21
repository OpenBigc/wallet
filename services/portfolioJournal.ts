import type { AssetHolding, PortfolioCheckpoint } from '../types';

const validDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) &&
  new Date(day).toISOString().slice(0, 10) === day;

// 每个自然日只保留最后一次变动。清仓也要记录，不能回退到清仓前的组合。
export function recordPortfolio(history: PortfolioCheckpoint[] = [], holdings: AssetHolding[], date: string) {
  const last = history.at(-1);
  if (!validDay(date) || (!last && !holdings.length) || (last && last.date > date)) return history;
  const key = (rows: AssetHolding[]) => JSON.stringify(rows.map(h =>
    [h.id, h.assetType, h.code, h.market, h.currency, h.shares, h.costAmount]).sort());
  if (last && key(last.holdings) === key(holdings)) return history;
  const previous = last?.date === date ? history.slice(0, -1) : history;
  return [...previous, { date, holdings: holdings.map(h => ({ ...h })) }].slice(-90);
}

export function normalizePortfolio(value: unknown): PortfolioCheckpoint[] {
  if (!Array.isArray(value)) return [];
  // 不跳过中间损坏的记录，否则下一次补算会错误延用旧持仓。
  if (!value.every((entry, i) => entry && typeof entry.date === 'string' && validDay(entry.date) &&
    (!i || entry.date > value[i - 1].date) && Array.isArray(entry.holdings) &&
    entry.holdings.every((h: AssetHolding) => h && typeof h.id === 'string' && typeof h.code === 'string' &&
      typeof h.name === 'string' && (h.assetType === 'stock' || h.assetType === 'fund') &&
      Number.isFinite(h.shares) && h.shares >= 0 && Number.isFinite(h.costAmount) && h.costAmount >= 0))) return [];
  return value.slice(-90);
}

export function portfolioAt(history: PortfolioCheckpoint[], date: string) {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].date <= date) return history[i].holdings.filter(h => h.shares > 0);
  }
  return [];
}
