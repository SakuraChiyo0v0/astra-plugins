# Astra Plugins

[Astra CLI 2.0](https://github.com/SakuraChiyo0v0/astra-cli) 的官方插件仓。包含 27 个业务插件和 1 个共享库，共 344 条公开业务命令。安装、升级、禁用和回退独立于宿主版本。需要 Node.js 24 或更高版本。

## 快速开始

使用本机 owner 文件身份。在 `plugin search` 查看可用包或档案。全新实例只提供核心命令，安装想用的插件即可。示例中的占位符请替换为本次预览返回的 `data.planDigest`。

```sh
astra plugin search
astra plugin install bili --dry-run
astra plugin install bili --accept-plan <planDigest>
astra bili info BV17x411w7KC
astra plugin disable bili
astra plugin enable bili
```

| 档案 | 安装包数 | 适用范围 |
| --- | ---: | --- |
| `maps` | 1 | 仅 BeatSaver |
| `video` | 3 | B 站、分 P 库和本地媒体工具 |
| `desktop` | 11 | 桌面媒体、游戏、设备和常用查询 |
| `nas` | 12 | 存储、媒体、阅读和归档 |
| `full` | 28 | 原有全部业务域 |

用 `astra plugin install --preset full --dry-run` 预览；核对命令、配置键、运行权限和依赖后，将 `--dry-run` 换成 `--accept-plan <planDigest>`。预设不重置已有开关。`bili` 自动安装 `bili-media`，`cloud` 需要 `quark`。`media` 可以独立处理本地文件，启用 `device` 后增加远端执行能力。

原生域与宿主拥有相同的进程权限。只安装自己信任的代码。远端查询默认关闭，管理员可在安装或更新的预览和执行两步加入 `--service-read allow`。仅开放宿主审核过的查询，每个服务账号仍须有精确授权。

[25 个原生域与配置迁移](docs/domains.md) · [Bilibili 的登录、调度和验证](docs/bilibili.md) · [正式签名和发布](docs/release.md)

## VRCX-Sakura

`vr` 插件从 1.1.0 起支持 [Sakura 历史查询](docs/domains.md#vrcx-sakura)。在连接同步库的 Astra 2.x 实例中运行 `astra vr vrcx session` 查看最近一段游玩时长，用 `astra help vr vrcx` 查看全部查询。

## BeatSaver

```sh
astra plugin search beatsaver
astra plugin install beatsaver --dry-run
astra plugin install beatsaver
astra beatsaver info 14ec2
```

地图 `14ec2` 的歌名是 *Left Behind (FNAF Remix/Cover)*，时长 4 分 53 秒。返回的单个 JSON 中可以读取 `data.songName` 和 `data.durationText`。从 1.2.0 起，`data.url` 还会给出[地图页面](https://beatsaver.com/maps/14ec2)。地图查询会访问 BeatSaver 公开 API，无需 BeatSaver 账号。

## 使用与更新

```sh
astra beatsaver search "taylor swift" --limit 3
astra beatsaver latest --limit 1
astra plugin update beatsaver --dry-run
astra plugin update beatsaver
astra plugin info beatsaver
astra plugin disable beatsaver
astra plugin enable beatsaver
```

安装和更新会把版本与摘要锁定到当前实例。`plugin remove beatsaver` 移除活动引用并保留历史文件。回退只能指向本机已有且未撤销的版本。若使用带内置 BeatSaver 的兼容宿主，请先按宿主提示核对替换计划。建议从全新精简实例开始。

要从头验证更新，可在空实例依次运行以下命令。升级后地图详情会增加 `data.url`，回退后该字段消失。宿主文件保持不变。

```sh
astra plugin install beatsaver@1.1.0
astra plugin update beatsaver@1.2.0
astra beatsaver info 14ec2
astra plugin rollback beatsaver --to 1.1.0
astra beatsaver info 14ec2
```

[查看发行包](https://github.com/SakuraChiyo0v0/astra-plugins/releases) · [BeatSaver 变更记录](plugins/beatsaver/CHANGELOG.md) · [SDK 协议](sdk/CHANGELOG.md) · [发布与信任说明](docs/release.md)

## 离线安装

从正式发行版下载 `index.json` 和所需的插件及依赖归档。把两个文件放进同一目录，保留归档原样。将 `--offline` 指向该目录的绝对路径。离线包也需通过签名、适配性、有效期与摘要检查。已见过新版索引的实例会拒绝导入旧索引。

```sh
astra plugin install beatsaver@1.2.0 --offline /absolute/path/to/release
astra plugin doctor beatsaver
```

签名索引用来核验来源与内容，原生插件运行在宿主进程中。请只使用信任的插件。管理功能限本机授权身份。

## 开发

本仓自带版本固定的 SDK 快照、测试工具和模板。构建无需检出 Astra 主仓。

```sh
npm ci --ignore-scripts
npm run check
npm run build -- beatsaver
npm run pack:local -- ./trial --all
npm run verify:stable
```

构建输出在 `.artifacts/`。`npm run verify` 用本地重建结果核对仓内最后一份签名索引，修改插件后请先更新版本并按发布流程准备新索引。

### 从零创建一个插件

完成 `npm ci --ignore-scripts` 后，在本仓根目录执行以下命令。先选择未使用的插件名和输出目录。

```sh
npm run plugin:new -- hello-world
npm run check
npm run pack:local -- .artifacts/hello-world-dev hello-world
```

`plugin:new` 核对 [SDK 模板](sdk/template) 后生成 `plugins/hello-world/`。`plugin.ts` 定义命令与处理函数，`plugin.json` 声明版本、权限和依赖，`release.json` 声明 SDK 与平台范围，`CHANGELOG.md` 记录这一版的变化。已有目录不会被覆盖。默认示例不使用网络或账号，不修改预设和签名索引。

使用[另行初始化的测试实例](https://github.com/SakuraChiyo0v0/astra-cli/blob/v2.0.0/docs/release-assets.md)。以下 PowerShell 示例中，`$entry` 是测试入口绝对路径，`ASTRA_HOME` 指向它的独立状态目录。请在干净终端先预览。

```powershell
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$env:ASTRA_PLUGIN_INDEX = (Resolve-Path .artifacts/hello-world-dev/index.json).Path
$preview = node $entry plugin install hello-world --dry-run | ConvertFrom-Json
if ($LASTEXITCODE -or -not $preview.ok) { throw $preview.error.code }
$preview.data | ConvertTo-Json -Depth 12
```

确认只有目标插件及一条新增命令、没有额外能力后，再单独执行安装。切回默认索引后，刚安装的本地命令仍能使用。

```powershell
try {
  node $entry plugin install hello-world --accept-plan $preview.data.planDigest
  if ($LASTEXITCODE) { throw '安装失败，请核对计划' }
} finally {
  Remove-Item Env:ASTRA_PLUGIN_INDEX
}
node $entry hello-world
```

本机 owner 会得到 `hello owner`。用 `plugin disable hello-world` 和 `plugin enable hello-world` 验证开关。开发包只用于受信任的隔离实例，不要把本地索引放入生产目录。正式分发另走[稳定通道审核与签发](docs/release.md)。
