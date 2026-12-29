import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { billQuery, decodeCursor, externalBill } from './bills.js';
import { calculateCashBalance, getAssetCurrency, getExternalBills, normalizeCashBalanceSetting } from './cash.js';
import { hash } from './crypto.js';
import { transaction, type DB } from './db.js';
import { loadQuotes, quoteUpload, saveQuotes, type Quotes } from './financeQuotes.js';
import { HttpError } from './protocol.js';

// 只投影业务字段。同步协议允许扩展属性，禁止将原始 value 或嵌套对象透传。
const billFields = 'id amount type categoryId date note merchantName createdAt updatedAt createdBy needsReview';
const pages = {
  bills: ['transactions', 'date', billFields],
  'investment-bills': ['transactions', 'date', billFields + ' assetTradeId'],
  categories: ['categories', '', 'id name type'],
  recurring: ['recurringProfiles', 'nextDueDate', 'id amount type categoryId note frequency startDate nextDueDate'],
  holdings: ['assetHoldings', 'updatedAt', 'id assetType code market currency name shares costAmount createdAt updatedAt'],
  trades: ['assetTradeRecords', 'occurredAt', 'id holdingId assetType code name currency tradeType source status recurringPlanId inputMode shares amount cashAmount cashVoided price occurredAt createdAt settledAt priceSource'],
  plans: ['assetRecurringPlans', 'nextDueDate', 'id holdingId amount frequency startDate nextDueDate enabled createdAt updatedAt'],
  performance: ['assetPerformanceHistory', 'date', 'date marketValue costAmount totalProfit totalProfitRate dailyProfit dailyProfitRate benchmarkName benchmarkChangePercent capturedAt period'],
} as const;
type Page = keyof typeof pages;
type Holding = {
  assetType: string; code: string; market: string; currency?: 'CNY'|'USD'; shares: number; costAmount: number;
};

function position(h: Holding, quotes: Quotes) {
  const currency = getAssetCurrency(h);
  const quote = quotes.get(h.assetType + ':' + h.code) ?? null;
  const rate = currency === 'CNY' ? 1 : quotes.get('index:USDCNY')?.price ?? null;
  const marketValue = h.shares === 0 ? 0 : quote && h.shares * quote.price;
  const marketValueCny = marketValue === 0 ? 0 : marketValue !== null && rate ? marketValue * rate : null;
  const costCny = h.costAmount === 0 ? 0 : rate && h.costAmount * rate;
  return {
    currency, quote, rate, marketValue, marketValueCny, costCny,
    unitCost: h.shares ? h.costAmount / h.shares : null,
    profit: marketValue === null ? null : marketValue - h.costAmount,
  };
}

async function summary(db: DB, userId: string, quotes: Quotes) {
  const settingRow = await db.query(`
    SELECT value->'cashBalanceSetting' AS opening FROM records
    WHERE user_id=$1 AND kind='appSettings' AND id='singleton'
  `, [userId]);
  const opening = normalizeCashBalanceSetting(settingRow.rows[0]?.opening);
  const bills = await db.query<Parameters<typeof calculateCashBalance>[0][number]>(`
    SELECT id,value->'amount' AS amount,value->>'type' AS type,value->>'categoryId' AS "categoryId",
      value->>'createdAt' AS "createdAt",value->>'assetTradeId' AS "assetTradeId"
    FROM records WHERE user_id=$1 AND kind='transactions' AND value IS NOT NULL
  `, [userId]);
  const trades = await db.query<Parameters<typeof calculateCashBalance>[1][number]>(`
    SELECT id,value->'amount' AS amount,value->>'code' AS code,value->>'currency' AS currency,
      value->>'tradeType' AS "tradeType",value->>'createdAt' AS "createdAt",value->>'settledAt' AS "settledAt",
      value->>'status' AS status,value->'cashVoided'='true'::jsonb AS "cashVoided",
      CASE WHEN jsonb_typeof(value->'cashAmount')='number' AND value->'cashAmount'>='0'::jsonb
        THEN value->'cashAmount' END AS "cashAmount"
    FROM records WHERE user_id=$1 AND kind='assetTradeRecords' AND value IS NOT NULL
  `, [userId]);
  const cash = calculateCashBalance(bills.rows, trades.rows, opening);
  const fx = quotes.get('index:USDCNY') ?? null;
  const cashCny = !cash ? null : !cash.USD ? cash.CNY : fx && cash.CNY + cash.USD * fx.price;
  const holdings = await db.query<{value: Holding}>(`
    SELECT value FROM records WHERE user_id=$1 AND kind='assetHoldings' AND value IS NOT NULL
  `, [userId]);
  const positions = holdings.rows.map(({value}) => position(value, quotes));
  const missingPrices = positions.filter(p => p.marketValue === null).length;
  const missingRate = !fx && (Boolean(cash?.USD) || positions.some(p => p.currency === 'USD' && p.marketValue !== 0));
  const marketValueCny = missingPrices || positions.some(p => p.marketValueCny === null)
    ? null : positions.reduce((sum,p) => sum + p.marketValueCny!, 0);
  const costCny = positions.some(p => p.costCny === null) ? null : positions.reduce((sum,p) => sum + p.costCny!, 0);
  const dates = positions.flatMap(p => p.quote ? [p.quote.quoteDate] : []).sort();
  const external = getExternalBills(bills.rows, trades.rows);
  const missingTime = (time?: string) => !time?.includes('T') || !Number.isFinite(Date.parse(time));
  const excludedUndatedBills = external.filter(b => missingTime(b.createdAt)).length;
  const excludedUndatedTrades = trades.rows.filter(t => !t.cashVoided && t.status !== 'pending'
    && missingTime(t.settledAt || t.createdAt)).length;
  const flow = (type: 'income'|'expense') => {
    const rows = external.filter(b => b.type === type);
    return {type, count: rows.length, amount: Number(rows.reduce((sum,b) => sum + b.amount, 0).toFixed(2))};
  };
  return {
    currency: 'CNY', cash, opening: opening ?? null, cashCny, usdCny: fx,
    income: flow('income'), expense: flow('expense'), excludedUndatedBills, excludedUndatedTrades,
    holdingCount: positions.length, costCny, marketValueCny,
    profitCny: marketValueCny === null || costCny === null ? null : marketValueCny - costCny,
    totalAssetsCny: cashCny === null || marketValueCny === null ? null : cashCny + marketValueCny,
    valuation: { source: 'device-cache', oldestQuoteDate: dates[0] ?? null, newestQuoteDate: dates.at(-1) ?? null,
      missingPrices, missingRate, missingOpening: !opening },
  };
}

const tradeQuery = billQuery.extend({type: z.enum(['buy','sell','recurring']).optional()});
const dateQuery = billQuery.omit({ type: true });
const categoryQuery = dateQuery.omit({ from: true, to: true });

async function details(db: DB, userId: string, page: Page, query: unknown, quotes: Quotes) {
  const [kind, dateField, fields] = pages[page];
  const schema = page === 'trades' ? tradeQuery : kind === 'transactions' ? billQuery
    : dateField ? dateQuery : categoryQuery;
  const filters: z.infer<typeof dateQuery> & {type?: string} = schema.parse(query);
  const {limit = 50, cursor, from, to, type} = filters;
  if (from && to && from > to) throw new HttpError(400, '开始日期晚于结束日期');
  const [cursorDate, cursorId] = cursor ? decodeCursor(cursor) : [null,null];
  // SQL 表达式只取自上面的静态路由表。分类没有日期，按编号分页。
  const day = dateField ? `left(bill.value->>'${dateField}',10)` : "'0001-01-01'::text";
  const predicate = page === 'bills' ? externalBill : page === 'investment-bills' ? `NOT (${externalBill})` : 'true';
  const rows = (await db.query(`
    SELECT bill.id,bill.value,${day} AS day,category.value->>'name' AS category_name
    FROM records bill LEFT JOIN records category ON category.user_id=bill.user_id AND category.kind='categories'
      AND category.id=bill.value->>'categoryId'
    WHERE bill.user_id=$1 AND bill.kind=$2 AND bill.value IS NOT NULL AND ${predicate}
      AND ($3::text IS NULL OR ${day} >= $3) AND ($4::text IS NULL OR ${day} <= $4)
      AND ($5::text IS NULL OR bill.value->>'${page === 'trades' ? 'tradeType' : 'type'}'=$5)
      AND ($6::text IS NULL OR (${day},bill.id)<($6,$7::text))
    ORDER BY day DESC,bill.id DESC LIMIT $8
  `, [userId,kind,from,to,type,cursorDate,cursorId,limit+1])).rows;
  const selected = rows.slice(0,limit);
  const last = selected.at(-1);
  const items = selected.map(({value,category_name}) => {
    const item = Object.fromEntries(fields.split(' ').map(name => {
      const v = value[name];
      return [name, ['number','string','boolean'].includes(typeof v) ? v : null];
    }));
    if (page === 'holdings') return {...item, ...position(value,quotes)};
    if (page === 'trades') return {...item, currency:getAssetCurrency(value), status:item.status ?? 'completed',
      cashVoided:item.cashVoided === true};
    if (kind === 'transactions' || page === 'recurring') return {...item, categoryName:category_name, currency:'CNY'};
    return item;
  });
  return {items, nextCursor: rows.length > limit && last
    ? Buffer.from(JSON.stringify([last.day,last.id])).toString('base64url') : null};
}

export function registerFinance(app: FastifyInstance, pool: Pool, authenticate: (header?: string) => Promise<{user_id:string}>) {
  app.post('/api/v1/sync/finance-quotes', async req => {
    const session = await authenticate(req.headers.authorization);
    const input = quoteUpload.parse(req.body);
    return transaction(pool,session.user_id,db => saveQuotes(db,session.user_id,input));
  });

  for (const page of ['summary' as const, ...Object.keys(pages) as Page[]]) {
    app.get('/api/v1/finance/' + page, async req => {
      const credential = /^Bearer (wkf_[A-Za-z0-9_-]{43})$/i.exec(req.headers.authorization ?? '')?.[1];
      const invalid = new HttpError(401, '财务只读密钥无效');
      if (!credential) throw invalid;
      const digest = hash(credential);
      const key = (await pool.query('SELECT user_id FROM finance_api_keys WHERE key_hash=$1',[digest])).rows[0];
      if (!key) throw invalid;
      const userId = key.user_id;
      return transaction(pool,userId,async db => {
        const state = (await db.query(`
          SELECT w.changed_at FROM wallets w JOIN finance_api_keys k USING(user_id)
          WHERE w.user_id=$1 AND k.key_hash=$2
        `,[userId,digest])).rows[0];
        if (!state) throw invalid;
        const quotes: Quotes = page === 'summary' || page === 'holdings' ? await loadQuotes(db,userId) : new Map();
        const meta = {source:'cloud', ledgerUpdatedAt:state.changed_at, deviceSyncStatus:'unknown'};
        if (page === 'summary') {
          z.strictObject({}).parse(req.query);
          return {...meta, ...await summary(db,userId,quotes)};
        }
        return {...meta, ...await details(db,userId,page,req.query,quotes)};
      },true);
    });
  }
}
