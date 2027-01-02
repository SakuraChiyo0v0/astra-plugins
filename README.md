![Astra Plugins · astra plugin search](docs/assets/astra-plugins.svg)

从 stable-15 起请先升级至 Astra CLI 2.8.4 或更高版本，再刷新插件索引。新批次使用独立 NAS 插件密钥，原有批次保留历史签名。

<p align="center"><strong>给 Astra 挑一组插件，或者从一条命令写起。</strong></p>

<p align="center">
  <a href="https://github.com/SakuraChiyo0v0/astra-cli">主仓</a> ·
  <a href="#插件目录">插件目录</a> ·
  <a href="#从零创建一个插件">开发插件</a> ·
  <a href="https://github.com/SakuraChiyo0v0/astra-plugins/releases">发行包</a> ·
  <a href="docs/release.md">签名</a>
</p>

# Astra Plugins

[Astra CLI](https://github.com/SakuraChiyo0v0/astra-cli) 的官方插件仓。本仓源码提供 **30 个业务插件、1 个共享库**。已签名版本和可用命令以 `astra plugin search` 为准。每个包独立发版，可以单独安装、停用、升级和回退。

可单独安装的 [B 站音乐收藏同步](docs/bili-music-sync.md)，需要 Astra 2.2 和 SDK 1.3。现有预设不自动启用此功能。

[storage 存储目录](plugins/storage/README.md) 是手动安装的可选插件，不进入任何预设。它为 Astra 2.8.1 及以上兼容宿主提供 4 条只读命令，需单独配置本机 PostgreSQL 目录和授权。源码入库后仍须等正式签名批次发布，才能从官方源安装。

开发版新增 [VRChat 玩家、房间与资料命令](docs/vr.md) 和 [VRCX 月报与好友排行](docs/vrcx.md)。月报和好友排行需要带 SDK 1.5 的配套主仓构建。

## 快速开始

想查 B 站视频的分 P 和画质？在已初始化的 Astra 2.x 实例上，用本机所有者身份先看安装计划。只使用插件时无需克隆仓库。

```sh
astra plugin install bili --dry-run
```

这一步读取签名索引和包信息，不执行插件入口。全新实例上的计划里会看到两个包。

| 包 | 命令 | 用途 |
| --- | ---: | --- |
| [`bili`](plugins/bili/) | 44 | 视频信息、历史与订阅 |
| [`bili-media`](plugins/bili-media/) | 0 | 解析分 P 和画质名称 |

确认来源、依赖和权限后，将 `PLAN_DIGEST` 换成刚才返回的 `data.planDigest`。最后一条命令会访问 B 站公开接口，返回标题、时长和分 P 列表，无需登录。

```sh
astra plugin install bili --accept-plan PLAN_DIGEST
astra plugin doctor bili
astra bili info BV1GJ411x7h7
```

这里的 `astra` 指向你安装的入口。没有配置命令别名时，可以沿用[安装指南](https://github.com/SakuraChiyo0v0/astra-cli/blob/master/docs/release-assets.md)中的 `node "$entry"`。各插件的账号、外部工具和区域要求有所不同。

## 插件目录

点包名查看源码和变更记录。安装后用 `astra help` 加包名查看当前实例支持的命令。

| 你想做什么 | 按需选装 |
| --- | --- |
| 找视频、看收藏、处理本地媒体 | [bili](plugins/bili/) · [douyin](plugins/douyin/) · [media](plugins/media/) |
| 识别 B 站音乐收藏并关联曲目 | [bili-music-sync](docs/bili-music-sync.md) |
| 管理曲库、歌单与听歌记录 | [music](plugins/music/) |
| 查游戏库、价格、战绩和谱面 | [steam](plugins/steam/) · [epic](plugins/epic/) · [lol](plugins/lol/) · [beatsaver](plugins/beatsaver/) |
| 找 VRChat 世界、看社区动态 | [vr](plugins/vr/) · [heybox](plugins/heybox/) · [hupu](plugins/hupu/) · [x](plugins/x/) |
| 看插画、追连载、整理电子书 | [pixiv](plugins/pixiv/) · [comic](plugins/comic/) · [jm](plugins/jm/) · [novel](plugins/novel/) |
| 管理网盘、执行设备与会话归档 | [cloud](plugins/cloud/) · [quark](plugins/quark/) · [device](plugins/device/) · [archive](plugins/archive/) |
| 查 GitHub 收藏、调用模型、找模型文件 | [github](plugins/github/) · [llm](plugins/llm/) · [model](plugins/model/) |
| 查邮件、商品和天气 | [mail](plugins/mail/) · [booth](plugins/booth/) · [xianyu](plugins/xianyu/) · [weather](plugins/weather/) |

### 一次装一组

```sh
astra plugin search
astra plugin install --preset video --dry-run
```

预设只补缺失的包，保留已装版本和开关。下表按空实例计算，包含自动安装的依赖。确认时保留 `--preset video`，将 `--dry-run` 换成 `--accept-plan PLAN_DIGEST`。

| 预设 | 包数 | 适合 |
| --- | ---: | --- |
| `maps` | 1 | 只查 Beat Saber 谱面 |
| `video` | 3 | B 站、分 P 与画质库、本地媒体工具 |
| `desktop` | 11 | 桌面常用的影音、游戏、VRChat 和设备管理 |
| `nas` | 12 | 网盘、媒体、阅读和归档 |
| `full` | 28 | 兼容原有业务域与共享库，不含可选的收藏同步 |

[查看预设清单](registry/stable-presets.json) · [B 站账号和订阅](docs/bilibili.md) · [原生插件与数据迁移](docs/domains.md)

<details>
<summary><strong>为什么有些插件会一起装？</strong> · 必需依赖、可选依赖与共享库</summary>

- **必需依赖** · `cloud` 使用 `quark` 提供的网盘接口。要停用 `quark`，先处理仍在使用它的 `cloud`。
- **可选依赖** · `media` 单独安装就能在本机处理视频。装好并配置 `device` 后，还可以选择远端设备。
- **共享库** · `bili-media` 提供函数，不注册用户命令。用 `astra plugin info bili-media` 查看哪些包依赖它。

</details>

## VRCX-Sakura

在连接 Sakura 同步库的 Astra 2.3+ 实例上运行 `astra plugin install vrcx --dry-run`，核对并批准两张表的读取权限后，用 `astra vrcx session` 查看最近一段游玩时长。详见[独立插件的安装与历史查询](docs/vrcx.md)。`vr` 2.0 已移除这些查询。

## 使用与更新

```sh
astra plugin list
astra plugin info bili
astra plugin update bili --dry-run
```

`install`、`update`、`disable`、`enable`、`rollback` 和 `remove` 都支持先预览、再凭摘要确认。计划变化后要重新预览。移除会保留数据和历史包，回退只能选择本机仍保存、验证通过且未被撤销的版本。

<details>
<summary><strong>试一次版本回退，或在离线环境安装</strong></summary>

### BeatSaver

在已安装 BeatSaver 1.2.0 且仍保留 1.1.0 的测试实例中，可以先查看版本，再预览回退计划。查询地图需要联网，无需 BeatSaver 账号。

```sh
astra plugin info beatsaver
astra beatsaver info 14ec2
astra plugin rollback beatsaver --to 1.1.0 --dry-run
```

按[变更记录](plugins/beatsaver/CHANGELOG.md)，1.2.0 的查询结果新增了 `data.url`。预览不会改变当前版本。

### 离线安装

使用 Astra 完整包解压后的 `plugins` 目录，或从同一正式批次取得 `index.json` 及所需插件和依赖归档。预览与确认都加 `--offline` 并指定同一个绝对路径。离线安装仍会核验签名、有效期、兼容范围和文件摘要。

</details>

**信任边界**　原生插件与宿主共享进程权限，只安装你信任的代码。插件管理限本机所有者。要让远端助手调用插件，还需单独审批和[配置 MCP 权限](https://github.com/SakuraChiyo0v0/astra-cli/blob/master/docs/MCP.md)。

## 开发

### 从零创建一个插件

准备 Node.js 24 或更高版本，在本仓根目录执行。仓库自带 [SDK](sdk/) 和[模板](sdk/template/)，构建时无需检出主仓。请用尚未占用的插件名和打包目录。

```sh
npm ci --ignore-scripts
npm run plugin:new -- hello-world
npm run dev -- hello-world
npm run test:plugin -- hello-world
```

修改 `plugins/hello-world/plugin.ts` 后重跑 `npm run dev -- hello-world` 即可看到结果。终端输出包含 `mock: true` 和 `result`。想试现有插件，也可直接运行下面两条命令。

```sh
npm run dev -- vrcx session
npm run dev -- vrcx --fixture session session --gap 1
```

第一条读取 [session.json](plugins/vrcx/fixtures/session.json)，不需要宿主或 PostgreSQL。两次访问间隔 2 分钟，默认合并后跨度 17 分钟、停留 15 分钟。第二条把切分阈值调为 1 分钟，只统计最近 5 分钟。只给出插件名时会执行根命令，没有根命令则列出可用命令。

模拟文件放到 `plugins/<id>/fixtures/`。默认把子命令用短横线连接作为文件名，根命令使用 `default.json`，也可用 `--fixture <不带扩展名的文件名>`。可用字段包括按 URL 给出响应的 `http`、按命令名给出结果的 `calls`、初始 `state` 及 `database.results` 和 `database.checkedAt`。只用合成数据。缺少 HTTP 响应时 SDK 会停止，状态只存在于这次模拟中。

`test:plugin` 校验构建并运行 `tests/<id>.test.ts` 或 `plugins/<id>/plugin.test.ts`，原生域还运行共享业务测试。找不到专属用例时会明确说明。原生域、后台任务和库的真实运行需要完整宿主。开发脚本使用临时用户目录和精简环境，仍会执行仓库内的代码，只用于可信源码。

使用配套的 Astra CLI 2.4.0 和本机文件 owner 时，也可以在仓库根目录运行 `astra plugin new hello-world`、`astra plugin dev hello-world`、`astra plugin test hello-world`。向插件传递自己的选项可用 `astra plugin dev vrcx -- session --gap 1`。

脚手架会在 `plugins/hello-world/` 下生成四个文件。示例命令会问候当前调用者，不需要网络或第三方账号。

```text
hello-world/
├── plugin.ts       命令定义与处理函数
├── plugin.json     版本、权限与依赖
├── release.json    SDK 与平台兼容范围
└── CHANGELOG.md    版本记录
```

### 让助手使用新插件

新模板要求宿主 2.4.0 以上、3.0 以下，默认仅供本机使用。要让助手发现示例命令，用以下三条命令即可在本仓生成并检查声明。

```sh
npm run plugin:new -- fieldnote --assistant public
npm run dev -- fieldnote
npm run test:plugin -- fieldnote
```

第一条会在 `plugins/fieldnote/plugin.json` 中写入 `"assistant": { "public": ["fieldnote"] }`。模拟和测试结果会列出声明。改成多条子命令后，将根命令替换为 `plugin.ts` 中定义的完整名称，只保留需要的分类。例如下面是三个已实现命令的清单片段。

```json
{
  "requires": { "astra": ">=2.4.0 <3", "node": ">=24" },
  "assistant": {
    "public": ["fieldnote lookup"],
    "personal": ["fieldnote saved"],
    "execute": ["fieldnote publish"]
  }
}
```

- `public` 用于公开查询，`personal` 用于个人查询，`execute` 用于可能写入的前台操作。每项命令只能属于一个分类。未列出的命令保留在本机。清单使用空格分隔命令名，配对时用点号，例如 `fieldnote.saved`。
- 普通命令可以使用 `http` 和自己声明的参数。受限查询会把可用长选项显示在 `astra_help`。构建器和宿主分别检查命令归属、用途、凭据入口和已知写入选项。原生域、数据库、后台任务、跨插件调用、独立状态、宿主配置和库导出仍使用各自的契约。声明不隔离原生代码，作者应核查实际行为与依赖。
- 向已发布的插件添加声明时要提升包版本并更新变更记录。无需修改 SDK 快照或宿主命令表。新包经官方 stable 签名后才可供助手使用，本地打包只用于开发。批准查询时使用 `astra plugin install fieldnote --service-read allow`。在已配置服务名单的实例用本机 owner 执行 `astra mcp pair laptop personal --only fieldnote.saved`。如果只创建了上面的根命令，则用 `astra mcp pair laptop public --only fieldnote`。
- `execute` 必须使用独立账号并点名具体命令。现有设备不会自动获得新命令，改变用途需要重新授权。配对、撤销和交付方式见配套宿主 `docs/MCP.md`。

<details>
<summary><strong>在独立测试实例里试装</strong> · PowerShell</summary>

需要验证真实宿主安装时再生成本地索引。

```sh
npm run pack:local -- .artifacts/hello-world-dev hello-world
```

用干净的终端，确认 `$entry` 和 `ASTRA_HOME` 指向新建的测试实例，且此前未设置 `ASTRA_PLUGIN_INDEX`。本地开发索引只用于隔离测试。先预览，检查只有 `hello-world` 一条新增命令，没有额外能力。

```powershell
$index = (Resolve-Path .artifacts/hello-world-dev/index.json).Path
try {
  $env:ASTRA_PLUGIN_INDEX = $index
  $plan = node $entry plugin install hello-world --dry-run | ConvertFrom-Json
  if ($LASTEXITCODE -or -not $plan.ok) { throw '请检查插件包和测试实例' }
  $plan.data | ConvertTo-Json -Depth 12
} finally {
  Remove-Item Env:ASTRA_PLUGIN_INDEX
}
```

确认后，在同一个终端执行。命令会写入测试实例，安装完成后就可以切回默认索引。

```powershell
try {
  $env:ASTRA_PLUGIN_INDEX = $index
  node $entry plugin install hello-world --accept-plan $plan.data.planDigest
  if ($LASTEXITCODE) { throw '安装失败，请重新核对计划' }
} finally {
  Remove-Item Env:ASTRA_PLUGIN_INDEX
}
node $entry hello-world
```

</details>

保持示例代码不变，用本机所有者身份运行 `astra hello-world`，会收到下面的结果。

```json
{"ok":true,"data":{"greeting":"hello owner"}}
```

修改后运行 `npm run check`。想写一个查询插件，可以从 [BeatSaver](plugins/beatsaver/) 学习命令定义和 HTTP 查询。需要会话、任务或跨插件接口时，先读[原生域的接入限制](docs/domains.md)。本地打包不会更新正式索引。

[SDK 变更记录](sdk/CHANGELOG.md) · [稳定通道审核与签发](docs/release.md) · [宿主插件指南](https://github.com/SakuraChiyo0v0/astra-cli/blob/master/docs/plugins.md)
