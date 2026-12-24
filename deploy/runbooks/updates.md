# 后端更新与恢复

Status: adopted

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

[Compose](../compose.yaml) 只给 `api` 挂载本机命名卷 `<COMPOSE_PROJECT_NAME>_media`，固定 `MEDIA_ROOT=/var/lib/xca/images`。首次挂载空卷时 Docker 从 [运行镜像](../../backend/Dockerfile) 初始化 `images/`，属主 `65532:65532`，权限 `0700`，无需在宿主机创建目录。保留默认复制行为和只读根文件系统。禁止挂到 Nginx、静态目录或其他服务，禁止给容器提权。

1. 预览和正式分别使用 `xca-portal-api-staging_media` 和 `xca-portal-api-production_media`。首次部署或从 v20 及更早版本升级前核对同名卷未被占用。已有 v21 或 v22 数据时，先核实原卷和属主，禁止更换项目名、执行 `down -v`、清理卷或用新空卷代替。`deploy.mjs down` 保留命名卷。
2. 两项开关缺省均为 `false`，旧环境文件可保留。以 `check` 核对运行容器，再从门户请求 `GET /api/v1/media/capabilities`，确认 `gallery_thumbnail` 和 `activity_cover` 均为 `false`。切换前核对 [双语法律文本](../../docs/architecture/site-shell/legal.md)、容量监控、备份和恢复演练。
3. 在预览环境先单独设 `GALLERY_UPLOADS_ENABLED=true`。在无待用迁移且版本、摘要不变的维护窗口执行同环境的 `config`、`up`、`check`，复查门户能力、待审核与下架图片拒绝匿名读取、已通过图片可读。再单独评估 `ACTIVITY_UPLOADS_ENABLED=true`，核对新建、替换、移除和收窄可见性。不要用同摘要的 `update` 代替重建容器。
4. 正式环境另行审批。出现故障先把对应开关改回 `false`，按同样步骤重建并复核。保留原卷，抽查旧图片读取、访问控制和过期清理。卷缺失或异常时隔离入口，检查磁盘空间、文件数量、删除队列积压和失败次数，不能仅凭健康检查放行。

## 日常更新与自动化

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
- `plan`、`check`、`status`、`history` 和 `--dry-run` 不拉取镜像、不启动任务容器、不写配置、锁或部署记录。允许读取远程索引、签名证明和本机状态，外部工具可能更新本机信任缓存。`status` 供诊断，数据库不可用时查看 `databaseError`；门禁使用 `check`。`history` 不访问 Docker 或数据库。
- 实际更新先加锁。按 [发布工作流](../../.github/workflows/quality.yml) 核验当前与目标 OCI 索引、Cosign 身份、OIDC 颁发者、GitHub SLSA 构建来源及提交。按提交读取迁移文件名与 Git 对象标识，禁止改写已用迁移、降级或超出已审查的 v22。升级前确认 [用户名的回退限制](../../docs/architecture/backend-deployment.md#个人资料升级检查)。只按固定摘要拉取，最多三次，再核对平台、镜像 ID 和发布标签。此时取消只会留下审计记录和本机镜像缓存。
- 变更前保留运行配置，使用目标镜像验证数据库 TLS 1.3 与 PQC 密钥交换。没有待用迁移时保留旧 API 至替换，单实例仍可能短暂中断。新 API 启动最多等待 75 秒；回环 `/healthz`、`/readyz` 和门户匿名 `GET /api/v1/auth/session` 每次最多 4 秒，最多三轮。禁止重定向，要求访客身份为空且响应不缓存。不要公开内部探针、注入共享密钥或关闭认证。核对容器配置、镜像和数据库版本后，才原子写回 `XCA_BACKEND_IMAGE`。

### 迁移审批

按 [迁移至 v22](production.md#迁移至-v22) 核对数据、运行角色和 `membership_admin` 的 `gallery.review` 权限。在新连接确认 `gallery.app_role` 等于当前环境 API 数据库登录角色。v20 保留作品和审核记录，不复制旧授权。v21 不迁移静态路径或下载旧外链。

当前镜像与干净的 v21 一致时，`check` 按 JPEG 和 PNG 约束验收。`check` 和 `status` 提示部署新版 API 前升级至 v22，JSON 结果包含 `upgradeTo: 22`。用 `plan` 核对 v21 → v22 只待执行 `000022_media_webp.up.sql`。

从 v21 升级前须完成 [数据库与原卷的配对备份](#私有卷备份与恢复)。受管更新的自动备份不含私有卷，也不会停下来等待卷归档。需要在本次停写期间归档原卷时，按 [正式环境手册](production.md#停写与备份) 分步操作，不使用无人值守更新。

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

`backup`、受管更新的自动备份和 `restore --confirm` **只处理数据库**。它们不会保存、恢复或轮换图片文件。v21 和 v22 的可恢复备份须包含同一停写窗口的数据库、私有卷、校验值和环境记录。

先隔离流量并停止所有 API、后台清理和其他写入方，再按 [停写与备份](production.md#停写与备份) 生成数据库归档。保持停写直至完成以下步骤。

在使用本机 Docker `local` 卷的 Linux 主机上，以获准访问该卷的管理员执行。`PROJECT` 取自核准的运行文件，`BACKUP_DIR` 为该环境的独立 `0700` 目录，`DUMP` 为本次数据库归档文件名。示例不适用于远程 Docker 上下文或 UID 映射不同的环境。

```bash
set -euo pipefail
umask 077
: "${PROJECT:?}" "${BACKUP_DIR:?}" "${DUMP:?}"
VOL="${PROJECT}_media"
[[ $(docker volume inspect -f '{{.Driver}}:{{index .Labels "com.docker.compose.project"}}' "$VOL") == "local:$PROJECT" ]]
ROOT=$(docker volume inspect -f '{{.Mountpoint}}' "$VOL")
[[ -d $ROOT/images && ! -L $ROOT/images && $(stat -c '%u:%g:%a' "$ROOT/images") == 65532:65532:700 ]]
[[ -z $(docker ps -q --filter "volume=$VOL") ]]
(
  cd "$BACKUP_DIR"
  sha256sum -c "$DUMP.sha256"
  set -C
  tar --numeric-owner -C "$ROOT" -cf - images > "$DUMP.media.tar"
  tar -tf "$DUMP.media.tar" > /dev/null
  sha256sum "$DUMP.media.tar" > "$DUMP.media.tar.sha256"
  sha256sum -c "$DUMP.media.tar.sha256"
)
```

成对加密保管并按批准的期限销毁，不把对象列表或图片发到公开服务、工单、CI 或日志。恢复时：

1. 在隔离主机使用独立项目名和独立空库，关闭两个上传入口。核对备份版本，不能先对恢复目标执行新版 `up`。`pg_restore --clean` 只清理归档中列出的对象，旧归档不能清除新版新增的对象。
2. v21 和 v22 须用与备份版本相同的镜像及另一个临时空库执行 `up` 初始化目标卷，随后 `down`，不接生产入口。按上例核对目标 `VOL`、`ROOT` 与权限，确认 `images/` 为空。切回恢复目标库的配置，禁止复用源卷。v20 及更早的正式备份没有图片卷，跳过卷操作。
3. 核实归档来源、同一备份编号和校验值。按 [恢复命令](../README.md#4-镜像发布tlspqc-校验与运维) 恢复数据库。核对属主和运行权限。工具按归档恢复后的版本检查图片约束，不改号或自动升级。检查失败时保持隔离，不要重新覆盖。
4. 仅接受来自可信源、只含 `images/` 及其普通文件、无链接和越界路径的图片归档。以 `tar --numeric-owner -xpf "$BACKUP_DIR/$DUMP.media.tar" -C "$ROOT"` 恢复文件并复核属主。按 `media.images.object_key` 对照文件、成品类型、字节数、状态和业务引用。v21 只允许 JPEG、PNG，v22 还允许 WebP。不要重编码、改名或混用不同备份的文件与回执。
5. 核实备份后发生的下架、撤权、删除和可见性变化，检查过期时间和 `media.deletions`，隔离多余文件。缺失文件、已撤回内容或权限差异未处置前不得开放读取，不能从旧备份重新公开图片。
6. 使用当前 API 时，旧库先按 [正式环境手册](production.md#迁移至-v22) 在停写状态升级至 v22，保留配对的旧文件。启动隔离 API，分别以匿名、本人和管理者核对可见性、旧链接失效、过期清理和删除重试。记录核对结果和差异处置，经审批后再切换。

## 回滚与中断恢复

从 `history --json` 取出经审批的 `previousDigest` 作为 `PREVIOUS_DIGEST`。确认旧程序也兼容当前数据语义、权限与门户版本。回滚复用验签、备份和探测，要求相同的完整迁移链、干净版本和可核实的当前容器，不运行 `migrate` 或 `restore`。

即使尚未写入 WebP，也不能通过 `rollback` 从 v22 切回 v21 镜像。v21 同样不可切回不识别封面的旧镜像。数据库回退限制见 [故障与恢复](production.md#故障与恢复)。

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

退出码 `0` 表示成功或同摘要跳过，`1` 表示拒绝或执行失败，`2` 表示命令行解析或无法完成结构化结果，`3` 表示变更后需要人工恢复。结合 `status`、`failedStage`、`rollbackStatus` 和 `requiresRecovery` 判断，不按退出码自动重试。原有 `init`、`pki`、`pg-init`、`config`、`pull`、`up`、`migrate`、`down`、`restore`、`logs`、`verify-tls`、`xcactl` 与 `build` 保留手动语义，不提供完整的受管验证。特别是 `up` 会带起迁移依赖，不能代替回滚。`status` 现报告 API、数据库和部署锁，不再透传 Compose 表格。
