# storage 本地目录

该插件提供 4 条只读命令，不加入预设。正式索引可用后，先用 `astra plugin install storage --dry-run` 核对版本、摘要和三张投影表权限，再用 `astra plugin install storage --accept-plan <planDigest>` 确认本次计划。

Node 24，Astra >=2.8.5 <3，SDK 1.5。Astra 2.8.4 能验证新签名根，但缺少独立目录读连接，不能安装 storage 0.1.3。命令从 plugin.ts 生成帮助，只有 storage.search、storage.locations 和 storage.coverage 三张普通投影表的 database.read 权限。元数据源、管理进程和定位程序不打入插件。目录角色必须无超级用户、无 BYPASSRLS、非表主，且只能对应一个可见范围。宿主身份表留在主库。按宿主说明配置独立目录只读目标，并核对审批绑定，禁止将主库账号用于目录查询。Astra 的令牌、设备和插件授权由宿主管理，不能把底表、管理脚本或数据库登录交给 MCP。

## 查询

```text
astra storage search 示例
astra storage search --asset demo
astra storage search --tag 服装
astra storage search --type vrchat.package --limit 10
astra storage search --booth 123
astra storage search --parent folder --parent-version v1 --type demo
astra storage where demo --version-id v1
astra storage coverage
astra storage coverage --asset demo
astra storage plan demo another
```

需要目录 v2。仅返回同根同批确认的父逻辑资产和版本。未知关联留空，不能推断目录为空。名称经 NFKC 后按小写单字或双字索引筛选，按完整子串复核。名称、分类和商品编号三选一。单页默认 20 条，上限 50。长词每页至多核对 500 个候选。truncated 为真时即使本页空也要沿用原条件和 --before next 继续。每页独立快照，重扫后重新开始。返回值是目录观察，不能推断实时可用或有权下载。资产 ID、版本、标题、标签、存储层、区域和商品编号应在入库前按受众审核。原始相对路径仅限本机私有离线定位工具查看。

## 独立管理进程

从仓库根目录运行。先在仓库外准备 observation/v1 批次及单独审核的 Access JSON，其中 roots 为允许的完整根配置，write 必须为 true，导入恢复证据还需 verify 为 true。仅支持本机 PostgreSQL 16。管理员在进程外独立核准目标，以 `STORAGE_ADMIN_TARGET=数据库名:端口` 指定。连接环境须另设 PGHOST=127.0.0.1、PGPORT、PGDATABASE、与库同名的 PGUSER 和受保护的 PGPASSFILE。数据库名使用小写标识符，读取登录名为数据库名加 _read。使用无超级权限的专用登录，禁止传入 PGPASSWORD 和 PGOPTIONS。不要把连接信息或批次传给插件。dry-run 离线校验结构和批内约束，不检查现有库冲突。

```text
node plugins/storage/admin.ts dry-run <batch.json>
node plugins/storage/admin.ts migrate --target <数据库名> --apply
node plugins/storage/admin.ts import <batch.json> <access.json> --target <数据库名> --apply
node plugins/storage/admin.ts grant-reader <数据库名>_read <scope> --target <数据库名> --apply
```

正式分库只用 `grant-reader`。事先准备独立的低权 LOGIN，设置 NOINHERIT 和 `default_transaction_read_only=on`，禁止双向成员关系、管理属性、对象所有权和转授权。库级仅允许 CONNECT，检查 PUBLIC 的 TEMP 和额外权限。该命令只绑定一个范围，授予 storage 的 USAGE、allowed_scope() 的 EXECUTE 和三张投影表的 SELECT。通用 `grant` 还会开放 storage.policy，不能用于正式宿主。已有该视图的读取权时新命令会拒绝，不会自动撤权。

成功仅表示本次授权完成。用读取登录按[目录权限说明](catalog/README.md#正式读取登录核验)核对实际范围、数据库、角色、RLS 和额外权限，再由分库宿主验收。

新类型实现独立适配器，输出统一批次。使用稳定业务 ID 和版本标识，来源链接和凭据不得进入标题、标签或关联编号。非完整扫描使用 partial 或 failed。路径变化与内容变化分别记录。

## 正式索引和版本验收

执行 `npm ci --ignore-scripts` 和 `npm run check`。开发命令 `npm run pack:local -- .artifacts/storage-dev storage` 只用于比对归档，生成的开发索引不能用于分库宿主安装。禁止覆盖既有安装或跳过签名检查。

正式签发并验证归档后，用两个干净的宿主实例分别运行下列命令。使用包含已签名 index.json 和对应归档的同一离线目录，每次传入绝对路径。仅在匹配的实例上配置专用只读目标。

```text
astra plugin search storage --offline <目录>
astra plugin install storage --offline <目录> --dry-run
```

Astra 2.8.4 应显示不兼容并拒绝安装。Astra 2.8.5 应显示兼容，核对目标、版本、摘要、权限后运行 `astra plugin install storage --offline <目录> --accept-plan <当次摘要>`，再检查 `astra plugin info storage`、`astra storage search --help` 和 `astra storage coverage`。其余 30 个插件包和预设不随本插件改变。

## 历史试点回归

仅用于复测隔离的 2.8.1 宿主和 0.1.2 开发包。该版本的开发索引可从历史源码 c713a11 单独构建。历史测试不能替代新宿主的正式签名验收。

合成端到端测试单独运行 node tests/storage-pg.ts <astra.mjs> <index.json>。仅限本地专用测试库。用 `STORAGE_TEST_TARGET=测试库名:端口` 单独核准目标，库名须以 test 结尾，账号与库同名，另需同名加 _read 的读取登录，连接变量同上。PGPASSFILE 指向 owner 密码文件，STORAGE_READER_PASSFILE 指向只读登录的独立密码文件。写入两组测试数据并创建独立宿主身份空间，检查授权、跨范围隔离、禁止底表读取和投影写入、联表查询、分页及计划。数据库层的独立 PG 测试另用[单独的测试库](catalog/README.md)。
