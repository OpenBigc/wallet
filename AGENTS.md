# AGENTS.md

## 语言规则

- 本项目内新增的记忆文档、说明文档、产品文案建议，默认全部使用中文书写。
- 除非用户明确要求英文，或代码/协议字段本身必须保留英文，否则不要输出英文版说明。

## 本机环境记忆

- JDK 21 路径：`E:\Java\jdk-21`
- ADB 路径：`E:\AndroidStudioSDK\platform-tools\adb.exe`
- 这个工作区的终端会话有时会默认落到其他 JDK。
- 在执行 Gradle 构建、Android 测试、APK 打包前，先设置：
- `JAVA_HOME=E:\Java\jdk-21`
- 把 `E:\Java\jdk-21\bin` 放到 `PATH` 前面

## Git 提交与持续交付

- 每次完成授权的代码改动并通过相关检查后，提交 Git 并推送远端。只提交本次涉及的改动，保留工作区其他修改。
- 推送到 `main` 时，GitHub Actions 在客户端和服务端检查通过后自动构建与发布 Android Debug 更新。
- 服务端生产部署沿用服务端部署流程。Android 手动发布用于排障和补发。

## 安装发布记忆

- 只要本项目代码有改动，并且变更会影响 Android 实际运行结果，就默认重新打包并安装到我的手机上。
- 默认使用 `E:\AndroidStudioSDK\platform-tools\adb.exe` 安装。
- 默认覆盖安装到当前已连接并已授权的真机，不要每次额外询问。
- 本项目仅供内部使用，默认始终构建和分发 Debug APK，使用 `assembleDebug`。
- Debug 产物：`android\app\build\outputs\apk\debug\app-debug.apk`。
- 保持 `com.smartwallet.app` 应用 ID、可调试状态及本机固定 Debug 签名；不得重新生成现有 Debug keystore。
- 用 `adb install -r` 覆盖安装，支持 `adb shell run-as com.smartwallet.app` 查看私有数据。
- 不需要 Release 打包、Release 签名密码或正式发布流程。
- 安装前核对签名；不兼容时保留旧应用，先完成并校验数据备份，不直接卸载。

## 应用内更新记忆

- 完整可复用流程见 `docs/Android更新分发.md`，发布前按文档查询服务器最新版本并完成相应检查。

- 应用启动时向现有云服务器检查更新，设置页保留手动检查入口。
- Android 更新由 GitHub Actions 分发。手动补发使用 `scripts\publish-android-update.ps1`。
- 自动发布根据线上版本递增 `versionCode` 和 `versionName`。手动发布前修改 `android\app\build.gradle` 中的本地默认版本。
- 更新服务地址：`https://wallet.kaida.sbs/api/v1/app-updates/android`。
- 服务端版本清单与安装包保存在仓库外 `/var/lib/wallet/releases`，沿用本机固定 Debug 签名。
- 更新下载后只校验大小和 SHA-256，签名兼容性由 Android 系统安装程序判断。

## 数据迁移与云端

- 当前唯一需要继承的数据是用户手机上的账本，允许为新架构重新设计格式。
- 升级前副本保存在仓库外 `E:\WalletBackups\2026-09-04-before-cloud`，包含原 JSON、应用文件归档与 SHA-256 校验清单。
- 迁移验收必须核对原有账单、分类、持仓、交易和收益历史的展示结果；不得因解析失败清空原数据。
- Android 数据库为 `wallet-v2.db`；账本修改和待上传操作在同一 SQLite 事务中保存。
- 数据库凭据、模型密钥、登录密码、服务器主密钥和用户数据副本均不得提交到 Git。

## 产品文案记忆

- 不要默认把 UI、通知、按钮、提示文案写成解释性文字。
- 这是之前反复出现过的问题，尤其体现在：
- UI 设计文案
- 通知文案
- 最终文案要像正式产品，而不是像助手在解释逻辑。
- 优先使用简短、状态化、产品化的表达，不要堆说明。
- 示例方向：
- 推荐：`截图已完成` / `正在识别` / `识别完成`
- 避免：`用户可以放心离开当前页面` 这类解释性、指导性过强的补充话术，除非产品明确要求

## 产品呈现记忆

- 最终形态要以产品的形式呈现，不要带明显的解释痕迹。
- 设计 UI 时，能不写辅助说明就不写，只有在确实影响理解时才补充。
- 标签、空状态、横幅、通知、弹窗文案都要尽量简洁、明确、像成品。
