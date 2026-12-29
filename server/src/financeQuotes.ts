import { z } from 'zod';
import type { DB } from './db.js';
import { HttpError } from './protocol.js';

const quote = z.object({
  assetType: z.enum(['stock', 'fund', 'index']), code: z.string().min(1).max(200),
  price: z.number().positive(), quoteDate: z.iso.date(), periodEnd: z.iso.date(),
  syncedAt: z.iso.datetime({ offset: true }),
}).strict().refine(q => q.quoteDate <= q.periodEnd && (q.assetType !== 'index' || q.code === 'USDCNY'));

export const quoteUpload = z.object({
  epoch: z.number().int().positive(), quotes: z.array(quote).max(10000),
}).strict();

// 仅登录会话可上传。与撤销、恢复串行化，旧设备不能用较早行情覆盖新数据。
export async function saveQuotes(db: DB, userId: string, input: z.infer<typeof quoteUpload>) {
  const key = await db.query('SELECT 1 FROM finance_api_keys WHERE user_id=$1 FOR SHARE', [userId]);
  if (!key.rowCount) return { updated: 0 };
  const wallet = await db.query('SELECT epoch FROM wallets WHERE user_id=$1 FOR SHARE', [userId]);
  if (Number(wallet.rows[0].epoch) !== input.epoch) throw new HttpError(409, '账本已变更');
  const result = await db.query(`
    INSERT INTO finance_quotes AS prev(user_id,asset_type,code,price,quote_date,period_end,synced_at)
    SELECT DISTINCT ON (q."assetType", q.code) $1,q."assetType",q.code,q.price,q."quoteDate",q."periodEnd",q."syncedAt"
    FROM jsonb_to_recordset($2::jsonb) AS q("assetType" text,code text,price float8,"quoteDate" date,"periodEnd" date,"syncedAt" timestamptz)
    WHERE q."periodEnd" <= (now() AT TIME ZONE 'Asia/Shanghai')::date AND q."syncedAt" <= now() + interval '5 minutes'
      AND (q."assetType"='index' OR EXISTS (
        SELECT 1 FROM records h WHERE h.user_id=$1 AND h.kind='assetHoldings'
          AND h.value->>'assetType'=q."assetType" AND h.value->>'code'=q.code
      ))
    ORDER BY q."assetType", q.code, q."periodEnd" DESC, q."quoteDate" DESC, q."syncedAt" DESC
    ON CONFLICT(user_id,asset_type,code) DO UPDATE SET price=excluded.price,
      quote_date=excluded.quote_date,period_end=excluded.period_end,synced_at=excluded.synced_at
    WHERE (excluded.period_end,excluded.quote_date,excluded.synced_at) > (prev.period_end,prev.quote_date,prev.synced_at)
  `, [userId, JSON.stringify(input.quotes)]);
  return { updated: result.rowCount };
}

export async function loadQuotes(db: DB, userId: string) {
  type Price = {price: number; quoteDate: string; periodEnd: string; syncedAt: Date};
  const result = await db.query<Price & {symbol: string}>(`
    SELECT asset_type || ':' || code AS symbol,price,quote_date::text AS "quoteDate",
      period_end::text AS "periodEnd",synced_at AS "syncedAt"
    FROM finance_quotes WHERE user_id=$1
  `, [userId]);
  return new Map(result.rows.map(({symbol, ...price}) => [symbol, price]));
}

export type Quotes = Awaited<ReturnType<typeof loadQuotes>>;
