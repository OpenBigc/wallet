import { signal, computed, Text, View } from 'nsh';
import { Plot, Bar, Line, Grid } from 'nsh/base/plot';
import { categorySymbol, COLORS } from '../constants';
import type { Transaction, TransactionType } from '../types';
import { android, confirm, toast } from '../services/host';
import { apply, date, editBill, go, now, run, selectedBill, today, uid, wallet } from '../services/session';
import { deleteNativeTransaction, saveNativeCategory, saveNativeTransaction } from '../services/walletStore';
import { getExternalBills, isExternalBillCategory } from '../services/externalBills';
import { billDate, billMoney, billSummary, editSummary } from '../services/billDisplay';
import { appendBillKey, calculateBill } from '../services/billCalculator';
import { toLocalDateKey } from '../services/assetEngine';
import { getStatsPeriods, buildStatsPeriodData, buildStatsTrendData } from '../services/statsPeriods';
import type { AnalysisPeriod } from '../services/analysisEngine';
import { billCategories } from '../services/billCategories';
import { Button, Choice, Day, Donut, Field, LineItem, card, row, muted, title } from './UI';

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
      <View class="flex-row justify-between border-b border-slate-100 pb-2">
        <Text class={muted}>{day}</Text><Text class={muted}>{billMoney(bills.reduce((sum, b) => sum + (b.type === 'income' ? b.amount : -b.amount), 0))}</Text>
      </View>
      {bills.map(bill => {
        const category = wallet().categories.find(c => c.id === bill.categoryId);
        return <LineItem label={`${categorySymbol(category?.icon || '')}  ${category?.name || '未分类'}`} detail={billSummary(bill)}
          value={(bill.type === 'income' ? '+' : '−') + billMoney(bill.amount)} color={bill.type === 'income' ? '#087761' : '#142c33'} press={() => editBill(bill)} />;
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
    <View class={row}>
      <Button label="‹" press={() => shift(-1)} /><Button label={label()} grow press={async () => {
        const value = await android<string>('date', toLocalDateKey(date()));
        if (value) date.set(new Date(value + 'T12:00:00'));
      }} /><Button label="›" press={() => shift(1)} /><Button small label="今天" press={() => date.set(new Date())} />
    </View>
    <View class="bg-teal-900 rounded-3xl p-5 gap-4">
      <Text class="text-teal-100 text-sm">支出</Text>
      <Text class="text-3xl font-bold text-white">{billMoney(data().totalExpense)}</Text>
      <View class="flex-row justify-between"><Text class="text-teal-100">收入  {billMoney(data().totalIncome)}</Text><Text class="text-white">结余  {billMoney(health().netBalance)}</Text></View>
    </View>
    {!p.stats ? <View class={card}><List bills={data().transactions} /></View> : <View class="gap-3">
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

export function BillForm() {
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
  return <View class="gap-3">
    <View class={row}><View class="flex-1"><Choice values={kinds} selected={type()} change={v => { type.set(v); category.set(''); }} /></View><Day value={day} /></View>
    <View class={card}>
      <Text class="text-right text-3xl font-bold text-slate-900">{expression() || '0.00'}</Text>
      <Field label="摘要" value={note()} change={v => note.set(v)} />
      <View class="flex-row flex-wrap gap-2">{categories().map(c => <Button small label={c.name} primary={category() === c.id} press={() => category.set(c.id)} />)}
        <Button small label="＋分类" press={() => creating.set(!creating())} /></View>
      {creating() ? <View class="gap-2">
        <Field label="分类名称" value={name()} change={v => name.set(v)} />
        <View class="flex-row flex-wrap gap-2">{COLORS.map(c => <View class="size-8 rounded-full items-center justify-center" style={{ backgroundColor: c }} onPress={() => color.set(c)}><Text class="text-white">{color() === c ? '✓' : ''}</Text></View>)}</View>
        <Button label="保存分类" press={() => run(async () => {
          if (!name().trim()) throw Error('请填写分类名称');
          if (categories().some(c => c.name === name().trim())) throw Error('分类已存在');
          const id = uid();
          apply(await saveNativeCategory({ id, name: name().trim(), type: type(), icon: 'Star', color: color() }));
          category.set(id); name.set(''); creating.set(false);
        })} />
      </View> : null}
    </View>
    {['7 8 9 ÷', '4 5 6 ×', '1 2 3 −', '0 . ⌫ +', '清空 ='].map(keys => <View class={row}>{keys.split(' ').map(k => <Button grow label={k} press={() => enter(k)} />)}</View>)}
    <View class={row}>
      {original ? <Button danger label="删除" press={() => run(async () => {
        if (!await confirm('确认删除账单？')) return false;
        apply(await deleteNativeTransaction(id));
      }, true)} /> : null}
      <Button primary grow label="保存账单" press={() => run(submit, true)} />
    </View>
  </View>;
}
