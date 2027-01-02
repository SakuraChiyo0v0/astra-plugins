# storage 本地目录

该插件提供 4 条只读命令，不加入预设。正式索引可用后，先用 `astra plugin install storage --dry-run` 核对版本、摘要和三张投影表权限，再用 `astra plugin install storage --accept-plan <planDigest>` 确认本次计划。

Node 24，Astra 2.8.1，SDK 1.5。命令从 plugin.ts 生成帮助，只有 storage.search、storage.locations 和 storage.coverage 三张普通投影表的 database.read 权限。元数据源、管理进程和定位程序不打入插件。目录角色必须无超级用户、无 BYPASSRLS、非表主，且只能对应一个可见范围。宿主本身另需独立的身份表命名空间。Astra 的令牌、设备和插件授权由宿主管理，不能把底表、管理脚本或数据库登录交给 MCP。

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

0.1.2 需要目录 v2。仅返回同根同批确认的父逻辑资产和版本。未知关联留空，不能推断目录为空。名称经 NFKC 后按小写单字或双字索引筛选，按完整子串复核。名称、分类和商品编号三选一。单页默认 20 条，上限 50。长词每页至多核对 500 个候选。truncated 为真时即使本页空也要沿用原条件和 --before next 继续。每页独立快照，重扫后重新开始。返回值是目录观察，不能推断实时可用或有权下载。资产 ID、版本、标题、标签、存储层、区域和商品编号应在入库前按受众审核。原始相对路径仅限本机私有离线定位工具查看。

## 独立管理进程

从仓库根目录运行。先在仓库外准备 observation/v1 批次及单独审核的 Access JSON，其中 roots 为允许的完整根配置，write 必须为 true，导入恢复证据还需 verify 为 true。仅支持本机 PostgreSQL 16。管理员在进程外独立核准目标，以 `STORAGE_ADMIN_TARGET=数据库名:端口` 指定。连接环境须另设 PGHOST=127.0.0.1、PGPORT、PGDATABASE、与库同名的 PGUSER 和受保护的 PGPASSFILE。数据库名使用小写标识符，读取登录名为数据库名加 _read。使用无超级权限的专用登录，禁止传入 PGPASSWORD 和 PGOPTIONS。不要把连接信息或批次传给插件。dry-run 离线校验结构和批内约束，不检查现有库冲突。

```text
node plugins/storage/admin.ts dry-run <batch.json>
node plugins/storage/admin.ts migrate --target <数据库名> --apply
node plugins/storage/admin.ts import <batch.json> <access.json> --target <数据库名> --apply
node plugins/storage/admin.ts grant <reader> <scope> --target <数据库名> --apply
```

新类型实现独立适配器，输出统一批次。使用稳定业务 ID 和版本标识，来源链接和凭据不得进入标题、标签或关联编号。非完整扫描使用 partial 或 failed。路径变化与内容变化分别记录。

## 验证和本地试装

npm ci --ignore-scripts 后执行 npm run check。使用 npm run pack:local -- .artifacts/storage-dev storage 生成独立开发索引。禁止覆盖既有安装。使用独立 ASTRA_HOME、ASTRA_DB_URL 以及指向新 index.json 的 ASTRA_PLUGIN_INDEX，按宿主流程初始化 owner-token，plugin install storage --dry-run，核实包摘要、命令、权限后用 --accept-plan 确认当次摘要。正式发布仍须签名。

合成端到端测试单独运行 node tests/storage-pg.ts <astra.mjs> <index.json>。仅限本地专用测试库。用 `STORAGE_TEST_TARGET=测试库名:端口` 单独核准目标，库名须以 test 结尾，账号与库同名，另需同名加 _read 的读取登录，连接变量同上。PGPASSFILE 指向 owner 密码文件，STORAGE_READER_PASSFILE 指向只读登录的独立密码文件。写入两组测试数据并创建独立宿主身份空间，检查授权、跨范围隔离、禁止底表读取和投影写入、联表查询、分页及计划。数据库层的独立 PG 测试另用[单独的测试库](catalog/README.md)。
