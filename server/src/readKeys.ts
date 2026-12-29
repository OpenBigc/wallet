import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { hash, token, type vault } from './crypto.js';
import { transaction, type DB } from './db.js';
import { HttpError } from './protocol.js';

const keyPath = '/api/v1/bill-api-key';
const keyMutationOptions = {
  async onRequest(req: FastifyRequest) {
    const headers = req.headers;
    const mediaType = headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
    // Android 会为无正文的密钥请求发送默认表单类型。
    if (mediaType === 'application/x-www-form-urlencoded' && headers['transfer-encoding'] === undefined
      && (headers['content-length'] === undefined || headers['content-length'] === '0')) {
      delete headers['content-type'];
    }
  },
};

export function registerReadKeys(
  app: FastifyInstance,
  pool: Pool,
  secrets: ReturnType<typeof vault>,
  authenticate: (header: string | undefined) => Promise<{ id: string; user_id: string }>,
) {
  async function changeKey<T>(header: string | undefined, change: (db: DB, userId: string) => Promise<T>) {
    const session = await authenticate(header);
    return transaction(pool, session.user_id, async db => {
      // 保持会话行锁直到密钥变更提交，密码变更才能原子撤销会话和密钥。
      const current = await db.query('SELECT 1 FROM sessions WHERE id=$1 FOR UPDATE', [session.id]);
      if (!current.rowCount) throw new HttpError(401, '请重新登录');
      return change(db, session.user_id);
    });
  }

  app.get(keyPath, async req => {
    const session = await authenticate(req.headers.authorization);
    const stored = (await pool.query('SELECT encrypted_key FROM bill_api_keys WHERE user_id=$1', [session.user_id])).rows[0];
    if (!stored) return { active: false };
    return { active: true, key: stored.encrypted_key ? secrets.open(stored.encrypted_key) : undefined };
  });

  app.post(keyPath, keyMutationOptions, async req => changeKey(req.headers.authorization, async (db, userId) => {
    const key = 'wkb_' + token();
    await db.query(`
      INSERT INTO bill_api_keys(user_id, key_hash, encrypted_key) VALUES($1, $2, $3)
      ON CONFLICT(user_id) DO UPDATE SET key_hash=EXCLUDED.key_hash, encrypted_key=EXCLUDED.encrypted_key
    `, [userId, hash(key), secrets.seal(key)]);
    return { key };
  }));

  app.delete(keyPath, keyMutationOptions, async req => changeKey(req.headers.authorization, async (db, userId) => {
    await db.query('DELETE FROM bill_api_keys WHERE user_id=$1', [userId]);
    return { active: false };
  }));

  const financePath = '/api/v1/finance-api-key';
  app.get(financePath, async req => {
    const session = await authenticate(req.headers.authorization);
    const result = await pool.query('SELECT 1 FROM finance_api_keys WHERE user_id=$1', [session.user_id]);
    return { active: Boolean(result.rowCount) };
  });

  app.post(financePath, keyMutationOptions, async req => changeKey(req.headers.authorization, async (db, userId) => {
    const key = 'wkf_' + token();
    await db.query(`
      INSERT INTO finance_api_keys(user_id, key_hash) VALUES($1, $2)
      ON CONFLICT(user_id) DO UPDATE SET key_hash=EXCLUDED.key_hash
    `, [userId, hash(key)]);
    return { key };
  }));

  app.delete(financePath, keyMutationOptions, async req => changeKey(req.headers.authorization, async (db, userId) => {
    await db.query('DELETE FROM finance_api_keys WHERE user_id=$1', [userId]);
    await db.query('DELETE FROM finance_quotes WHERE user_id=$1', [userId]);
    return { active: false };
  }));
}
