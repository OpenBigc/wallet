import { mount, Scroll, Text, View, ErrorBoundary } from 'nsh';
import { BackHandler } from 'nsh/mobile';
import { page, ready, loadError, busy, back, tab, editBill, initialize, reload, tabs, type Page } from './services/session';
import { Bills, BillForm, BillDetail } from './components/Bills';
import { Assets, Cash, Holding, Performance, Plans, Trades, restoreDisplay } from './components/Assets';
import { Account, Auto, Backup, Logs, Model, Preferences, ReadKey, Settings, Update, initUpdate } from './components/Settings';
import { Button, muted } from './components/UI';

function screen(key: Page) {
  switch (key) {
    case '账单': return <Bills />;
    case '统计': return <Bills stats />;
    case '记账': case '编辑账单': return <BillForm />;
    case '分类明细': return <BillDetail />;
    case '资产': return <Assets />;
    case '新建持仓': case '持仓详情': return <Holding />;
    case '现金余额': return <Cash />;
    case '交易记录': return <Trades />;
    case '收益分析': return <Performance />;
    case '定投计划': return <Plans />;
    case '设置': return <Settings />;
    case '识别记录': return <Logs />;
    case '自动记账': return <Auto />;
    case '云账户': return <Account />;
    case '只读 API': return <ReadKey />;
    case '应用更新': return <Update />;
    case '模型设置': return <Model />;
    case '备份与恢复': return <Backup />;
    case '偏好设置': return <Preferences />;
  }
}
function content(key: Page) {
  return <Scroll testID="page" class="flex-1" contentClass="p-4 gap-3 pb-8">{screen(key)}</Scroll>;
}
function App() {
  const main = () => tabs.some(key => key === page());
  BackHandler.on('press', back);
  initialize();
  initUpdate();
  void restoreDisplay().catch(() => {});
  return <View class="flex-1 bg-slate-50 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
    <View class="flex-row items-center gap-3 px-4 h-16 bg-white">
      {!main() ? <Button small label="返回" press={back} /> : null}
      <Text class="flex-1 text-xl font-bold text-slate-900">{page() === '账单' ? '我的账本' : page()}</Text>
      {busy() ? <Text class={muted}>处理中</Text> : null}
    </View>
    {ready() ? <ErrorBoundary fallback={(_error, reset) => <View class="flex-1 justify-center p-6 gap-3">
      <Text class={muted}>页面加载失败</Text><Button label="返回账单" press={() => { tab('账单'); reset(); }} />
    </View>}>
      {content(page())}
      {main() ? <View class="flex-row bg-white items-center gap-1 px-2 py-2">
        {(['账单', '统计', '记账', '资产', '设置'] as const).map(key => <View role="button" accessibilityLabel={key}
          class={`flex-1 rounded-2xl items-center py-3 ${key === '记账' ? 'bg-teal-800' : page() === key ? 'bg-teal-50' : 'bg-white'}`}
          onPress={() => { if (!busy()) key === '记账' ? editBill() : tab(key); }}>
          <Text class={`font-bold ${key === '记账' ? 'text-white' : page() === key ? 'text-teal-800' : 'text-slate-500'}`}>{key === '记账' ? '＋记账' : key}</Text>
        </View>)}
      </View> : null}
    </ErrorBoundary> : <View class="flex-1 items-center justify-center gap-4">
      <Text class={muted}>{loadError() || '正在读取账本'}</Text>{loadError() ? <Button label="重试" press={reload} /> : null}
    </View>}
  </View>;
}
mount(App);
