import type { Transaction } from '../types';
import { toLocalDateKey } from './assetEngine';

export const billDate = (date: string) => date.length === 10 ? date : toLocalDateKey(new Date(date));

export function billSummary(bill: Partial<Transaction>) {
  if (bill.summaryEdited) return bill.note ?? '';
  const parts = [bill.merchantName, bill.captureSummary, bill.note, bill.pickupCode && `取餐码 ${bill.pickupCode}`];
  return [...new Set(parts.map(part => part?.trim()).filter(Boolean))].join(' · ');
}

// 仅用户主动改写摘要时覆盖展示值，保留识别原文和取餐码供旧客户端读取。
export function editSummary(original: Transaction, note: string): Partial<Transaction> {
  return note === billSummary(original) ? {} : { note, summaryEdited: true };
}
