import { describe, expect, it } from 'vitest';
import { dateLabel } from '../components/PeriodPicker';

describe('日期控件文案', () => {
  it.each([['2026-09-04', '2026年9月4日'], ['0001-01-09', '0001年1月9日']])('%s 显示为中文年月日', (value, label) => {
    expect(dateLabel(value)).toBe(label);
  });
});
