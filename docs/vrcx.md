# VRCX-Sakura 历史查询

独立的 `vrcx` 插件只查询已经同步到 PostgreSQL 的记录，无需安装 `vr`。它不会启动同步、采集游戏数据或修改记录。使用旧版 `vr` 的实例可将其升级至 2.0，再单独安装 `vrcx`。

## 先试算一次

在安装了依赖的插件仓根目录运行 `npm run dev -- vrcx session`。使用两条[合成访问记录](../plugins/vrcx/fixtures/session.json)，无需授权或连接数据库。默认跨度 17 分钟，实际停留合计 15 分钟。用 `npm run dev -- vrcx session --gap 1` 可试算分段后的结果。

## 先看需要批准什么

`plugin.json` 申请以下两张表的读取权限。宿主按包审批，授权范围是两张表的**所有行和列**，包括其他账号与其他类型的历史记录。`--owner` 只筛选查询结果。原生插件和 Astra 在同一个进程中运行，请先核对包来源和代码。

| 权限 | 用途 |
| --- | --- |
| `database.read:vrcx_sakura_dataset.records` | 找到每条记录当前的版本 |
| `database.read:vrcx_sakura_dataset.changes` | 按键与版本关联同步事件，读取时间、世界、时长和好友事件 |

## 安装与撤销

需要 Astra 2.3+、Node.js 24+ 和连接 Sakura 同步库的 PostgreSQL。用本机文件身份的所有者预览安装计划。

```sh
astra plugin install vrcx --dry-run
```

核对来源、包摘要、`needsApproval` 中的两张表和四条新增命令。只在接受全部权限时用本次的 `data.planDigest` 替换下方占位符。计划失效后重新预览。

```sh
astra plugin install vrcx --accept-plan <planDigest>
astra plugin info vrcx
```

`permissionsApproved` 为 `true` 表示当前包已获授权。执行 `astra plugin disable vrcx` 即撤销审批。重新启用、换包和回退到需要表权限的版本时需重新确认。

## 可选的助手查询

配套的 Astra CLI 2.4.0 支持正式签名包的无参数 `vrcx session` 摘要。安装时需单独核对 `--service-read allow`，再由本机文件 owner 用 `astra plugin access desktop personal --only vrcx.session --dry-run` 预览服务授权。把 `desktop` 换成实际的服务名。若是新设备，可在启用 `@paired` 的服务上用 `astra mcp pair laptop personal --only vrcx.session` 一次确认用途和配对令牌。

服务只能取得默认间隔下最近一段游玩的统计或数据不完整提示。多账号时拒绝计算，指定账号、改间隔、好友、访问明细和新鲜度均限本机。2.3.x 的四条查询都限本机。

## 常用查询

```sh
astra vrcx session --gap 5
astra vrcx visits --limit 10
astra vrcx friend "好友昵称" --limit 10
astra vrcx freshness --owner usr_xxx
```

- `session` 从最近 500 次世界访问中合并连续游玩。默认间隔上限为 5 分钟。`elapsedMs` 计算首尾跨度，`inWorldMs` 只累加去重后的停留时间。记录缺少时长或窗口可能截断时返回 `incomplete`。
- `visits` 展示进入时间、世界名称和根据时长推算的离开时间。`friend` 按昵称或好友 ID 查上下线事件，遇到重名需改用好友 ID。两条命令的 `--limit` 范围为 1 至 100。
- `freshness` 显示已记录的最新事件时间和条数，不能证明采集器现在在线。
- 输出时间统一使用 UTC+8。四条命令都支持 `--owner usr_xxx`。匹配多个账号时需要明确指定。`no_matching_records` 表示没有匹配的已同步记录，无法据此推断某人是否上线。
