import type { AssetCurrency, AssetHolding, AssetMarket, AssetQuote } from '../types';
import { isDelayedSettlementFund, normalizeAssetCode } from './assetBasics';

export const normalizeAssetQuote = (quote: Partial<AssetQuote>): AssetQuote | null => {
  const assetType = quote.assetType === 'fund' ? 'fund' : quote.assetType === 'index' ? 'index' : 'stock';
  const currency: AssetCurrency = quote.currency === 'USD' || /[A-Za-z]/.test(quote.code ?? '') ? 'USD' : 'CNY';
  const code = normalizeAssetCode(quote.code ?? '', currency === 'USD' ? 'us' : undefined);
  if (!code) {
    return null;
  }

  return {
    assetType,
    code,
    name: typeof quote.name === 'string' ? quote.name.trim() : '',
    price: typeof quote.price === 'number' && Number.isFinite(quote.price) ? Math.max(0, quote.price) : 0,
    changePercent:
      typeof quote.changePercent === 'number' && Number.isFinite(quote.changePercent) ? quote.changePercent : 0,
    quoteTime: typeof quote.quoteTime === 'string' ? quote.quoteTime : '',
    source: typeof quote.source === 'string' && quote.source ? quote.source : 'unknown',
    syncedAt: typeof quote.syncedAt === 'string' && quote.syncedAt ? quote.syncedAt : new Date().toISOString(),
    currency,
    priceSource: quote.priceSource === 'confirmed' ? 'confirmed' : quote.priceSource === 'estimated' ? 'estimated' : undefined,
    estimatedPrice:
      typeof quote.estimatedPrice === 'number' && Number.isFinite(quote.estimatedPrice)
        ? Math.max(0, quote.estimatedPrice)
        : undefined,
    confirmedPrice:
      typeof quote.confirmedPrice === 'number' && Number.isFinite(quote.confirmedPrice)
        ? Math.max(0, quote.confirmedPrice)
        : undefined,
    confirmedDate: typeof quote.confirmedDate === 'string' && quote.confirmedDate ? quote.confirmedDate : undefined,
    periodEnd: typeof quote.periodEnd === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(quote.periodEnd) ? quote.periodEnd : undefined,
    error: typeof quote.error === 'string' && quote.error ? quote.error : undefined,
  };
};

export const normalizeAssetQuotes = (assetQuotes?: AssetQuote[] | null) =>
  Array.isArray(assetQuotes)
    ? assetQuotes.map((quote) => normalizeAssetQuote(quote)).filter((quote): quote is AssetQuote => Boolean(quote))
    : [];

export const parseUsdCnyRateResponse = (content: string, syncedAt = new Date().toISOString()): AssetQuote | null => {
  try {
    const payload = JSON.parse(content) as Record<string, unknown>;
    const rate = Number(payload.rate);
    const date = typeof payload.date === 'string' ? payload.date : '';
    if (payload.base !== 'USD' || payload.quote !== 'CNY' || !Number.isFinite(rate) || rate <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return null;
    }
    return {
      assetType: 'index',
      code: 'USDCNY',
      name: '美元兑人民币',
      price: rate,
      changePercent: 0,
      quoteTime: date,
      source: typeof payload.source === 'string' && payload.source ? payload.source : 'wallet-server',
      syncedAt: typeof payload.fetchedAt === 'string' && payload.fetchedAt ? payload.fetchedAt : syncedAt,
      currency: 'CNY',
    };
  } catch {
    return null;
  }
};

export const getUsdCnyRate = (quotes: AssetQuote[]) => {
  const rate = quotes.find((quote) => quote.assetType === 'index' && quote.code === 'USDCNY')?.price ?? 0;
  return Number.isFinite(rate) && rate > 0 ? rate : 0;
};

export const getAssetQuoteDate = (quote?: Pick<AssetQuote, 'quoteTime' | 'syncedAt'> | null) => {
  if (!quote) {
    return '';
  }

  const rawQuoteTime = quote.quoteTime ?? '';
  const dateMatch = rawQuoteTime.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (dateMatch) {
    return `${dateMatch[1]}-${dateMatch[2].padStart(2, '0')}-${dateMatch[3].padStart(2, '0')}`;
  }

  const compactMatch = rawQuoteTime.match(/(\d{4})(\d{2})(\d{2})/);
  if (compactMatch) {
    return `${compactMatch[1]}-${compactMatch[2]}-${compactMatch[3]}`;
  }

  return typeof quote.syncedAt === 'string' && quote.syncedAt ? quote.syncedAt.split('T')[0] : '';
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const daysBetweenUtc = (later: string, earlier: string) => {
  const laterDate = new Date(`${later}T12:00:00Z`);
  const earlierDate = new Date(`${earlier}T12:00:00Z`);
  return Math.floor((laterDate.getTime() - earlierDate.getTime()) / MS_PER_DAY);
};

const isWeekend = (dateStr: string) => {
  const day = new Date(`${dateStr}T12:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
};

export const isLikelyMarketOpenForHolding = (
  today: string,
  quote: Pick<AssetQuote, 'quoteTime' | 'syncedAt'> | null | undefined,
  holding: Pick<AssetHolding, 'assetType' | 'name'>,
): boolean => {
  if (isWeekend(today)) {
    return false;
  }

  const quoteDate = getAssetQuoteDate(quote);
  if (!quoteDate) {
    return true;
  }

  const daysLag = daysBetweenUtc(today, quoteDate);
  if (daysLag < 0) {
    return true;
  }

  return isDelayedSettlementFund(holding) ? daysLag <= 3 : daysLag <= 1;
};

export const selectFundNavForTradeDate = (
  rows: { date: string; price: number }[],
  tradeDate: string,
  endDate: string,
) => rows
  .filter(row => /^\d{4}-\d{2}-\d{2}$/.test(row.date) && row.date >= tradeDate && row.date <= endDate && Number.isFinite(row.price) && row.price > 0)
  .sort((left, right) => left.date.localeCompare(right.date))[0] ?? null;

export const isAssetQuoteConfirmedForDate = (
  quote: Pick<AssetQuote, 'confirmedDate' | 'confirmedPrice' | 'priceSource'> | null | undefined,
  date: string,
) => Boolean(
  quote && quote.confirmedDate === date &&
  (quote.priceSource === 'confirmed' || (quote.confirmedPrice !== undefined && quote.confirmedPrice > 0)),
);

export const getAssetQuoteConfirmedDate = (quote?: Pick<AssetQuote, 'confirmedDate' | 'quoteTime' | 'syncedAt' | 'priceSource'> | null) => {
  if (!quote) {
    return '';
  }
  if (quote.confirmedDate && /^\d{4}-\d{2}-\d{2}$/.test(quote.confirmedDate)) {
    return quote.confirmedDate;
  }
  return quote.priceSource === 'confirmed' ? getAssetQuoteDate(quote) : '';
};

export const parseFundQuoteResponse = (content: string, syncedAt = new Date().toISOString()): AssetQuote | null => {
  const match = content.match(/jsonpgz\((.*)\);?/);
  if (!match) {
    return null;
  }

  try {
    const payload = JSON.parse(match[1]) as Record<string, string>;
    const code = normalizeAssetCode(payload.fundcode ?? '');
    const estimatedPrice = Number(payload.gsz || 0);
    const confirmedPrice = Number(payload.dwjz || 0);
    const hasEstimatedPrice = Number.isFinite(estimatedPrice) && estimatedPrice > 0;
    const hasConfirmedPrice = Number.isFinite(confirmedPrice) && confirmedPrice > 0;
    const price = hasEstimatedPrice ? estimatedPrice : hasConfirmedPrice ? confirmedPrice : 0;
    if (!code || !Number.isFinite(price) || price <= 0) {
      return null;
    }
    const confirmedDate = payload.jzrq && /^\d{4}-\d{1,2}-\d{1,2}$/.test(payload.jzrq)
      ? payload.jzrq.replace(/-(\d)(?=-|$)/g, '-0$1')
      : undefined;
    return {
      assetType: 'fund',
      code,
      name: payload.name ?? '',
      price,
      changePercent: Number(payload.gszzl || 0),
      quoteTime: payload.gztime || payload.jzrq || '',
      source: 'eastmoney-fund',
      syncedAt,
      priceSource: hasEstimatedPrice ? 'estimated' : 'confirmed',
      estimatedPrice: hasEstimatedPrice ? estimatedPrice : undefined,
      confirmedPrice: hasConfirmedPrice ? confirmedPrice : undefined,
      confirmedDate,
    };
  } catch {
    return null;
  }
};

const buildConfirmedFundQuote = ({
  code,
  name,
  price,
  changePercent,
  confirmedDate,
  source,
  syncedAt,
}: {
  code: string;
  name: string;
  price: number;
  changePercent: number;
  confirmedDate: string;
  source: string;
  syncedAt: string;
}): AssetQuote | null => {
  const normalizedCode = normalizeAssetCode(code);
  if (!normalizedCode || !Number.isFinite(price) || price <= 0 || !confirmedDate) {
    return null;
  }

  return {
    assetType: 'fund',
    code: normalizedCode,
    name,
    price,
    changePercent: Number.isFinite(changePercent) ? changePercent : 0,
    quoteTime: confirmedDate,
    source,
    syncedAt,
    priceSource: 'confirmed',
    confirmedPrice: price,
    confirmedDate,
  };
};

export const parseEastmoneyFundQuoteResponse = (
  content: string,
  code: string,
  name = '',
  syncedAt = new Date().toISOString(),
): AssetQuote | null => {
  try {
    const payload = JSON.parse(content) as {
      Data?: { LSJZList?: Array<{ FSRQ?: string; DWJZ?: string; JZZZL?: string }> };
      ErrCode?: number;
    };
    const latest = payload.Data?.LSJZList?.[0];
    if (payload.ErrCode !== 0 || !latest) {
      return null;
    }
    return buildConfirmedFundQuote({
      code,
      name,
      price: Number(latest.DWJZ || 0),
      changePercent: Number(latest.JZZZL || 0),
      confirmedDate: latest.FSRQ || '',
      source: 'eastmoney-f10',
      syncedAt,
    });
  } catch {
    return null;
  }
};

export const parseSinaFundQuoteResponse = (
  content: string,
  code: string,
  name = '',
  syncedAt = new Date().toISOString(),
): AssetQuote | null => {
  try {
    const payload = JSON.parse(content) as {
      result?: { status?: { code?: number }; data?: { data?: Array<{ fbrq?: string; jjjz?: string }> } };
    };
    const rows = payload.result?.data?.data ?? [];
    const latest = rows[0];
    const previousPrice = Number(rows[1]?.jjjz || 0);
    const price = Number(latest?.jjjz || 0);
    if (payload.result?.status?.code !== 0 || !latest) {
      return null;
    }
    return buildConfirmedFundQuote({
      code,
      name,
      price,
      changePercent: previousPrice > 0 ? ((price - previousPrice) / previousPrice) * 100 : 0,
      confirmedDate: (latest.fbrq || '').split(' ')[0],
      source: 'sina-fund',
      syncedAt,
    });
  } catch {
    return null;
  }
};

export const parseTencentFundQuoteResponse = (
  content: string,
  expectedCode: string,
  fallbackName = '',
  syncedAt = new Date().toISOString(),
): AssetQuote | null => {
  const match = content.match(/v_jj(\d{6})="([^"]*)";/);
  if (!match) {
    return null;
  }
  const fields = match[2].split('~');
  return buildConfirmedFundQuote({
    code: match[1] || expectedCode,
    name: fields[1] || fallbackName,
    price: Number(fields[5] || 0),
    changePercent: Number(fields[7] || 0),
    confirmedDate: fields[8] || '',
    source: 'tencent-fund',
    syncedAt,
  });
};

export const parseTencentStockQuoteResponse = (content: string, syncedAt = new Date().toISOString()): AssetQuote[] => {
  const quotes: AssetQuote[] = [];
  const pattern = /v_(?:(sh|sz)(\d{6})|us([A-Z0-9.]+))="([^"]*)";/gi;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(content)) !== null) {
    const market: AssetMarket = match[3] ? 'us' : match[1] as 'sh' | 'sz';
    const code = normalizeAssetCode(match[3] || match[2], market);
    const rawFields = match[4];
    const fields = rawFields.split('~');
    const name = fields[1] ?? '';
    const price = Number(fields[3] || 0);
    const changePercent = Number(fields[32] || 0);
    const rawTime = fields[30] ?? '';
    if (!price || !Number.isFinite(price)) {
      continue;
    }

    const isIndex = (market === 'sh' && code === '000001') || (market === 'us' && ['INX', 'IXIC', 'DJI'].includes(code));
    quotes.push({
      assetType: isIndex ? 'index' : 'stock',
      code,
      name,
      price,
      changePercent: Number.isFinite(changePercent) ? changePercent : 0,
      quoteTime: formatTencentQuoteTime(rawTime),
      source: isIndex ? `tencent-index-${market}` : `tencent-${market}`,
      syncedAt,
      currency: market === 'us' ? 'USD' : 'CNY',
    });
  }

  return quotes;
};

const formatTencentQuoteTime = (rawTime: string) => {
  if (!/^\d{14}$/.test(rawTime)) {
    return rawTime;
  }
  return `${rawTime.slice(0, 4)}-${rawTime.slice(4, 6)}-${rawTime.slice(6, 8)} ${rawTime.slice(8, 10)}:${rawTime.slice(10, 12)}`;
};
