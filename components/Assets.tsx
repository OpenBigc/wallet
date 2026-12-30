import { computed, signal, Storage, Text, View } from 'nsh';
import { Line, Grid, Plot } from 'nsh/base/plot';
import { buildAssetHoldingDistribution, buildAssetPositions, buildAssetSummary, convertAssetPositionsToCny, getAssetDisplayName, getLastCompletedWeekEnd, getUsdCnyRate, mergeAssetHoldingDistribution, aggregateWeeklyPerformanceHistory } from '../services/assetEngine';
import { inferAssetCurrency, inferAssetMarket, isDelayedSettlementFund, normalizeAssetCode } from '../services/assetBasics';
import { calculateCashBalance, getAssetTradeCashAmount } from '../services/cashBalance';
import { createAssetTrade } from '../services/assetTransactions';
import { calculateWealthFreedom } from '../services/wealthFreedom';
import { apply, editHolding, filterHolding, go, now, quotes, quoteStatus, report, run, save, selectedHolding, selectedId, today, uid, wallet } from '../services/session';
import { deleteNativeAssetHolding, deleteNativeAssetRecurringPlan, saveNativeAssetHolding, saveNativeAssetRecurringPlan, syncNativeAssetQuotes, updateNativeAssetTradeCash } from '../services/walletStore';
import { importHoldings } from '../services/importHoldings';
import { confirm, toast } from '../services/host';
import { linkTradeInputs, type TradeInputField } from './Analysis';
import { external } from './Bills';
import { Button, Choice, Day, Donut, Field, LineItem, Segmented, card, row, muted, title, money } from './UI';
import type { AssetHolding, AssetRecurringFrequency, AssetTradeRecord } from '../types';

const positions = () => buildAssetPositions(wallet().assetHoldings, wallet().assetQuoteCache);
const rate = () => getUsdCnyRate(wallet().assetQuoteCache);
const convert = () => convertAssetPositionsToCny(positions().filter(p => (p.quote?.price ?? 0) > 0), rate());
const cash = () => calculateCashBalance(wallet().transactions, wallet().assetTradeRecords, wallet().appSettings.cashBalanceSetting);
const percent = (value: number) => `${value.toFixed(2)}%`;
const hidden = signal(true);
const sortModes = { default: '默认', value: '市值', profit: '收益', rate: '收益率', type: '类型', custom: '自定义' };
const sort = signal<keyof typeof sortModes>('default');
const order = signal<string[]>([]);
const weekEnd = () => wallet().assetQuoteCache.find(q => q.assetType === 'index' && q.code === '000001')?.periodEnd || getLastCompletedWeekEnd();
const weekly = () => aggregateWeeklyPerformanceHistory(wallet().assetPerformanceHistory, weekEnd());
const descending = signal(true);
export async function restoreDisplay() {
  hidden.set(await Storage.getItem('hideAssetAmounts') === 'true');
  const saved = await Storage.getItem('sort');
  if (saved && Object.hasOwn(sortModes, saved)) sort.set(saved as keyof typeof sortModes);
  const ids: unknown = JSON.parse(await Storage.getItem('holdingOrder') || '[]');
  if (Array.isArray(ids) && ids.every(id => typeof id === 'string')) order.set(ids);
  descending.set(await Storage.getItem('descending') !== 'false');
}
const mask = (value: string) => hidden() ? '••••' : value;
async function details(open: () => void) {
  if (!hidden() || await confirm('临时显示详情中的金额？')) open();
}
export function Assets() {
  const converted = computed(convert), all = computed(positions), summary = computed(() => buildAssetSummary(converted()));
  const balance = computed(cash);
  const total = () => summary().totalMarketValue + (balance()?.CNY ?? 0) + (balance()?.USD ?? 0) * rate();
  const fire = computed(() => calculateWealthFreedom(total(), external(), wallet().appSettings.expenseAverageMonths));
  const distribution = computed(() => buildAssetHoldingDistribution(converted()));
  const grouped = signal<'group'|'all'>('group');
  const slices = computed(() => grouped() === 'group' ? mergeAssetHoldingDistribution(distribution()) : distribution());
  const sorted = computed(() => {
    const cny = new Map(converted().map(p => [p.holding.id, p]));
    if (sort() === 'default') return all();
    const rank = new Map(order().map((id, i) => [id, i]));
    const kind = (h: AssetHolding) => h.assetType === 'fund' ? 0 : h.market === 'us' ? 2 : 1;
    return [...all()].sort((a, b) => {
      if (sort() === 'custom') return (rank.get(a.holding.id) ?? rank.size) - (rank.get(b.holding.id) ?? rank.size);
      const x = cny.get(a.holding.id), y = cny.get(b.holding.id);
      const delta = sort() === 'type' ? kind(b.holding) - kind(a.holding) : sort() === 'profit' ? (x?.profit ?? 0) - (y?.profit ?? 0)
        : sort() === 'rate' ? a.profitRate - b.profitRate : (x?.marketValue ?? 0) - (y?.marketValue ?? 0);
      return descending() ? -delta : delta;
    });
  });
  function move(index: number, step: number) {
    const ids = sorted().map(p => p.holding.id), next = index + step;
    if (next < 0 || next >= ids.length) return;
    [ids[index], ids[next]] = [ids[next], ids[index]];
    order.set(ids);
    return Storage.setItem('holdingOrder', JSON.stringify(ids));
  }
  const latest = computed(() => weekly().find(h => h.date === weekEnd()));
  return <View class="gap-3">
    <View class={card}>
      <View class={row}><Text class="flex-1 text-sm text-zinc-500">总资产</Text><View role="button" accessibilityLabel={hidden()?'显示金额':'隐藏金额'} class="h-11 w-11 items-center justify-center" onPress={async()=>{hidden.set(!hidden());await Storage.setItem('hideAssetAmounts',String(hidden()));}}><Text class="text-xl text-zinc-600">{hidden()?'◉':'◎'}</Text></View><Text class="text-xs text-zinc-500">{quoteStatus()||''}</Text></View>
      <Text class="text-[clamp(1.75rem,8vw,2.5rem)] leading-tight tracking-tight font-bold text-zinc-950">{mask(money(total()))}</Text>
      {converted().length < all().length || (balance()?.USD && !rate()) ? <Text class={muted}>部分资产未计入</Text> : null}
      <View class="flex-row gap-4 py-3"><View class="flex-1"><Text class={muted}>持有收益</Text><Text class="mt-1 text-lg font-semibold" style={{color:summary().totalProfit>=0?'#b91c1c':'#047857'}}>{mask(`${summary().totalProfit>=0?'+':''}${money(summary().totalProfit)}`)}</Text><Text class={muted}>{mask(percent(summary().totalProfitRate))}</Text></View><View role="button" accessibilityLabel="周收益" class="flex-1 border-l border-zinc-200 pl-4" onPress={()=>details(()=>go('收益分析'))}><Text class={muted}>周收益 {weekEnd().slice(5).replace('-','/')}</Text><Text class="mt-1 text-lg font-semibold" style={{color:(latest()?.dailyProfit??0)>=0?'#b91c1c':'#047857'}}>{mask(latest()?`${latest()!.dailyProfit>=0?'+':''}${money(latest()!.dailyProfit)}`:'暂无')}</Text>{latest()?<Text class={muted}>{mask(percent(latest()!.dailyProfitRate))}</Text>:null}</View></View>
      <View class="mt-2 border-t border-zinc-200"><LineItem label="现金余额" value={mask(balance()?money(balance()!.CNY):'未设置')} detail={balance()?.USD?mask(`${money(balance()!.USD,true)} · USD/CNY ${rate()||'暂无'}`):''} press={()=>details(()=>go('现金余额'))}/></View>
    </View>
    <View class="rounded-2xl border border-zinc-200 bg-zinc-50 px-3 py-3"><View class="flex-row items-center"><Text class="flex-1 text-sm font-semibold text-zinc-950">财务自由 FIRE</Text><Text class="text-sm font-semibold">{mask(fire().fireProgressPercent===null?'暂无':percent(fire().fireProgressPercent!))}</Text></View>
      {!hidden()&&fire().fireProgressPercent!==null?<View class="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-200"><View class="h-full rounded-full bg-zinc-900" style={{width:`${Math.min(100,fire().fireProgressPercent!)}%`}}/></View>:null}
      <Text class={`mt-2 text-xs text-zinc-600 ${!hidden()?'':'hidden'}`}>目标资产 {fire().fireTargetAssets?money(fire().fireTargetAssets!):'暂无'}　日均支出 {money(fire().avgDailyExpense)}</Text>
    </View>
    <View class="grid grid-cols-4 gap-2">
      {[{label:'添加资产',icon:'＋',fn:()=>editHolding(),primary:true},{label:'交易记录',icon:'▤',fn:()=>details(()=>{filterHolding.set('');go('交易记录');})},{label:'截图导入',icon:'▧',fn:()=>run(importHoldings)},{label:'定投管理',icon:'◷',fn:()=>details(()=>{selectedId.set('');go('定投计划');})}].map(a=><View role="button" accessibilityLabel={a.label} onPress={()=>Promise.resolve(a.fn()).catch(report)} class={`h-16 rounded-xl items-center justify-center gap-1 ${a.primary?'bg-zinc-950':'bg-zinc-100'}`}><Text class={`text-lg ${a.primary?'text-white':'text-zinc-950'}`}>{a.icon}</Text><Text class={`text-[11px] ${a.primary?'text-white':'text-zinc-950'}`}>{a.label}</Text></View>)}
    </View>
    <View class={card}>
      <View class="flex-row items-center"><Text class="flex-1 text-base font-semibold text-zinc-950">我的持仓 <Text class="text-sm font-normal text-zinc-500">{all().length}</Text></Text>{all().length>1?<View role="button" accessibilityLabel="持仓排序" class="px-2" onPress={()=>sort.set(sort()==='custom'?'default':'custom')}><Text class="text-xs text-zinc-500">{sortModes[sort()]}　⌄</Text></View>:null}</View>
      {sort()==='custom'&&all().length>1?<View class={row}><Button small label="默认排序" press={()=>sort.set('default')}/><Button small label="调整" primary press={()=>sort.set('custom')}/></View>:null}
      {!all().length ? <Text class={muted}>暂无持仓</Text> : null}
      {sorted().map((p, index) => {
        const usd = p.holding.market === 'us', quoted = (p.quote?.price ?? 0) > 0;
        const value = converted().find(c => c.holding.id === p.holding.id)?.marketValue;
        return <View class="border-t border-zinc-200"><View role="button" class="grid grid-cols-3 items-center gap-2 py-3" onPress={()=>details(()=>editHolding(p.holding))}>
          <View class="gap-1"><Text class="text-sm font-semibold text-zinc-950">{getAssetDisplayName(p.holding,p.quote)}</Text><Text class="text-xs text-zinc-500">{p.holding.market==='us'?'美股':p.holding.assetType==='fund'?'基金':'A股'} {p.holding.market==='us'?'':p.holding.code}</Text></View>
          <View class="items-end gap-1"><Text class="text-sm font-semibold text-zinc-950">{mask(quoted?money(p.marketValue,usd):'暂无')}</Text><Text class="text-xs text-zinc-500">{mask(value&&total()>0?`${(value/total()*100).toFixed(1)}%`:quoted?'暂无':'')}</Text></View>
          <View class="items-end gap-1"><Text class="text-sm font-semibold" style={{color:p.profit>=0?'#b91c1c':'#047857'}}>{mask(quoted?`${p.profit>=0?'+':''}${money(p.profit,usd)}`:'暂无')}</Text><Text class="text-xs" style={{color:p.profitRate>=0?'#b91c1c':'#047857'}}>{mask(quoted?percent(p.profitRate):'')}</Text></View>
        </View>
          {sort() === 'custom' && sorted().length > 1 ? <View class={row}>
            {index > 0 ? <Button small label="上移" press={() => move(index, -1)} /> : null}
            {index < sorted().length - 1 ? <Button small label="下移" press={() => move(index, 1)} /> : null}
          </View> : null}</View>;
      })}
    </View>
    {!hidden() && slices().length ? <View class={card}>
      <Text class={title}>持仓分布</Text><Choice values={{ group: '合并', all: '明细' }} selected={grouped()} change={v => grouped.set(v)} />
      <Donut items={slices()} />{slices().map(d => <LineItem label={d.name} color={d.color} detail={money(d.value)} value={percent(d.percent)} />)}
    </View> : null}
  </View>;
}

function number(value: string, allowZero = false) {
  if (!value.trim() || !Number.isFinite(+value) || (allowZero ? +value < 0 : +value <= 0)) throw Error('请输入有效数值');
  return +value;
}
export function Cash() {
  const amount = signal(String(cash()?.CNY ?? ''));
  return <View class={card}><Field label="人民币现金余额" numeric value={amount()} change={v => amount.set(v)} />
    <Text class={muted}>以当前时间为起点，重新计算后续收支。</Text>
    <Button primary label="设置余额" press={() => run(async () => {
      if (!amount().trim() || !Number.isFinite(+amount())) throw Error('金额无效');
      if (!await confirm('确认重设现金余额？')) return false;
      await save({ appSettings: { ...wallet().appSettings, cashBalanceSetting: { amount: +amount(), setAt: now() } } });
    }, true)} /></View>;
}
export function Holding() {
  const original = selectedHolding();
  const kind = signal<'fund'|'stock'|'us'>(original?.market === 'us' ? 'us' : original?.assetType ?? 'fund');
  const name = signal(original?.name ?? ''), code = signal(original?.code ?? '');
  const shares = signal(String(original?.shares ?? '')), cost = signal(String(original?.costAmount ?? ''));
  const unit = signal<'total'|'avg'>('total');
  const mode = signal<'edit'|'buy'|'sell'>('edit');
  const quote = signal(positions().find(p => p.holding.id === original?.id)?.quote);
  const fields = signal({ amount: '', shares: '', price: String(quote()?.price || '') });
  let order: TradeInputField[] = ['price'];
  const delayed = () => !!original && isDelayedSettlementFund({ ...original, name: quote()?.name || name() });
  function update(k: TradeInputField, v: string) {
    order = [k, ...order.filter(i => i !== k)].slice(0, 2);
    const next = { ...fields(), [k]: v };
    fields.set(delayed() ? { ...next, [k === 'amount' ? 'shares' : 'amount']: '' } : linkTradeInputs(next, k, order));
  }
  async function submit() {
    const time = now();
    const live = selectedHolding();
    if (selectedId() && (!live || original?.updatedAt !== live.updatedAt)) throw Error('持仓已更新，请重新打开');
    if (mode() === 'edit') {
      const assetType = kind() === 'fund' ? 'fund' : 'stock';
      const market = original?.market ?? inferAssetMarket(assetType, code(), kind() === 'us' ? 'us' : undefined);
      const key = normalizeAssetCode(code(), market);
      if (!key || (!original && (kind() === 'us' ? !/^[A-Za-z][A-Za-z0-9.\-/]{0,11}$/.test(code().trim()) : !/^\d{6}$/.test(code().trim())))) throw Error('代码无效');
      const count = number(shares(), !!original);
      const total = number(cost() || '0', true) * (unit() === 'avg' ? count : 1);
      if (!Number.isFinite(total)) throw Error('成本无效');
      const holding: AssetHolding = { id: original?.id ?? uid(), createdAt: original?.createdAt ?? time, updatedAt: time,
        market, assetType, currency: inferAssetCurrency(market), name: name().trim(), code: key, shares: count, costAmount: total };
      apply(await saveNativeAssetHolding(holding));
    } else if (live) {
      const inputMode = fields().shares && order[0] !== 'amount' ? 'shares' : 'amount';
      const result = createAssetTrade(live, { tradeType: mode() === 'buy' ? 'buy' : 'sell', inputMode,
        value: number(fields()[inputMode]), price: +fields().price, occurredAt: time, name: quote()?.name || live.name }, delayed());
      if (!result.ok) throw Error(result.reason === 'insufficient-shares' ? '份额不足' : '请检查交易数量和成交价');
      const record: AssetTradeRecord = { ...result.record, id: uid(), createdAt: time,
        priceSource: +fields().price === quote()?.price ? quote()?.priceSource : 'manual' };
      await save({ assetHoldings: wallet().assetHoldings.map(h => h.id === live.id ? { ...h, ...result.holding, updatedAt: time } : h),
        assetTradeRecords: [record, ...wallet().assetTradeRecords] });
    }
    void quotes();
  }
  return <View class="gap-3">
    {original ? <View class={card}>
      <Text class={title}>{getAssetDisplayName(original, quote())} · {original.code}</Text>
      <Text class={muted}>份额 {original.shares} · 成本 {money(original.costAmount, original.market === 'us')}</Text>
      <Text class={muted}>最新价 {quote()?.price || '暂无'}　{quote()?.quoteTime}</Text>
      <Choice values={{ edit: '编辑', buy: '加仓', sell: '减仓' }} selected={mode()} change={v => mode.set(v)} />
    </View> : <Choice values={{ fund: '基金', stock: 'A 股', us: '美股' }} selected={kind()} change={v => kind.set(v)} />}
    <View class={card}>
      {mode() === 'edit' ? <View class="gap-3">
        {!original ? <Field label="代码" value={code()} change={v => code.set(v)} /> : null}
        <Field label="名称" value={name()} change={v => name.set(v)} />
        <Field label="份额" numeric value={shares()} change={v => shares.set(v)} />
        <Choice values={{ total: '总成本', avg: '平均成本' }} selected={unit()} change={v => {
          if (v === unit()) return;
          if (!(+shares() > 0)) return toast('请先填写份额');
          if (cost()) cost.set(String(v === 'avg' ? +cost() / +shares() : +cost() * +shares()));
          unit.set(v);
        }} />
        <Field label={kind() === 'us' ? '成本（美元）' : '成本（人民币）'} numeric value={cost()} change={v => cost.set(v)} />
      </View> : <View class="gap-3">
        <Field numeric label="金额" value={fields().amount} change={v => update('amount', v)} />
        <Field numeric label="份额" value={fields().shares} change={v => update('shares', v)} />
        {delayed() ? <Text class={muted}>金额、份额任选一项，净值确认后成交。</Text> : <View class="gap-2">
          <Field numeric label="成交价" value={fields().price} change={v => update('price', v)} />
          <Button label="获取最新价" press={() => run(async () => {
            const q = (await syncNativeAssetQuotes([original!], wallet().appSettings.fundQuoteSource)).find(q => q.code === original!.code);
            if (!q?.price) throw Error(q?.error || '暂无行情');
            quote.set(q); update('price', String(q.price));
          })} />
        </View>}
      </View>}
      <Button primary label={mode() === 'edit' ? '保存持仓' : '确认交易'} press={() => run(submit, true)} />
    </View>
    {original ? <View class={card}>
      <LineItem label="交易记录" press={() => { filterHolding.set(original.id); go('交易记录'); }} />
      {original.assetType === 'fund' ? <LineItem label="定投计划" press={() => go('定投计划')} /> : null}
      <Button danger label="删除持仓" press={() => run(async () => {
        if (!await confirm('删除持仓和关联定投计划？')) return false;
        apply(await deleteNativeAssetHolding(original.id));
      }, true)} />
    </View> : null}
  </View>;
}

export function Plans() {
  const funds = computed(() => wallet().assetHoldings.filter(h => h.assetType === 'fund'));
  const holding = signal(selectedId() || funds()[0]?.id || '');
  const plan = () => wallet().assetRecurringPlans.find(p => p.holdingId === holding());
  const amount = signal(String(plan()?.amount ?? '')), next = signal(plan()?.nextDueDate ?? today());
  const frequency = signal<AssetRecurringFrequency>(plan()?.frequency ?? 'monthly'), enabled = signal(plan()?.enabled ?? true);
  function choose(id: string) {
    holding.set(id); amount.set(String(plan()?.amount ?? '')); next.set(plan()?.nextDueDate ?? today());
    frequency.set(plan()?.frequency ?? 'monthly'); enabled.set(plan()?.enabled ?? true);
  }
  return <View class={card}>
    <Text class={muted}>共 {wallet().assetRecurringPlans.length} 项 · 已启用 {wallet().assetRecurringPlans.filter(p => p.enabled).length} 项 · 待执行 {wallet().assetRecurringPlans.filter(p => p.enabled && p.nextDueDate <= today()).length} 项</Text>
    {funds().length ? <View class="gap-3">
      {funds().map(h => {
        const p = wallet().assetRecurringPlans.find(p => p.holdingId === h.id);
        return <LineItem label={`${holding() === h.id ? '✓ ' : ''}${h.name || h.code}`} value={p ? money(p.amount) : '未设置'}
          detail={p ? `${p.enabled ? p.nextDueDate : '已暂停'}` : ''} press={() => choose(h.id)} />;
      })}
      <Field label="定投金额" numeric value={amount()} change={v => amount.set(v)} />
      <Choice values={{ daily: '每天', weekly: '每周', monthly: '每月' }} selected={frequency()} change={v => frequency.set(v)} />
      <Text class={muted}>下次定投</Text><Day value={next} />
      <Button label={enabled() ? '已启用' : '已暂停'} press={() => enabled.set(!enabled())} />
      <Button primary label="保存定投" press={() => run(async () => {
        const p = plan();
        apply(await saveNativeAssetRecurringPlan({ id: p?.id ?? uid(), holdingId: holding(), amount: number(amount()),
          startDate: p?.startDate ?? next(), nextDueDate: next(), enabled: enabled(), frequency: frequency(), createdAt: p?.createdAt ?? now(), updatedAt: now() }));
        void quotes();
      }, true)} />
      {plan() ? <Button danger label="删除定投" press={() => run(async () => {
        if (!await confirm('删除定投计划？')) return false;
        apply(await deleteNativeAssetRecurringPlan(plan()!.id));
      }, true)} /> : null}
    </View> : <Text class={muted}>暂无基金持仓</Text>}
  </View>;
}
export function Trades() {
  const id = signal(''), amount = signal('');
  const list = computed(() => wallet().assetTradeRecords.filter(t => !filterHolding() || t.holdingId === filterHolding()).sort((a,b) => b.occurredAt.localeCompare(a.occurredAt)));
  async function change(t: AssetTradeRecord, value: number | null) {
    if (value === null && !await confirm(t.status === 'pending' ? '撤销待成交交易？' : '作废现金记录？持仓份额不变。')) return;
    apply(await updateNativeAssetTradeCash(t.id, value)); id.set('');
  }
  return <View class="gap-3">
    {!list().length ? <Text class={muted}>暂无交易</Text> : null}
    {list().map(t => <View class={card}>
      <LineItem label={`${t.name || t.code} · ${{ buy: '加仓', sell: '减仓', recurring: '定投' }[t.tradeType]}`}
        value={t.cashVoided ? '已作废' : money(getAssetTradeCashAmount(t), t.currency === 'USD')}
        detail={`${t.occurredAt.slice(0,10)} · ${t.status === 'pending' ? '待成交' : '已成交'}`} />
      <Text class={muted}>份额 {t.shares} · 成交价 {t.price || '—'} · 金额 {t.amount}</Text>
      {!t.cashVoided ? <View class="gap-2">
        {id() === t.id ? <Field label="实际现金金额" numeric value={amount()} change={v => amount.set(v)} /> : null}
        <View class={row}>
          {t.status !== 'pending' ? <Button grow small label={id() === t.id ? '保存金额' : '修改金额'} press={() => {
            if (id() === t.id) return run(() => change(t, number(amount(), true)));
            id.set(t.id); amount.set(String(getAssetTradeCashAmount(t)));
          }} /> : null}
          <Button grow small danger label={t.status === 'pending' ? '撤销' : '作废'} press={() => run(() => change(t, null))} />
        </View>
      </View> : null}
    </View>)}
  </View>;
}
export function Performance() {
  const range = signal<'month'|'year'|'all'>('all');
  const year = signal(new Date().getFullYear());
  const history = computed(weekly);
  const hover = signal<number | null>(null);
  const rows = computed(() => {
    const prefix = history().at(-1)?.date.slice(0, range() === 'month' ? 7 : range() === 'year' ? 4 : 0) ?? '';
    let portfolio = 1, benchmark = 1;
    return history().map(h => {
      portfolio *= 1 + h.dailyProfitRate / 100; benchmark *= 1 + h.benchmarkChangePercent / 100;
      return { ...h, gain: (portfolio - 1) * 100, index: (benchmark - 1) * 100 };
    }).filter(h => h.date.startsWith(prefix));
  });
  const focus = () => rows()[hover() ?? -1] || rows().at(-1)!;
  const totals = computed(() => {
    const sums = new Map<string, number>();
    for (const h of history()) for (const key of [h.date.slice(0,4), h.date.slice(0,7)]) sums.set(key, (sums.get(key) ?? 0) + h.dailyProfit);
    return [...sums].filter(([k]) => k.length === 4 || k.startsWith(String(year())));
  });
  return <View class="gap-3">
    <View class={card}><Text class={title}>累计收益率</Text>
      <Choice values={{ month: '本月', year: '今年', all: '全部' }} selected={range()} change={v => range.set(v)} />
      {rows().length ? <View class="gap-2"><Plot data={rows()} class="h-44" onHoverChange={e => hover.set(e.index)} crossLineClass="w-px bg-slate-400"><Grid class="stroke-slate-200" /><Line y="gain" class="stroke-teal-700 stroke-2" /><Line y="index" class="stroke-orange-400 stroke-2" /></Plot>
        <Text class={muted}>{focus().date} · 组合 {percent(focus().gain)} · {focus().benchmarkName} {percent(focus().index)}</Text></View> : <Text class={muted}>暂无收益记录</Text>}
    </View>
    <View class={card}><Text class={title}>收益日历</Text><View class={row}><Button label="‹" press={() => year.update(v => v-1)} /><Text class="flex-1 text-center text-slate-900">{year()} 年</Text><Button label="›" press={() => year.update(v => v+1)} /></View>
      {totals().map(([period, sum]) => <LineItem label={period} value={money(sum)} />)}
    </View>
    <View class={card}><Text class={title}>每周收益</Text>{[...rows()].reverse().map(h => <LineItem label={h.date} detail={`市值 ${money(h.marketValue)} · ${percent(h.dailyProfitRate)}`} value={money(h.dailyProfit)} />)}</View>
  </View>;
}
