import {computed,signal,Text,View} from 'nsh';
import {Bar,Grid,Line,Plot} from 'nsh/base/plot';
import type {Transaction,TransactionType} from '../types';
import type {AnalysisPeriod} from '../services/analysisEngine';
import {buildStatsPeriodData,buildStatsTrendData,getStatsPeriods} from '../services/statsPeriods';
import {billCategories} from '../services/billCategories';
import {billDate,billMoney} from '../services/billDisplay';
import {toLocalDateKey} from '../services/assetEngine';
import {external} from './Bills';
import {Button,Segmented,LineItem,Donut,card,muted} from './UI';
import {page,date,go,back,wallet,today} from '../services/session';
import {CategoryIcon} from './icons';

const mode=signal<AnalysisPeriod>('month'), chart=signal<TransactionType>('expense'), trend=signal<TransactionType|'both'>('expense');
const filter=signal<{title:string;test:(t:Transaction)=>boolean}|null>(null);
const types={expense:'支出',income:'收入'}, modes={week:'周',month:'月',year:'年'};
export function Stats() {
  const period=computed(()=>getStatsPeriods(mode(),date())[0]);
  const data=computed(()=>buildStatsPeriodData(external(),wallet().categories,mode(),period()));
  const health=()=>data().analysis!.financialHealth;
  const hover=signal<number|null>(null);
  const all=computed(()=>billCategories(data().transactions,wallet().categories,chart(),false));
  const slices=computed(()=>billCategories(data().transactions,wallet().categories,chart()));
  const points=computed(()=>buildStatsTrendData(data().transactions,period(),mode()).map((p,i)=>{const d=new Date(period().start);if(mode()==='year')d.setMonth(i);else d.setDate(d.getDate()+i);return {...p,key:toLocalDateKey(d).slice(0,mode()==='year'?7:10)};}).filter(p=>p.key<=today()));
  const total=()=>chart()==='expense'?data().totalExpense:data().totalIncome;
  function shift(step:number){const d=new Date(period().start);if(mode()==='week')d.setDate(d.getDate()+step*7);else d.setMonth(d.getMonth()+step*(mode()==='year'?12:1));date.set(d);}
  function label(){const {start,end}=period();return mode()==='week'?`${start.getMonth()+1}/${start.getDate()}-${end.getMonth()+1}/${end.getDate()}`:mode()==='month'?`${start.getFullYear()}年${start.getMonth()+1}月`:`${start.getFullYear()}年`;}
  function open(title:string,test:(t:Transaction)=>boolean){filter.set({title,test});go('分类明细');}
  if(page()==='分类明细'&&filter())return <View class="gap-2"><View role="button" class="h-11 flex-row items-center gap-2" onPress={back}><Text class="text-xl">‹</Text><Text class="text-sm font-semibold">{filter()!.title}</Text></View>{data().transactions.filter(filter()!.test).map(t=>{const c=wallet().categories.find(c=>c.id===t.categoryId);return <LineItem glyph={c?c.icon:''} label={c?.name??'未分类'} detail={billDate(t.date)} value={`${t.type==='income'?'+':'−'}${billMoney(t.amount)}`}/>})}</View>;
  return <View class="gap-3">
    <Segmented values={modes} selected={mode()} change={v=>mode.set(v)}/>
    <View class="flex-row h-11 items-center justify-between"><Button small label="‹" press={()=>shift(-1)}/><Text class="text-sm font-semibold">{label()}</Text><View class="flex-row gap-1"><Button small label="›" press={()=>shift(1)}/><Button small label="今天" press={()=>date.set(new Date())}/></View></View>
    <View class="grid grid-cols-2 gap-3 rounded-2xl bg-zinc-100 p-4"><View><Text class={muted}>总支出</Text><Text class="text-xl font-bold">{billMoney(data().totalExpense)}</Text></View><View><Text class={muted}>总收入</Text><Text class="text-xl font-bold text-emerald-700">{billMoney(data().totalIncome)}</Text></View>
      <View class="h-px col-span-2 bg-zinc-200"/><View><Text class={muted}>净结余</Text><Text class="font-semibold">{billMoney(health().netBalance)}</Text></View><View><Text class={muted}>储蓄率</Text><Text class="font-semibold">{health().savingsRate.toFixed(1)}%</Text></View><View><Text class={muted}>日均支出</Text><Text class="font-semibold">{billMoney(health().avgDailyExpense)}</Text></View><View><Text class={muted}>支出增长</Text><Text class="font-semibold">{health().expenseGrowthRate>0?'+':''}{health().expenseGrowthRate.toFixed(1)}%</Text></View>
    </View>
    <View class="rounded-2xl border border-zinc-200 bg-white p-4 gap-3"><Text class="font-semibold">收支趋势</Text><Segmented values={{...types,both:'收支'}} selected={trend()} change={v=>trend.set(v)}/>
      <View class="h-48"><Plot data={points()} xScale={{type:'band'}} class="h-48" onHoverChange={e=>hover.set(e.index)} crossLineClass="w-px bg-zinc-400"><Grid class="stroke-zinc-200"/>
        {trend()!=='income'?<Bar value="expense" class="fill-zinc-800"/>:null}{trend()!=='expense'?<Bar value="income" class="fill-emerald-700"/>:null}
      </Plot></View>
      <Text class={muted}>{hover()!==null?`${points()[hover()!]?.label}  ${points()[hover()!]&&billMoney(points()[hover()!].expense)}  /  +${points()[hover()!]&&billMoney(points()[hover()!].income)}`:'点击趋势查看明细'}</Text>
      {points().filter(p=>trend()==='both'?p.expense||p.income:(trend()==='income'?p.income:p.expense)).map(p=><LineItem label={p.label} value={`${trend()!=='income'?billMoney(p.expense):''}${trend()==='both'?'  /  ':''}${trend()!=='expense'?`+${billMoney(p.income)}`:''}`} press={()=>open(p.key,t=>billDate(t.date).startsWith(p.key)&&(trend()==='both'||t.type===trend()))}/>)}</View>
    <View class="rounded-2xl border border-zinc-200 bg-white p-4 gap-3"><Text class="font-semibold">分类占比</Text><Segmented values={types} selected={chart()} change={v=>chart.set(v)}/>
      {slices().length?<><View class="items-center"><Donut items={slices()}/><Text class="text-sm font-semibold">合计  {billMoney(total())}</Text></View>{all().map(s=><LineItem label={s.name} value={billMoney(s.value)} detail={`${total()?(s.value/total()*100).toFixed(1):'0.0'}%`} press={()=>{const ids=new Set(data().transactions.filter(t=>t.type===chart()&&s.ids.includes(t.categoryId)).map(t=>t.id));open(s.name,t=>ids.has(t.id));}}/>)}</>:<Text class="py-8 text-center text-sm text-zinc-500">本周期暂无数据</Text>}
    </View>
    <View class="rounded-2xl border border-zinc-200 bg-white px-4"><Text class="pt-4 font-semibold">支出排行</Text>{data().analysis?.topCategories.map((c,i)=><LineItem label={`#${i+1}  ${c.name}`} value={billMoney(c.amount)} detail={`${c.percentage.toFixed(1)}%`} press={()=>open(c.name,t=>t.type==='expense'&&(wallet().categories.find(x=>x.id===t.categoryId)?.name??'未知')===c.name)}/>)}</View>
  </View>;
}
const hover=signal<number|null>(null);
