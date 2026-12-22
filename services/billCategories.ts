import type { Category, Transaction, TransactionType } from '../types';

export function billCategories(bills: Transaction[], categories: Category[], type: TransactionType, compact = true) {
  const groups = new Map<string, { name: string; color: string; value: number; ids: string[] }>();
  let total = 0;
  for (const bill of bills) {
    if (bill.type !== type) continue;
    const category = categories.find(c => c.id === bill.categoryId);
    const group = groups.get(bill.categoryId) ?? {
      name: category?.name ?? '未分类', color: category?.color ?? '#52525b', value: 0, ids: [bill.categoryId],
    };
    group.value += bill.amount;
    total += bill.amount;
    groups.set(bill.categoryId, group);
  }
  const sorted = [...groups.values()].sort((a, b) => b.value - a.value);
  if (!compact) return sorted;
  const major = sorted.filter((item, index) => index < 5 && item.value >= total * 0.03 && item.name !== '其他');
  const rest = sorted.filter(item => !major.includes(item));
  if (rest.length) major.push({ name: '其他', color: '#71717a', value: rest.reduce((sum, item) => sum + item.value, 0), ids: rest.flatMap(item => item.ids) });
  return major;
}
