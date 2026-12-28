# Astra Plugins

给 Astra CLI 按需安装插件。第一个插件是 **BeatSaver**，可以按歌名找 Beat Saber 地图、浏览新图和查询地图详情。

**Bilibili 现处于 P4 本地试点。** `bili` 提供 44 条命令，依赖 `bili-media` 的画质和分 P 接口。请使用 [本地构建、安装与验证指南](docs/bilibili.md) 和 P4 宿主。当前公开签名索引仍然只提供 BeatSaver。

需要支持签名索引的 Astra P3 预览宿主、Node.js 24 或更高版本，以及已初始化的本机 owner 身份。旧版 Astra 即便版本号相同，也可能没有这组管理命令。先用 `astra help plugin` 确认入口。使用独立预览包时，把下文的 `astra` 换成顶层的 `node astra.mjs`。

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

[查看预发布包](https://github.com/SakuraChiyo0v0/astra-plugins/releases) · [BeatSaver 变更记录](plugins/beatsaver/CHANGELOG.md) · [SDK 协议](sdk/CHANGELOG.md) · [发布与信任说明](docs/release.md)

## 离线安装

从最新预发布下载 `index.json`，再从所需版本的预发布下载 `beatsaver-版本.tar.gz`。把两个文件放进同一目录，保留归档原样。将 `--offline` 指向该目录的绝对路径。离线包也需通过签名、适配性、有效期与摘要检查。已见过新版索引的实例会拒绝导入旧索引。

```sh
astra plugin install beatsaver@1.1.0 --offline /absolute/path/to/release
astra plugin doctor beatsaver
```

签名索引用来核验来源与内容，原生插件运行在宿主进程中。请只使用信任的插件。管理功能限本机授权身份。

## 开发

本仓自带版本固定的 SDK 快照、测试工具和模板。构建无需检出 Astra 主仓。

```sh
npm ci --ignore-scripts
npm run check
npm run build -- beatsaver
npm run verify
```

构建输出在 `.artifacts/`。`npm run verify` 用本地重建结果核对仓内最后一份签名索引，修改插件后请先更新版本并按发布流程准备新索引。编写新插件可从 [SDK 模板](sdk/template) 开始。
