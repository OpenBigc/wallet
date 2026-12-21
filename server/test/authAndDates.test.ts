import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { createPool } from '../src/db.js';
import { validateChange } from '../src/protocol.js';

test('注册和登录共享来源限额，窗口到期重置，仅信任本机一层代理', async t => {
  // 空凭据在校验时返回 400，不应触发数据库访问。
  const pool = createPool('postgresql://127.0.0.1:1/wallet_test');
  let now = 1000;
  const app = buildApp(pool, randomBytes(32).toString('base64'), () => now);
  t.after(async () => { await app.close(); await pool.end(); });
  const request = (remoteAddress: string, forwarded: string, path = 'login') => app.inject({
    method: 'POST', url: '/api/v1/auth/' + path, remoteAddress,
    headers: { 'x-forwarded-for': forwarded }, payload: {},
  });
  const client = '192.0.2.8';
  const proxy = '127.0.0.1';
  for (let i = 0; i < 10; i++) {
    assert.equal((await request(client, `192.0.2.${100 + i}`)).statusCode, 400);
  }
  now += 1250;
  const blocked = await request(proxy, client, 'register');
  assert.equal(blocked.statusCode, 429);
  assert.equal(Number(blocked.headers['retry-after']), 59);
  assert.equal((await request(proxy, '192.0.2.9')).statusCode, 400);
  now = 1000 + 59_999;
  const last = await request(proxy, `192.0.2.9, ${client}`);
  assert.equal(last.statusCode, 429);
  assert.equal(last.headers['retry-after'], '1');
  now++;
  assert.equal((await request(proxy, client, 'register')).statusCode, 400);
});

test('同步日期验证闰日、时间和时区边界', () => {
  const check = (date: string) => validateChange({kind: 'transactions', id: 'tx',
    value: {id: 'tx', amount: 1, type: 'expense', categoryId: 'food', note: '', date}});
  for (const date of ['2024-02-29', '2024-02-29T23:59:59.999Z', '2026-01-01T00:00:00-14:00',
    '2026-01-01T00:00:00+08:00']) assert.doesNotThrow(() => check(date), date);
  for (const date of ['2025-02-29', '2026-04-31T00:00:00Z', '2026-13-01', '2026-01-01Tgarbage',
    '2026-01-01T24:00:00Z', '2026-01-01T00:60:00Z', '2026-01-01T00:00:60Z',
    '2026-01-01T12:00:00+14:01', '2026-01-01T12:00:00-08:60']) assert.throws(() => check(date), date);
});
