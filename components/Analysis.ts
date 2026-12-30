export type TradeInputField = 'amount' | 'shares' | 'price';

// 以最近编辑的两项推算第三项，保留用户正在输入的小数点。
export function linkTradeInputs(values: Record<TradeInputField, string>, edited: TradeInputField, order: TradeInputField[]) {
  const other = order.find(field => field !== edited);
  if (!other || !(Number(values[edited]) > 0 && Number(values[other]) > 0)) return values;
  const field = (['amount', 'price', 'shares'] as const).find(k => k !== edited && k !== other)!;
  const { amount, price, shares } = values;
  const n = field === 'amount' ? +shares * +price : +amount / +(field === 'shares' ? price : shares);
  return { ...values, [field]: Number.isFinite(n) ? String(Number(n.toPrecision(10))) : '' };
}
