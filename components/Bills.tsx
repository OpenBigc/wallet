import { signal, computed, Scroll, Text, View } from 'nsh';
import { Input, Switch } from 'nsh/base';
import { Plot, Bar, Line, Grid } from 'nsh/base/plot';
import { COLORS } from '../constants';
import type { Transaction, TransactionType } from '../types';
import { android, confirm, toast } from '../services/host';
import { apply, back, date, editBill, go, now, run, selectedBill, today, uid, wallet } from '../services/session';
import { saveNativeCategory, saveNativeTransaction } from '../services/walletStore';
import { getExternalBills, isExternalBillCategory } from '../services/externalBills';
import { billDate, billMoney, billSummary, editSummary } from '../services/billDisplay';
import { appendBillKey, calculateBill } from '../services/billCalculator';
import { toLocalDateKey } from '../services/assetEngine';
import { getStatsPeriods, buildStatsPeriodData, buildStatsTrendData } from '../services/statsPeriods';
import type { AnalysisPeriod } from '../services/analysisEngine';
import { billCategories } from '../services/billCategories';
import { Button, Choice, Day, Donut, Field, LineItem, Segmented, Sheet, card, row, muted, title } from './UI';
import { CategoryIcon } from './icons';

export const external = () => getExternalBills(wallet().transactions, wallet().assetTradeRecords);
const mode = signal<AnalysisPeriod>('month');
const kinds = { expense: '支出', income: '收入' } as const;
const detail = signal({ title: '', filter: (_: Transaction): boolean => true });
function drill(title: string, filter: (t: Transaction) => boolean) { detail.set({ title, filter }); go('分类明细'); }
export function BillDetail() {
  return <View class={card}><Text class={title}>{detail().title}</Text><List bills={external().filter(detail().filter)} /></View>;
}
function List(p: { bills: Transaction[] }) {
  const count = signal(80);
  const groups = computed(() => {
    const map = new Map<string, Transaction[]>();
    for (const t of [...p.bills].sort((a, b) => b.date.localeCompare(a.date)).slice(0, count())) {
      const day = billDate(t.date);
      if (!map.has(day)) map.set(day, []);
      map.get(day)!.push(t);
    }
    return [...map.entries()];
  });
  return <View class="gap-4">
    {!groups().length ? <Text class="text-center text-slate-500 py-10">暂无账单</Text> : null}
    {groups().map(([day, bills]) => <View class="gap-1">
      <View class="flex-row justify-between border-b border-zinc-200 pb-2">
        <Text class="text-sm font-semibold text-zinc-950">{new Date(`${day}T00:00:00`).getMonth()+1}月{new Date(`${day}T00:00:00`).getDate()}日 {new Date(`${day}T00:00:00`).toLocaleDateString('zh-CN',{weekday:'short'})}</Text><Text class={muted}>{bills.reduce((sum,b)=>sum+(b.type==='income'?b.amount:-b.amount),0)>0?'+':''}{billMoney(bills.reduce((sum, b) => sum + (b.type === 'income' ? b.amount : -b.amount), 0))}</Text>
      </View>
      {bills.map(bill => {
        const category = wallet().categories.find(c => c.id === bill.categoryId);
        return <View role="button" class="flex-row items-center gap-3 py-3" onPress={() => editBill(bill)}>
          <CategoryIcon name={category?.icon || ''} size={24}/>
          <View class="flex-1 gap-0.5"><Text class="text-sm font-medium text-zinc-950">{category?.name || '未分类'}</Text>{billSummary(bill) ? <Text class="text-xs text-zinc-500">{billSummary(bill)}</Text> : null}</View>
          <Text class={`max-w-[48%] text-sm font-semibold text-right ${bill.type==='income'?'text-emerald-700':'text-zinc-950'}`}>{bill.type==='income'?'+':'−'}{billMoney(bill.amount)}</Text>
        </View>;
      })}
    </View>)}
    {count() < p.bills.length ? <Button label="更多账单" press={() => count.update(n => n + 80)} /> : null}
  </View>;
}

export function Bills(p: { stats?: boolean }) {
  const range = () => p.stats ? mode() : 'month';
  const period = computed(() => getStatsPeriods(range(), date())[0]);
  const data = computed(() => buildStatsPeriodData(external(), wallet().categories, range(), period()));
  const health = () => data().analysis!.financialHealth;
  const kind = signal<TransactionType>('expense');
  const trend = signal<'both' | TransactionType>('both');
  const chart = signal<'bar' | 'line'>('bar');
  const hover = signal<number | null>(null);
  const slices = computed(() => billCategories(data().transactions, wallet().categories, kind(), false));
  const points = computed(() => buildStatsTrendData(data().transactions, period(), range()).map((point, i) => {
    const day = new Date(period().start);
    if (range() === 'year') day.setMonth(i); else day.setDate(day.getDate() + i);
    return { ...point, key: toLocalDateKey(day).slice(0, range() === 'year' ? 7 : 10) };
  }).filter(point => point.key <= today()));
  function amounts(point: {expense: number; income: number}) {
    return [trend() !== 'income' ? billMoney(point.expense) : '', trend() !== 'expense' ? '+' + billMoney(point.income) : ''].filter(Boolean).join('  /  ');
  }
  function showPoint(key: string) {
    const selected = trend();
    drill(key, t => billDate(t.date).startsWith(key) && (selected === 'both' || t.type === selected));
  }
  function shift(step: number) {
    const d = new Date(period().start);
    if (range() === 'week') d.setDate(d.getDate() + step * 7);
    else d.setMonth(d.getMonth() + step * (range() === 'year' ? 12 : 1));
    date.set(d);
  }
  function label() {
    const { start, end } = period();
    const y = start.getFullYear(), m = start.getMonth() + 1;
    return range() === 'week' ? `${m}/${start.getDate()} – ${end.getMonth() + 1}/${end.getDate()}` : range() === 'month' ? `${y}年${m}月` : `${y}年`;
  }
  function openGroup(ids: string[], name: string) {
    const selected = kind(), periodIds = new Set(data().transactions.map(t => t.id));
    drill(name, t => periodIds.has(t.id) && t.type === selected && ids.includes(t.categoryId));
  }
  return <View class="gap-3">
    {p.stats ? <Choice values={{ week: '周', month: '月', year: '年' }} selected={mode()} change={v => mode.set(v)} /> : null}
    <View class="flex-row h-11 items-center justify-between">
      <Button small label="‹" press={() => shift(-1)} />
      <View role="button" accessibilityLabel="选择日期" class="flex-1 items-center" onPress={async()=>{const value=await android<string>('date',toLocalDateKey(date()));if(value)date.set(new Date(value+'T12:00:00'));}}><Text class="text-sm font-semibold text-zinc-950">{label()}</Text></View>
      {!((range()==='month'&&date().getFullYear()===new Date().getFullYear()&&date().getMonth()===new Date().getMonth())||(range()==='year'&&date().getFullYear()===new Date().getFullYear()))?<Button small label={range()==='month'?'回到本月':range()==='year'?'今年':'本周'} press={()=>date.set(new Date())}/>:null}
      <Button small label="›" press={() => shift(1)} />
    </View>
    <View class="grid grid-cols-2 gap-3 rounded-2xl bg-zinc-100 p-4">
      <View><Text class={muted}>支出</Text><Text class="text-xl font-bold">{billMoney(data().totalExpense)}</Text></View>
      <View><Text class={muted}>收入</Text><Text class="text-xl font-bold text-emerald-700">{billMoney(data().totalIncome)}</Text></View>
    </View>
    {!p.stats ? <View class="rounded-2xl border border-zinc-200 bg-white px-3"><List bills={data().transactions} /></View> : <View class="gap-3">
      <View class={card}>
        <LineItem label="储蓄率" value={`${health().savingsRate.toFixed(1)}%`} />
        <LineItem label="日均支出" value={billMoney(health().avgDailyExpense)} />
        <LineItem label="支出增长" value={`${health().expenseGrowthRate.toFixed(1)}%`} />
      </View>
      <View class={card}>
        <Text class={title}>收支趋势</Text>
        <Choice values={{ both: '全部', ...kinds }} selected={trend()} change={v => trend.set(v)} />
        <Choice values={{ bar: '柱状', line: '折线' }} selected={chart()} change={v => chart.set(v)} />
        {points().length ? <Plot class="h-40" data={points()} xScale={{ type: 'band' }}
          onHoverChange={e => hover.set(e.index)} crossLineClass="w-px bg-slate-400">
          <Grid class="stroke-slate-200" />
          {chart() === 'bar' && trend() !== 'income' ? <Bar value="expense" class="fill-teal-700" /> : null}
          {chart() === 'bar' && trend() !== 'expense' ? <Bar value="income" class="fill-orange-400" /> : null}
          {chart() === 'line' && trend() !== 'income' ? <Line y="expense" class="stroke-teal-700 stroke-2" /> : null}
          {chart() === 'line' && trend() !== 'expense' ? <Line y="income" class="stroke-orange-400 stroke-2" /> : null}
        </Plot> : null}
        <Text class={muted}>{points()[hover() ?? -1] ? `${points()[hover()!].label}  ${amounts(points()[hover()!])}` : '支出 · 青绿　收入 · 橙色'}</Text>
        {points().filter(point => trend() === 'both' ? point.expense || point.income : point[trend() as TransactionType]).map(point => <LineItem label={point.label}
          value={amounts(point)} press={() => showPoint(point.key)} />)}
      </View>
      <View class={card}>
        <Text class={title}>分类占比</Text><Choice values={kinds} selected={kind()} change={v => kind.set(v)} />
        {slices().length ? <Donut items={slices()} /> : <Text class={muted}>暂无数据</Text>}
        {slices().map(s => <LineItem label={s.name} color={s.color} value={billMoney(s.value)}
          detail={`${(100 * s.value / (kind() === 'expense' ? data().totalExpense : data().totalIncome || 1)).toFixed(1)}%`}
          press={() => openGroup(s.ids, s.name)} />)}
      </View>
      <View class={card}><Text class={title}>支出排行</Text>
        {!data().analysis?.topCategories.length ? <Text class={muted}>暂无支出</Text> : null}
        {data().analysis?.topCategories.map((cat, i) => <LineItem label={`${i + 1}. ${cat.name}`} value={billMoney(cat.amount)} detail={`${cat.percentage.toFixed(1)}%`} press={() => {
          const ids = new Set(data().transactions.filter(t => t.type === 'expense' && (wallet().categories.find(c => c.id === t.categoryId)?.name ?? '未知') === cat.name).map(t => t.id));
          drill(cat.name, t => ids.has(t.id));
        }} />)}
      </View>
    </View>}
  </View>;
}

export function BillForm(p:{onDelete:()=>Promise<void>}) {
  const original = selectedBill();
  const id = original?.id ?? uid();
  const type = signal<TransactionType>(original?.type ?? 'expense');
  const expression = signal(original?.amount.toFixed(2) ?? '');
  const category = signal(original?.categoryId ?? '');
  const note = signal(original ? billSummary(original) : '');
  const day = signal(original ? billDate(original.date) : today());
  const creating = signal(false), name = signal(''), color = signal(COLORS[0]);
  const categories = computed(() => wallet().categories.filter(c => c.type === type() && isExternalBillCategory(type(), c.id)));
  let replace = !!original;
  function enter(key: string) {
    if (key === '=') {
      const result = calculateBill(expression());
      if (!result || +result < 0) return toast('请检查算式');
      expression.set(result); replace = true;
    } else {
      expression.set(appendBillKey(replace && /[0-9.]/.test(key) ? '' : expression(), key));
      replace = false;
    }
  }
  async function submit() {
    const amount = original && expression() === original.amount.toFixed(2) ? original.amount : Number(calculateBill(expression()));
    if (!(amount > 0)) throw Error('请输入有效金额');
    if (!categories().some(c => c.id === category())) throw Error('请选择分类');
    if (original && !selectedBill()) throw Error('账单已删除');
    const time = now();
    apply(await saveNativeTransaction({ ...original, id, amount, type: type(), categoryId: category(),
      createdAt: original?.createdAt ?? time, updatedAt: time, createdBy: original?.createdBy ?? 'manual',
      date: original && day() === billDate(original.date) ? original.date : day(), note: original?.note ?? note(),
      ...(original ? editSummary(original, note()) : {}) }));
  }
  const typing = signal(false);
  const keys = ['7','8','9','÷','清空','4','5','6','×','⌫','1','2','3','−','=','0','.','+'];
  return <View class="flex-1 bg-white">
    <View class="flex-row items-center justify-between gap-1 px-3 py-2">
      <View class="w-11" role="button" accessibilityLabel="关闭" onPress={back}><Text class="text-2xl text-zinc-800">×</Text></View>
      <Segmented light values={kinds} selected={type()} change={v => {type.set(v);category.set('');}} />
      <Button small primary label={original?'更新':'保存账单'} press={() => run(submit,true)} />
    </View>
    {creating() ? <View class="gap-3 px-5"><Field label="分类名称" value={name()} change={v=>name.set(v)}/>
      <View class="flex-row flex-wrap gap-3">{COLORS.map(c=><View class="size-9 rounded-full" style={{backgroundColor:c,borderColor:color()===c?'#09090b':'#fff',borderWidth:color()===c?3:0}} onPress={()=>color.set(c)}/>)}</View>
      <Button primary label="创建分类" press={()=>run(async()=>{if(!name().trim())throw Error('请填写分类名称');if(categories().some(c=>c.name===name().trim()))throw Error('分类已存在');const categoryId=uid();apply(await saveNativeCategory({id:categoryId,name:name().trim(),type:type(),icon:'Star',color:color()}));category.set(categoryId);name.set('');creating.set(false);})}/>
    </View> : <>
      <View class="shrink-0 px-4 pb-2" role="button" accessibilityLabel="金额" onPress={()=>{typing.set(false)}}>
        <Text class="text-right text-xs text-zinc-500">{expression()||'金额'}</Text>
        <Text class="text-right text-3xl font-bold text-zinc-950">{calculateBill(expression())?billMoney(Number(calculateBill(expression()))):'¥0.00'}</Text>
      </View>
      <Scroll class="flex-1" contentClass="px-4 pb-3 gap-3">
        <View class="flex-row items-center gap-2"><View class="flex-1"><Day value={day}/></View>{original?<View role="button" accessibilityLabel="删除" class="h-11 px-2 flex-row items-center gap-1" onPress={async()=>{if(await confirm('确认删除账单？'))await p.onDelete();}}><Text class="text-sm text-red-700">♲ 删除</Text></View>:null}</View>
        <Input testID="摘要" accessibilityLabel="摘要" multiline value={note()} placeholder="摘要" onFocus={()=>typing.set(true)} onBlur={()=>typing.set(false)} onChange={e=>note.set(e.value)} class="h-14 rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-950" />
        <View class="flex-row flex-wrap">{categories().map(c=><View role="button" accessibilityLabel={c.name} class={`w-1/5 min-h-14 rounded-xl items-center justify-center gap-1 ${category()===c.id?'bg-zinc-950':'bg-zinc-100'}`} onPress={()=>category.set(c.id)}>
          <CategoryIcon name={c.icon} size={20} color={category()===c.id?'#fff':'#09090b'}/><Text class={`text-xs ${category()===c.id?'text-white':'text-zinc-950'}`}>{c.name}</Text>
        </View>)}<View role="button" accessibilityLabel="添加分类" class="w-1/5 min-h-14 rounded-xl items-center justify-center" onPress={()=>creating.set(true)}><Text class="text-xl">＋</Text><Text class="text-xs">添加</Text></View></View>
      </Scroll>
      {!typing() ? <View class="shrink-0 grid grid-cols-5 gap-1.5 border-t border-zinc-200 p-2" accessibilityLabel="金额键盘">{keys.map(k=><View role="button" accessibilityLabel={k==='⌫'?'退格':k} onPress={()=>enter(k)} class={`${k==='0'?'col-span-2 ':''}${k==='='?'row-span-2 ':''} ${k==='='?'bg-zinc-950':'bg-zinc-100'} h-[clamp(40px,6.4dvh,56px)] rounded-xl items-center justify-center active:bg-zinc-300`}><Text class={`${k==='='?'text-xl text-white':'text-lg text-zinc-950'} font-semibold`}>{k}</Text></View>)}</View>:null}
    </>}
  </View>;
}
