# 记账云端服务

运行架构：Node.js 24 / Fastify / PostgreSQL 16，Nginx 暴露 HTTPS 8443。应用与 PostgreSQL 仅监听回环地址。客户端使用 https://wallet.kaida.sbs。

`GET /api/v1/market/exchange-rate?base=USD&quote=CNY` 返回美元兑人民币参考汇率。服务端缓存六小时；上游暂时不可用时沿用最近一次有效值。

## 部署

目标主机为 Ubuntu 24.04，已有 443 服务继续运行。首次准备环境：

1. 安装 postgresql-16、nginx、python3-venv、xz-utils。
2. 将本仓库 server 目录复制到 /opt/wallet/server，排除 node_modules 和 dist。
3. 使用 root 执行 deploy/bootstrap.sh，安装官方 Node.js 24 并校验 SHA-256，创建运行账户、生产数据库和隔离测试数据库。
4. 使用 /opt/wallet-certbot/bin/certbot，以 webroot /var/www/wallet-acme、IP 地址 152.32.147.55 和 shortlived 配置申请受信任证书，证书名称为 152.32.147.55。
5. 执行 deploy/activate.sh，构建、迁移数据库、启用 API 和备份/证书定时任务。

后续升级先备份数据库，再上传代码并执行 activate.sh。bootstrap.sh 仅用于首次准备；已有配置和证书应保留。

## Android 应用更新

可复用的完整操作步骤见 [Android 更新分发](../docs/Android更新分发.md)。

应用启动时检查新版本；设置页可手动检查。用户确认后下载安装包，校验 SHA-256、应用 ID、递增版本号、Debug 状态和现有签名，再打开 Android 安装程序。首次更新可能需要允许“记账”安装应用，授权返回后继续安装。系统安装确认仍由用户完成。

只构建和发布 Debug APK，沿用本机固定 Debug 签名。发布前递增 `android/app/build.gradle` 的 `versionCode`，并修改 `versionName`。在项目根目录执行：

```powershell
.\scripts\publish-android-update.ps1
```

脚本执行 `assembleDebug`，校验包名、可调试状态和固定签名，通过 SSH 上传并原子发布。`-SkipBuild` 可发布已经构建好的 Debug APK；版本号必须比服务器已发布版本大。安装包和 `latest.json` 保存在仓库外 `/var/lib/wallet/releases`，旧安装包保留供正在下载的客户端使用，不写入账本或凭据。

`GET /api/v1/app-updates/android` 返回 `{release: null}` 或最新版本信息；`GET /api/v1/app-updates/android/:version.apk` 下载安装包。两个接口无需登录，不涉及用户数据。尚未包含更新功能的旧客户端需要先安装一次带更新功能的版本，之后通过应用内更新。

配置文件位于 /etc/wallet/server.env，权限为 root:wallet 640：

| 字段 | 用途 |
| --- | --- |
| DATABASE_URL | 生产数据库连接 |
| WALLET_MASTER_KEY | 32 字节 Base64 主密钥 |
| PORT | 本机 HTTP 监听端口，默认 8787 |

配置文件和主密钥必须独立妥善备份，不能提交到仓库。更换主密钥前需要解密重加密已有模型配置及恢复副本。

## 协议

业务接口位于 /api/v1。账户管理与同步使用 Bearer 登录令牌，账单查询使用独立账单密钥。注册、登录、刷新、更新和行情接口公开提供。服务端根据凭据确定数据归属。

| 接口 | 用途 |
| --- | --- |
| POST /auth/register、/auth/login | 用户名、密码登录 |
| POST /auth/refresh | 更新短期访问令牌 |
| POST /auth/logout、/auth/password | 退出、改密；改密撤销旧会话 |
| POST /sync/push | deviceId、epoch、operations |
| GET /sync/pull?cursor=0&epoch=1 | 分页返回 changes、nextCursor、epoch、hasMore |
| POST /backup/restore | id、epoch、revision、data |
| GET、POST、DELETE /bill-api-key | 查看密钥状态、生成或更换密钥、撤销密钥 |
| GET /bills | 使用账单密钥查询已同步的收支账单 |
| GET、POST、DELETE /finance-api-key | 登录会话查看状态、生成或轮换、撤销独立的财务只读密钥 |
| GET /finance/* | 使用财务只读密钥查询汇总与明细 |
| POST /sync/finance-quotes | 仅登录会话同步估值所需的报价 |
| GET /health | 数据库连通性与协议版本 |

每个操作包含 id、mode 和 changes。mode 为 mutate、append 或 seed；changes 包含 kind、id、value，删除使用 null，fields 表示设备实际修改的字段。seed/append 将导入持仓视为基线，mutate 中的新交易或待结算交易完成时原子更新当前持仓。

操作按账户行锁串行提交，revision 由服务器递增。重复操作编号及相同请求只确认一次；同编号不同内容返回 409。恢复操作同时校验 epoch/revision，并创建加密副本、递增 epoch。旧设备收到 EPOCH_CHANGED 后停止自动上传。

records 保存当前记录及删除标记；所有账本表启用强制 RLS。服务数据库角色没有超级用户或 BYPASSRLS 权限。模型配置在 records 中整体加密，恢复副本整体加密，operations 仅保存摘要而不保存明文请求。

### 账单查询

在 Android 应用的「设置 → 云端账户 → 账单 API 密钥」中生成、查看和复制完整密钥。每个账户同时有一把有效密钥。更换、撤销、修改或重置账户密码会使当前密钥失效。服务端加密保存密钥，并使用 SHA-256 摘要验证账单请求。曾只保存摘要的旧密钥可以继续查询账单，更换后可以查看完整密钥。

在 AI 工具的密钥配置中保存账单密钥，用 HTTPS 请求并将密钥放入 `Authorization` 请求头。例如，使用已设置的 `WALLET_BILL_KEY` 查询 9 月支出：

```powershell
Invoke-RestMethod 'https://wallet.kaida.sbs/api/v1/bills?from=2026-09-01&to=2026-09-30&type=expense' `
  -Headers @{ Authorization = "Bearer $env:WALLET_BILL_KEY" }
```

| 可选参数 | 说明 |
| --- | --- |
| `from`、`to` | 账单记录中的日期，格式为 `YYYY-MM-DD`，含边界 |
| `type` | `expense` 为支出，`income` 为收入 |
| `limit` | 每页 1 至 100 条，默认 50 条 |
| `cursor` | 上一页的 `nextCursor`，继续使用原筛选条件 |

返回 `bills` 和 `nextCursor`。账单按日期倒序排列，同日按记录 ID 倒序排列。`nextCursor` 为 `null` 表示已到最后一页。每条账单包含 `id`、`amount`、`type`、`date`、`note`、`categoryId`、`categoryName` 和 `merchantName`，分类或商户名称缺失时为 `null`。查询只返回有效的外部收支账单。资产交易和旧版理财账单保留在原始账本中。

### 财务只读查询

更新 Android 后，在「设置 → 云端账户 → 财务只读 API 密钥」生成密钥。仅在生成时返回明文，服务端只存摘要。密钥离开该页面后无法重新获取，可更换或撤销。改密、重置密码也会撤销授权。旧账单密钥仍只能访问 `/bills`，两把密钥独立，财务密钥用 `/finance/bills` 查收支。查询权限不包含账户、同步、恢复、模型或识别日志。

在 Dot 使用此前保存账单密钥的受保护凭据入口，另存为 `WALLET_FINANCE_KEY`，仅对 Wallet 的 HTTPS 请求注入。若当前入口不能保护密钥，不要粘贴到聊天、脚本、日志或网址。关闭重定向，禁用请求头和响应正文日志。下面的 PowerShell 示例只显示字段名。

```powershell
$base = 'https://wallet.kaida.sbs/api/v1/finance'
$headers = @{Authorization = "Bearer $env:WALLET_FINANCE_KEY"}
$result = Invoke-RestMethod "$base/summary" -UserAgent 'Dot-Wallet-ReadOnly-Check/1.0' -Headers $headers -MaximumRedirection 0
$result.PSObject.Properties.Name
```

所有查询均为 GET，路径相对 `/api/v1/finance`。明细返回 `items` 和 `nextCursor`，传 `limit` 1 至 100，默认 50。用相同筛选条件和上页的 `cursor=<nextCursor>` 继续，直到返回 null。日期为记录原文的前十位，`from`、`to` 含首尾日，按日期和编号倒序。分类只按编号倒序。

| 路径 | 内容 | 日期字段和筛选 |
| --- | --- | --- |
| /summary | 期初、原币现金、折合人民币现金、汇率、持仓市值、成本、浮盈、总资产、全部普通收支合计 | 无参数 |
| /holdings | 当前份额、原币成本和单位成本、报价、市值、人民币折算和更新时间 | updatedAt |
| /trades | 买入、卖出、定投、成交和现金更正 | occurredAt，type 为 buy、sell 或 recurring |
| /plans | 定投计划、金额、周期和启用状态 | nextDueDate |
| /performance | 历史收益与基准，period 为 week 时按周 | date |
| /bills | 普通收支、分类、商户、备注 | date，type 为 income 或 expense |
| /investment-bills | 旧理财和关联交易账单，仅供核对，不能再次累加 | 同上 |
| /recurring | 周期收支规则 | nextDueDate |
| /categories | 收支分类 | 不支持日期过滤 |

只读事务以同一云端快照计算每次响应。跨页有更新时可从第一页重新查询。`ledgerUpdatedAt` 是服务端记录的最近账本变动时间，升级前无时间记录时为 null。`deviceSyncStatus=unknown` 表示无法获知手机尚未上传的修改。

现金沿用手机算法，以期初人民币金额和设置时刻为界。普通收支按创建时间计入，已结算交易按结算时间或创建时间、原币和更正金额计入，排除待成交及作废项。缺少可用时间的记录不参与余额变动，数量见 `excludedUndatedBills` 和 `excludedUndatedTrades`。定投计划、周期规则、历史收益不重复入账。持仓直接用当前份额，按报价乘份额，再按美元汇率折算。总资产为现金加市值，缺期初、所需汇率或持仓价格时相应合计为 null。不要将 null 当零。

启用财务授权后，手机同步时单独上传有效的持仓报价与美元汇率。报价来自手机资产页缓存，非实时行情。查看 `quoteDate`、`periodEnd`、`syncedAt` 和 `valuation` 判断时效和缺项。旧客户端不上传报价。行情失败不阻塞账本同步，下次再试，期间可能沿用旧价。撤销授权、改密和覆盖恢复清理云端报价。

## 备份和还原

wallet-backup.timer 每天执行 PostgreSQL 自定义格式备份，目录为 /var/backups/wallet，保留 30 天。首次迁移和覆盖导入前还会在 recovery_backups 表中保存对应账户的加密快照。

这是同机备份；手机 JSON 导出用于保存服务器外的账本副本。服务器恢复还需要 /etc/wallet/server.env 中的主密钥。

先还原到独立检查数据库，确认表结构、记录数和应用查询正确，再安排生产切换：

```bash
sudo -u postgres createdb wallet_restore_check
sudo -u postgres pg_restore --no-owner --no-privileges -d wallet_restore_check /path/to/readable-backup.dump
```

备份目录默认只有 root 可读，可通过 root 打开备份文件并将标准输入交给 postgres 身份运行的 pg_restore。生产还原前停止 wallet.service、另存当前数据库并保留原配置；切换完成后重启服务并验证 /health。

可通过管理命令解密单个账户恢复快照，将输出重定向到受限文件：

```bash
export PATH=/opt/node24/bin:$PATH
set -a
source /etc/wallet/server.env
set +a
cd /opt/wallet/server
npm run admin -- export-recovery 用户名 备份编号
```

导出的管理恢复快照包含模型配置，仅用于受控恢复，不应公开分享。

## 重置密码与排查

以 root 加载 server.env 后，通过隐藏输入取得临时密码：

```bash
read -rs -p '新密码: ' WALLET_NEW_PASSWORD
export WALLET_NEW_PASSWORD
npm run admin -- reset-password 用户名
unset WALLET_NEW_PASSWORD
```

运行状态：systemctl status wallet.service；日志：journalctl -u wallet.service。日志只记录错误类型或代码，不输出请求正文。

证书每六小时检查续期，成功后重载 Nginx。续期验证可使用 certbot renew --cert-name 152.32.147.55 --dry-run --no-random-sleep-on-renew --run-deploy-hooks --deploy-hook "systemctl reload nginx"。

## 集成测试

以 root 加载 /etc/wallet/test.env，进入 /opt/wallet/server 后执行 npm test。测试启动 Fastify 内存接口，连接专用 wallet_test 数据库，创建并清理随机账户；禁止使用生产库运行。

覆盖账户隔离、RLS、密码和会话、密钥加密、幂等、分页、最后提交覆盖、投资去重、失败事务回滚、恢复版本检查及旧设备拦截。
