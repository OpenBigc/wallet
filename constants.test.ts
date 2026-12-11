import { Dumbbell } from 'lucide-react';
import { describe, expect, it } from 'vitest';

import { DEFAULT_CATEGORIES, getIconComponent, mergeDefaultCategories } from './constants';
import { Category } from './types';

describe('mergeDefaultCategories', () => {
  it('adds newly introduced built-in categories to older stored category lists', () => {
    const legacyCategories: Category[] = [
      { id: 'food', name: '餐饮', icon: 'Utensils', color: '#171717', type: 'expense' },
      { id: 'shopping', name: '购物', icon: 'ShoppingBag', color: '#ea580c', type: 'expense' },
      { id: 'salary', name: '工资', icon: 'Briefcase', color: '#000000', type: 'income' },
    ];

    const merged = mergeDefaultCategories(legacyCategories);

    expect(merged.some((category) => category.id === 'daily_use' && category.name === '日用')).toBe(true);
    expect(merged.some((category) => category.id === 'sports' && category.name === '运动')).toBe(true);
    expect(merged.filter((category) => category.type === 'expense').map((category) => category.name))
      .toEqual(expect.arrayContaining(['通讯', '宠物', '保险', '人情', '旅行']));
    expect(merged.filter((category) => category.id === 'food')).toHaveLength(1);
  });

  it('migrates the old built-in sports icon using the existing category id', () => {
    const legacySports: Category = { id: 'sports', name: '运动', icon: 'Star', color: '#2563eb', type: 'expense' };
    const sports = mergeDefaultCategories([legacySports]).filter((category) => category.id === legacySports.id);

    expect(sports).toEqual([{ ...legacySports, icon: 'Dumbbell' }]);
    expect(getIconComponent(sports[0].icon)).toBe(Dumbbell);
    expect(legacySports.icon).toBe('Star');
  });

  it('adds external income categories and keeps the retired category in older snapshots', () => {
    const retired: Category = { id: 'investment', name: '理财', icon: 'PiggyBank', color: '#4338ca', type: 'income' };
    expect(DEFAULT_CATEGORIES.map(category => category.id)).not.toContain(retired.id);
    const saved = mergeDefaultCategories([retired]);
    expect(saved).toContainEqual(retired);
    expect(saved.filter(category => category.type === 'income').map(category => category.name))
      .toEqual(expect.arrayContaining(['兼职', '报销', '礼金', '补贴']));
  });

  it('returns the full default category set when no stored categories exist', () => {
    expect(mergeDefaultCategories([])).toEqual(DEFAULT_CATEGORIES);
  });
});
