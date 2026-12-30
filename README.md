# SmartWallet 记账

Android 单端记账与资产管理应用。界面由 Native Shell（NSH）渲染为 Android 原生视图；Java 宿主管理 SQLite、截图识别、后台任务、同步和应用更新。云端为 Node.js 24、Fastify、PostgreSQL 16 和 Nginx。

仅供内部使用，应用 ID `com.smartwallet.app`，沿用固定 Debug 签名。没有浏览器客户端，不需要 WebView、Capacitor 或单独的前端开发服务器。

## 功能

- 账单：计算器、收支分类、日期和摘要编辑、截图自动入账。
- 统计：按周、月、年查看收支、分类占比、趋势和账单明细。
- 资产：股票、基金、美股、人民币与美元现金、交易、定投、截图导入、收益历史和财务自由测算。
- 设置：云账户、只读 API、JSON 备份与恢复、模型和自动记账设置、识别记录、行情源及应用更新。

## 结构

- `App.tsx`、`components/`：NSH TSX 页面、原生输入和 Plot 图表。
- `services/session.ts`：信号状态、导航、生命周期、账户切换、同步和行情刷新。
- `services/host.ts`、`services/walletStore.ts`：宿主调用和账本快照校验。
- `android/app/src/main/java/com/smartwallet/app/`：`MainActivity` 只加载 APK 中的 `nsh/bundle.nshc`；`HostModule` 注册原生方法。`data/`、`assets/`、`screencapture/`、`accessibility/` 为业务实现。
- `server/`：云服务和客户端与服务端共享的现金计算规则。
- `tests/wallet.test.tsx`：NSH 无界面交互测试。旧版存储格式只用于兼容性测试，不打进 APK。

## 本地构建

构建机使用 Windows 或 Linux x64、Node.js 22/24、JDK 21、Android SDK 35 和 NDK `28.2.13676358`。最低系统版本 Android 11（API 30）。先配置 `JAVA_HOME`、`PATH` 和 SDK 路径，确保本机固定 Debug 签名文件已存在。

```powershell
npm ci
npm run check
Push-Location android
try { .\gradlew.bat testDebugUnitTest assembleDebug } finally { Pop-Location }
```

`npm run check` 依次构建 NSH、检查类型、运行 Vitest 和 NSH 测试。Gradle `preBuild` 也会自动构建界面。`scripts/nsh.mjs` 固定 NSH 0.11.1，首次通过 `curl` 下载并校验官方工具和 Android AAR，解压需 `tar`（Linux 还需 `unzip`）。`.tools/`、`.nsh/`、`dist/` 为本地工具和生成物，不提交。NSH 生成类型后再单独运行 `tsc`。

APK：`android/app/build/outputs/apk/debug/app-debug.apk`。只在核对包名、签名和版本后用 `adb install -r` 覆盖安装。不要卸载旧应用或重建签名。`main` 的自动发布和手动补发见 [Android 更新分发](docs/Android更新分发.md)。

## 数据与运维

- 已运行 SQLite 版本的设备原地继续使用 `wallet-v2.db`、现有账户和 Android Keystore。账本变更和待上传操作在同一事务内保存。仅保存在旧浏览器存储中的数据需先在旧版中导出；NSH 不读取浏览器本地存储。
- 文件导入导出通过 Android 系统文件选择器。备份不包含登录凭据、模型密钥或截图原图。用户账本、密钥和服务器配置不得提交。
- 服务端部署与恢复：[server/README.md](server/README.md)；[云端同步与调试](docs/云端同步与调试.md)；[无障碍自动恢复](docs/无障碍自动恢复.md)。
