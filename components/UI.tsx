import { Text, View, Scroll, type Signal } from 'nsh';
import { Input } from 'nsh/base';
import { Plot, Pie } from 'nsh/base/plot';
import { android } from '../services/host';
import { report } from '../services/session';
import { dateLabel } from './PeriodPicker';

export const card = 'bg-white rounded-2xl border border-zinc-200 px-4';
export const row = 'flex-row items-center gap-2';
export const title = 'text-base text-zinc-950 font-semibold';
export const muted = 'text-xs text-zinc-500';
export const money = (n: number, usd = false) => `${n < 0 ? '-' : ''}${usd ? '$' : '¥'}${Math.abs(n).toLocaleString('zh-CN', {minimumFractionDigits:2,maximumFractionDigits:2})}`;
export function Button(p: { label: string; press: () => unknown; primary?: boolean; danger?: boolean; small?: boolean; grow?: boolean; disabled?: boolean }) {
  return <View role="button" accessibilityLabel={p.label} onPress={() => {
    if (p.disabled) return;
    try { Promise.resolve(p.press()).catch(report); } catch (e) { report(e); }
  }} class={`${p.grow ? 'flex-1' : ''} ${p.small ? 'min-h-9 px-3' : 'min-h-11 px-4'} rounded-xl items-center justify-center active:opacity-60 ${p.primary ? 'bg-zinc-950' : p.danger ? 'bg-red-50' : 'bg-zinc-100'} ${p.disabled ? 'opacity-40' : ''}`}>
    <Text class={`${p.small ? 'text-xs' : 'text-sm'} font-semibold ${p.primary ? 'text-white' : p.danger ? 'text-red-700' : 'text-zinc-900'}`}>{p.label}</Text>
  </View>;
}
export function Segmented<T extends string>(p: { values: Record<T, string>; selected: T; change: (key: T) => void; light?: boolean }) {
  return <View class={`flex-row rounded-xl p-1 border border-zinc-200 ${p.light ? 'bg-white' : 'bg-zinc-100'}`}>{(Object.keys(p.values) as T[]).map(key =>
    <View role="button" accessibilityLabel={p.values[key]} class={`flex-1 h-9 rounded-lg items-center justify-center ${key === p.selected ? p.light ? 'bg-zinc-950' : 'bg-white' : ''}`} onPress={() => p.change(key)}>
      <Text class={`text-xs font-semibold ${key === p.selected ? p.light ? 'text-white' : 'text-zinc-950' : 'text-zinc-500'}`}>{p.values[key]}</Text>
    </View>)}</View>;
}
export function Choice<T extends string>(p: { values: Record<T, string>; selected: T; change: (key: T) => void }) {
  return <Segmented values={p.values} selected={p.selected} change={p.change} />;
}
export function LineItem(p: { label: string; detail?: string; value?: string; press?: () => unknown; color?: string; glyph?: string }) {
  return <View class="flex-row items-center gap-3 py-3" role={p.press ? 'button' : undefined} onPress={() => {
    if (p.press) Promise.resolve(p.press()).catch(report);
  }}>
    {p.glyph ? <Text class="w-6 text-xl">{p.glyph}</Text> : null}
    <View class="flex-1 gap-1"><Text class="text-sm text-zinc-950 font-medium">{p.label}</Text>
      {p.detail ? <Text class="text-xs text-zinc-500">{p.detail}</Text> : null}</View>
    {p.value ? <Text class="text-sm text-zinc-950 font-semibold text-right" style={{ color:p.color }}>{p.value}</Text> : null}
    {p.press ? <Text class="text-zinc-400 text-lg">›</Text> : null}
  </View>;
}
export function Field(p: { label: string; value: string; change: (value: string) => void; numeric?: boolean; secret?: boolean; multi?: boolean; placeholder?: string }) {
  return <View class="gap-1">
    <Text class="text-xs text-zinc-500">{p.label}</Text>
    <Input testID={p.label} accessibilityLabel={p.label} value={p.value} placeholder={p.placeholder} masked={p.secret} autoCorrect={false} autoCapitalize="none"
      keyboardType={p.numeric ? 'decimal-pad' : 'default'} multiline={p.multi} onChange={event => p.change(event.value)}
      class={`border border-zinc-200 rounded-xl px-3 text-base text-zinc-950 ${p.multi ? 'h-24 py-2' : 'h-11'}`} />
  </View>;
}
export function Day(p: { value: Signal<string> }) {
  return <View class="flex-row h-11 items-center justify-between rounded-xl border border-zinc-200 px-3" role="button" accessibilityLabel="日期" onPress={async () => {
    const next = await android<string | null>('date', p.value());
    if (next) p.value.set(next);
  }}><Text class="text-sm text-zinc-950">{dateLabel(p.value())}</Text><Text class="text-lg text-zinc-500">▦</Text></View>;
}
export function Donut(p: { items: { name: string; value: number; color: string }[] }) {
  return <View class="items-center"><Plot data={p.items} class="size-44" colorScale={{type:'ordinal',range:p.items.map(i=>i.color)}}><Pie value="value" color="name" innerRadius="64%" /></Plot></View>;
}
export function Sheet(p:{title:string;close:()=>void;children:any;footer?:any;maxHeight?:string}) {
  return <View class="absolute inset-0 justify-end bg-black/30" onPress={undefined}>
    <View class={`w-full h-[92%] max-w-2xl self-center rounded-t-3xl bg-white overflow-hidden`}>
      {p.title?<View class="flex-row h-14 items-center justify-between border-b border-zinc-200 px-5"><Text class="text-lg font-semibold text-zinc-950">{p.title}</Text><View role="button" accessibilityLabel="关闭" class="h-11 w-11 items-center justify-center" onPress={p.close}><Text class="text-2xl text-zinc-500">×</Text></View></View>:null}
      <View class="flex-1"><ScrollBody>{p.children}</ScrollBody></View>
      {p.footer ? <View class="border-t border-zinc-200 bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">{p.footer}</View> : null}
    </View>
  </View>;
}
function ScrollBody(p:{children:any}) { return <Scroll class="flex-1" contentClass="px-5 py-4 gap-3">{p.children}</Scroll>; }
