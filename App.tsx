import { mount, Scroll, Text, View, ErrorBoundary } from 'nsh';
import { BackHandler } from 'nsh/mobile';
import { page, billBackground, assetBackground, ready, loadError, busy, back, tab, editBill, apply, selectedBill, initialize, reload, tabs, type Page } from './services/session';
import { Bills, BillForm, BillDetail } from './components/Bills';
import { Stats } from './components/Stats';
import { Assets, Cash, Holding, Performance, Plans, Trades, restoreDisplay } from './components/Assets';
import { Account, Auto, Backup, Logs, Model, Preferences, ReadKey, Settings, Update, initUpdate } from './components/Settings';
import { Button, muted, Sheet } from './components/UI';
import { Mark } from './components/icons';
import { deleteNativeTransaction } from './services/walletStore';

function screen(key: Page) {
  switch (key) {
    case '账单': return <Bills />;
    case '统计': return <Stats />;
    case '记账': case '编辑账单': return null;
    case '分类明细': return <BillDetail />;
    case '资产': return <Assets />;
    case '新建持仓': case '持仓详情': return null;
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
  const base = key === '记账' || key === '编辑账单' ? billBackground() : key === '新建持仓' || key === '持仓详情' ? assetBackground() : key;
  return <Scroll testID="page" class="flex-1 bg-white" contentClass="mx-auto w-full max-w-2xl px-4 pt-4 pb-5 gap-3">{screen(base)}</Scroll>;
}
function App() {
  const modal = () => ['记账', '编辑账单', '新建持仓', '持仓详情'].includes(page());
  const base = () => page() === '记账' || page() === '编辑账单' ? billBackground() : page() === '新建持仓' || page() === '持仓详情' ? assetBackground() : page();
  const main = () => !modal() && tabs.some(key => key === base());
  const heading = () => base() === '账单' ? '我的账本' : base() === '统计' ? '数据统计' : base() === '资产' ? '资产管理' : base() === '设置' ? '设置' : base();
  BackHandler.on('press', back);
  initialize();
  initUpdate();
  void restoreDisplay().catch(() => {});
  return <View class="flex-1 bg-white pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
    {!modal() ? <View class="flex-row items-center gap-3 px-6 h-16 bg-white border-b border-zinc-200">
      {!main() ? <Button small label="返回" press={back} /> : null}
      <Text class="flex-1 text-2xl font-bold tracking-tight text-zinc-950">{heading()}</Text>
      {busy() ? <Text class={muted}>处理中</Text> : null}
    </View> : null}
    {ready() ? <ErrorBoundary fallback={(_error, reset) => <View class="flex-1 justify-center p-6 gap-3">
      <Text class={muted}>页面加载失败</Text><Button label="返回账单" press={() => { tab('账单'); reset(); }} />
    </View>}>
      {content(page())}
      {main() && !modal() ? <View class="flex-row bg-white items-center px-1 h-16 border-t border-zinc-200">
        {(['账单', '统计', '记账', '资产', '设置'] as const).map(key => <View role="button" accessibilityLabel={key}
          class="flex-1 h-full items-center justify-center" onPress={() => { if (!busy()) key === '记账' ? editBill() : tab(key); }}>
          {key === '记账' ? <View class="size-14 rounded-full bg-zinc-950 items-center justify-center"><Text class="text-3xl text-white">＋</Text></View>
            : <Mark name={key==='账单'?'book':key==='统计'?'stats':key==='资产'?'wallet':'settings'} active={base()===key}/>}
        </View>)}
      </View> : null}
    </ErrorBoundary> : <View class="flex-1 items-center justify-center gap-4">
      <Text class={muted}>{loadError() || '正在读取账本'}</Text>{loadError() ? <Button label="重试" press={reload} /> : null}
    </View>}
    {ready() && (page() === '记账' || page() === '编辑账单') ? <Sheet title="" close={back} maxHeight="max-h-[92%]"><BillForm onDelete={async()=>{const bill=selectedBill();if(bill)apply(await deleteNativeTransaction(bill.id));}} /></Sheet> : null}
    {ready() && (page() === '新建持仓' || page() === '持仓详情') ? <Sheet title={page()==='持仓详情'?'编辑资产':'添加资产'} close={back} maxHeight="max-h-[92%]"><Holding /></Sheet> : null}
  </View>;
}
mount(App);
