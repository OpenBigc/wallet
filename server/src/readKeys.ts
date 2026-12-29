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
    await db.query('DELETE FROM finance_quotes WHERE user_id=$1', [userId]);
    return { active: false };
  }));
}

// 沿用原账单密钥，所有只读入口在同一个账户快照内复核授权。
export async function withReadKey<T>(
  pool: Pool, header: string | undefined,
  read: (db: DB, userId: string, changedAt: Date | null) => Promise<T>,
) {
  const credential = /^Bearer (wkb_[A-Za-z0-9_-]{43})$/i.exec(header ?? '')?.[1];
  const invalid = new HttpError(401, '只读密钥无效');
  if (!credential) throw invalid;
  const digest = hash(credential);
  const key = (await pool.query('SELECT user_id FROM bill_api_keys WHERE key_hash=$1', [digest])).rows[0];
  if (!key) throw invalid;
  const userId = key.user_id;
  return transaction(pool, userId, async db => {
    const state = (await db.query(`
      SELECT w.changed_at FROM wallets w JOIN bill_api_keys k USING(user_id)
      WHERE w.user_id=$1 AND k.key_hash=$2
    `, [userId, digest])).rows[0];
    if (!state) throw invalid;
    return read(db, userId, state.changed_at);
  }, true);
}
