export function dateLabel(value: string) {
  const match = /^(\d{4})-0?(\d{1,2})-0?(\d{1,2})$/.exec(value);
  return match ? `${match[1]}年${Number(match[2])}月${Number(match[3])}日` : value;
}
