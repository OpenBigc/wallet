import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { hash } from './crypto.js';
import { transaction } from './db.js';
import { HttpError } from './protocol.js';

const cursorSchema = z.tuple([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.string().min(1).max(200)]);
export const billQuery = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  type: z.enum(['expense', 'income']).optional(),
  limit: z.string().regex(/^[1-9][0-9]{0,2}$/).transform(Number).pipe(z.number().max(100)).optional(),
  cursor: z.string().max(2000).regex(/^[A-Za-z0-9_-]+$/).optional(),
}).strict();

export function decodeCursor(cursor: string): z.infer<typeof cursorSchema> {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
  } catch {
    throw new HttpError(400, '分页游标无效');
  }
}

export const externalBill = `NOT (bill.value->>'type' = 'income' AND bill.value->>'categoryId' = 'investment')
        AND COALESCE(bill.value->>'assetTradeId', '') = ''
        AND NOT EXISTS (
          SELECT 1 FROM records trade WHERE trade.user_id=bill.user_id
            AND trade.kind='assetTradeRecords' AND trade.id=bill.id AND trade.value IS NOT NULL
        )`;

export function registerBills(app: FastifyInstance, pool: Pool) {
  app.get('/api/v1/bills', async req => {
    const credential = /^Bearer (wkb_[A-Za-z0-9_-]{43})$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!credential) throw new HttpError(401, '账单密钥无效');
    const key = (await pool.query('SELECT user_id FROM bill_api_keys WHERE key_hash=$1', [hash(credential)])).rows[0];
    if (!key) throw new HttpError(401, '账单密钥无效');

    const { from, to, type, limit = 50, cursor } = billQuery.parse(req.query);
    if (from && to && from > to) throw new HttpError(400, '开始日期晚于结束日期');
    const [cursorDate, cursorId] = cursor ? decodeCursor(cursor) : [null, null];
    const rows = await transaction(pool, key.user_id, async db => (await db.query(`
      SELECT bill.id, bill.value->'amount' AS amount, bill.value->>'type' AS type,
        bill.value->>'date' AS date, bill.value->>'note' AS note,
        bill.value->>'categoryId' AS "categoryId", category.value->>'name' AS "categoryName",
        bill.value->>'merchantName' AS "merchantName", left(bill.value->>'date', 10) AS day
      FROM records bill
      LEFT JOIN records category ON category.user_id=bill.user_id AND category.kind='categories'
        AND category.id=bill.value->>'categoryId'
      WHERE bill.user_id=$1 AND bill.kind='transactions' AND bill.value IS NOT NULL
        AND ${externalBill}
        AND ($2::text IS NULL OR left(bill.value->>'date', 10) >= $2)
        AND ($3::text IS NULL OR left(bill.value->>'date', 10) <= $3)
        AND ($4::text IS NULL OR bill.value->>'type' = $4)
        AND ($5::text IS NULL OR (left(bill.value->>'date', 10), bill.id) < ($5, $6::text))
      ORDER BY day DESC, bill.id DESC LIMIT $7
    `, [key.user_id, from, to, type, cursorDate, cursorId, limit + 1])).rows);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      bills: page.map(({ day, ...bill }) => bill),
      nextCursor: rows.length > limit && last
        ? Buffer.from(JSON.stringify([last.day, last.id])).toString('base64url') : null,
    };
  });
}
