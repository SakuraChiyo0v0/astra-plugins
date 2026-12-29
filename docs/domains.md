# Astra 2 原生业务插件

这批插件把原先随 Astra 0.93.0 发布的 25 个业务域拆成 25 个版本独立的包。当前源码有 304 条命令，其中 297 条公开、7 条隐藏。它们需要 Astra 2.x、Node.js 24 或更高版本及可信域 SDK 1.2。BeatSaver 和 [Bilibili](bilibili.md) 使用各自的入口与能力声明，未计入这 25 个包。身份认证与通用调度仍由宿主管理。

## 从空实例试用

在一个独立的 PowerShell 窗口中进入插件仓根目录，避免改变原任务的环境变量。以下示例只打本地开发包，不写线上索引。`cloud` 会一并打出必需的 `quark`。单独选择 `media` 不会自动打出可选的 `device`。

```powershell
npm ci --ignore-scripts
npm run check
node scripts/domain-check.mjs
$trial = Join-Path ([IO.Path]::GetTempPath()) ("astra-domains-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $trial | Out-Null
npm run pack:local -- (Join-Path $trial packages) cloud media device weather
```

在同一窗口中继续。示例假定相邻的 Astra 2 主仓已执行 `npm run build:core`，也可把 `$bin` 改为其他 Astra 2 入口的绝对路径。不要把真实凭据复制到试用目录。

```powershell
$bin = (Resolve-Path ../astra-cli/.data/build/core/astra.mjs).Path
Get-ChildItem Env: | Where-Object Name -like 'ASTRA_*' | Remove-Item
$env:ASTRA_HOME = Join-Path $trial home
$env:ASTRA_PLUGIN_INDEX = Join-Path $trial packages/index.json
node $bin auth owner-token | Out-Null
$plan = node $bin plugin install cloud --dry-run | ConvertFrom-Json
$plan.data | ConvertTo-Json -Depth 8
```

人工核对计划里的能力、包摘要、命令和依赖后，用同一份计划的摘要批准。计划、索引或当前实例的锁定状态变化后，应重新预览。

```powershell
node $bin plugin install cloud --accept-plan $plan.data.planDigest
node $bin plugin doctor cloud
node $bin cloud status
node $bin plugin disable cloud
node $bin plugin enable cloud
```

使用 `npm run pack:local -- <新目录> --all` 可在一个新目录中生成全部插件及本地预设。正式使用应选择可核验的签名索引，不要把开发包当作发行物。兼容宿主如已包含同名业务域，在预览和确认时都须显式指定 `--replace-legacy`。切换后不要依赖卸载插件自动重新启用旧内置实现。

## 运行边界

- 入口只导出 `domain(services, dependencies)`。载入文件时不创建会话、初始化网络或注册处理器。宿主先检查包和依赖，再为当前实例调用工厂。返回的 `domain` 提供命令、会话、健康检查及资产识别，`api` 仅提供声明过的跨插件操作。
- `domain-sdk/index.ts` 引用公开的 `DomainPlugin` 泛型。`domain-sdk/host/*.d.ts` 提供类型，`domain-sdk/services.json` 列出允许运行时绑定的 26 个模块。宿主是实现的唯一来源。`entry` 只授予 Steam。插件代码不能通过相对路径导入主仓或其他插件的实现。
- 原生域在宿主进程执行，可使用 Node.js 内置能力。仅批准已审核、来源可信的包。类型、签名及 `--permission` 下静态导入检查都不构成运行时沙箱。
- `cloud` 要求 `quark@^1.0.0`。后者只暴露网盘操作、脱敏状态和格式化函数，不提供读取已保存 Cookie 的接口。从未单独配置的旧实例可以沿用 `quark.json`。`cloud login quark` 或 `cloud logout quark` 后会留下无凭据的 `cloud-quark-independent` 标记，此后只认 `cloud-quark.json`。独立会话损坏、删除或失效后必须重新登录。命令执行期间变更账号会终止后续分页和操作。`media` 可使用 `device@^1.0.0`。未装或未启用时，`--device auto` 与 `--device local` 在本地压缩，显式远端设备会报告缺少依赖。设备选择和 SSH 执行均留在 `device` 内部。`comic` 与 `novel` 分别内联标题归一和 ZIP 工具，不需要互相安装。
- 其他域没有插件级运行时依赖。`music.ffmpeg` 是音视频相关域共用的配置键，`proxy.url` 由宿主管理。读取这些键不要求安装音乐插件。默认不开放远端服务权限。即使本机所有者批准了 `--service-read allow`，仍需宿主审核过的命令、精确授权和当前依赖摘要同时通过。隐藏命令不对远端开放。
- `music`、`jm`、`novel`、`comic` 通过宿主任务队列调度。订阅建单由宿主核对订阅当前状态并原子占用，普通调用者不能代替宿主启动隐藏 worker。Steam 登录和挂机使用独立的受控后台入口，在扫码落盘、登录、重连与心跳时复核。不要手动执行隐藏命令。

## 业务范围和数据接管

计数包含内部入口。既有数据留在所选实例和业务目录中。安装不导入别的实例，不扫描或复制旧凭据。要接管旧实例，先备份本机配置、凭据、数据库与用户文件，核对路径和当前未完成任务，再在同一实例预览、批准、检查。以下文件名均相对于 `ASTRA_HOME`，数据库表名按方言可能不同。

| 插件 | 命令 | 主要数据或外部条件 |
| --- | ---: | --- |
| `music` | 55 | `netease-session.json`、`lx`、曲库、订阅、音频目录、FFmpeg |
| `media` | 8 | 输入与输出文件、FFmpeg、ffprobe，可选设备插件 |
| `epic` | 5 | `epic.json` 客户端会话 |
| `steam` | 20 | `steam-credentials.json`、登录及挂机状态、实例内 `steam-cache` |
| `vr` | 36 | `vr-session.json` 和二次验证待办；[VRCX-Sakura](#vrcx-sakura) 查询只需同步库读取权限 |
| `model` | 7 | `civitai.json`、用户指定的模型文件目录 |
| `quark` | 15 | `quark.json`、索引、整理计划、下载目录 |
| `cloud` | 10 | `cloud-<id>.json`，挂载已启用的夸克服务 |
| `pixiv` | 14 | `pixiv-cookie.txt`、`pixiv-subs.json`、图片目录 |
| `jm` | 14 | `jm`、章节目录、订阅与任务 |
| `douyin` | 15 | `douyin-session.json`、列表、视频与图文目录，含隐藏兼容别名 |
| `lol` | 8 | 对局和段位表、外部采集脚本及用户配置的 PC |
| `heybox` | 9 | `heybox.json`、缓存与冷却状态 |
| `hupu` | 8 | 帖子和评分缓存 |
| `llm` | 7 | `llm-providers.json` 及用户选择的端点 |
| `device` | 4 | `devices.json`，远端设备通过系统 SSH 配置连接 |
| `x` | 13 | `x.json`、`x-cookies.txt`、下载目录及外部工具 |
| `novel` | 14 | `novel`、书籍目录、索引、订阅与任务 |
| `comic` | 9 | `comic`、章节目录、任务与 CBZ |
| `archive` | 1 | Hermes 导出的数据库、可选文档目录和宿主的存档表 |
| `mail` | 7 | `mail.json` 中的邮箱设置与本机授权信息 |
| `weather` | 1 | 根命令，无需登录 |
| `xianyu` | 9 | `xy` 数据、外部 Python 采集脚本及其配置 |
| `booth` | 4 | 商品数据缓存 |
| `github` | 11 | 按账号隔离的收藏、订阅、推荐和巡检表，本机 `gh` 或显式公开账号设置 |

### 升级前核对

1. 旧实例中已经配置的文件目录继续生效。在依赖旧机器隐式目录时，先设置 `x.dir`、`x.bin`、`lol.saveScript`、`lol.pc-dump-dir`，或按需指定 `ASTRA_X_DIR` 和 `ASTRA_X_BIN`。X 的空配置会选择 `x-media` 和 `bin`。Discogs 通过已有环境变量或实例下的 `discogs.token`、`discogs.key` 提供授权。
2. 闲鱼读取 `scripts/xianyu_collect.py` 与 `scripts/xianyu_links.py`，解释器可用 `ASTRA_XIANYU_PYTHON` 指定。LoL 未设置 `lol.saveScript` 时查找 `scripts/lol_save_match.sh`。这些外部脚本和私人配置不随插件发布。Hermes 存档支持 `--state`、`--docs`、`HERMES_STATE_DB` 和 `ASTRA_ARCHIVE_DOCS` 指定数据源。
3. 直接位于实例根目录的登录凭据与临时登录状态使用宿主的 `writePrivateFile`。Windows 依赖支持访问控制列表的文件系统和系统 PowerShell，Unix 使用 `0600`。如果权限设置失败，操作返回 `PRIVATE_FILE`，原文件保留。不要把令牌、Cookie 或授权码写进日志、计划文件或发布目录。
4. 停用和卸载前检查订阅、调度与进行中的任务。切换版本前保留旧包及其依赖，有可恢复任务时按宿主提示先处理。插件版本回退不等于数据库或登录状态回滚。回退后重新检查授权和可用命令，必要时从自己保存的备份独立恢复。

## VRCX-Sakura

从 `vr@1.1.0` 起，在本地所有者 CLI 使用以下命令。Astra 实例须已连接 [VRCX-Sakura](https://github.com/SakuraChiyo0v0/VRCX-Sakura) 同步所在的 PostgreSQL 数据库。Astra 需要管理自身状态表，对 Sakura 只需 schema 的 USAGE 和 `vrcx_sakura_dataset.records`、`changes` 的 SELECT 权限。无需登录 VRChat，命令不会请求 VRChat、触发同步或修改 Sakura 数据。默认 SQLite 实例不支持这些查询。

```sh
astra vr vrcx session --gap 5
astra vr vrcx visits --limit 10
astra vr vrcx friend "好友昵称" --limit 10
astra vr vrcx freshness
```

所有时间均为 UTC+8。四条命令都支持 `--owner usr_xxx` 指定自己的账号。匹配多个账号时须指定账号，匹配多个好友时须改用好友 ID。查询仅使用当前有效版本，按事件时间排序，补传的旧记录不会排到最新事件之前。

- `session` 取最近 500 次访问，跨午夜连续计算。换图间隔超过 5 分钟时分段，`--gap` 可设为 0 至 1440 分钟。`elapsedMs` 是首尾跨度，`inWorldMs` 合并重叠停留并扣除换图间隔，`lastVisitMs` 是最后一次停留。时长可能包含挂机。最近一段含未知时长或起点可能被窗口截断时仅返回 `incomplete` 和原因。
- `visits` 返回世界名和进入时间，按正时长推算离开时间。时长未知时 `ms` 和 `end` 均为 `null`。
- `friend` 返回指定好友的 Online / Offline 事件。昵称按完整名称匹配，忽略大小写。以 `usr_` 开头的输入按 ID 精确查询，可跨改名查找。此命令和 `visits` 默认返回最近 10 条，`--limit` 范围为 1 至 100。
- `freshness` 分别给出世界进入和好友上下线的事件数、最新事件时间及本次检查时间。一类有更新不能证明另一类已同步。没有匹配记录时返回 `no_matching_records`，不能据此判断是否上线。

## 开发和验收

`scripts/domain-build.mjs` 只接受本域源码、`domain-sdk/shared` 工具和批准的第三方包。GitHub 内联 Zod，Steam 内联 `steam-user`、`steam-session` 及其随包公钥。与原宿主发布版一致，Steam 插件不提供 VZIP 清单解压能力。其他模块通过白名单绑定或 Node 内置库加载。包里只有 `plugin.json`、`commands.json`、`dist/index.mjs`。

```powershell
npm run typecheck
node --test "tests/domains/*.test.ts"
node scripts/domain-check.mjs cloud quark
node scripts/domain-check.mjs
```

- [命令快照](../tests/domains/surface.json) 按域记录当前命令描述的标准化 SHA-256。无上限的 GitHub 参数不序列化为 `null`，闲鱼同步帮助去除了原机器路径与会话数量。调整公开契约时先审核具体差异，再更新对应摘要。
- [构建后回归](../tests/domains/domains.test.ts) 加载真正的单文件入口，核对 25 个域、依赖装配、登录状态、拒绝路径、后台任务和 SDK 声明。媒体测试使用本地替身，Steam 只验证到加载依赖并准备写状态，不发起登录。
- [业务用例清单](../tests/domains/cases.json) 列出从 0.93.0 迁出的 39 组纯业务用例。它们由 [离线测试入口](../tests/domains/business.test.ts) 加载。只为用例提供明确允许的 SDK 行为，不读取真实会话，不调用外部平台。
- [归档验收](../scripts/domain-check.mjs) 调用实际发布编译函数，在内存中逐包检查三文件结构、权限、时间、清单和摘要，随后禁用文件访问，仅导入入口。不带参数时输出所有域的摘要，便于在不同 Node 版本和平台比较。该命令不写入发布缓存或线上索引，不能替代宿主端安装、认证和升级验证。
