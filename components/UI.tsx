import { Text, View, type Signal } from 'nsh';
import { Input } from 'nsh/base';
import { Plot, Pie } from 'nsh/base/plot';
import { android } from '../services/host';
import { report } from '../services/session';
import { dateLabel } from './PeriodPicker';

export const card = 'bg-white rounded-2xl p-4 gap-3';
export const row = 'flex-row items-center gap-2';
export const title = 'text-lg text-slate-900 font-bold';
export const muted = 'text-sm text-slate-500';
export const money = (n: number, usd = false) => `${n < 0 ? '−' : ''}${usd ? '$' : '¥'}${Math.abs(n).toFixed(2)}`;
export function Button(p: { label: string; press: () => unknown; primary?: boolean; danger?: boolean; small?: boolean; grow?: boolean }) {
  return <View role="button" accessibilityLabel={p.label} onPress={() => {
    try { Promise.resolve(p.press()).catch(report); } catch (e) { report(e); }
  }} class={`${p.grow ? 'flex-1' : ''} rounded-xl items-center justify-center active:opacity-60 ${p.small ? 'px-3 py-2' : 'px-4 py-3'} ${p.primary ? 'bg-teal-800' : p.danger ? 'bg-red-50' : 'bg-slate-100'}`}>
    <Text class={`font-semibold ${p.small ? 'text-sm' : 'text-base'} ${p.primary ? 'text-white' : p.danger ? 'text-red-700' : 'text-slate-800'}`}>{p.label}</Text>
  </View>;
}
export function LineItem(p: { label: string; detail?: string; value?: string; press?: () => unknown; color?: string }) {
  return <View class="flex-row items-center gap-3 py-2" role={p.press ? 'button' : undefined} onPress={() => {
    if (p.press) Promise.resolve(p.press()).catch(report);
  }}>
    <View class="flex-1 gap-1"><Text class="text-base font-medium text-slate-900">{p.label}</Text>
      {p.detail ? <Text class={muted}>{p.detail}</Text> : null}</View>
    {p.value ? <Text class="font-semibold text-base" style={{ color: p.color || '#142c33' }}>{p.value}</Text> : null}
    {p.press ? <Text class="text-slate-400 text-xl">›</Text> : null}
  </View>;
}
export function Field(p: { label: string; value: string; change: (value: string) => void; numeric?: boolean; secret?: boolean; multi?: boolean }) {
  return <View class="gap-1">
    <Text class={muted}>{p.label}</Text>
    <Input testID={p.label} accessibilityLabel={p.label} value={p.value} masked={p.secret} autoCorrect={false} autoCapitalize="none"
      keyboardType={p.numeric ? 'decimal-pad' : 'default'} multiline={p.multi} onChange={event => p.change(event.value)}
      class={`bg-slate-100 rounded-xl px-3 py-2 text-base text-slate-900 ${p.multi ? 'h-40' : 'h-12'}`} />
  </View>;
}
export function Choice<T extends string>(p: { values: Record<T, string>; selected: T; change: (key: T) => void }) {
  return <View class="flex-row flex-wrap gap-2">{(Object.keys(p.values) as T[]).map(key =>
    <Button small grow label={p.values[key]} primary={key === p.selected} press={() => p.change(key)} />)}</View>;
}
export function Day(p: { value: Signal<string> }) {
  return <Button small label={dateLabel(p.value())} press={async () => {
    const next = await android<string | null>('date', p.value());
    if (next) p.value.set(next);
  }} />;
}
export function Donut(p: { items: { name: string; value: number; color: string }[] }) {
  return <View class="items-center">
    <Plot data={p.items} class="size-44" colorScale={{ type: 'ordinal', range: p.items.map(i => i.color) }}>
      <Pie value="value" color="name" innerRadius="66%" />
    </Plot>
  </View>;
}
