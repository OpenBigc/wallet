// 只接受键盘生成的十进制四则表达式。中间值用分数保留精度，最后一次性四舍五入到分。
export function calculateBill(expression: string): string | null {
  if (expression.length > 80 || !/^\d{1,12}(?:\.\d{0,2})?(?:[+−×÷]\d{1,12}(?:\.\d{0,2})?)*$/.test(expression)) return null;
  let sum = 0n, scale = 1n, numerator = 0n, denominator = 1n;
  for (const [, op, integer, fraction] of expression.matchAll(/([+−×÷]?)(\d+)(?:\.(\d*))?/g)) {
    const cents = BigInt(integer + (fraction ?? '').padEnd(2, '0'));
    if (op === '×') {
      numerator *= cents;
      denominator *= 100n;
    } else if (op === '÷') {
      if (!cents) return null;
      numerator *= 100n;
      denominator *= cents;
    } else {
      sum = sum * denominator + numerator * scale;
      scale *= denominator;
      numerator = op === '−' ? -cents : cents;
      denominator = 1n;
    }
  }
  sum = sum * denominator + numerator * scale;
  scale *= denominator;
  const rounded = ((sum < 0n ? -sum : sum) * 2n + scale) / (2n * scale);
  if (rounded >= 100000000000000n) return null;
  return `${sum < 0n && rounded ? '-' : ''}${rounded / 100n}.${String(rounded % 100n).padStart(2, '0')}`;
}

export function appendBillKey(expression: string, key: string) {
  if (key === '清空') return '';
  if (key === '⌫') return expression.slice(0, -1);
  const last = expression.split(/[+−×÷]/).at(-1) ?? '';
  if (/^[+−×÷]$/.test(key)) return expression ? expression.replace(/[+−×÷]$/, '') + key : '';
  if (expression.length >= 79) return expression;
  if (key === '.') return last.includes('.') ? expression : expression + (last ? '.' : '0.');
  if (!/^\d$/.test(key) || /\.\d{2}$|^\d{12}$/.test(last)) return expression;
  return (last === '0' ? expression.slice(0, -1) : expression) + key;
}
