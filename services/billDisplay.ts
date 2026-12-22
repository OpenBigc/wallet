import type { Transaction } from '../types';
import { toLocalDateKey } from './assetEngine';

const amounts = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const billMoney = (amount: number) => `${amount < 0 ? '−' : ''}¥${amounts.format(Math.abs(amount))}`;

export const billDate = (date: string) => date.length === 10 ? date : toLocalDateKey(new Date(date));

export function billSummary(bill: Partial<Transaction>) {
  const parts = [bill.merchantName, bill.captureSummary, bill.note, bill.pickupCode && `取餐码 ${bill.pickupCode}`];
  const summary = bill.summaryEdited
    ? bill.note ?? ''
    : [...new Set(parts.map(part => part?.trim()).filter(Boolean))].join(' ');
  return summary.replace(/[ \t]*\u00b7[ \t\u00b7]*/g, ' ');
}

// 仅用户主动改写摘要时覆盖展示值，保留识别原文和取餐码供旧客户端读取。
export function editSummary(original: Transaction, note: string): Partial<Transaction> {
  return note === billSummary(original) ? {} : { note, summaryEdited: true };
}
