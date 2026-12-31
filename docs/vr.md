# VRChat 玩家、实例和资料

以下命令从 vr 2.1 开始提供。先用 `astra vr doctor` 核对登录会话。按昵称搜索后，把候选的 ID 原样传给 `vr user`。资料查询、好友申请、发送邀请和请求加入均接受 `usr_` 开头的 ID 和 10 位字母数字短 ID，区分大小写。写操作需先预览，确认时使用预览中的目标。

```sh
astra vr users search "昵称" --limit 10
astra vr user usr_xxx
astra vr instance create wrld_xxx --type friends --region jp
astra vr instance link 'wrld_xxx:12345~region(jp)'
astra vr invites request usr_xxx
astra vr profile edit --bio "新的简介"
astra vr profile edit --links '["https://example.org"]'
```

建房、请求加入和编辑资料先展示预览。核对目标和当前账号后，确认时在原命令追加 `--confirm <token>`。确认绑定预览，切换账号需重新预览。

- 房间默认日本区 private。支持 jp、us、use、eu 和 private、friends、hidden、public。private 可加 `--invite-plus`。建房会返回启动链接。已有完整实例地址可直接生成链接，若有短名可传 `--short-name`。私有房间仍需访问资格，请只向预期接收者分享。
- 请求加入会向指定用户发出邀请请求，能否进入取决于对方回应。
- 编辑仅修改指定字段。`--links` 会替换整个链接列表，传 `[]` 清空。预览后目标字段变化会停止写入。写入后检查 `verified`，若回读失败请先查询当前资料。

## 收藏分页和会员分组

`astra vr favorites` 和 `astra vr favorites --type world` 自动分页，合并可用的普通和 VRC+ 地图收藏。只看会员组用 `--type vrcPlusWorld`。头像和好友也会分页。分组的 `count` 按实际记录统计，`capacity` 为每组容量。

只问收藏了多少个世界时，运行 `astra vr favorites --type world --count`。成功且 `complete` 为 true 时，`uniqueTotal` 是按 `favoriteId` 去重的世界数，`total` 是收藏记录数。相同世界可能在多个分组中出现。省略 `--count` 可查看全部记录。分页失败时请重查，不要累加分组估算总数。

添加时使用分组的 `name`，例如 `astra vr favorites add wrld_xxx --group vrcPlusWorlds2`，核对预览后再确认。管理会员分组请显式指定 `--type vrcPlusWorld`。删除分组会清空其中的收藏。

使用 `astra vr favorites move <wrld_id> --group worlds2` 预览同类型地图移组，核对来源和目标后追加 `--confirm <token>`。这会取消并重新收藏，改变收藏时间和记录 ID。若回查确认收藏缺失，会尝试重新添加到原组。网络中断或进程退出时可能无法恢复，请先保留原组和世界 ID，核对后再操作。
