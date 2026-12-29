# B 站音乐收藏同步

`bili-music-sync` 只监听一个指定收藏夹。匹配成功后保存视频来源、网易云曲目 ID、链接和查询时的曲库标记。它读取 Astra 曲库索引，不验证实体文件。不会下载音频、写回平台收藏或修改已有歌单。移除收藏不清除同步历史。

## 本地验收

在宿主仓运行 `npm run build`，在插件仓运行 `npm run pack:local -- <新目录> bili-music-sync`，回到宿主仓执行 `node scripts/check-composition.mjs <同一目录的绝对路径>`。使用隔离实例、模拟网络、真实搜索夹具和 MCP 内存传输，验证安装、增量、候选、退避、调度、服务权限和停启。正式实例需使用同来源的受信包，不能搭配本地开发包和已签名依赖。

## NAS 启用条件

1. 宿主 2.2 及以上、SDK 1.3、Node.js 24 及以上。使用已审核的同源插件索引。升级后重启 NAS 的独立 MCP 进程。
2. 在 NAS 的执行节点用文件 owner 预览安装。已有 B 站、音乐和模型插件时会校验版本及启用状态。同步插件不接收其他插件的登录凭据。
3. 核对身份、授权和模型服务。正式运行将视频标题、UP 名、简介前 200 字和时长发送到默认 LLM 服务，可能产生费用。曲目检索会把歌名和歌手发送到音乐平台。

```sh
astra plugin install bili-music-sync --service-read allow --dry-run
astra plugin install bili-music-sync --service-read allow --accept-plan <本次摘要>
astra bili fav list
astra bili-music-sync add --folder <数字收藏夹ID>
astra bili-music-sync run --dry-run
astra bili-music-sync status
```

add 记录至多 500 条现有有效视频，重复添加同一 ID 不重置记录，不允许直接换绑。只试读时用 run --dry-run，不会请求模型或写入状态。确认预览后可在已有 schedule tick 的同一实例中配置一次静默调度。先核对 schedule list，避免重复创建。

```sh
astra schedule add bili-music-sync --every 3m --cmd "bili-music-sync run --due"
```

- 到期才请求收藏夹。有新增或在处理队列时，间隔重置为 3 分钟。无新增依次延长至 6、12、24、48、60 分钟。受宿主 tick 频率影响。单次最多处理 5 个视频。停止用 `astra schedule disable bili-music-sync`。
- 普通轮次查看最近 20 条，无交集时扩到 500 条。部分基线只接受排在已知记录之前的新增项，依赖最近收藏在前的顺序。若窗口不足，状态返回 WINDOW_GAP。此时应人工核对，避免把旧收藏批量当成新收藏。
- 错误从 5 分钟起退避，最多 360 分钟。单个视频连续三次失败进入待确认。异常退出后，互斥租约最长保留 10 分钟。状态在插件根目录的 documents.sqlite，单插件上限 8 MiB。
- 高置信度原版需标题、歌手、时长和版本一致且候选唯一。翻唱、现场、混音、多分 P 和模糊结果进入待确认。模型只处理文字，不听音频。

## 日常用 NAS MCP

`astra_run` 使用以下完整命令名。MCP 包审批和服务角色的精确 scope 缺一不可。已安装插件可先用 plugin update 预览本次查询授权。服务账号只能查询，绑定、执行和确认由 NAS 本地 owner 操作。

| 命令 | 精确 scope | 用途 |
| --- | --- | --- |
| bili-music-sync status | bili-music-sync.status | 最近检查、下次检查、失败阶段与积压 |
| bili-music-sync pending | bili-music-sync.pending | 待确认的视频和候选版本 |
| bili-music-sync history | bili-music-sync.history | 历史、BV 号及曲目链接 |

列表可传 `["--limit","10","--page","1"]`。手工确认用 `astra bili-music-sync resolve <BV号> <wy:ID>`，仅接受该视频已有候选。末尾参数也可用 skip 或 retry。再次提交同一 BV 不会新增历史。曲库标记沿用该次搜索结果。
