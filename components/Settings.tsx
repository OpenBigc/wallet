import { signal, computed, effect, cleanup, host, Text, View } from 'nsh';
import { android, confirm, toast } from '../services/host';
import { apply, cloud, go, page, quotes, reload, report, run, save, status, sync, visible, wallet } from '../services/session';
import { Cloud, cloudStatusText } from '../services/cloudSync';
import { buildBackupPayload, mergeBackupData, parseBackupFile } from '../services/dataBackup';
import { DEFAULT_CAPTURE_PROMPT, ScreenCaptureBookkeeping as Capture, saveNativeLlmConfig, saveNativeSnapshot, testNativeFundQuoteSource } from '../services/walletStore';
import { RecoveryAccess, recoveryAccessLabel, recoveryServiceLabel, type RecoveryStatus } from '../services/accessibilityRecovery';
import { AppUpdater, type UpdateCheck } from '../services/appUpdate';
import { getRetryableCaptureLogIds } from './captureLogRetry';
import { Button, Choice, Field, LineItem, card, muted, row, title } from './UI';
import type { FundQuoteSource, WalletSnapshot } from '../types';

export function Settings() {
  return <View class="gap-3">
    <View class={card}>
      <LineItem label={cloud()?.username || '云账户'} value={cloud() ? cloudStatusText(cloud()!) : ''} press={() => go('云账户')} />
      <LineItem label="备份与恢复" press={() => go('备份与恢复')} />
    </View>
    <View class={card}>
      <LineItem label="自动记账" press={() => go('自动记账')} />
      <LineItem label="识别记录" value={String(wallet().captureLogs.length)} press={() => go('识别记录')} />
      <LineItem label="模型设置" value={wallet().llmConfig.modelName} press={() => go('模型设置')} />
      <LineItem label="偏好设置" press={() => go('偏好设置')} />
    </View>
    <View class={card}><LineItem label="应用更新" value={update()?.currentVersion} press={() => go('应用更新')} /></View>
  </View>;
}
async function exportData(snapshot: WalletSnapshot) {
  if (await android<boolean>('export', JSON.stringify(buildBackupPayload(snapshot), null, 2))) toast('备份已导出');
}
export function Backup() {
  async function restore(mode: 'append'|'overwrite') {
    const text = await android<string | null>('import');
    if (text === null) return;
    const data = parseBackupFile(text, mode);
    const base = wallet(), account = await Cloud.getStatus();
    if (base.cloudAccountId !== account.accountId) throw Error('账户已切换');
    if (mode === 'overwrite' && account.loggedIn) {
      const ticket = await Cloud.prepareRestore();
      if (!await confirm('将替换此账户所有设备的账本。继续？')) return;
      await Cloud.restore({ ticket, data }); await reload();
    } else {
      if (!await confirm(`${mode === 'append' ? '追加' : '覆盖本机账本'}：${data.transactions.length} 笔账单，${data.assetHoldings.length} 个持仓？`)) return;
      if (wallet().cloudAccountId !== base.cloudAccountId || wallet().localRevision !== base.localRevision) throw Error('账本已更新，请重试');
      apply(await saveNativeSnapshot({ ...base, ...mergeBackupData(base, data, mode) }, 'append'));
    }
    toast('导入完成');
  }
  return <View class={card}>
    <Text class={muted}>{wallet().transactions.length} 笔账单 · {wallet().assetHoldings.length} 个持仓</Text>
    <Button primary label="导出备份" press={() => run(() => exportData(wallet()))} />
    <Button label="追加导入" press={() => run(() => restore('append'))} />
    <Button danger label="覆盖恢复" press={() => run(() => restore('overwrite'))} />
  </View>;
}
export function Account() {
  const username = signal(''), password = signal(''), next = signal('');
  const mode = signal<'login' | 'register'>('login');
  const editing = signal(false);
  void status().catch(report);
  async function auth() {
    const current = await Cloud.getStatus();
    if (current.hasLocalData && !await confirm(`将本机账本关联到“${username()}”？`)) return;
    cloud.set(await Cloud.authenticate({ action: mode(), username: username().trim(), password: password(), migrateLocal: current.hasLocalData }));
    password.set(''); await reload(); await sync();
  }
  return <View class="gap-3">
    <View class={card}>
      <Text class={title}>{cloud()?.username || '云账户'}</Text>
      <Text class={muted}>{cloud() ? cloudStatusText(cloud()!) : '正在连接'}　{cloud()?.error}</Text>
      {cloud()?.loggedIn ? <View class="gap-3">
        <Text class={muted}>待上传 {cloud()?.pendingCount} · {cloud()?.lastSyncAt ? new Date(cloud()!.lastSyncAt).toLocaleString('zh-CN') : '尚未同步'}</Text>
        <Button primary label="立即同步" press={() => run(sync)} />
        {cloud()?.hasRecovery || cloud()?.recoveryRequired ? <Button label="导出恢复副本" press={() => run(async () => exportData(await Cloud.getRecovery()))} /> : null}
        {cloud()?.recoveryRequired ? <Button label="恢复同步" press={() => run(async () => {
          if (await confirm('本机数据已保留副本。载入云端账本？')) { cloud.set(await Cloud.resume()); await reload(); }
        })} /> : null}
        <LineItem label="只读 API" press={() => go('只读 API')} />
        <Button label="修改密码" press={() => editing.set(!editing())} />
        {editing() ? <View class="gap-2">
          <Field label="原密码" secret value={password()} change={v => password.set(v)} />
          <Field label="新密码" secret value={next()} change={v => next.set(v)} />
          <Button primary label="确认修改" press={() => run(async () => {
            cloud.set(await Cloud.changePassword({ currentPassword: password(), newPassword: next() }));
            password.set(''); next.set(''); editing.set(false); toast('密码已修改');
          })} />
        </View> : null}
        <Button danger label="退出登录" press={() => run(async () => {
          if (await confirm('确认退出登录？')) { cloud.set(await Cloud.logout()); await reload(); }
        })} />
      </View> : <View class="gap-3">
        <Choice values={{ login: '登录', register: '注册' }} selected={mode()} change={v => mode.set(v)} />
        <Field label="用户名" value={username()} change={v => username.set(v)} />
        <Field label="密码" secret value={password()} change={v => password.set(v)} />
        <Button primary label={mode() === 'login' ? '登录账户' : '注册账户'} press={() => run(auth)} />
      </View>}
      <Button label="测试连接" press={() => run(async () => toast((await Cloud.testConnection()).ok ? '连接成功' : '连接失败'))} />
    </View>
  </View>;
}
export function ReadKey() {
  const accountId = wallet().cloudAccountId!;
  const key = signal(''), active = signal<boolean | null>(null), shown = signal(false);
  const refresh = async () => {
    const result = await Cloud.getReadApiKeyStatus({accountId});
    active.set(result.active); key.set(result.key ?? '');
  };
  void refresh().catch(report);
  effect(() => {
    if (!visible()) shown.set(false);
    if (shown()) { const timer = setTimeout(() => shown.set(false), 30000); return () => clearTimeout(timer); }
  });
  return <View class={card}>
    <Text class={muted}>{active() === null ? '正在查询' : active() ? '已启用' : '未启用'}</Text>
    {key() ? <View class="gap-3"><Text class="text-slate-800">{shown() ? key() : '••••••••••••••••'}</Text>
      <Button label={shown() ? '隐藏' : '显示'} press={() => shown.set(!shown())} />
      <Button label="复制密钥" press={() => run(async () => { await Cloud.copyReadApiKey({accountId, key: key()}); toast('已复制'); })} /></View> : null}
    {active() !== null ? <Button label={active() ? '更换密钥' : '生成密钥'} press={() => run(async () => {
      if (!await confirm(active() ? '旧密钥将立即失效，继续？' : '持有密钥可读取现金、持仓和全部收支。确认生成？')) return;
      key.set((await Cloud.generateReadApiKey({accountId})).key); active.set(true); shown.set(false);
    })} /> : <Button label="重试" press={refresh} />}
    {active() ? <Button danger label="撤销密钥" press={() => run(async () => {
      if (!await confirm('撤销后密钥立即失效，继续？')) return;
      await Cloud.revokeReadApiKey({accountId}); key.set(''); active.set(false);
    })} /> : null}
  </View>;
}
export function Auto() {
  const access = signal<RecoveryStatus | null>(null), settings = signal(wallet().autoBookkeepingSettings);
  async function refresh() {
    if (!visible() || page() !== '自动记账') return;
    access.set(await RecoveryAccess.getRecoveryStatus()); settings.set(await Capture.getStatus());
  }
  effect(() => { if (visible()) void refresh().catch(report); });
  const timer = setInterval(() => void refresh().catch(report), 5000);
  cleanup(() => clearInterval(timer));
  return <View class="gap-3">
    <View class={card}>
      <LineItem label="无障碍服务" value={access() ? recoveryServiceLabel(access()!) : ''} press={() => Capture.openAccessibilitySettings()} />
      <LineItem label="支付自动截图" value={settings().paymentAutoCapture ? '已开启' : '已关闭'} press={() => run(async () => {
        settings.set(await Capture.setPaymentAutoCapture({enabled: !settings().paymentAutoCapture}));
      })} />
      <LineItem label="通知权限" value={access()?.notificationPermissionGranted ? '已开启' : '未开启'} press={() => RecoveryAccess.openRecoveryNotificationSettings()} />
      <LineItem label="电池优化" value={access()?.batteryOptimizationIgnored ? '不受限' : '受限'} press={() => Capture.requestIgnoreBatteryOptimization()} />
      <LineItem label="后台与自启动" press={() => RecoveryAccess.openRecoveryBackgroundSettings()} />
      <LineItem label="识别记录" press={() => go('识别记录')} />
      {settings().lastError ? <Text class="text-red-700">{settings().lastError}</Text> : null}
    </View>
    <View class={card}>
      <LineItem label="自动恢复" value={access() ? recoveryAccessLabel(access()!) : ''} />
      {access() && !access()!.secureSettingsGranted ? <View class="gap-2">
        <Text class={muted}>使用电脑通过 ADB 授权</Text><Text class={muted}>{access()?.grantCommand}</Text>
        <Button label="复制授权命令" press={async () => { await RecoveryAccess.copyRecoveryGrantCommand(); toast('已复制'); }} />
        <Button label="开发者选项" press={() => RecoveryAccess.openRecoveryDeveloperSettings()} />
      </View> : null}
    </View>
    <View class={card}><Text class={title}>已记住的页面</Text>
      {!settings().rememberedPages?.length ? <Text class={muted}>暂无记录</Text> : null}
      {settings().rememberedPages?.map(item => <LineItem label={item.appLabel} detail={item.activityName} value="移除" press={() => run(async () => {
        if (await confirm('移除此页面？')) settings.set(await Capture.removeRememberedPage({ key: item.key }));
      })} />)}
    </View>
  </View>;
}
export function Logs() {
  const selected = signal(''), limit = signal(30);
  const retryable = computed(() => getRetryableCaptureLogIds(wallet().captureLogs));
  const logs = computed(() => [...wallet().captureLogs].sort((a,b) => b.capturedAt.localeCompare(a.capturedAt)));
  return <View class="gap-3">
    {!logs().length ? <Text class={muted}>暂无识别记录</Text> : null}
    {logs().slice(0, limit()).map(log => <View class={card}>
      <LineItem label={log.summary || log.merchantName || log.pageInfo?.appLabel || '截图识别'} detail={new Date(log.capturedAt).toLocaleString('zh-CN')}
        value={log.status === 'success' ? '识别完成' : log.status === 'failed' ? '识别失败' : '正在识别'} press={() => selected.set(selected() === log.id ? '' : log.id)} />
      {log.failureReason ? <Text class="text-red-700">{log.failureReason}</Text> : null}
      {selected() === log.id ? <View class="gap-2">
        <Text class={muted}>{log.triggerType === 'automatic' ? '自动截图' : '手动截图'} · {log.triggerRule || log.failureStage || ''} {log.httpStatus || ''}</Text>
        {log.imagePath ? <Button label="查看截图" press={() => android('preview', log.imagePath)} /> : null}
        <Text class={muted}>{JSON.stringify(log.pageInfo, null, 2)}</Text>
        <Text class={muted}>{log.assistantReplyRaw || JSON.stringify(log.assistantReplyParsed)}</Text>
        <Text class={muted}>{log.responseBodyRaw}</Text>
        {retryable().has(log.id) ? <Button label="重试识别" press={() => run(async () => { await Capture.retryCaptureLog({logId: log.id}); await reload(); })} /> : null}
      </View> : null}
    </View>)}
    {limit() < logs().length ? <Button label="更多记录" press={() => limit.update(n => n + 30)} /> : null}
  </View>;
}
export function Model() {
  const config = wallet().llmConfig;
  const base = signal(config.baseUrl), key = signal(config.apiKey), model = signal(config.modelName), prompt = signal(config.capturePrompt);
  const timeout = signal(String(config.timeoutMs / 1000)), result = signal('');
  async function persist() {
    if (!Number.isFinite(+timeout()) || +timeout() <= 0) throw Error('超时时间无效');
    apply(await saveNativeLlmConfig({ apiKey: key().trim(), modelName: model().trim(), baseUrl: base().trim(), timeoutMs: +timeout() * 1000, capturePrompt: prompt() }));
  }
  return <View class={card}>
    <Field label="接口地址" value={base()} change={v => base.set(v)} />
    <Field secret label="API 密钥" value={key()} change={v => key.set(v)} />
    <Field label="模型名称" value={model()} change={v => model.set(v)} />
    <Field numeric label="超时（秒）" value={timeout()} change={v => timeout.set(v)} />
    <Field multi label="截图提示词" value={prompt()} change={v => prompt.set(v)} />
    <View class={row}>{['expense_categories', 'income_categories'].map(k => <Button grow small label={k === 'expense_categories' ? '插入支出分类' : '插入收入分类'} press={() => prompt.update(t => `${t}{{${k}}}`)} />)}</View>
    <Button label="恢复默认提示词" press={() => prompt.set(DEFAULT_CAPTURE_PROMPT)} />
    <Button label="保存并测试" press={() => run(async () => {
      await persist(); const r = await Capture.testModelConfig();
      result.set(`${r.message} · ${r.elapsedMs} ms\n${r.assistantReplyRaw || r.responseBodyRaw || ''}`);
    })} />
    {result() ? <Text class={muted}>{result()}</Text> : null}
    <Button primary label="保存设置" press={() => run(persist, true)} />
  </View>;
}
export function Preferences() {
  const months = signal(wallet().appSettings.expenseAverageMonths), source = signal<FundQuoteSource>(wallet().appSettings.fundQuoteSource);
  const sources = { eastmoney: '东方财富', sina: '新浪', tencent: '腾讯', legacy: '旧版' };
  const test = signal('');
  return <View class={card}>
    <Text class={title}>日均支出统计周期</Text>
    <View class="flex-row flex-wrap gap-2">{Array.from({length:12}, (_, i) => i+1).map(n => <Button small label={`${n}个月`} primary={months() === n} press={() => months.set(n)} />)}</View>
    <Text class={title}>基金行情源</Text>
    <Choice values={sources} selected={source()} change={v => source.set(v)} />
    <Button label="测试行情源" press={() => run(async () => {
      const fund = wallet().assetHoldings.find(h => h.assetType === 'fund');
      const r = await testNativeFundQuoteSource(source(), fund?.code || '004388', fund?.name || '');
      test.set(`${r.message} ${r.quoteTime ?? ''}`);
    })} />
    <Text class={muted}>{test()}</Text>
    <Button primary label="保存偏好" press={() => run(async () => {
      await save({ appSettings: { ...wallet().appSettings, expenseAverageMonths: months(), fundQuoteSource: source() } }); void quotes();
    }, true)} />
  </View>;
}
const update = signal<UpdateCheck | null>(null), progress = signal(''), downloaded = signal(false);
async function check(start = false) {
  const result = await AppUpdater.checkUpdate();
  update.set(result); downloaded.set(false); progress.set('');
  if (start && result.available && await confirm(`发现新版本 ${result.release?.versionName}，查看更新？`)) go('应用更新');
  if (!start && !result.available) toast('已是最新版本');
}
export function initUpdate() {
  host.on<{percent: number}>('downloadProgress', e => progress.set(`下载中 ${e.percent}%`));
  host.on<{status: string}>('installStatus', e => progress.set(e.status === 'opened' ? '安装已打开' : '未完成安装'));
  void check(true).catch(() => {});
}
export function Update() {
  return <View class={card}><Text class={title}>当前版本 {update()?.currentVersion || '—'}</Text>
    <Button label="检查更新" press={() => run(() => check())} />
    {update()?.available ? <View class="gap-3"><Text class={muted}>新版本 {update()?.release?.versionName} · {((update()?.release?.size || 0) / 1048576).toFixed(1)} MB</Text>
      <Button primary label={downloaded() ? '安装更新' : '下载更新'} press={() => run(async () => {
        try {
          if (!downloaded()) { await AppUpdater.downloadUpdate(); downloaded.set(true); }
          const result = await AppUpdater.installUpdate(); progress.set(result.permissionRequired ? '等待安装授权' : '安装已打开');
        } catch (e) { progress.set(''); throw e; }
      })} /><Text class={muted}>{progress()}</Text></View> : null}
  </View>;
}
