# Storage catalog v2

仅管理进程连接 PostgreSQL 16。用专用、空闲的 pg.Client 调用 index.ts。插件只读三张普通投影表，查询不访问文件系统或远端。所有例子只用合成数据。

## 权限和升级

- 在隔离的目标库用独立目录所有者执行 migrate。需要 CREATE SCHEMA、TEMP 和事务。迁移与导入串行，已有非本角色所有或版本不符的 storage 会拒绝写入。不可用其他应用已有的 storage 命名空间。
- 只有显式 migrate(client) 安装或升级目录。空库与 v1 库执行同一段 v2 增量迁移，给 locations 增加两个可空逻辑父项字段和范围索引。只回填位置投影，历史观察、清单、版本、授权及原有投影字段不重建。批次格式仍为 observation/v1。v1 未升级时管理写入会被拒绝。
- 正式分库由管理进程调用 `grantReaderScope(client, login, scope)` 或[管理命令 grant-reader](../README.md#独立管理进程)。旧的 `grantScope` 和 `grant` 供通用读者使用，额外授予 storage.policy 的 SELECT，与分库宿主不兼容。两者均不创建角色或收回已有权限。范围冲突会回滚，专用入口还会拒绝已有的 policy 读取权，包括列级或 PUBLIC 授权。
- 授权撤销由管理员在事务内删除 storage.audience 对应行，撤销 SELECT、USAGE 和函数执行权限。撤销旧连接和缓存应另行处理。
- 回退为归档整个目录，不执行降版。当前 revision 为 2 时调用 rollback(client, 'archive-storage-v2')，目标 storage_archive_v2。尚未升级的 v1 使用对应的 v1 后缀。确认不符或归档名冲突则事务回滚。归档前撤销非所有者原有的 schema、授权函数及查询关系权限，并删除范围映射。归档前停止读取登录并备份。恢复时核对目标名称空闲、对象标识、所有者及备份，再改回 storage，复核数据和登录后按读者类型重新授权，正式分库只用 grantReaderScope。无自动删除。历史旧程序已生成的归档须单独检查 ACL，不能依赖新回退函数追溯修复。
- 使用入口的显式应用开关。导入授权配置由管理员独立维护，不得从清单生成权限。Access.roots 精确匹配整项，zone 使用实际故障域，NAS 映射盘复用原根和原故障域。purpose=backup 表示已获准存放的备份，cold 和 working 不计入策略。

## 正式读取登录核验

用专用读取登录新建连接，连接池按登录拆分。核对目标实例、数据库、角色名和范围，确认只读为 on、三表可读且 RLS 生效，policy_read 为 false。

```sql
SELECT current_database(), session_user, current_user, storage.allowed_scope(),
       current_setting('default_transaction_read_only') AS read_only,
       has_any_column_privilege('storage.policy','SELECT') AS policy_read;
SELECT rel, has_table_privilege(rel,'SELECT') AS readable, row_security_active(rel::regclass) AS rls
FROM (VALUES ('storage.search'),('storage.locations'),('storage.coverage')) AS tables(rel);
```

以上只作初检。管理员还须核对独立角色及其 OID、登录名与唯一范围映射，检查无超级权限、BYPASSRLS、成员关系和所有权。确认库级仅 CONNECT，原版 v2 授权函数和三表的唯一 SELECT 策略未变，不向读取登录或 PUBLIC 额外开放底表、其他模式、函数、序列、写入或转授权。恢复后重新核对，不能以所有者代测。

仅在全新可丢弃的 PG16 合成测试库单独执行 `node --test plugins/storage/catalog/reader.test.ts`。沿用下文测试连接与独立读取口令文件，预备上述专用登录，独立核准相同的 STORAGE_TEST_TARGET 和 STORAGE_ADMIN_TARGET，设置 STORAGE_READER_TEST=1。测试拒绝已有目录，验证三表读取、范围冲突与重复授权，最后特意授予列级和通用 policy 读取权验证拒绝及保留行为。测试后丢弃该合成实例，不接入宿主。

## 观察契约

validation.ts 定义严格的 observation/v1。每批次只对应一个 provider/account/rootId/scope。每个根只有一种覆盖范围，子目录扫描必须使用 partial 或单独授权根。路径为已规范化的相对 POSIX 路径，比较区分大小写，采集器负责平台比较键与别名消歧。无稳定身份的条目使用临时路径标识，不推断重命名。外部 ID 不转数字。只接受安全别名、引用 ID 和经许可的展示字段，不传链接、秘密或完整响应。UTC 时间，字节数为非负十进制字符串，缺失即未知。

- sequence 和 observedAt 由同一根的采集协调器生成，序号严格递增，时间不得倒退。相同 batchId 和规范输入重放不改变状态，冲突报错。失败使用空清单和 failed，重试使用新序号和新批号。完整空清单会撤下该根全部当前位置。
- partial 只替换已见对象及其占用路径，保留其余行并标注覆盖状态。failed 不删。完整批次才能推断缺失。scan、entry 的历史保留最近完整快照和路径变化。重扫增加历史，不增加同根同 ID 的资产或版本。
- 资产和版本在同一 scope 内按 ID 共享，跨根类型或成员冲突整批拒绝。展示字段、引用和依赖仍由各位置的观察记录维护。版本成员列表按原顺序冻结，必要成员变更应换版本。refs、tags、dependencies 是每次完整观察该对象的数组；dependencies 省略为未知，显式 [] 表示没有依赖。manifest_key 为成员清单的十六进制 SHA-256，未提供清单为 NULL。依赖只声明目标 ID、关系与必要性，未匹配到授权目标应报告未解析，遍历按版本去重。来源、受理、目录均不代表副本。
- parentId 是采集端给出的父目录对象标识，仅供内部解析。只有同一根、同一范围、同一批仍有效的文件或目录明确指向其真祖先目录，且逻辑父编号可安全展示时，才填充 locations.parent_asset_id 和 parent_version_id。允许未枚举中间层级。路径前缀不单独建立关系。仅更新一侧、缺失、路径冲突、自引用或逻辑编号复用了父对象标识或原路径时均留空。没有可见子项只说明当前清单未知，不能据此判断目录空或已备份。按父资产查询可联筛父版本和类型，用 version_key 分页。反查保留每个位置的关系，不能输出原始 parentId、对象标识或路径。
- 仅 verify 权限的可信验证器可提交 verification。restored 表示已独立读回、完成适用的解密、解包、成员逐项核验与实际打开，expected/actual 为对象全量 SHA-256，members 为受信成员清单，memberChecks 按成员路径给出全部必要成员的实际 SHA-256。目录核对结构和摘要一致性，不执行验证动作。最新证据按检查时间排序，同刻失败优先。代次、身份、版本、大小或连续性丢失则证据失效。
- 读取 locations 时必须同时检查 verified 和 expires_at > 当前时间。policy 在查询时重查到期、成员清单一致性并按 zone 去重。所需区域由调用方另行指定。未覆盖、失效、授权丢失都不能视为满足策略。位置状态不表示依赖已齐全。
- search.term 为标题 NFKC 规范化并转小写后的单字、双字。长词先匹配前两个字符再复核原文。tag 和 ref_system/ref_id 为独立行的精确匹配。search 与 locations 按 scope、version_key 连接后再取标题，搜索以 version_key 为游标，其余以 row_id 为游标。游标仅对同一快照有效，重扫后从头分页。结果有上限时应明确标识截断。

## 合成验收

普通校验使用 node --test plugins/storage/catalog/catalog.test.ts。隔离测试需本地 PG16 专用库、同名 owner 和同名加 _read 的独立登录。库名须以 test 结尾。以 STORAGE_TEST_TARGET=测试库名:端口 独立核对 PGDATABASE、PGUSER、PGPORT，要求 PGHOST=127.0.0.1 和专用 PGPASSFILE。显式设置 STORAGE_PG_TEST=1 才运行数据库测试。只读登录的独立口令文件路径由 STORAGE_READER_PASSFILE 提供。可选 STORAGE_BULK_TEST=1 增加 3200 条合成清单两次扫描。测试追加随机隔离根，保留历史供核查。

另开独立进程设置 STORAGE_PARENT_TEST=1 并运行 node --test plugins/storage/catalog/parents.test.ts，检查父子投影、跨根隔离及重复迁移。

### 隔离库归档验收

仅在完成合成导入、没有其他连接的合成测试库单独运行 archive.test.ts。使用独立进程，连接变量同上，保留 STORAGE_READER_PASSFILE，设置 STORAGE_ARCHIVE_TEST=1，不设置 STORAGE_PG_TEST。测试会真实改名再还原，确认原 schema 对象、数据和读者范围后才恢复绑定。

测试会检查旧权限全部撤销，实际读操作应返回 42501。另用可回滚的 v1 合成夹具验证增量迁移，然后新建同名空目录并重新授权同一登录，确认原归档仍被拒绝。测试只清理本次新建且核对过对象标识和空数据状态的临时目录，不用 CASCADE。若进程意外中断，先检查两个名称、原始所有者和备份，确认归档是待恢复的原对象后再按上文恢复，勿在未确认的库上直接运行 migrate。
