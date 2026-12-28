# Bilibili 插件

`bili@1.0.0` 使用 `bili-media@1.0.0` 提供的画质和分 P 能力。推荐使用 Astra 2.0 与 Node.js 24 或更高版本。音视频处理需要 FFmpeg 与 ffprobe。正式安装见[快速开始](../README.md#快速开始)。下文提供从本地构建和隔离验收的方法。

## 构建

在插件仓根目录执行。无需检出 Astra 主仓即可检查源码、生成两个压缩包和本地索引。

```powershell
npm ci --ignore-scripts
npm run check
$trial = Join-Path ([IO.Path]::GetTempPath()) ("bili-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $trial | Out-Null
npm run pack:local -- (Join-Path $trial packages) bili
Get-Content (Join-Path $trial packages/index.json)
```

输出目录必须是新目录。打包器从 `plugin.json` 递归收集依赖，输出 `index.json` 及两个 `.tar.gz`。此操作不签名，不改 `registry` 或线上版本。只有可信开发者审过的原生包才可使用。它们在宿主进程执行，能力声明和摘要校验不能提供安全沙箱。

## 从空宿主安装

如果主仓在相邻的 `astra-cli` 目录，先在其中执行 `npm ci` 与 `npm run build:core`。回到这里，在同一个试用 PowerShell 窗口执行以下命令。环境变量调整限当前窗口。

```powershell
$bin = (Resolve-Path ../astra-cli/.data/build/core/astra.mjs).Path
Get-ChildItem Env: | Where-Object Name -like 'ASTRA_*' | Remove-Item
$env:ASTRA_HOME = Join-Path $trial home
$env:ASTRA_PLUGIN_INDEX = Join-Path $trial packages/index.json
node $bin auth owner-token
$plan = node $bin plugin install bili --dry-run | ConvertFrom-Json
$plan.data | ConvertTo-Json -Depth 8
```

预览应显示 44 条命令、两个包的 SHA-256、能力清单和空的 `serviceRead`。先核对，再单独执行确认命令。

```powershell
node $bin plugin install bili --accept-plan $plan.data.planDigest
node $bin plugin doctor bili
node $bin help bili
node $bin bili account
node $bin bili info BV17x411w7KC
```

公开查询会访问 Bilibili。个人登录须由使用者在自己的实例发起 `bili login start`，扫码后执行 `bili login poll`。`login clear bili` 清除该实例的会话。禁止提交试用目录、扫码图片、凭据或备份。

## 运行边界

| 能力 | 设计及验证方式 |
|---|---|
| 登录 | 宿主处理扫码和身份确认，成功后写入兼容会话文件。插件通过 `host().session` 取得账号摘要。宿主按请求目标和命令附加 Cookie 或 CSRF |
| 依赖 | `bili-media` 不注册命令，不申请宿主能力。`bili` 声明 `^1.0.0`，通过 `services.dependencies` 解析分 P 和画质。验收会用带标记的测试库替换依赖，验证实际调用 |
| 共享服务 | `plugins/bili/host.ts` 按调用注入宿主服务。历史归档读写按 UID 分区。媒体根目录、文件、FFmpeg、标签、资产保护和通知使用宿主能力，不需要 Music 插件 |
| 权限 | 默认仅本机文件身份的 owner 使用。需共享时同时核准两包摘要与 `--service-read allow`，再为服务主体逐项授予 `bili.info`、`bili.search`、`bili.history.stats` 或 `bili.history.search`。历史是当前登录账号的私人数据。通配符不生效，`--service-read deny` 可撤回共享 |
| 任务 | `worker` 由宿主调度，不注册公开命令。任务固定发起者、令牌 ID、账号摘要、宿主版本、插件代和依赖摘要。升级后旧任务按原版本恢复。缺包、跨主体或撤权时拒绝恢复 |
| 调度 | `schedule add sample --every 6h --cmd "bili info BV17x411w7KC" --disabled` 创建停用计划。启用后由 `schedule run sample` 或到期的 `schedule tick` 按当前版本执行。共享库只接受绑定实例，测试不需要系统定时器 |

禁用 `bili` 可暂停新任务和调度。`plugin doctor bili` 展示需处理的任务。移除前先检查 `plugin remove bili --dry-run`。移除主包后才移除未被其他包使用的库。数据、会话和历史包保留，可用同一摘要重装。升级或回退后重新检查服务批准状态。

## 维护

- `sdk/` 是主仓的 SDK 快照。更新时从主仓执行 `npm run sdk:export`，核对 `SHA256.json` 和 API 变化，再同步整份快照。插件不能导入宿主内部模块。
- 主仓 `scripts/verify-bili.mjs` 使用本地索引、原版对照入口和独立目录，覆盖扫码夹具、真实 CLI、SQLite、本地 HTTPS MCP、调度、任务、合成静音媒体与备份。`--with-postgres` 另启一个临时 PostgreSQL 实例。
- 独立发布时先让 `bili-media` 的兼容版本进入签名索引，再发布 `bili`。索引校验会检查版本范围、平台和撤销状态。具体分发操作遵循[发布指南](release.md)。请勿把本地索引当作签名预览源。
