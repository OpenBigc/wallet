import { describe, expect, it } from 'vitest';
import type { Transaction } from '../types';
import { appendBillKey, calculateBill } from './billCalculator';
import { billCategories } from './billCategories';
import { billDate, billMoney, billSummary, editSummary } from './billDisplay';
import { normalizeSnapshot } from './walletStore';

const bill: Transaction = {
  id: 'legacy', amount: 12.3, type: 'expense', date: '2026-05-01', categoryId: 'food',
  merchantName: '咖啡店', captureSummary: '早餐', note: '双份浓缩', pickupCode: '008', needsReview: true,
};

describe('账单摘要', () => {
  it('保留不同来源、取餐码和旧状态，仅合并完全重复的内容', () => {
    expect(billSummary(bill)).toBe('咖啡店 早餐 双份浓缩 取餐码 008');
    expect(billSummary({ ...bill, note: '早餐' })).toBe('咖啡店 早餐 取餐码 008');
    expect(billSummary({ merchantName: '店', note: '店内消费\n第二行' })).toBe('店 店内消费\n第二行');
    expect(editSummary(bill, billSummary(bill))).toEqual({});
    expect(bill.needsReview).toBe(true);
  });
  it('仅展示时替换历史中点，未改摘要时不回写原文', () => {
    const note = '双份\u00b7浓缩\n少糖  加冰';
    const legacy = { ...bill, captureSummary: '早餐  \u00b7  外带', note };
    const edited = { ...legacy, summaryEdited: true };
    expect(billSummary(legacy)).toBe('咖啡店 早餐 外带 双份 浓缩\n少糖  加冰 取餐码 008');
    expect(billSummary(edited)).toBe('双份 浓缩\n少糖  加冰');
    for (const original of [legacy, edited]) {
      expect(editSummary(original, billSummary(original))).toEqual({});
      expect(original.note).toBe(note);
      expect(original.captureSummary).toBe('早餐  \u00b7  外带');
    }
  });
  it('主动修改或清空后重新载入，不拼回旧字段，也不删除识别数据', () => {
    for (const note of ['改写', '']) {
      const edited = { ...bill, ...editSummary(bill, note) };
      const [saved] = normalizeSnapshot({ transactions: [edited] }).transactions;
      expect(billSummary(saved)).toBe(note);
      expect(saved).toEqual({ ...bill, note, summaryEdited: true });
    }
  });
  it('纯日期不偏移，时间戳按本地日归组', () => {
    expect(billDate(bill.date)).toBe(bill.date);
    expect(billDate(new Date(2026, 4, 1, 0, 1).toISOString())).toBe(bill.date);
  });
});

it('账本与统计共用千分位、小数位和负号', () => {
  expect(billMoney(-12345.6)).toBe('−¥12,345.60');
  expect(billMoney(0)).toBe('¥0.00');
});

describe('金额键盘', () => {
  it.each([['0.1+0.2', '0.30'], ['1.01÷2', '0.51'], ['10−2×3+4÷2', '6.00'],
    ['1÷3×3', '1.00'], ['1−1.25', '-0.25'], ['9.', '9.00'], ['0.01÷3', '0.00']])('%s', (input, expected) => {
    expect(calculateBill(input)).toBe(expected);
  });
  it('拒绝未完成、过大或不合法的算式', () => {
    for (const text of ['', '1+', '3÷0', '1.234', '123456789012×99', '1e6', '1+2x']) expect(calculateBill(text)).toBeNull();
  });
  it('切换运算符、限制小数位、退格和清空', () => {
    const text = [...'.235+×02'].reduce(appendBillKey, '');
    expect(text).toBe('0.23×2');
    expect(appendBillKey(text, '⌫')).toBe('0.23×');
    expect(appendBillKey(text, '清空')).toBe('');
  });
});

it('其他包含小分类和超出前五的分类，可按原始 ID 取回全部账单', () => {
  const bills = [100, 80, 60, 40, 30, 20, 1].map((amount, i) => ({ ...bill, categoryId: String(i), amount }));
  const groups = billCategories([...bills, { ...bill, type: 'income' }], [], 'expense');
  expect(groups).toHaveLength(6);
  expect(billCategories(bills, [], 'expense', false)).toHaveLength(7);
  expect(groups.at(-1)).toMatchObject({ name: '其他', value: 21, ids: ['5', '6'] });
  expect(groups.flatMap(group => group.ids)).toEqual(bills.map(item => item.categoryId));
  expect(billCategories([bills[0], bills[6]], [], 'expense').at(-1)?.name).toBe('其他');
});
