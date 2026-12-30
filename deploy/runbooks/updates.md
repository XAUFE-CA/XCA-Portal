# 门户与后端更新及恢复

Status: adopted

未接入门户时仍按后端摘要选版。接入后必须使用[组合发布](#自托管门户与组合发布)。不得为处理前端故障重放迁移、恢复数据库或覆盖图片卷。

在运行 Docker 的 Linux 主机上，从仓库根目录执行。已有服务的日常命令是 `node deploy/scripts/deploy.mjs update -c "$APP" -m "$MIG"`。先选版本，再核对计划。没有新迁移时只需普通确认；相同摘要且当前服务健康时不更换容器。

## 首次接入

使用受信任的仓库检出，保留 `deploy/` 和 [发布索引校验脚本](../../scripts/ci/package-retention.mjs)。需要 Node.js 22 或更新的受支持版本、Docker Engine、Compose v2、Buildx、Cosign 和支持 `gh attestation verify` 的 GitHub CLI。Docker 服务端须为 Linux amd64 或 arm64，支持 `compose up --wait` 和 `run --pull never`。配置只读 GitHub 仓库、证明及包读取权限，按需登录 GHCR。不要把令牌放进命令、环境文件或日志。数据库容器内需要 `psql`、`pg_dump`、`pg_restore`，本地套接字须允许获批管理角色连接。

以下示例使用 Bash。将 `CONFIG_DIR`、`PG_CONTAINER`、`PG_ADMIN_ROLE`、`CA_CERT`、`PROXY_CIDRS` 和 `DIGEST` 设为审批通过的实际值。配置目录须在仓库外，按环境分开。`DIGEST` 是完整的 `sha256:` 加 64 位小写十六进制数，不是平台清单摘要或本地镜像 ID。

```bash
set -euo pipefail
set +x
umask 077
: "${CONFIG_DIR:?}" "${PG_CONTAINER:?}" "${PG_ADMIN_ROLE:?}" "${CA_CERT:?}" "${PROXY_CIDRS:?}" "${DIGEST:?}"
install -d -m 700 "$CONFIG_DIR"
APP="$CONFIG_DIR/api.env"
MIG="$CONFIG_DIR/migrate.env"
CLI=deploy/scripts/deploy.mjs
IMAGE_REF="ghcr.io/xaufe-ca/xca-portal-backend@$DIGEST"
cosign verify --certificate-identity 'https://github.com/XAUFE-CA/XCA-Portal/.github/workflows/quality.yml@refs/heads/main' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com "$IMAGE_REF"
gh attestation verify "oci://$IMAGE_REF" --repo XAUFE-CA/XCA-Portal \
  --cert-identity 'https://github.com/XAUFE-CA/XCA-Portal/.github/workflows/quality.yml@refs/heads/main' \
  --source-ref refs/heads/main --deny-self-hosted-runners
node "$CLI" init --env production -c "$APP" -m "$MIG" --image "$IMAGE_REF" \
  --proxy-secret-file "$CONFIG_DIR/proxy.env" --ca-cert-path "$CA_CERT" --trusted-proxy-cidrs "$PROXY_CIDRS"
node "$CLI" pg-init -c "$APP" -m "$MIG" --container "$PG_CONTAINER" --admin-user "$PG_ADMIN_ROLE" \
  --write-hba "$CONFIG_DIR/pg_hba.candidate"
```

只在首次建库时执行上述初始化。确认交互提示中的镜像仍为已核验的引用。按 [首次部署手册](first-deployment.md) 配置网络、数据库证书、访问规则、SMTP、门户及代理。`pg-init` 只生成待审查的 HBA 文件，不直接应用。管理角色不是 `postgres` 时，将 `DEPLOY_PG_ADMIN_USER` 设为实际角色。证书私钥、代理共享密钥及 `XCACTL_DATABASE_URL` 均不进入运行配置。预览环境用 `--env staging` 和另一套独立配置。

首次启动或从旧实验结构接入不走 `update`。先完成 [正式环境审批、恢复演练和版本检查](production.md)，分步执行，失效即停止。以下启动命令仅适用于已获准初始化的新库，不能用于恢复中断任务。

```bash
node "$CLI" config -c "$APP" -m "$MIG" --require-digest
node "$CLI" pull -c "$APP" -m "$MIG" --require-digest
node "$CLI" verify-tls -c "$APP" -m "$MIG" --require-tls13 --require-pqc-kex
node "$CLI" backup -c "$APP" -m "$MIG" --container "$PG_CONTAINER" --admin-user "$PG_ADMIN_ROLE"
# 核对备份及审批后启动，up 会执行待用迁移。
node "$CLI" up -c "$APP" -m "$MIG" --require-digest
node "$CLI" check -c "$APP" -m "$MIG"
```

## 私有卷与上传开关

[Compose](../compose.yaml) 将外部命名卷 `<COMPOSE_PROJECT_NAME>_media` 仅挂到 `api` 的 `/var/lib/xca`，禁用目录复制。`MEDIA_ROOT=/var/lib/xca/images` 固定。正式和预览环境各用独立项目名，禁止修改已有项目名、向静态目录挂载、执行 `down -v` 或清理卷。

首次部署或从 v20 升级时，CLI 要求同名卷不存在。确认停写后创建卷，记录唯一标识，设置目录属主 `65532:65532` 和权限 `0700`。从 v21 起必须保留原卷。CLI 核对本机驱动、标签、历史标识、独占挂载、空间和 inode，检查文件属主、权限、引用和字节数。维护时实际试写。发现卷缺失、调换或文件不匹配时停止，不补建空卷。辅助检查复用本地 PostgreSQL 镜像，要求包含 GNU tar、find 和 stat，临时容器断网且不拉取镜像。

两项上传默认关闭。门户 `GET /api/v1/media/capabilities` 返回 `404` 时，前端保留旧接口的请求格式。返回两个布尔值时，分别按 `gallery_thumbnail` 和 `activity_cover` 展示上传入口。先在预览环境检查 [法律文本](../../docs/architecture/site-shell/legal.md)、配对恢复和容量，再分项开启。

`xca` 是已有运维命令的简写。没有包装命令时，可在仓库根目录设置 `APP`、`MIG` 后使用以下 Bash 函数。示例操作按需要单独执行。

```bash
xca() {
  local action="$1"
  shift
  node deploy/scripts/deploy.mjs "$action" -c "$APP" -m "$MIG" "$@"
}

xca uploads --gallery true --dry-run
xca uploads --gallery true
xca uploads --activity true
xca uploads --budget-mib 10240 --min-free-mib 1024 --min-free-inodes 4096
xca uploads --gallery false --activity false
```

`uploads` 要求 v22 或更高版本，核验当前摘要、签名和运行状态，保留配置快照，用同一镜像只重建 API。验证通过后原子写回运行文件，无变化时跳过。失败时在结构干净且原镜像可核验的前提下恢复原配置和容器，再次验证。遇到并发修改或回退失败时按部署记录处理。关停新上传不影响已有图片的读取和清理。

容量参数依次对应 `MEDIA_BUDGET_MIB`、`MEDIA_MIN_FREE_MIB`、`MEDIA_MIN_FREE_INODES`，示例值即默认值。第一个限制全站图片总量，后两项保留文件系统余量。接近限制时检查告警、过期清理和删除队列。必要时扩容，禁止删除有效图片。具体计费和拒绝条件见 [封面上传与读取](../../docs/architecture/backend.md#封面上传与读取)。

## 自托管门户与组合发布

先单独升级至干净的 v25，确认 API 健康、私有卷身份与运行权限。使用已审查的部署工具，不下载执行发布附件中的脚本。按 [独立预检](first-deployment.md#自托管入口的独立预检) 准备回源。由管理员预建 `/var/lib/xca-portal-assets`，属主为部署用户，权限 `0755`。模板中的 `__PROJECT__` 填对应的 `COMPOSE_PROJECT_NAME`。此目录只保留核验过的公开哈希脚本和样式，不放 HTML、凭据和图片卷。保留期至少覆盖旧页面加载与回滚窗口，清理须另行评审。

从已审批的 GitHub Release 获取完整标签 `RELEASE=portal-<40位提交>` 及 `portal-release.json` 的 `MANIFEST=sha256:<64位摘要>`。确认前端与后端的源码提交、平台、兼容测试和最低工具版本。使用独立预览域名和项目，核实端口未占用；`PORT` 为审批过的回环端口。首次接入要求组合内后端与在用摘要相同，不得顺带升级。

```bash
selection=(--release "$RELEASE" --manifest-digest "$MANIFEST")
node "$CLI" plan -c "$APP" -m "$MIG" --adopt-portal --portal-port "$PORT" "${selection[@]}"
node "$CLI" update -c "$APP" -m "$MIG" --adopt-portal --portal-port "$PORT" "${selection[@]}" --yes
```

首次验收回环 SSR、提交、CSS、索引和原同源 API。运行文件自动写入前端引用、清单、端口及资源配置，勿事先填入部分字段。公网切换须另行审批。切换后用 `check` 核对公网版本、双端签名和业务路径。未切换时公网 SSR 可能仍是原版本，不能据此宣布接入完成。

```bash
node "$CLI" check -c "$APP" -m "$MIG"
node "$CLI" plan -c "$APP" -m "$MIG" "${selection[@]}"
node "$CLI" update -c "$APP" -m "$MIG" "${selection[@]}" --yes
```

交互式 `update` 默认核验最新组合；无人值守时必须固定标签和清单摘要。回滚用 `history --json` 的 `previousPortalRelease` 和 `previousManifestDigest` 设置上述选择参数，改用 `rollback`，先加 `--dry-run`。首次接入前没有可回滚的组合，退回原入口需单独审批。

仅前端变化时不停止 API、不归档、不迁移。仅后端变化时保留门户容器；两端变化先探测临时门户，再按下文停写和备份，先启动 API 再启动门户。维护窗口内须允许受控探测。迁移审批仍绑定后端摘要。仅清单变化时复核后写回，不重建服务。`uploads` 只重建原摘要的 API。中断时检查两个容器及清单与快照的对应关系，人工恢复一致后再核销。候选探测会保留公开资源，取消后不要删除仍被引用的文件。

## 日常更新与自动化

以下单镜像选版示例仅用于尚未接入自托管门户的环境。

`APP` 和 `MIG` 分别指向已有运行文件和迁移文件。Linux 要求当前用户持有普通文件，权限为 `0600`，直接父目录为 `0700`。迁移文件只含 `MIGRATE_DATABASE_URL`；旧版合并配置可省略 `-m`，但快照也会包含迁移凭据。每套环境只使用一个固定配置目录和项目名。

```bash
# 交互式选版并更新
node deploy/scripts/deploy.mjs update -c "$APP" -m "$MIG"

# 只读检查和预览
node "$CLI" check -c "$APP" -m "$MIG"
node "$CLI" status -c "$APP" --no-color
node "$CLI" history -c "$APP" --json
node "$CLI" plan -c "$APP" -m "$MIG" --release "sha-${COMMIT:0:12}"
node "$CLI" update -c "$APP" -m "$MIG" --digest "$DIGEST" --dry-run --json

# 以下是两种独立的选版方式，不要顺序执行
node "$CLI" update -c "$APP" -m "$MIG" --release "sha-${COMMIT:0:12}" --yes
node "$CLI" update -c "$APP" -m "$MIG" --digest "$DIGEST" --yes --json
```

- `COMMIT` 为发布提交的完整小写 Git 哈希。交互列表来自 GitHub Container Registry（GHCR）的单一 `sha-` 标签版本。选中后再校验；不接受 `latest`、任意分支、其他仓库或签名缺失的旧镜像。无终端、`--non-interactive` 或 `--json` 时不提示选版；更新、计划和回滚必须显式指定目标。自动应用须加 `--yes`。`--no-color` 或 `NO_COLOR` 关闭颜色。
- `plan`、`check`、`status`、`history` 和 `--dry-run` 不拉取镜像，不运行迁移，不写配置、锁或部署记录。检查文件或归档时会运行临时只读容器。允许读取远程索引、签名证明和本机状态，外部工具可能更新本机信任缓存。`status` 供诊断，数据库不可用时查看 `databaseError`；门禁使用 `check`。`history` 不访问 Docker 或数据库。
- 实际更新先加锁。按 [发布工作流](../../.github/workflows/quality.yml) 核验当前与目标 OCI 索引、Cosign 身份、OIDC 颁发者、GitHub SLSA 构建来源及提交。Cosign 子进程独立限时 120 秒。根据报错中的 `target` 或 `current` 和对应摘要排查。按提交读取迁移文件名与 Git 对象标识，禁止改写已用迁移、降级或超出已审查的 v25。升级前确认 [用户名的回退限制](../../docs/architecture/backend-deployment.md#个人资料升级检查)。只按固定摘要拉取，最多三次，再核对平台、镜像 ID 和发布标签。此时取消只会留下审计记录和本机镜像缓存。
- 变更前保留运行配置，使用目标镜像验证数据库 TLS 1.3 与 PQC 密钥交换。从 v21 起即使迁移链相同，切换版本前也须停写配对备份。单实例替换会短暂中断。新 API 启动最多等待 75 秒；回环 `/healthz`、`/readyz` 和门户匿名 `GET /api/v1/auth/session` 每次最多 4 秒，最多三轮。禁止重定向，要求访客身份为空且响应不缓存。v21 起还核对门户图片能力与实际环境一致，复查私有卷和数据库。不要公开内部探针、注入共享密钥或关闭认证。核对容器配置、镜像和数据库版本后，才原子写回 `XCA_BACKEND_IMAGE`。

### 迁移审批

按 [迁移至 v25](production.md#迁移至-v25) 核对数据、运行角色及原全局管理员的补授审计。v24 起只有 `content_admin` 直接拥有 `gallery.review`、`gallery.purge` 和 `gallery.audit.read`。旧运营管理员如需继续审核，须另行批准内容管理权限。旧全局管理员邀请不能激活，按 [历史邀请规则](../../docs/architecture/admin.md#预设与历史) 处理。

在新连接确认 `gallery.app_role` 等于当前环境 API 数据库登录角色。v20 保留作品和审核记录，不复制旧授权。v21 不迁移静态路径或下载旧外链。

`check` 和 `status` 在旧版干净库上提示升级至 v25，JSON 结果包含 `upgradeTo: 25`。v21 仍按 JPEG 和 PNG 约束验收。未发布草案不适用，按 [只读预检](production.md#只读预检) 核对结构，不得手改版本。

从 v20 升至 v25 时，`plan` 应依次列出 `000021_media.up.sql`、`000022_media_webp.up.sql`、`000023_totp.up.sql`、`000024_gallery_lifecycle.up.sql` 和 `000025_github_oauth.up.sql`。正式 v23 只执行后两项，v24 只执行最后一项。即使关闭 [GitHub 登录](../README.md#github-oauth-登录) 和 [QQ 登录](../README.md#qq-oauth-登录)，也须同步更新门户、API 和代理，以便已有账户验证后解绑。v25 的 `check` 还会核对门户返回的两项登录能力与 API 配置一致。

v20 无图片卷，只备份数据库。v21 至 v25 自动执行 [配对备份](#私有卷备份与恢复)。核对项目、原卷、停写和异地恢复演练后，日常升级只需执行 `xca update`。

有待用迁移一律按不兼容变更处理。先核对 [正式升级限制](production.md)，完成独立恢复演练和审批，暂停入口、旧实例、其他写入方及自动重启，保留部署主机经原门户入口进行访客核验的能力。不要提前移除受管 API。交互模式须另行输入完整目标摘要。自动化只能在独立审批通过后传入审核过的同一摘要，不可从候选自动生成批准值。

```bash
node "$CLI" update -c "$APP" -m "$MIG" --digest "$DIGEST" --yes \
  --approve-migration "$APPROVED_DIGEST" --json
```

CLI 停止旧 API，确认无其他数据库客户端，备份并复核版本，再运行一次现有 `migrate up`。业务约束和完整结构检查仍由迁移器执行。`--yes` 不能绕过审批、脏状态或管理员历史限制。若变更要求先恢复本次新生成的归档并再次审批，使用正式手册分步执行，不用无人值守更新。验收门户、授权、会话及新写入后由操作者恢复流量。

## 备份与部署记录

```bash
node "$CLI" backup -c "$APP" -m "$MIG"
node "$CLI" backup -c "$APP" -m "$MIG" --out "$BACKUP_DIR/$BACKUP_NAME.dump" --json
```

默认目录是运行配置同级的 `.xca-deploy-<COMPOSE_PROJECT_NAME>/`。每次变更保存 `<部署 ID>.json`，记录操作者、时间、阶段状态与耗时、摘要、结构版本、备份、结果、恢复建议及回滚状态。ID 含 UTC 时间和随机标识。`<部署 ID>.previous.env` 是含密钥的独立快照，禁止上传至 CI、工单或日志。记录不是防篡改审计，按制度另行加密归档。Windows 开发机须自行收紧 ACL。

`backups/<部署 ID>.dump` 是 PostgreSQL 自定义归档，另有 `.sha256`。检查文件权限、目录条目和全量解码，不覆盖已有文件。校验不代替在隔离实例恢复。无运行容器时历史中的运行摘要可为空。备份、快照和记录默认不删除。

可选配置只写入运行文件：

| 配置 | 作用 |
| --- | --- |
| `DEPLOY_PG_CONTAINER` | 可指定容器名或 ID；仍须与数据库主机在指定 Docker 网络中唯一匹配。也可用 `--container`。 |
| `DEPLOY_PG_ADMIN_USER`、`DEPLOY_PG_OS_USER` | 管理角色和容器用户，默认 `postgres`，命令行 `--admin-user`、`--os-user` 优先。 |
| `DEPLOY_MIN_FREE_MIB` | 配置与备份文件系统所需最少可用空间，默认 512 MiB。根据实际归档大小提高阈值，另查 Docker 数据盘容量。 |
| `DEPLOY_BACKUP_KEEP` | 经批准设为正整数后，仅保留最近指定数量的成功自动备份。失败任务、自选路径和校验冲突的归档保留。按数量轮换不能替代异地归档和按天留存。 |
| `DEPLOY_GITHUB_MIRROR` | 如 `https://cache.example.org/github`，使用 curl 匿名读取候选列表，不传 GitHub 凭据，不跟随跳转。 |
| `DEPLOY_GHCR_MIRROR` | 如 `cache.example.org/ghcr.io`，只用于按摘要获取镜像。切换前确认当前引用仍属于官方仓库或已配置镜像源。 |

镜像源不替代官方验证。仍须能访问 GitHub、GHCR 和签名信任服务；已删除的发布或无法验证的旧摘要会阻断操作。保留运行版本及候选回滚版本的包和证明。

### 私有卷备份与恢复

v21 起，`backup` 和跨摘要更新、回滚在同一停写窗口归档数据库与图片。先隔离外部流量、其他写入方和自动重启。CLI 暂停运行中的 API，检查容器状态和数据库连接，校验数据库归档，写入 `.dump.media.tar` 并逐项比对原文件，最后生成 `.dump.pair`。任一步失败都不得进入迁移。保留残留文件与记录，排查后人工恢复。单独执行 `backup` 时仅在归档通过后重启原先运行的 API 并验收。

整组保管 `.dump`、`.dump.sha256`、`.dump.media.tar`、`.dump.pair` 和独立可信的部署记录。保留策略在校验整组后轮换，不轮换自选路径。迁移至 v21 之前的数据库备份没有图片归档，恢复时省略 `--pair-sha256`。禁止根据来源不明的文件重新生成可信校验值。

恢复仅用于隔离演练。单独准备配置、空业务库和两个权限受限的登录角色。`COMPOSE_PROJECT_NAME` 形如 `xca-restore-<唯一标识>`，与源项目不同。PostgreSQL 容器使用 `--network none`，禁用特权和继承挂载，唯一可写挂载为独占的本机卷 `<项目名>_pg`，目标 `/var/lib/postgresql`。容器和卷均须带标签 `net.xcac.restore=<项目名>`。禁止预建目标图片卷。参考可在开发机执行的 [隔离演练](../../scripts/deploy/media-drill.mjs)。

从原始记录分别取得 `backup.sha256` 与 `backup.pair.sha256`。以下 Bash 命令使用隔离配置和明确的目标容器，先验证再执行。

```bash
args=(-c "$RESTORE_APP" -m "$RESTORE_MIG" --container "$RESTORE_PG"
      --in "$DUMP_PATH" --sha256 "$DUMP_SHA" --pair-sha256 "$PAIR_SHA")
node "$CLI" restore "${args[@]}" --dry-run
node "$CLI" restore "${args[@]}" --confirm
```

CLI 校验归档内容、配对关系和空目标，用单事务导入数据库，恢复属主和权限，新建隔离图片卷并逐项比对文件与引用。检查隔离项目记录、成员和撤销历史、图片访问权限与业务内容。失败时保留目标供排查，重新演练须另用空目标。不得直接在生产库恢复、覆盖新写入或自动接回流量。

## 回滚与中断恢复

从 `history --json` 取出经审批的 `previousDigest` 作为 `PREVIOUS_DIGEST`。确认旧程序也兼容当前数据语义、权限与门户版本。回滚复用验签、备份和探测，要求相同的完整迁移链、干净版本和可核实的当前容器，不运行 `migrate` 或 `restore`。

不能通过 `rollback` 跨迁移版本切换镜像，包括从 v25 切回不支持 GitHub 和 QQ 登录与绑定二次认证的 v24。数据库回退限制见 [故障与恢复](production.md#故障与恢复)。

```bash
node "$CLI" rollback -c "$APP" -m "$MIG" --digest "$PREVIOUS_DIGEST" --dry-run
node "$CLI" rollback -c "$APP" -m "$MIG" --digest "$PREVIOUS_DIGEST" --yes --json
# 旧参数等价写法
node "$CLI" rollback -c "$APP" -m "$MIG" --image "ghcr.io/xaufe-ca/xca-portal-backend@$PREVIOUS_DIGEST"
```

- 验签、拉取或备份失败不继续迁移。若已停服，保持停写。迁移失败须核对 `failedStage`、`error`、原归档、当前结构和 `dirty`，禁止盲目重试、强制改号或自动补权。
- 容器启动或探测失败，仅在未跨迁移、原容器健康、原配置和镜像仍一致、数据库确认干净兼容时自动切回并重新探测。即使切回成功，本次更新仍返回失败。跨版本、结构不明、回滚失败或配置写回失败转人工，保持隔离，优先部署经批准的兼容修复版本。恢复备份须单独审批，仅在隔离实例按 [恢复限制](production.md#故障与恢复) 演练和对账，不覆盖正式新写入。
- 非正常退出时先查 `status`、`history --json` 和记录目录内的 `lock`。核实主机、进程、容器、数据库连接及迁移均已结束，确认没有其他操作者后，由管理员留存并移走失效锁。不要按 PID 或时间自动解锁，不删除历史。锁只协调同一主机、同一目录和项目，不能防止外部 Compose 或跨主机操作。
- 对唯一未完成记录，人工恢复并核实运行配置、已签名镜像、干净数据库和代理链路一致后，使用原 ID 核销。`recover` 再次验签和探测，只写记录，不重放任务、修库或清锁。

```bash
node "$CLI" status -c "$APP" -m "$MIG"
node "$CLI" history -c "$APP" --json
node "$CLI" recover -c "$APP" -m "$MIG" --deployment-id "$DEPLOYMENT_ID" --dry-run
node "$CLI" recover -c "$APP" -m "$MIG" --deployment-id "$DEPLOYMENT_ID" --yes
node "$CLI" check -c "$APP" -m "$MIG"
```

退出码 `0` 表示成功或同摘要跳过，`1` 表示拒绝或执行失败，`2` 表示命令行解析或无法完成结构化结果，`3` 表示变更后需要人工恢复。结合 `status`、`failedStage`、`rollbackStatus` 和 `requiresRecovery` 判断，不按退出码自动重试。`up` 只用于空库或已到 v25 的停写环境。`migrate` 用于获批的离线迁移，升级已有库时也先备份。两者要求本机已有经核验的目标镜像，均不能代替 `update` 或 `rollback`。`status` 报告 API、数据库和部署锁。
