# 正式插件发布与恢复

## 发行约定

`main` 上的签名候选不会被客户端自动使用。消费者只信任固定仓库、宿主内置公钥及 `stable` 分支上的 `registry/stable.json`。每个正式批次有一个 `stable-序号` 标签。每个插件独立版本、归档、依赖范围和 SHA-256，首发可一次核对多个插件。以后只升级某个插件时只提高该插件版本，其他包重建结果必须逐字节与历史一致。预览序列 1 和 2 的 BeatSaver 记录保留在索引头部。

1. 核实干净基线、远端、身份、上次稳定指针和待发版本。执行 `npm ci --ignore-scripts`、`npm run check` 和 `node scripts/domain-check.mjs`，复核脚本、反向依赖和凭据边界。
2. 维护 `registry/stable-presets.json` 和各自的 CHANGELOG。运行 `npm run prepare:stable` 生成 `.artifacts/stable-payload.json`。核对历史、时间窗、所有新增项、撤销项及其 SHA-256。签名流程与构建分离，签名由 NAS 受保护的独立插件密钥完成。不要提交密钥或将其交给 CI。
3. 核对摘要后，在 NAS 用下方固定入口检查并签发，将输出保存为 `registry/stable.json`。用 `npm run verify:stable` 验证 `registry/stable.json` 并重建静态归档。用新宿主执行签名离线集成回归和升级、回退演练。
4. 审核出站文件并提交。主分支的 Windows / Linux、Node 24 / 26 检查全部成功后，在该提交创建轻量标签 `stable-序号` 并推送。`stable.yml` 复核签名和历史、完整重建，在无网络容器冒烟。只有发布作业获得内容写权限，且该作业不执行仓库代码。
5. GitHub Release 包含当前每个插件的独立归档、`index.json`、`SHA256SUMS`。工作流逐项核对 GitHub 返回的长度和摘要后发布，最后快进 `stable`。用正式客户端下载、安装并核对实际调用。若中途失败，先对账同标签草稿和实际资产，只对完全一致的材料重试。

撤销时按 SHA-256 追加到下一批次，禁止删除历史、降序号、覆盖标签和替换同版本字节。签名索引有效期 120 天，到期前以递增序号续签。已知的撤销记录对离线实例也生效。回退只能选择未撤销的已验证本机版本。旧版本所需权限超过当前批准时停止。

## 主程序签名

CLI 使用独立的 astra-release 入口和密钥。插件签名工具不接受主程序清单。

## 旧版预览通道

### 产物与权限

每个插件用自己的 `plugin.json`、`release.json` 和 `CHANGELOG.md`。标签格式为 `<id>-v<版本>`。每次只向 Release 放入当前插件归档、累计签名索引 `index.json` 和 `SHA256SUMS`。旧版本继续由各自的 Release 提供。

预览索引从序号 3 开始使用同一插件公钥，单独维护序号和历史。

GitHub Actions 只有标签触发的发布作业可以写入本仓内容。其他作业仅读取源码。发布作业不检出或执行插件。先在 Windows 和 Linux 重建并验证，使用发布资产的摘要与长度复核草稿，通过后才公开预发布，并将 `preview` 分支快进到相应提交。客户端读取这个分支的签名索引，无需登录 GitHub。主分支上的候选索引不自动生效。

### 维护者流程

1. 核对个人仓库、发布权限、目标版本、Git 身份、变更和上一条预览指针。确认没有同名标签或已发布资产。先同步最新的已签名历史。
2. 修改插件版本和实际行为，添加回归测试、变更记录，检查 SDK 约束及反向依赖。公共工具或 SDK 变动时验证全部插件。SDK 从已审核的主仓导出，按文件摘要复核。只提交独立快照。
3. 在干净环境执行 `npm ci --ignore-scripts`、`npm run check` 和 `npm run build -- beatsaver`。构建阶段会加载本仓源码，需先完成审阅。重建旧版本若出现摘要冲突，检查环境与源文件，不覆盖旧包。
4. 运行 `npm run prepare:index -- beatsaver`。核对 `.artifacts/payload.json` 的序号、有效期、包名、版本、平台、SDK、权限、依赖、来源、长度、摘要、撤销和预设。默认有效期 120 天。
5. 使用下方入口以 preview 通道签发，输出到 `registry/index.json`。运行 `npm run check` 与 `npm run verify`。签名覆盖 UTF-8 前缀 `astra-plugin-index/v2`、一个换行和解码后的原始载荷字节。
6. 仅提交审阅过的源码和签名索引。推送主线并等待检查完成，再向相同提交推送对应的轻量标签。发布流程验证新索引继承已发布的历史条目和撤销列表。上个索引必须保持可访问，失败时不得移动已发布标签。
7. 回读 GitHub Release、三项资产的长度与摘要、标签提交和预览分支。用干净实例安装并核对 `plugin info`，确认升级、回退和断网恢复。远程仓库和宿主各自发布，发布插件无需改动宿主文件。

### 撤销、轮换与恢复

- 撤销时向 `npm run prepare:index -- beatsaver` 追加待撤销的历史包 SHA-256，随修复版本一起签发新序号。旧记录不得移除。客户端获知后阻止安装、启用、回退和执行对应包。完全离线的设备只能使用本机已知的撤销信息。
- 索引失效前发布新的签名版本。索引过期停止新增和更新，已验证且未撤销的本地包仍可调用。不要修改系统时间或改走未签名来源。
- 新根需通过受信任的宿主更新引入。轮换前由维护者在独立受控环境准备新根，核对公钥指纹、历史封存和客户端迁移安排，再切换发行端。已签发的历史包和索引需保留。怀疑签名身份泄露时停止发布、撤回写权限、通过可靠渠道更新宿主信任根，逐项复核历史。
- 更换主机或清除 TPM 前先规划恢复或另行轮换。密文单独复制到其他主机不可用。
- 发布中断时检查草稿、资产摘要及 `preview` 当前提交。已发布且校验通过、指针尚未前进时仅补做对应的快进操作。出现历史分叉、同版异包或签名不符时停止，保留旧源并核对原因。

## NAS 插件签发

先升级至 Astra CLI 2.8.3 或更高版本。正式索引从 stable-15 开始、预览索引从序号 3 开始使用 `registry/plugin-root.json`，更早批次只接受 `registry/root.json`。公钥由已签名的 CLI 分发，签发者不能跨批次改写历史。既有插件的安装与使用不需要原签名设备。

管理员在 NAS 安装已复核的 `deploy/astra-plugin-release.py` 为 `/usr/local/sbin/astra-plugin-release`，属主 root、权限 700。独立状态目录 `/var/lib/astra-plugin-release` 权限 700，文件 600。初始化时在 NAS 内存生成独立 Ed25519 密钥，以 systemd-creds 的 host+tpm2 默认 PCR 模式绑定凭据名 astra-plugins，密文存 issuer.cred，公开部分存 public.json。stable-base.json 和 preview-base.json 分别为 stable-14 与 preview-2 已验签的原始载荷，摘要固定在签发器。保留所有已签记录，禁止覆盖初始化材料。

仅把已复核的公开清单按原始字节传入 NAS，独立核对 SHA-256、序号和包清单。示例中的变量分别是待签序号和审核过的摘要。每个通道每个序号只允许一份载荷，重试返回原签名。签名子进程没有网络访问权限，不能访问 CLI 签发目录。不要将私钥或密文放入 CI、工作区或日志。

```sh
astra-plugin-release check stable "$SEQ" "$REVIEWED_SHA256" < stable-payload.json
astra-plugin-release sign stable "$SEQ" "$REVIEWED_SHA256" < stable-payload.json > signed-index.json
```
