import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { createPool,migration,transaction } from '../src/db.js';
import { buildApp } from '../src/app.js';

const url=process.env.DATABASE_URL!;
if (!url || new URL(url).pathname !== '/wallet_test' || new URL(url).searchParams.has('database')) {
  throw new Error('测试只能使用 wallet_test 数据库');
}
const pool=createPool(url),master=process.env.WALLET_MASTER_KEY??randomBytes(32).toString('base64');
const app=buildApp(pool,master),users:string[]=[];
before(async()=>{await pool.query(migration);});
after(async()=>{for(const id of users)await pool.query('DELETE FROM users WHERE id=$1',[id]);await app.close();await pool.end();});
let accountNumber = 0;
async function account() {
  const remoteAddress = `192.0.2.${++accountNumber}`;
  const response=await app.inject({method:'POST',url:'/api/v1/auth/register',remoteAddress,payload:{username:'test_'+randomUUID().slice(0,12),password:'test-password-1234'}});
  assert.equal(response.statusCode,201,response.body);
  const body=response.json();users.push(body.user.id);return body;
}
async function call(user:any,method:any,path:string,payload?:any) {
  return app.inject({method,url:'/api/v1'+path,payload,headers:{authorization:'Bearer '+user.accessToken}});
}
const tx=(id:string,amount=10)=>({kind:'transactions',id,value:{id,amount,type:'expense',categoryId:'food',date:'2026-09-04',note:''}});
const op=(changes:any[],mode='mutate',id=randomUUID())=>({id,mode,changes});
const push=(u:any,operations:any[],epoch=1)=>call(u,'POST','/sync/push',{deviceId:'test-device',epoch,operations});

test('同步拒绝不存在的日期和非法时间戳', async () => {
  const user = await account();
  for (const date of ['2026-02-31', '2026-01-01Tgarbage', '2026-01-01T25:00:00Z']) {
    const change = tx(`bad-${date}`);
    change.value.date = date;
    assert.equal((await push(user, [op([change])])).statusCode, 400);
  }
  const good = tx('valid-date');
  good.value.date = '2026-01-01T23:50:00+08:00';
  assert.equal((await push(user, [op([good])])).statusCode, 200);
});

test('账单密钥只读取所属账户的有效账单，支持筛选、分页、更换和撤销',async()=>{
  const a=await account(),b=await account();
  const keyPath='/bill-api-key';
  const query=(key:string,path='/bills')=>call({accessToken:key},'GET',path);
  assert.deepEqual((await call(a,'GET',keyPath)).json(),{active:false});
  assert.equal((await query(a.accessToken)).statusCode,401);
  assert.equal((await app.inject({method:'GET',url:'/api/v1/bills'})).statusCode,401);

  const latest=tx('latest',18);
  Object.assign(latest.value,{date:'2026-09-05T23:50:00+08:00',merchantName:'示例商户',pickupCode:'private-code'});
  const income=tx('income',30);
  Object.assign(income.value,{date:'2026-09-05',type:'income'});
  const category={kind:'categories',id:'food',value:{id:'food',name:'餐饮',icon:'food',color:'red',type:'expense'}};
  assert.equal((await push(a,[op([tx('earlier'),latest,income,category,tx('deleted')])])).statusCode,200);
  const assetIncome = tx('old-investment');
  Object.assign(assetIncome.value, {date:'2026-09-06',type:'income',categoryId:'investment'});
  const linked = tx('linked-asset');
  Object.assign(linked.value, {date:'2026-09-06',assetTradeId:'missing-trade'});
  const duplicate = tx('same-asset-id');
  Object.assign(duplicate.value, {date:'2026-09-06',type:'income'});
  const trade = {kind:'assetTradeRecords',id:duplicate.id,value:{
    id:duplicate.id,holdingId:'historical',assetType:'stock',code:'600000',name:'示例持仓',tradeType:'sell',
    source:'manual',status:'completed',shares:1,amount:10,price:10,occurredAt:'2026-09-06',createdAt:'2026-09-06',
  }};
  assert.equal((await push(a,[op([assetIncome,linked,duplicate,trade],'append')])).statusCode,200);
  assert.equal((await push(a,[op([{kind:'transactions',id:'deleted',value:null}])])).statusCode,200);
  assert.equal((await push(b,[op([tx('other-account')])])).statusCode,200);
  const androidKeyRequest=(method:'POST'|'DELETE')=>app.inject({method,url:'/api/v1'+keyPath,headers:{
    authorization:'Bearer '+a.accessToken,
    'content-type':'application/x-www-form-urlencoded',
    'content-length':'0',
  }});
  const issued=await androidKeyRequest('POST');
  assert.equal(issued.statusCode,200,issued.body);
  const {key}=issued.json();
  assert.match(key,/^wkb_[A-Za-z0-9_-]{43}$/);
  const reopened=await call(a,'GET',keyPath);
  assert.deepEqual(reopened.json(),{active:true,key});
  assert.equal(reopened.headers['cache-control'],'no-store');
  assert.deepEqual((await call(b,'GET',keyPath)).json(),{active:false});
  const stored=(await pool.query('SELECT key_hash,encrypted_key FROM bill_api_keys WHERE user_id=$1',[a.user.id])).rows[0];
  assert.match(stored.key_hash,/^[a-f0-9]{64}$/);
  assert.ok(stored.encrypted_key);
  assert.ok(!stored.encrypted_key.includes(key));

  const page=await query(key,'/bills?limit=1');
  assert.equal(page.statusCode,200,page.body);
  assert.equal(page.headers['cache-control'],'no-store');
  assert.deepEqual(page.json().bills,[{id:'latest',amount:18,type:'expense',date:latest.value.date,note:'',categoryId:'food',
    categoryName:'餐饮',merchantName:'示例商户'}]);
  const next=await query(key,'/bills?cursor='+page.json().nextCursor);
  assert.deepEqual(next.json().bills.map((bill:any)=>bill.id),['income','earlier']);
  assert.equal(next.json().nextCursor,null);
  const filtered=await query(key,'/bills?from=2026-09-05&to=2026-09-05&type=income');
  assert.deepEqual(filtered.json().bills.map((bill:any)=>bill.id),['income']);
  for(const invalid of ['?from=2026-09-31','?from=2026-09-05&to=2026-09-04','?limit=101','?cursor=broken','?userId='+b.user.id]) {
    assert.equal((await query(key,'/bills'+invalid)).statusCode,400);
  }
  assert.equal((await query(key,'/sync/pull')).statusCode,401);
  assert.equal((await query(key,keyPath)).statusCode,401);
  assert.equal((await call({accessToken:key},'POST',keyPath)).statusCode,401);
  assert.equal((await call({accessToken:key},'POST','/sync/push',{deviceId:'test-device',epoch:1,operations:[]})).statusCode,401);

  await pool.query('UPDATE bill_api_keys SET encrypted_key=NULL WHERE user_id=$1',[a.user.id]);
  assert.deepEqual((await call(a,'GET',keyPath)).json(),{active:true});
  assert.equal((await query(key)).statusCode,200);

  const replacement=(await call(a,'POST',keyPath)).json().key;
  assert.notEqual(replacement,key);
  assert.deepEqual((await call(a,'GET',keyPath)).json(),{active:true,key:replacement});
  assert.equal((await query(key)).statusCode,401);
  assert.equal((await query(replacement)).statusCode,200);
  const revoked=await androidKeyRequest('DELETE');
  assert.equal(revoked.statusCode,200,revoked.body);
  assert.deepEqual(revoked.json(),{active:false});
  assert.equal((await query(replacement)).statusCode,401);
  const resetKey=(await call(a,'POST',keyPath)).json().key;
  const changed=await call(a,'POST','/auth/password',{currentPassword:'test-password-1234',newPassword:'new-test-password-1234'});
  assert.equal(changed.statusCode,200);
  assert.equal((await query(resetKey)).statusCode,401);
  assert.deepEqual((await call(changed.json(),'GET',keyPath)).json(),{active:false});

  const [concurrentKey,concurrentPassword]=await Promise.all([
    call(changed.json(),'POST',keyPath),
    call(changed.json(),'POST','/auth/password',{currentPassword:'new-test-password-1234',newPassword:'final-test-password-1234'}),
  ]);
  assert.equal(concurrentPassword.statusCode,200);
  if(concurrentKey.statusCode===200) assert.equal((await query(concurrentKey.json().key)).statusCode,401);
  else assert.equal(concurrentKey.statusCode,401);
  assert.deepEqual((await call(concurrentPassword.json(),'GET',keyPath)).json(),{active:false});
});

test('识别记录仅同步白名单字段并按字段合并',async()=>{
  const u=await account();
  const log={id:'capture-1',capturedAt:'2026-12-20T14:00:00Z',triggerType:'automatic',triggerRule:'payment-page',status:'processing',imagePath:'/private/device/capture.jpg',pageInfo:{visibleText:'secret'},responseBodyRaw:'secret'};
  const first=await push(u,[op([{kind:'captureLogs',id:log.id,value:log}])]);
  assert.equal(first.statusCode,400);
  const safe={id:log.id,capturedAt:log.capturedAt,triggerType:log.triggerType,triggerRule:log.triggerRule,status:log.status};
  assert.equal((await push(u,[op([{kind:'captureLogs',id:log.id,value:{...safe,summary:'识别中'}}])])).statusCode,400);
  assert.equal((await push(u,[op([{kind:'captureLogs',id:log.id,value:safe}])])).statusCode,200);
  const updated={...safe,status:'success',amount:28,triggerRule:'remembered-page'};
  const response=await push(u,[op([{kind:'captureLogs',id:log.id,value:updated,fields:['status','amount']}])]);
  assert.equal(response.statusCode,200,response.body);
  const page=(await call(u,'GET','/sync/pull?cursor=0')).json();
  assert.equal(page.supportsCaptureLogs,true);
  const record=page.changes.find((row:any)=>row.kind==='captureLogs').value;
  assert.equal(record.triggerRule,'payment-page');assert.equal(record.status,'success');assert.equal(record.amount,28);
  assert.ok(!('imagePath' in record));assert.ok(!('pageInfo' in record));assert.ok(!('responseBodyRaw' in record));
  assert.equal((await push(u,[op([{kind:'captureLogs',id:'bad',value:{id:'bad',capturedAt:'2026-12-20',triggerType:'automatic',triggerRule:'invalid',status:'failed'}}])])).statusCode,400);
  assert.equal((await push(u,[op([{kind:'captureLogs',id:'deleted',value:null}])])).statusCode,200);
  assert.equal((await call(u,'GET','/sync/pull?cursor=0')).json().changes.find((row:any)=>row.id==='deleted').value,null);
});

test('独立账户、RLS、非法用户参数与密钥加密',async()=>{
  const a=await account(),b=await account();
  assert.equal((await push(a,[op([tx('a')])])).statusCode,200);
  const response=await call(b,'GET','/sync/pull?cursor=0');
  assert.equal(response.statusCode,200);assert.equal(response.json().changes.length,0);
  const rows=await pool.query('SELECT * FROM records WHERE user_id=$1',[a.user.id]);assert.equal(rows.rowCount,0);
  assert.equal((await app.inject({method:'GET',url:'/api/v1/sync/pull'})).statusCode,401);
  assert.equal((await call(a,'POST','/sync/push',{userId:b.user.id,deviceId:'x',epoch:1,operations:[]})).statusCode,400);
  const config={apiKey:'sensitive-key',baseUrl:'https://example.com',modelName:'test',timeoutMs:30000,capturePrompt:'prompt'};
  assert.equal((await push(a,[op([{kind:'llmConfig',id:'singleton',value:config}])])).statusCode,200);
  await transaction(pool,a.user.id,async db=>{
    const stored=(await db.query("SELECT value FROM records WHERE kind='llmConfig' AND user_id=$1",[a.user.id])).rows[0].value;
    assert.ok(stored.encrypted);assert.ok(!JSON.stringify(stored).includes('sensitive-key'));
  });
});
test('事务遇到死锁后有限重试并重新执行完整事务',async()=>{
  let attempts=0,rollbacks=0,releases=0;
  const fakePool={connect:async()=>({
    query:async(sql:string)=>{if(sql==='ROLLBACK')rollbacks++;return {rows:[]};},
    release:()=>{releases++;},
  })} as any;
  const result=await transaction(fakePool,'test-user',async()=>{
    attempts++;
    if(attempts===1) throw Object.assign(new Error('deadlock'),{code:'40P01'});
    return 'committed';
  });
  assert.equal(result,'committed');assert.equal(attempts,2);
  assert.equal(rollbacks,1);assert.equal(releases,2);
});

test('重试幂等、不同记录合并、最后提交覆盖、删除标记',async()=>{
  const u=await account(),operation=op([tx('one',10)]);
  const first=await push(u,[operation]);assert.equal(first.statusCode,200);
  const repeat=await push(u,[operation]);assert.equal(repeat.json().revision,first.json().revision);
  await push(u,[op([tx('two',20)])]);await push(u,[op([tx('one',30)])]);
  const changes=(await call(u,'GET','/sync/pull?cursor=0')).json().changes;
  assert.equal(changes.length,2);assert.equal(changes.find((c:any)=>c.id==='one').value.amount,30);
  await push(u,[op([{kind:'transactions',id:'one',value:null}])]);
  assert.equal((await call(u,'GET','/sync/pull?cursor=0')).json().changes.find((c:any)=>c.id==='one').value,null);
  assert.equal((await push(u,[{...operation,changes:[tx('one',99)]}])).statusCode,409);
});

test('并发重放同一操作只写入一次并返回相同 revision',async()=>{
  const u=await account(),operation=op([tx('concurrent-retry')]);
  const [first,retry]=await Promise.all([push(u,[operation]),push(u,[operation])]);
  assert.equal(first.statusCode,200,first.body);assert.equal(retry.statusCode,200,retry.body);
  assert.equal(first.json().revision,retry.json().revision);
  const changes=(await call(u,'GET','/sync/pull?cursor=0')).json().changes;
  assert.equal(changes.filter((row:any)=>row.id==='concurrent-retry').length,1);
});

test('大账本按数据库游标分页，并测量首屏和小批次同步耗时',async()=>{
  const u=await account();
  await transaction(pool,u.user.id,async db=>{
    await db.query(`INSERT INTO records(user_id,kind,id,value,revision)
      SELECT $1,'transactions','large-'||lpad(n::text,5,'0'),jsonb_build_object('id','large-'||n),n
      FROM generate_series(1,12000) AS n`,[u.user.id]);
    await db.query('UPDATE wallets SET revision=12000 WHERE user_id=$1',[u.user.id]);
  });
  const pushStarted=performance.now();
  const response=await push(u,[op([tx('after-large-ledger')])],1);
  const pushDuration=performance.now()-pushStarted;
  assert.equal(response.statusCode,200,response.body);
  assert.ok(Number.isFinite(pushDuration));
  const pullStarted=performance.now();
  const initial=await call(u,'GET','/sync/pull?cursor=0&epoch=1');
  const pullDuration=performance.now()-pullStarted;
  assert.equal(initial.statusCode,200,initial.body);
  assert.equal(initial.json().changes.length,500);
  console.info(`大账本同步耗时：push=${pushDuration.toFixed(1)}ms，pull=${pullDuration.toFixed(1)}ms，records=12000`);
  let cursor=0,count=0,pages=0;
  do {
    const page=await call(u,'GET','/sync/pull?cursor='+cursor+'&epoch=1');
    assert.equal(page.statusCode,200,page.body);
    const body=page.json();
    assert.equal(body.changes.length,Math.min(500,12001-count));
    assert.ok(body.changes.every((row:any,index:number)=>index===0||row.revision>body.changes[index-1].revision));
    count+=body.changes.length;pages++;
    if(body.hasMore) assert.ok(body.nextCursor>cursor);
    cursor=body.nextCursor;
    if(!body.hasMore) break;
  } while(pages<30);
  assert.equal(count,12001);assert.equal(pages,25);
});
test('美股持仓和美元交易通过协议校验',async()=>{
  const u=await account();
  const holding={id:'us-h',assetType:'stock',code:'BRK.B',market:'us',currency:'USD',name:'伯克希尔',shares:2,costAmount:900,createdAt:'2026-09-04',updatedAt:'2026-09-04'};
  const trade={id:'us-t',holdingId:'us-h',assetType:'stock',code:'BRK.B',name:'伯克希尔',currency:'USD',tradeType:'buy',source:'manual',status:'completed',shares:2,amount:900,price:450,occurredAt:'2026-09-04',createdAt:'2026-09-04'};
  const response=await push(u,[op([
    {kind:'assetHoldings',id:'us-h',value:holding},
    {kind:'assetTradeRecords',id:'us-t',value:trade},
  ],'seed')]);
  assert.equal(response.statusCode,200,response.body);
  const rows=(await call(u,'GET','/sync/pull?cursor=0')).json().changes;
  assert.equal(rows.find((row:any)=>row.id==='us-h').value.currency,'USD');
  assert.equal(rows.find((row:any)=>row.id==='us-t').value.code,'BRK.B');
});
test('已删除持仓的历史交易可补全展示字段',async()=>{
  const u=await account();
  const holding={id:'deleted-h',assetType:'fund',code:'021000',market:'fund',name:'基金',shares:1,costAmount:1,createdAt:'2026-09-04',updatedAt:'2026-09-04'};
  const pending={id:'pending-t',holdingId:'deleted-h',assetType:'fund',code:'021000',name:'基金',tradeType:'recurring',source:'recurring',status:'pending',shares:0,amount:50,price:0,occurredAt:'2026-09-04',createdAt:'2026-09-04'};
  assert.equal((await push(u,[op([
    {kind:'assetHoldings',id:'deleted-h',value:holding},
    {kind:'assetTradeRecords',id:'pending-t',value:pending},
  ],'seed')])).statusCode,200);
  assert.equal((await push(u,[op([{kind:'assetHoldings',id:'deleted-h',value:null}])])).statusCode,200);
  const updated={...pending,currency:'CNY'};
  const response=await push(u,[op([{kind:'assetTradeRecords',id:'pending-t',value:updated,fields:['currency']}])]);
  assert.equal(response.statusCode,200,response.body);
  const rows=(await call(u,'GET','/sync/pull?cursor=0')).json().changes;
  assert.equal(rows.find((row:any)=>row.id==='pending-t').value.currency,'CNY');
  assert.equal(rows.find((row:any)=>row.id==='pending-t').value.status,'pending');
  // 新增输入方式和后续展示字段均不能再次结算这条孤立历史记录。
  for(const [field,value] of [['inputMode','amount'],['displayNote','历史记录']]) {
    const result=await push(u,[op([{kind:'assetTradeRecords',id:'pending-t',value:{...updated,[field]:value},fields:[field]}])]);
    assert.equal(result.statusCode,200,result.body);
    const retry=await call(u,'GET','/sync/pull?cursor=0');
    const record=retry.json().changes.find((row:any)=>row.id==='pending-t').value;
    assert.equal(record[field],value);
    assert.equal(record.status,'pending');
  }
  // 真正的待确认 -> 已结算仍须检查持仓，不能靠展示字段绕过。
  const settlement=await push(u,[op([{kind:'assetTradeRecords',id:'pending-t',
    value:{...updated,status:'completed',inputMode:'shares',shares:1,price:50},fields:['status','shares','price','inputMode']}])]);
  assert.equal(settlement.statusCode,409);
  assert.equal(settlement.json().details.code,'HOLDING_DELETED');
});
test('周期重复执行和投资结算只记一次，独立买入累加',async()=>{
  const u=await account();
  const holding={id:'h',assetType:'fund',code:'000001',market:'fund',name:'基金',shares:10,costAmount:100,createdAt:'2026-09-04',updatedAt:'2026-09-04'};
  await push(u,[op([{kind:'assetHoldings',id:'h',value:holding}],'seed')]);
  const trade=(id:string)=>({kind:'assetTradeRecords',id,value:{id,holdingId:'h',assetType:'fund',code:'000001',name:'基金',tradeType:'buy',source:'manual',status:'completed',shares:2,amount:20,price:10,occurredAt:'2026-09-04',createdAt:'2026-09-04'}});
  const changes=[{kind:'assetHoldings',id:'h',value:{...holding,shares:12,costAmount:120},fields:['shares','costAmount']},trade('t1')];
  assert.equal((await push(u,[op(changes)])).statusCode,200);
  await push(u,[op(changes)]);await push(u,[op([{...changes[0]},trade('t2')])]);
  await push(u,[op([tx('recurring:rule:2026-09-04')])]);await push(u,[op([tx('recurring:rule:2026-09-04',999)])]);
  const rows=(await call(u,'GET','/sync/pull?cursor=0')).json().changes;
  assert.equal(rows.find((r:any)=>r.kind==='assetHoldings').value.shares,14);
  assert.equal(rows.find((r:any)=>r.id.startsWith('recurring:')).value.amount,10);
  const invalid=trade('sell');invalid.value.tradeType='sell';invalid.value.shares=100;
  assert.equal((await push(u,[op([tx('rollback'),invalid])])).statusCode,409);
  assert.ok(!(await call(u,'GET','/sync/pull?cursor=0')).json().changes.some((r:any)=>r.id==='rollback'));
});
test('覆盖版本检查、整体替换、旧设备拦截及丢失响应后重试',async()=>{
  const u=await account();await push(u,[op([tx('before')])]);
  let state=(await call(u,'GET','/sync/pull?cursor=0')).json();
  const body={id:randomUUID(),epoch:1,revision:state.revision,data:{transactions:[tx('restored',80).value]}};
  await push(u,[op([tx('concurrent')])]);
  assert.equal((await call(u,'POST','/backup/restore',body)).statusCode,409);
  state=(await call(u,'GET','/sync/pull?cursor=0')).json();body.revision=state.revision;
  const restored=await call(u,'POST','/backup/restore',body);assert.equal(restored.statusCode,200,restored.body);
  assert.equal(restored.json().epoch,2);
  assert.equal((await call(u,'POST','/backup/restore',body)).json().epoch,2);
  assert.equal((await push(u,[op([tx('old-device')])])).statusCode,409);
  state=(await call(u,'GET','/sync/pull?cursor=0')).json();
  assert.deepEqual(state.changes.filter((r:any)=>r.value).map((r:any)=>r.id),['restored']);
  await transaction(pool,u.user.id,async db=>{
    assert.equal((await db.query('SELECT count(*) FROM recovery_backups WHERE user_id=$1',[u.user.id])).rows[0].count,'1');
  });
});
test('批次格式错误整体回滚、分页无遗漏',async()=>{
  const u=await account();
  const bad=tx('bad');bad.value.amount=-2;
  assert.equal((await push(u,[op([tx('good'),bad])])).statusCode,400);
  assert.equal((await call(u,'GET','/sync/pull?cursor=0')).json().changes.length,0);
  assert.equal((await push(u,[op(Array.from({length:620},(_,i)=>tx('tx'+i)))])).statusCode,200);
  const first=(await call(u,'GET','/sync/pull?cursor=0')).json();
  assert.equal(first.changes.length,500);assert.equal(first.hasMore,true);
  const second=(await call(u,'GET','/sync/pull?cursor='+first.nextCursor+'&epoch=1')).json();
  assert.equal(second.changes.length,120);assert.equal(second.hasMore,false);
});
test('刷新会话、修改密码撤销旧会话',async()=>{
  const u=await account(),old=u.accessToken;
  const refreshed=await call(u,'POST','/auth/refresh',{refreshToken:u.refreshToken});
  assert.equal(refreshed.statusCode,200);u.accessToken=refreshed.json().accessToken;
  const changed=await call(u,'POST','/auth/password',{currentPassword:'test-password-1234',newPassword:'new-password-1234'});
  assert.equal(changed.statusCode,200);
  assert.equal((await call({...u,accessToken:old},'GET','/sync/pull')).statusCode,401);
  assert.equal((await call(u,'GET','/sync/pull')).statusCode,401);
});

test('更正交易金额不重放结算，删除待成交交易后忽略迟到的结算',async()=>{
  const u=await account();
  const holding={id:'cash-h',assetType:'fund',code:'000001',market:'fund',name:'测试基金',
    shares:10,costAmount:100,createdAt:'2026-09-04',updatedAt:'2026-09-04'};
  const completed={id:'cash-completed',holdingId:holding.id,assetType:'fund',code:'000001',name:'测试基金',
    tradeType:'buy',source:'manual',status:'completed',shares:2,amount:20,price:10,
    occurredAt:'2026-09-04',createdAt:'2026-09-04'};
  const pending={...completed,id:'cash-pending',status:'pending',shares:0,price:0};
  assert.equal((await push(u,[op([
    {kind:'assetHoldings',id:holding.id,value:holding},
    {kind:'assetTradeRecords',id:completed.id,value:completed},
    {kind:'assetTradeRecords',id:pending.id,value:pending},
  ],'seed')])).statusCode,200);
  assert.equal((await push(u,[op([
    {kind:'assetTradeRecords',id:completed.id,value:{...completed,cashAmount:19},fields:['cashAmount']},
    {kind:'assetTradeRecords',id:pending.id,value:{...pending,cashVoided:true},fields:['cashVoided']},
  ])])).statusCode,200);
  assert.equal((await push(u,[op([
    {kind:'assetHoldings',id:holding.id,value:{...holding,shares:12,costAmount:120},fields:['shares','costAmount']},
    {kind:'assetTradeRecords',id:pending.id,value:{...pending,status:'completed',shares:2,price:10},fields:['status','shares','price']},
  ])])).statusCode,200);
  const changes=(await call(u,'GET','/sync/pull?cursor=0')).json().changes;
  assert.equal(changes.find((row:any)=>row.id===holding.id).value.shares,10);
  assert.equal(changes.find((row:any)=>row.id===completed.id).value.cashAmount,19);
  assert.equal(changes.find((row:any)=>row.id===pending.id).value.status,'pending');
  assert.equal(changes.find((row:any)=>row.id===pending.id).value.cashVoided,true);
});

test('截图首次建仓时只保存一份持仓和一条买入交易',async()=>{
  const u=await account();
  const holding={id:'first-capture-h',assetType:'fund',code:'000001',market:'fund',name:'测试基金',
    shares:2,costAmount:20,createdAt:'2026-09-04',updatedAt:'2026-09-04'};
  const trade={id:'first-capture-t',holdingId:holding.id,assetType:'fund',code:'000001',name:'测试基金',
    tradeType:'buy',source:'manual',status:'completed',shares:2,amount:20,price:10,
    occurredAt:'2026-09-04',createdAt:'2026-09-04'};
  const changes=[{kind:'assetHoldings',id:holding.id,value:holding},{kind:'assetTradeRecords',id:trade.id,value:trade}];
  assert.equal((await push(u,[op(changes)])).statusCode,200);
  let rows=(await call(u,'GET','/sync/pull?cursor=0')).json().changes;
  assert.equal(rows.find((row:any)=>row.id===holding.id).value.shares,2);
  assert.equal(rows.find((row:any)=>row.id===holding.id).value.costAmount,20);
  assert.equal(rows.find((row:any)=>row.id===trade.id).value.amount,20);
  assert.equal((await push(u,[op(changes)])).statusCode,200);
  rows=(await call(u,'GET','/sync/pull?cursor=0')).json().changes;
  assert.equal(rows.find((row:any)=>row.id===holding.id).value.shares,2);
  assert.equal(rows.filter((row:any)=>row.kind==='assetTradeRecords').length,1);
});

test('财务只读授权隔离、撤销、改密与真实 HTTP 入口', async () => {
  const a = await account(), b = await account();
  const issue = async (user:any) => (await call(user,'POST','/bill-api-key')).json().key;
  const read = (accessToken:string, path='/finance/summary') => call({accessToken},'GET',path);
  const key = await issue(a);
  assert.ok(/^wkb_[A-Za-z0-9_-]{43}$/.test(key));
  for (const method of ['GET','POST','DELETE']) {
    assert.equal((await call(a,method,'/finance-api-key')).statusCode,404);
  }
  assert.equal((await app.inject({method:'GET',url:'/api/v1/finance/summary'})).statusCode,401);
  for (const invalid of [a.accessToken,'wkb_'+'a'.repeat(43),'wkf_'+key.slice(4)]) {
    assert.equal((await read(invalid)).statusCode,401);
  }
  // 升级及只有摘要的历史密钥都无需重新签发。
  await pool.query('UPDATE bill_api_keys SET encrypted_key=NULL WHERE user_id=$1',[a.user.id]);
  await pool.query(migration);
  for (const path of ['/bills','/finance/summary','/finance/bills','/finance/holdings','/finance/trades',
    '/finance/recurring','/finance/plans','/finance/performance','/finance/categories','/finance/investment-bills']) {
    assert.equal((await read(key,path)).statusCode,200,path);
  }
  for (const path of ['/sync/pull','/bill-api-key']) assert.equal((await read(key,path)).statusCode,401);
  for (const path of ['/sync/push','/sync/finance-quotes','/backup/restore','/auth/password','/bill-api-key']) {
    assert.equal((await call({accessToken:key},'POST',path,{})).statusCode,401);
  }
  assert.equal((await call({accessToken:key},'DELETE','/bill-api-key')).statusCode,401);
  assert.equal((await call({accessToken:key},'POST','/finance/summary',{})).statusCode,404);
  assert.equal((await push(a,[op([tx('only-a')])])).statusCode,200);
  const other = await issue(b);
  assert.deepEqual((await read(other,'/finance/bills')).json().items,[]);
  assert.equal((await read(other)).json().expense.count,0);
  for (const path of ['/finance/bills?userId='+a.user.id,'/finance/summary?account=x','/finance/trades?limit=101',
    '/finance/bills?cursor=x','/finance/bills?from=2026-12-01&to=2026-01-01']) {
    assert.equal((await read(other,path)).statusCode,400);
  }
  const origin = await app.listen({host:'127.0.0.1',port:0});
  const response = await fetch(origin+'/api/v1/finance/bills?limit=1',{headers:{
    'User-Agent':'Dot-Wallet-ReadOnly-Check/1.0', Authorization:'Bearer '+key,
  }});
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal((await response.json() as any).items[0].id,'only-a');
  const replacement = await issue(a);
  assert.equal((await read(key)).statusCode,401);
  assert.equal((await read(key,'/bills')).statusCode,401);
  assert.equal((await read(replacement,'/bills')).statusCode,200);
  assert.equal((await read(replacement)).statusCode,200);
  assert.equal((await call(a,'DELETE','/bill-api-key')).statusCode,200);
  assert.equal((await read(replacement)).statusCode,401);
  assert.equal((await read(replacement,'/bills')).statusCode,401);
  const last = await issue(a);
  assert.equal((await call(a,'POST','/auth/password',{currentPassword:'test-password-1234',newPassword:'replacement-password'})).statusCode,200);
  assert.equal((await read(last)).statusCode,401);
  assert.equal((await read(other)).statusCode,200);
});

test('财务汇总与明细按时间结算、原币估值、缺失状态和字段白名单', async () => {
  const a = await account(), b = await account();
  const key = (await call(a,'POST','/bill-api-key')).json().key;
  const get = async (path='summary') => {
    const result = await call({accessToken:key},'GET','/finance/'+path);
    assert.equal(result.statusCode,200,path);
    assert.ok(!/private|apiKey|captureLogs|llmConfig|appSettings|encrypted|pickupCode/.test(result.body));
    return result.json();
  };
  assert.equal((await get()).totalAssetsCny,null);
  const at = '2026-01-03T12:00:00Z', day = '2026-01-02';
  const row = (kind:string,id:string,fields:any) => ({kind,id,value:{id,...fields,apiKey:'private'}});
  const trade = (id:string,fields:any) => row('assetTradeRecords',id,{holdingId:'us',assetType:'stock',name:'test',
    code:'ABC',tradeType:'buy',source:'manual',shares:2,amount:20,price:10,occurredAt:day,createdAt:at,...fields});
  const bill = (id:string,fields:any) => row('transactions',id,{...tx(id).value,createdAt:at,pickupCode:'private',...fields});
  const changes = [
    row('appSettings','singleton',{expenseAverageMonths:1,fundQuoteSource:'sina',cashBalanceSetting:{amount:1000,setAt:day+'T00:00:00Z'}}),
    row('llmConfig','singleton',{baseUrl:'private',modelName:'private',timeoutMs:2000,capturePrompt:'private'}),
    row('categories','food',{name:'餐饮',icon:'private',color:'red',type:'expense'}),
    bill('food',{merchantName:'测试'}),bill('salary',{type:'income',amount:100}),bill('old',{createdAt:day+'T00:00:00Z'}),bill('untimed',{createdAt:undefined,type:'income',amount:2}),
    bill('buy',{}),bill('link',{assetTradeId:'sell'}),bill('legacy',{type:'income',categoryId:'investment'}),
    row('assetHoldings','us',{assetType:'stock',market:'us',code:'ABC',name:'test',shares:2,costAmount:20,createdAt:at,updatedAt:at}),
    row('assetHoldings','cn',{assetType:'fund',market:'fund',code:'123456',name:'test',shares:5,costAmount:6,createdAt:at,updatedAt:at}),
    trade('buy',{}),trade('sell',{tradeType:'sell',cashAmount:7}),trade('pending',{status:'pending'}),
    trade('void',{cashVoided:true}),trade('zero',{cashAmount:0}),trade('past',{settledAt:day+'T00:00:00Z'}),
    trade('auto',{tradeType:'recurring',source:'recurring',holdingId:'cn',code:'123456',assetType:'fund',amount:5}),
    row('assetRecurringPlans','plan',{holdingId:'cn',amount:5,frequency:'monthly',startDate:day,nextDueDate:day,enabled:true,createdAt:at,updatedAt:at}),
    row('recurringProfiles','rent',{amount:12,type:'expense',frequency:'monthly',categoryId:'food',note:'',startDate:day,nextDueDate:day}),
    {kind:'assetPerformanceHistory',id:day,value:{date:day,marketValue:999,costAmount:1,totalProfit:998,totalProfitRate:1,
      dailyProfit:1,dailyProfitRate:1,benchmarkName:'test',benchmarkChangePercent:1,capturedAt:at,period:'week',apiKey:'private'}},
  ];
  assert.equal((await push(a,[op(changes,'seed')])).statusCode,200);
  const first = await get();
  assert.deepEqual(first.cash,{CNY:1085,USD:-13});
  assert.equal(first.expense.amount,20);
  assert.equal(first.income.amount,102);
  assert.equal(first.excludedUndatedBills,1);
  assert.equal(first.valuation.missingPrices,2);
  assert.equal(first.totalAssetsCny,null);
  const upload = (quotes:any[],epoch=1) => call(a,'POST','/sync/finance-quotes',{epoch,quotes});
  const q = {assetType:'stock',code:'ABC',price:15,periodEnd:day,quoteDate:day,syncedAt:at};
  assert.equal((await upload([{...q,raw:'private'}])).statusCode,400);
  assert.equal((await upload([q],2)).statusCode,409);
  assert.equal((await upload([q,{...q,assetType:'fund',code:'123456',price:2}])).json().updated,2);
  assert.equal((await get()).marketValueCny,null);
  assert.equal((await upload([{...q,assetType:'index',code:'USDCNY',price:7}])).json().updated,1);
  assert.equal((await upload([{...q,price:1,syncedAt:day+'T00:00:00Z'}])).json().updated,0);
  const s = await get();
  assert.equal(s.cashCny,994);
  assert.equal(s.marketValueCny,220);
  assert.equal(s.costCny,146);
  assert.equal(s.totalAssetsCny,1214);
  assert.equal(s.usdCny.quoteDate,day);
  assert.ok(s.ledgerUpdatedAt);
  const holdings = (await get('holdings')).items;
  assert.equal(holdings.find((h:any)=>h.id==='us').marketValue,30);
  assert.equal(holdings.find((h:any)=>h.id==='cn').marketValueCny,10);
  for (const page of ['categories','plans','performance','recurring','trades?type=recurring&from='+day]) {
    assert.equal((await get(page)).items.length,1);
  }
  assert.equal((await get('investment-bills')).items.length,3);
  const page = await get('bills?type=expense&limit=1');
  assert.ok(page.nextCursor);
  const next = await get('bills?type=expense&cursor='+page.nextCursor);
  assert.equal(next.items[0].categoryName,'餐饮');
  assert.equal(next.items[0].merchantName,'测试');
  assert.equal(next.nextCursor,null);
  assert.equal((await call(a,'GET','/sync/pull')).json().financeQuotesEnabled,true);
  assert.equal((await call(b,'GET','/sync/pull')).json().financeQuotesEnabled,false);
  assert.equal(await transaction(pool,b.user.id,async db=>(await db.query('SELECT 1 FROM finance_quotes WHERE user_id=$1',[a.user.id])).rowCount),0);
  await call(a,'DELETE','/bill-api-key');
  assert.equal((await upload([q])).json().updated,0);
  assert.equal(await transaction(pool,a.user.id,async db=>(await db.query('SELECT 1 FROM finance_quotes')).rowCount),0);
});
