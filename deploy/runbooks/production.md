# 正式环境升级、全局管理员初始化与恢复

Status: adopted

自托管门户的[本机验收](../README.md#自托管门户的本机验收)不构成生产授权。先在原入口完成数据库与私有卷核验。前端首次接入、证书和 DNS 切换分别审批；缺少独立预览、容量记录或经过演练的退回入口时保留原站点。

本手册替代 [v11 历史手册](history/production-v11.md)。适用于已配置正式基础设施的 `xca_production`，不创建、重置或降级数据库。只使用同一版本的仓库、门户产物和经 [供应链核验](../../docs/architecture/backend-deployment.md#容器镜像与-ghcr-供应链安全) 的后端镜像摘要。不得直接在正式环境演练。

受管环境完成预检、独立恢复演练、维护审批和入口隔离后，使用新版 [部署 CLI](updates.md#日常更新与自动化) 执行 `xca update`，选取已签名的 v25 发布并另行确认完整迁移摘要。以下分步命令供首次接入或需中途审查的维护窗口使用。

| 目标 | 执行路径 |
| --- | --- |
| 正式 v11 至 v24 升至 v25 | 只读预检 → 停写与备份 → 选定发布镜像 → 必要时离线恢复 → 迁移与上线 → 权限验收 |
| 首次部署 | 先按 [部署入口](../README.md) 配置独立空库、部署变量与代理。只读预检 → 确认空库与备份 → 选定发布镜像 → 迁移与上线 → 首位全局管理员 → 权限验收 |
| 已在 v25，需要受控恢复 | 只读预检 → 停写与备份 → 核实当前 v25 镜像 → 受控恢复 → 启动同版服务 → 权限验收 |
| 正常增授角色 | 只读预检，核实同版 v25 和可用备份，按 [日常授权](#日常授权) 另行审批。不执行初始化或恢复 |

## 只读预检

先核准目标主机、Docker 上下文、版本、维护窗口和操作者，在隔离副本演练迁移与恢复。保留原镜像摘要、门户版本及受保护的配置和密钥备份。确认没有并行发布、其他项目共用正式 Compose 项目名或未经盘点的写入方。

以下代码在正式主机独立的 Bash 维护会话中分段执行。审批记录关联到主机登录审计，记录版本、摘要、变更单、操作者、聚合计数和审计关联 UUID，不保存终端全文。关闭录屏、回显跟踪与历史，不经共享终端、CI 或 `tee` 操作。不加载 OIDC 运维变量，不 `source` 环境文件。

```bash
set +x
set +o history
set -euo pipefail
umask 077
cd /opt/xca-portal
APP=/etc/xca/api-production.env
MIG=/etc/xca/api-production.migrate.env
PG_CONTAINER=postgresql_18_xca-postgresql_18_xca-1
PG_OS_USER=postgres
read -r -p '现有 PostgreSQL 管理角色：' PG_ADMIN_ROLE
[[ $PG_ADMIN_ROLE =~ ^[a-z][a-z0-9_]{0,62}$ ]]
[[ $PG_ADMIN_ROLE != xca_prod_app && $PG_ADMIN_ROLE != xca_prod_migrator ]]
for f in "$APP" "$MIG"; do
  [[ -f $f && ! -L $f && -O $f && $(stat -c %a "$f") == 600 ]]
done
prod() {
  local action=$1
  shift
  node deploy/scripts/deploy.mjs "$action" --config-file "$APP" \
    --migrate-file "$MIG" --require-digest "$@"
}
xcactl() { prod xcactl -- "$@"; }
db_read() {
  docker exec -u "$PG_OS_USER" -e PGOPTIONS='-c default_transaction_read_only=on' \
    "$PG_CONTAINER" psql -X -w -Atq -v ON_ERROR_STOP=1 -U "$PG_ADMIN_ROLE" \
    -d xca_production -c "$1"
}
schema_version() {
  local present
  present=$(db_read "SELECT to_regclass('public.schema_migrations') IS NOT NULL") || return 1
  case "$present" in
    t) db_read "SELECT version::text || ':' || dirty::text FROM public.schema_migrations" ;;
    f) return 0 ;;
    *) return 1 ;;
  esac
}
check_start() {
  local actual
  actual=$(schema_version)
  [[ $actual == "$START" ]]
}
check_gallery() {
  local version reviewer=membership_admin
  version=$(schema_version)
  if [[ $version == 2[45]:false ]]; then reviewer=content_admin; fi
  [[ $(db_read "SELECT to_regclass('gallery.access') IS NULL
    AND (SELECT count(*)=1 AND bool_and(role_id='$reviewer')
      FROM public.role_permissions WHERE permission_id='gallery.review')
    AND has_schema_privilege('xca_prod_app','gallery','USAGE')
    AND has_table_privilege('xca_prod_app','gallery.projects','SELECT')
    AND has_table_privilege('xca_prod_app','gallery.projects','INSERT')
    AND has_column_privilege('xca_prod_app','gallery.projects','status','UPDATE')
    AND NOT has_table_privilege('xca_prod_app','gallery.projects','UPDATE,DELETE,TRUNCATE')
    AND has_table_privilege('xca_prod_app','gallery.reviews','SELECT')
    AND has_table_privilege('xca_prod_app','gallery.reviews','INSERT')
    AND NOT has_table_privilege('xca_prod_app','gallery.reviews','UPDATE,DELETE,TRUNCATE')") == t ]]
  if [[ $version == 2[45]:false ]]; then
    [[ $(db_read "SELECT has_column_privilege('xca_prod_app','gallery.projects','purge_at','UPDATE')
      AND NOT has_column_privilege('xca_prod_app','gallery.projects','purged_at','UPDATE')
      AND NOT has_column_privilege('xca_prod_app','gallery.projects','content','UPDATE')
      AND has_table_privilege('xca_prod_app','gallery.author_actions','SELECT')
      AND has_table_privilege('xca_prod_app','gallery.author_actions','INSERT')
      AND NOT has_table_privilege('xca_prod_app','gallery.author_actions','UPDATE,DELETE,TRUNCATE')") == t ]]
    check_purge_function 'gallery.purge_trash()' void
    check_purge_function 'gallery.purge_project(uuid,uuid,text)'
    check_purge_function 'gallery.admin_purge_project(uuid,text)'
    [[ $(db_read "SELECT (SELECT count(DISTINCT permission_id)=2 AND bool_and(role_id='content_admin')
        FROM public.role_permissions WHERE permission_id IN ('gallery.purge','gallery.audit.read'))
      AND has_table_privilege('xca_prod_app','gallery.admin_purges','SELECT')
      AND has_table_privilege('xca_prod_app','gallery.admin_purges','INSERT')
      AND NOT has_any_column_privilege('xca_prod_app','gallery.admin_purges','UPDATE,REFERENCES')
      AND NOT has_table_privilege('xca_prod_app','gallery.admin_purges','DELETE,TRUNCATE,TRIGGER,MAINTAIN')") == t ]]
  fi
}
check_purge_function() {
  [[ $(db_read "SELECT has_function_privilege('xca_prod_app',p.oid,'EXECUTE')
    AND p.proowner='xca_prod_migrator'::regrole AND p.prosecdef AND p.proretset=('${2:-uuid}'='uuid')
    AND p.prorettype='${2:-uuid}'::regtype AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp']
    AND NOT EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) WHERE grantee=0)
    FROM pg_proc p WHERE p.oid='$1'::regprocedure") == t ]]
}
check_media() {
  local types="'image/jpeg'::text, 'image/png'::text"
  case "$1" in
    21) ;;
    22|23|24|25) types+=", 'image/webp'::text" ;;
    *) return 1 ;;
  esac
  [[ $(db_read "SELECT pg_get_expr(conbin,conrelid) FROM pg_constraint
    WHERE conrelid='media.images'::regclass AND conname='images_content_type_check'
      AND contype='c' AND convalidated AND conenforced") == "(content_type = ANY (ARRAY[$types]))" ]]
  [[ $(db_read "SELECT has_schema_privilege('xca_prod_app','media','USAGE')
    AND NOT has_schema_privilege('xca_prod_app','media','CREATE')
    AND has_table_privilege('xca_prod_app','media.images','SELECT')
    AND has_table_privilege('xca_prod_app','media.images','INSERT')
    AND NOT has_table_privilege('xca_prod_app','media.images','UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
    AND NOT has_column_privilege('xca_prod_app','gallery.projects','thumbnail_image_id','UPDATE')
    AND NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid='media.images'::regclass
      AND attnum>0 AND NOT attisdropped AND has_column_privilege('xca_prod_app',attrelid,attnum,'UPDATE')
        <> (attname IN ('state','content_type','width','height','bytes','expires_at')))
    AND NOT EXISTS (SELECT FROM (VALUES ('media.deletions'),('media.quotas')) t(rel)
      CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE')) p(op)
      WHERE NOT has_table_privilege('xca_prod_app',rel,op))") == t ]]
}
check_oauth() {
  local sql
  sql=$(node --input-type=module <<'JS'
import { oauthChecks, runtimeGrants } from './deploy/scripts/lib/runtime-grants.mjs';
console.log(`WITH fields AS (
  SELECT c.relname, a.attname FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
  WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped
) SELECT ${oauthChecks(25)} AND (${runtimeGrants('xca_prod_app', 25)})
  FROM public.schema_migrations WHERE NOT dirty AND version=25`);
JS
  )
  [[ $(db_read "$sql") == t ]]
}
docker context show
prod config
node --input-type=module - "$APP" "$MIG" <<'JS'
import { loadMergedEnv } from './deploy/scripts/deploy.mjs';
import { parsePostgresURL } from './deploy/scripts/lib/env.mjs';
const [app, migration] = process.argv.slice(2);
const env = loadMergedEnv([app, migration]);
if (env.COMPOSE_PROJECT_NAME !== 'xca-portal-api-production' ||
    env.PUBLIC_ORIGIN !== 'https://portal.xcac.net' || env.API_HOST_PORT !== '8080' ||
    env.POSTGRES_NETWORK !== 'xca_net' || env.XCACTL_DATABASE_URL ||
    env.XCA_BACKEND_IMAGE !== loadMergedEnv([app]).XCA_BACKEND_IMAGE ||
    loadMergedEnv([app]).MIGRATE_DATABASE_URL ||
    Object.keys(loadMergedEnv([migration])).join() !== 'MIGRATE_DATABASE_URL') {
  throw new Error('正式环境目标或配置分工不符');
}
for (const [key, role] of [['API_DATABASE_URL', 'xca_prod_app'], ['MIGRATE_DATABASE_URL', 'xca_prod_migrator']]) {
  const db = parsePostgresURL(env[key], key);
  const q = new URL(env[key]).searchParams;
  if (db.host !== 'postgresql_18_xca' || db.port !== '5432' || db.dbName !== 'xca_production' ||
      db.role !== role || q.size !== 2 || q.get('sslrootcert') !== '/etc/xca/certs/postgres-ca.crt') {
    throw new Error('正式数据库或角色不符');
  }
}
console.log(env.XCA_BACKEND_IMAGE);
JS
prod status
START=$(schema_version)
case "$START" in
  1[1-9]:false|2[0-5]:false) printf '版本与中断状态：%s\n' "$START" ;;
  '')
    [[ $(db_read "SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename<>'schema_migrations'") == 0 ]]
    printf '版本表为空，仅限确认为新建的空库\n' ;;
  *) printf '版本异常，停止\n' >&2; exit 1 ;;
esac
if [[ $START == 2[3-5]:false ]]; then
  [[ $(db_read "SELECT to_regclass('public.totp_credentials') IS NOT NULL") == t ]]
fi
if [[ $START == 2[0-5]:false ]]; then check_gallery; fi
if [[ $START == 2[1-5]:false ]]; then check_media "${START%:*}"; fi
if [[ $START == 25:false ]]; then check_oauth; fi
```

未发布草案不能直接沿用，即使版本号相同。v25 须通过 GitHub 和 QQ 的身份约束、会话来源、二次认证与运行角色权限核验。若核验失败，停止操作，保留数据库和私有卷，先在隔离副本核对备份和新增数据。不得手改版本、删除记录或直接覆盖原库。

仅本地开发库曾运行未发布的 GitHub 单平台 v25 时，停止写入并配对备份数据库和私有卷，在隔离副本中用迁移角色配置 `DATABASE_URL`，从 `backend/` 执行 `go run ./cmd/migrate up`。仅当迁移器识别完整旧结构且 `dirty=false` 时才允许就地升级，完成后仍为 v25。核对绑定、会话和权限后再启动新版 API。此流程不适用于正式发布，不得跳过镜像、迁移链或备份检查。

旧版创意大厅 v11 缺少正式邀请预设，旧版创意大厅 v14 缺少正式活动分类。先在隔离副本按 [创意大厅升级说明](../../docs/architecture/backend-deployment.md#创意大厅授权) 核实结构与升级路径。

v20 保留作品和审核记录，删除 `gallery.access`，不把旧授权转换为成员资格或角色。v20 至 v23 的 `gallery.review` 来自 `membership_admin`。v24 改由 `content_admin` 独立提供审核、永久删除与内容审计权限。审批前盘点原审核人、完整全局管理员和待用的带角色邀请，按 [升级检查](../../docs/architecture/backend-deployment.md#邀请预设升级检查) 确定补授权与重发范围。

核对 [正式模板](../.env.production.example)、生产主机、实际运行摘要及网络。容器内管理连接和 `xca_net` 必须指向同一 PostgreSQL 实例。`prod config` 只校验配置，不证明运行中的镜像版本或数据库结构。`db_read` 只做授权范围内的只读核对。不要用迁移角色运行 API 或 `xcactl`。

### 只读核对全局管理员

以下函数适用于干净的正式 v11 至 v25。统计所有 `access_admin` 历史、当前未撤销数、启用账户的未撤销数及账户和成员均有效、全局分配齐全的人数。v11 至 v23 要求原三项分配，v24 起还要求 `content_admin`。判断恢复资格看历史与完整人数，不能只看角色目录或单项分配。空库只定义函数，不查询业务表。

```bash
FULL_SQL="SELECT u.id FROM public.users u
  JOIN public.memberships m ON m.user_id=u.id
  JOIN public.role_assignments a ON a.user_id=u.id
  WHERE u.status='active' AND m.status='active' AND a.scope='global'
    AND a.revoked_at IS NULL AND a.role_id IN ('access_admin','activity_admin','content_admin','membership_admin')
  GROUP BY u.id HAVING count(DISTINCT a.role_id)=(
    SELECT CASE WHEN version BETWEEN 24 AND 25 THEN 4 WHEN version BETWEEN 11 AND 23 THEN 3 END
    FROM public.schema_migrations WHERE NOT dirty)"
check_admins() {
  local row
  row=$(db_read "SELECT count(*), count(*) FILTER (WHERE a.revoked_at IS NULL),
    count(*) FILTER (WHERE a.revoked_at IS NULL AND u.status='active'),
    (SELECT count(*) FROM ($FULL_SQL) f)
    FROM public.role_assignments a JOIN public.users u ON u.id=a.user_id
    WHERE a.role_id='access_admin' AND a.scope='global'")
  [[ $row =~ ^[0-9]+\|[0-9]+\|[0-9]+\|[0-9]+$ ]]
  IFS='|' read -r HISTORY OPEN ENABLED FULL <<< "$row"
  printf '历史=%s 未撤销=%s 启用且未撤销=%s 有效全局管理员=%s\n' "$HISTORY" "$OPEN" "$ENABLED" "$FULL"
}
read_target() {
  read -r -p '经独立身份核验且获批的账户 UUID：' UUID
  [[ $UUID =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]]
  MEMBER=$(db_read "SELECT coalesce(m.status,'none') FROM public.users u
    LEFT JOIN public.memberships m ON m.user_id=u.id WHERE u.id='$UUID' AND u.status='active'")
  [[ $MEMBER == active || $MEMBER == none ]]
  printf '成员状态：%s\n' "$MEMBER"
}
check_target() {
  [[ $(db_read "SELECT count(*) FROM ($FULL_SQL) f WHERE f.id='$UUID'") == 1 ]]
  check_admins
}
if [[ -n $START ]]; then check_admins; fi
```

| 只读结果 | 决定 |
| --- | --- |
| `FULL > 0` | 禁止初始化或恢复。核实至少一位完整管理员可登录并持有对应 RP 的 Passkey。v12 结束不完整的角色管理员分配。v24 为原有效全局管理员补授内容管理员 |
| `HISTORY > 0` 且 `FULL = 0` | 取得独立的恢复审批。v11 按本手册先离线恢复再迁移。`ENABLED > 0` 时迁移器也会在将 v12 标记为 `dirty` 前拒绝升级 |
| `HISTORY = 0` | 不能恢复。迁移后由获批人员首次初始化，不能通过授予角色组代替 |

**到此停止。** 在审批人确认目标、摘要、备份恢复演练、角色变更范围和必要的恢复人选前，不修改配置、不停服务、不执行 `up`、`migrate` 或任何 CLI 写入。预检不保留锁，停写后须重新核对。命令失败、目标不符、结果异常或缺少审批时均停止，不跳过断言。

## 停写与备份

暂停公网和内部入口，等待在途请求完成。停止其他实例、后台写入、运维任务及所有旧版 CLI，禁止自动重启。确认仅剩本项目的 API 待停止。`prod down` 会移除同一项目的孤立容器，不适用于共用项目名的环境，不移除外部 PostgreSQL。首次空库部署无服务可停，仍须确认没有写入方。

```bash
read -r -p '已获停写与备份审批，输入 xca_production：' CONFIRM
[[ $CONFIRM == xca_production ]]
if [[ -n $START ]]; then prod down; fi
prod status
check_start
[[ $(db_read "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database()
  AND pid<>pg_backend_pid() AND backend_type='client backend'") == 0 ]]
if [[ -n $START ]]; then check_admins; fi
BACKUP_DIR=/etc/xca/backups
mkdir -p "$BACKUP_DIR"
[[ ! -L $BACKUP_DIR && -O $BACKUP_DIR && $(stat -c %a "$BACKUP_DIR") == 700 ]]
DUMP="xca_production-$(date -u +%Y%m%dT%H%M%SZ).dump"
[[ ! -e $BACKUP_DIR/$DUMP && ! -e $BACKUP_DIR/$DUMP.sha256 ]]
prod backup --container "$PG_CONTAINER" --os-user "$PG_OS_USER" \
  --admin-user "$PG_ADMIN_ROLE" --out "$BACKUP_DIR/$DUMP"
(cd "$BACKUP_DIR" && sha256sum -c "$DUMP.sha256")
```

起点为 v21 至 v25 时，`prod backup` 自动生成 [配对归档](updates.md#私有卷备份与恢复)。保持停写，核对部署记录中的卷标识、`.media.tar` 和 `.pair` 的校验值。缺卷或任一校验失败立即停止。日常升级可在完成审批与恢复演练后使用 [受管更新](updates.md#迁移审批)，不要与本节分步流程交叉执行。

将备份、校验值和版本记录按审批要求隔离保管。归档目录和校验和通过不等于恢复成功。先验证可在独立实例恢复并核对原权限、成员及历史，再授权后续变更。预检人数变化须重新审批。

## 选定发布镜像

正式升级和首次部署使用核验过的 v25 镜像。已在 v25 做应急恢复时沿用核实过的当前摘要，不切换版本。只更新镜像引用，不运行初始化脚本，不更换密钥、数据库、项目名或网络。

```bash
read -r -p '已核验且获批的后端镜像摘要（含 sha256:）：' DIGEST
[[ $DIGEST =~ ^sha256:[0-9a-f]{64}$ ]]
IMAGE="ghcr.io/xaufe-ca/xca-portal-backend@$DIGEST"
node --input-type=module - "$APP" "$MIG" "$IMAGE" "$START" <<'JS'
import { loadMergedEnv } from './deploy/scripts/deploy.mjs';
import { updateImageReference } from './deploy/scripts/lib/env.mjs';
const [app, migration, image, start] = process.argv.slice(2);
const current = () => loadMergedEnv([app, migration]).XCA_BACKEND_IMAGE;
if (start !== '25:false' && current() !== image) updateImageReference(app, image);
if (current() !== image) throw new Error('镜像摘要不符');
JS
prod config
prod pull
prod verify-tls --require-tls13 --require-pqc-kex
check_start
```

Compose 将 `APP_ENV` 固定为 `production`。`xcactl` 使用 `xca_prod_app`，没有启动 API 或自动迁移的依赖。`prod migrate` 才使用 `xca_prod_migrator`。TLS 探测成功不代表迁移成功。

## 受控恢复

仅适用于已有角色管理员历史但有效全局管理员为零的停写库。v25 应急恢复也使用同一命令。没有历史或已有完整管理员时跳过本节。

新版 CLI 在 v11 至 v23 只接受 `rbac bootstrap` 和 `rbac recover`，其他 RBAC 命令均返回冲突，避免按四角色条件误判旧库的最后一位全局管理员。**正式升级期间只允许使用 `rbac recover` 离线恢复。** 首次初始化与日常授权必须等到 v25，不能启动旧版 Web 补授。

依据独立审批记录核实目标账户 UUID，不能使用邀请 UUID、用户名或角色分配 UUID。目标必须是启用账户，无成员关系或已有有效成员资格。不能借恢复清除 `pending`、`suspended`、`left` 或账户停用。无合格人选时保持停写并升级处理，不能直接写库。`OP` 对应可追溯主机身份，原因填写变更依据，不含私人资料、邮箱或凭据。

```bash
[[ $START == 1[1-9]:false || $START == 2[0-5]:false ]]
check_start
check_admins
(( HISTORY > 0 && FULL == 0 ))
read_target
read -r -p '运维操作者标识：' OP
read -r -p '批准恢复全局管理员的原因：' REASON
xcactl rbac recover --user-id "$UUID" --operator "$OP" --reason "$REASON" \
  --allow-production --confirm recover
check_start
check_target
(( FULL == 1 ))
```

恢复先撤销目标不完整的旧 `access_admin` 分配并记 `role.revoked`，再按需建立成员关系、补授缺失的普通角色，最后新建角色管理员分配。既有普通角色不重复授予。核对新分配的 `role.recover` 与本次其他事件在同一事务，不能仅凭命令退出码继续。以下只读查询不输出原因和账户资料。

```bash
db_read "SELECT e.correlation_id, e.actor_source, e.operation, e.role_id, e.after_state
  FROM public.audit_events e WHERE e.correlation_id IN (
    SELECT a.correlation_id FROM public.audit_events a JOIN public.role_assignments r
      ON r.id=a.role_assignment_id WHERE a.operation='role.recover'
      AND r.user_id='$UUID' AND r.role_id='access_admin' AND r.revoked_at IS NULL)
  ORDER BY e.occurred_at, e.id"
```

核实目标具有当前库版本要求的全部分配，保留关联 UUID。v11 至 v23 离线恢复原三项角色，执行 v24 迁移时再补授内容管理员。v24 和 v25 直接建立四项分配，只有 v25 跳过迁移，转到 [启动与切换](#启动与切换)。恢复已经是独立提交的写入，不能用恢复前备份直接覆盖。

## 迁移至 v25

仅限正式 v11 至 v24 或按模板建好的新空库。`migrate up` 会执行全部待用迁移。已有数据库在迁移前再次只读核对完整授权，保留邀请、分配、审计、作品、审核记录和封面计数。旧版有授权历史却仍无完整管理员时不得继续。

按 [个人资料升级检查](../../docs/architecture/backend-deployment.md#个人资料升级检查) 排除非正式 v13、v14 结构，核对 [活动分类与签到节点](../../docs/architecture/activities.md#运维与回退交接) 升级和回退条件。

v18 先执行 [用户名迁移](../../backend/migrations/000019_login_case.up.sql)，再与 v19 一样执行 [迁移 000020](../../backend/migrations/000020_gallery_rbac.up.sql)。更早版本和新库还会执行 [迁移 000018](../../backend/migrations/000018_gallery.up.sql)。v20 及更早版本和新库继续执行 [封面迁移](../../backend/migrations/000021_media.up.sql)，保留旧封面字段，新增引用初始为空，不改已有活动版本。

v21 先执行 [迁移 000022](../../backend/migrations/000022_media_webp.up.sql)。它仅为 `media.images` 的 `images_content_type_check` 增加 `image/webp`，不改字段、数据或权限。保留原卷和所有 JPEG、PNG 文件、回执及业务引用，不要求图片表为空。

v22 及更早版本和新库执行 [v23 TOTP 迁移](../../backend/migrations/000023_totp.up.sql)，即使未启用 TOTP 也须执行。迁移增加加密凭据和恢复码摘要存储，允许会话、二次认证和签到记录区分 TOTP，不自动绑定账户或变更既有会话。

v23 及更早版本和新库执行 [v24 作品生命周期迁移](../../backend/migrations/000024_gallery_lifecycle.up.sql)，保留原 TOTP 密钥与凭据。迁移同时加入作品修订、回收站、作者和内容管理员永久删除，不改变原投稿、审核记录或封面绑定。

- 迁移仅为原有效全局管理员逐人补授 `content_admin` 并审计。`activity_admin` 与 `membership_admin` 可能是分别授予的，不按现行运营管理员预设补权。原审核人如需继续审核，须明确审批包括永久删除和内容审计在内的三项权限，再按 [日常授权](#日常授权) 授予内容管理员。
- 核对历史邀请的角色集合和审批依据不变，`approval_content_id` 均为 `NULL`。按 [预设与历史](../../docs/architecture/admin.md#预设与历史) 区分可按原集合激活的邀请与须重发的旧全局管理员邀请。不得直接改写邀请。
- 按 [创意大厅授权](../../docs/architecture/backend-deployment.md#创意大厅授权) 核对三项清理函数和两张操作记录表的权限。`gallery.review`、`gallery.purge` 和 `gallery.audit.read` 只授予 `content_admin`。

v24 及更早版本和新库执行 [v25 GitHub 和 QQ 登录与绑定二次认证迁移](../../backend/migrations/000025_github_oauth.up.sql)，即使未启用两种登录方式也须执行。迁移创建绑定、授权流程和操作结果表。`oauth_flows.provider` 区分登录平台，会话来源同时匹配绑定、账户和登录方式。`passkey_step_up_intent` 增加 `github_manage` 和 `qq_manage` 两种用途。迁移不建立绑定，不改已有会话。

确认 API 运行角色可读写授权流程、建立和解除绑定、读取和追加操作结果，不可改写会话的绑定来源，也不能修改或删除操作结果。

停写并备份后核对新连接的 `gallery.app_role`，包括从 v20 升级。新库由 `pg-init` 设置。已有正式库若未设置，由获批的数据库管理员执行 `ALTER DATABASE xca_production SET gallery.app_role TO 'xca_prod_app'`，再以新连接核对。配置不符时先核查角色和现有授权，不直接覆盖。

```bash
[[ $START == 1[1-9]:false || $START == 2[0-4]:false || -z $START ]]
check_start
gallery_counts() {
  db_read "SELECT (SELECT count(*) FROM gallery.projects), (SELECT count(*) FROM gallery.reviews)"
}
media_counts() {
  db_read "SELECT count(*), count(*) FILTER (WHERE content_type='image/jpeg'),
    count(*) FILTER (WHERE content_type='image/png'), count(*) FILTER (WHERE content_type='image/webp'),
    (SELECT count(thumbnail_image_id) FROM gallery.projects),
    (SELECT count(cover_image_id) FROM public.activities) FROM media.images"
}
invitation_counts() {
  db_read "SELECT count(*), count(*) FILTER (WHERE account_type='member'),
    count(approval_assignment_id), coalesce(sum(cardinality(department_slugs)),0) FROM public.invitations"
}
closure_count() {
  db_read "SELECT count(*) FROM public.audit_events e JOIN public.role_assignments r
    ON r.id=e.role_assignment_id WHERE e.operation='role.revoked' AND e.role_id='access_admin'
    AND e.actor_source='cli' AND e.operator='migration-v12' AND r.revoked_at IS NOT NULL"
}
EXPECT_FULL=0
EXPECT_OPEN=0
EXPECT_CLOSED=0
BEFORE_GRANTS=0
BEFORE_GALLERY='0|0'
BEFORE_TOTP=0
if [[ $START == 2[34]:false ]]; then
  BEFORE_TOTP=$(db_read 'SELECT count(*) FROM public.totp_credentials')
fi
if [[ -n $START ]]; then
  check_admins
  (( HISTORY == 0 || FULL > 0 ))
  EXPECT_FULL=$FULL
  EXPECT_OPEN=$OPEN
  if [[ $START == 11:false ]]; then
    EXPECT_CLOSED=$((OPEN - FULL))
    EXPECT_OPEN=$FULL
  fi
  BEFORE_CLOSED=$(closure_count)
  BEFORE_INVITES=$(invitation_counts)
  BEFORE_GRANTS=$(db_read 'SELECT count(*) FROM public.role_assignments')
  HAS_GALLERY=$(db_read "SELECT to_regclass('gallery.projects') IS NOT NULL")
  if [[ $HAS_GALLERY == t ]]; then BEFORE_GALLERY=$(gallery_counts); fi
fi
[[ $(db_read "SELECT current_setting('gallery.app_role', true)") == xca_prod_app ]]
if [[ $START == 2[1-4]:false ]]; then
  check_media "${START%:*}"
  BEFORE_MEDIA=$(media_counts)
else
  [[ $(db_read "SELECT to_regnamespace('media') IS NULL") == t ]]
  BEFORE_MEDIA='0|0|0|0|0|0'
fi
lifecycle_counts() {
  db_read "SELECT (SELECT count(*) FROM gallery.admin_purges),
    (SELECT count(*) FROM gallery.author_actions), (SELECT count(approval_content_id) FROM public.invitations),
    (SELECT count(*) FROM public.role_assignments WHERE role_id='content_admin')"
}
oauth_counts() {
  db_read "SELECT (SELECT count(*) FROM public.oauth_bindings),
    (SELECT count(*) FROM public.oauth_flows), (SELECT count(*) FROM public.oauth_operation_effects),
    (SELECT count(*) FROM public.auth_operations WHERE kind='oauth_manage'),
    (SELECT count(*) FROM public.sessions WHERE authentication_method IN ('oauth_github','oauth_qq'))"
}
BEFORE_LIFECYCLE="0|0|0|$EXPECT_FULL"
if [[ $START == 24:false ]]; then BEFORE_LIFECYCLE=$(lifecycle_counts); fi
read -r -p '备份恢复及角色预检已通过，输入 migrate-000025：' CONFIRM
[[ $CONFIRM == migrate-000025 ]]
prod migrate
[[ $(schema_version) == 25:false ]]
check_gallery
check_media 25
check_oauth
[[ $(db_read 'SELECT count(*) FROM public.totp_credentials') == "$BEFORE_TOTP" ]]
[[ $(lifecycle_counts) == "$BEFORE_LIFECYCLE" ]]
[[ $(media_counts) == "$BEFORE_MEDIA" ]]
[[ $(gallery_counts) == "$BEFORE_GALLERY" ]]
[[ $(oauth_counts) == '0|0|0|0|0' ]]
check_admins
(( FULL == EXPECT_FULL && OPEN == EXPECT_OPEN ))
[[ $(db_read "SELECT count(*)=4 AND bool_and(requires_active_member
  AND web_delegable=(id<>'access_admin') AND id IN ('access_admin','activity_admin','content_admin','membership_admin'))
  FROM public.roles") == t ]]
[[ $(db_read 'SELECT count(*) FROM public.permissions') == 20 ]]
[[ $(db_read "SELECT count(*)=20 AND count(DISTINCT permission_id)=20
  AND count(*) FILTER (WHERE role_id='access_admin')=5
  AND count(*) FILTER (WHERE role_id='activity_admin')=5
  AND count(*) FILTER (WHERE role_id='content_admin')=3
  AND count(*) FILTER (WHERE role_id='membership_admin')=7 FROM public.role_permissions") == t ]]
if [[ $START == 24:false ]]; then
  [[ $(db_read 'SELECT count(*) FROM public.role_assignments') == "$BEFORE_GRANTS" ]]
else
  [[ $(db_read 'SELECT count(*) FROM public.role_assignments') == $((BEFORE_GRANTS + EXPECT_FULL)) ]]
  [[ $(db_read "SELECT count(DISTINCT r.id) FROM public.role_assignments r
    JOIN public.audit_events e ON e.role_assignment_id=r.id JOIN ($FULL_SQL) f ON f.id=r.user_id
    WHERE r.role_id='content_admin' AND r.grant_operator='migration-v24' AND r.revoked_at IS NULL
      AND e.operation='role.granted' AND e.actor_source='cli' AND e.operator='migration-v24'") == "$EXPECT_FULL" ]]
fi
if [[ $START == 11:false || -z $START ]]; then
  [[ $(db_read 'SELECT count(*) FROM public.invitations WHERE cardinality(roles)<>0 OR approval_access_id IS NOT NULL OR approval_activity_id IS NOT NULL') == 0 ]]
fi
if [[ -n $START ]]; then
  [[ $(invitation_counts) == "$BEFORE_INVITES" ]]
  [[ $(closure_count) == $((BEFORE_CLOSED + EXPECT_CLOSED)) ]]
fi
```

[迁移 000012](../../backend/migrations/000012_role_approvals.up.sql) 不补权，保留完整全局管理员并撤销其余未结束的角色管理员分配，包括停用账户的分配。按 `migration-v12` 核对逐项撤销审计。v11 及更早的邀请保留原成员审批与部门，角色集合为空。按 `migration-v24` 核对新增角色的目标与逐项授予审计。计数核对不能替代在隔离副本比对历史明细。

## 启动与切换

确认 `25:false` 且 `check_oauth` 通过后再启动，旧版 API 不得与新版混跑。`prod up` 会再次执行 `migrate up`，没有待执行迁移时不重复应用。启动前必须核对原卷，启动后执行 `prod check` 并按 [封面代理验收](../README.md#封面代理验收) 复核。同步更新 [GitHub](../README.md#github-oauth-登录) 和 [QQ](../README.md#qq-oauth-登录) 的代理配置。入口已启用或已有绑定时，在隔离入口完成 [GitHub 绑定验收](../README.md#github-绑定验收) 和 [QQ 绑定验收](../README.md#qq-绑定验收)。

核对 [私有卷与上传开关](updates.md#私有卷与上传开关)，首次升级保持两个入口关闭。首次启用 OIDC 的环境先按 [OIDC 部署交接](../README.md#6-oidc-部署交接) 完成独立准备，不给日常 CLI 注入专用凭据。

```bash
[[ $(schema_version) == 25:false ]]
check_gallery
check_media 25
check_oauth
prod up
prod status
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS http://127.0.0.1:8080/readyz
[[ $(schema_version) == 25:false ]]
check_admins
```

确认正式 API 使用批准的摘要、状态为 `healthy` 且两个探针均返回 `200`。在 EdgeOne Makers 切换 [同版 Nuxt SSR 与正式代理配置](../README.md#5-宝塔-nginx-与-edgeone-makers-配置)。保持公共入口关闭，只对获批人员开放。刷新旧标签页，废弃旧确认窗口与未提交证明。

用实际运行角色核对 [审计只读与迁移权限隔离](../../docs/architecture/backend-deployment.md#d4-数据库升级检查)。确认角色目录不能增删，角色分配不能删除或改写授予历史，运行角色不拥有业务表，不可修改版本表。核对代理不缓存私人响应、不记录正文、凭据或邀请链接。

正式来源为 `https://portal.xcac.net`。上线前核对经批准的 `PASSKEY_MANAGEMENT_ENABLED=true`、`WEBAUTHN_RP_ID=portal.xcac.net` 和 `WEBAUTHN_RP_NAME=XCA`，让管理员在正式 RP 登记可用凭据。管理开关与登录开关独立。未启用 TOTP、绑定未满 24 小时或同一会话没有近期邮箱验证时，全局管理员授权和永久删除下架作品须使用正式 RP 的 Passkey。

## 首位全局管理员

仅限 `25:false` 且从未建立过角色管理员分配。已完成受控恢复或已有全局管理员时跳过。若已有独立核实的启用账户，跳过邀请创建。否则先签发普通邀请，不发邮件，不包含成员、部门或角色。确认进程参数和容器访问受控后操作。

```bash
[[ $(schema_version) == 25:false ]]
check_admins
(( HISTORY == 0 ))
read -r -p '运维操作者标识：' OP
read -r -s -p '受邀邮箱：' EMAIL; printf '\n'
read -r -p '用户名：' LOGIN
read -r -p '公开展示名：' DISPLAY_NAME
read -r -p '批准普通邀请的原因：' REASON
xcactl create --email "$EMAIL" --login "$LOGIN" --display-name "$DISPLAY_NAME" \
  --ttl 168h --operator "$OP" --reason "$REASON" --allow-production
unset EMAIL LOGIN DISPLAY_NAME REASON
```

1. 邀请码仅显示一次。通过可信渠道交付并清理剪贴板，不写入查询参数、命令、文件或日志。受邀人到 `https://portal.xcac.net/` 首页终端运行 `login`，选择邀请激活，输入邀请码、受邀邮箱及 OTP。
2. 本人在同一浏览器核实 `/api/v1/auth/session` 的用户名与 `identity.user_id`，再核实 `/api/v1/account/me` 的 `account.id` 相同。仅经受控渠道传递账户 UUID，不导出响应或 Cookie。
3. 运维人员独立核实身份和授予全部四项职责的审批。无成员记录时命令在同一事务内创建 `pending`、确认 `active`，再授予三项普通角色，最后授予 `access_admin`。已有 `active` 关系直接复用。没有独立的成员初始化步骤。

```bash
[[ $(schema_version) == 25:false ]]
check_admins
(( HISTORY == 0 ))
read_target
read -r -p '运维操作者标识：' OP
read -r -p '批准首位全局管理员的原因：' REASON
xcactl rbac bootstrap --user-id "$UUID" --operator "$OP" --reason "$REASON" \
  --allow-production --confirm bootstrap
check_target
(( FULL == 1 ))
```

## 日常授权

已有全局管理员时，优先通过 Web 向其他有效成员授权。`xcactl revoke` 不能撤销任何带角色的邀请，须由全局管理员在 Web 撤销。Web 授予 `full_admin` 或创建、撤销全局管理员邀请时，须使用 Passkey，或在近期邮件 OTP 会话中输入已绑定至少 24 小时的 TOTP 新验证码。混合批次同样适用，不自动降级。

需要第二位全局管理员时，先核实其身份、有效成员资格、职责审批与可用认证方式。未激活邀请不计入管理员人数。

以下仅供另行批准的日常 CLI 授权，确认使用当前正式 v25 配置及镜像。`grant-bundle` 不能创建成员或替代恢复。不要在生产环境重复执行以验证幂等性。

```bash
[[ $(schema_version) == 25:false ]]
check_admins
(( FULL > 0 ))
read_target
[[ $MEMBER == active ]]
read -r -p '运维操作者标识：' OP
read -r -p '批准授予全局管理员的原因：' REASON
xcactl rbac grant-bundle --user-id "$UUID" --bundle full_admin \
  --operator "$OP" --reason "$REASON" --allow-production --confirm grant-bundle
check_target
```

批准成员、活动和内容管理三项时使用 `--bundle operations_admin`，不执行上例的全局管理员授予或 `check_target`，改为按批准清单核实。仅批准其中一项或两项时逐项使用 `rbac grant --role`，角色限 `membership_admin`、`activity_admin` 或 `content_admin`。保留相同的账户、操作者、原因和生产标志，确认参数改为 `--confirm grant`。

禁止单授 `access_admin`。已具备整个角色组时新增分配为零，不补写审计。撤销全局管理员任一普通角色时，角色管理员同时撤销，不因重授普通角色而恢复。

## 权限验收

1. `check_admins` 必须显示至少一位完整全局管理员，且 `OPEN` 等于 `FULL`。本人重新读取 `/api/v1/account/membership` 和 `/api/v1/account/permissions`，核对主体、`active` 状态、四项角色与 [20 项权限](../../docs/architecture/authorization.md#权限矩阵)。核实可访问角色、邀请及成员、权限、活动和内容审计。仅有成员管理员角色时不得出现带角色的邀请选项。
2. 新建成员应为版本 2、加入时间非空且无部门。按关联 UUID 核对 `membership.created`、`membership.status_changed` 和每项实际新增普通角色的 `role.granted`。角色管理员的初始化和恢复分别记 `role.bootstrap`、`role.recover`。日常角色组按新增分配逐条记 `role.granted`。核对操作者、原因与获批目标，已有分配不重记。
3. 在隔离环境用真实浏览器按 [邀请和激活](../../docs/architecture/admin.md#邀请和激活) 验证全局管理员邀请、Passkey、激活角色与关联审计。新带角色邀请须核对四项原始分配。旧单项和旧运营邀请不增加角色，旧全局邀请不能激活。生产只核对获批操作，不为验收创建额外授权或尝试撤销最后一位管理员。
4. 在隔离环境核对 `/api/v1/gallery/mine`。普通在籍成员应为 `member=true`、`canReview=false`，投稿未经审核不得公开。持有有效 `content_admin` 时应为 `canReview=true`、`canPurge=true`。仅持有 `membership_admin`、`activity_admin` 或这两项的成员均不能审核或执行管理员永久删除。
5. 在隔离环境用测试作品核对作者永久删除。通过作者入口删除他人投稿或输入不完整的名称时不应清除内容。本人输入完整名称后，核对该作品与已替换版本无法恢复，审核和作者操作记录保留，其他作品引用的封面仍可读取。
6. 在隔离环境用单独授予的内容管理员角色分别对自主下架和管理员下架的作品核对完整名称、原因和 [高风险验证](../../docs/architecture/backend.md#高风险验证)。检查 `gallery.admin_purges` 中的作品、操作者、原因和时间，确认已替换版本同时清空，共用封面未删除。不得在正式库用真实作品试删。
7. 按 [真实环境验收](first-deployment.md#11-完成真实环境安全认证及功能验收) 在隔离入口核对新封面、旧回执和读取响应。升级前已有图片时，按原可见性抽查作品和活动封面，核对文件内容、类型和业务引用。
8. 在隔离环境仅持有 `content_admin` 时，确认 `/admin/gallery-audit` 可按首次投稿编号查到各版本的审核、作者操作与清理记录，不显示作品内容或敏感原因。核对该账户不能读取成员、权限或活动审计。仅持有成员管理员或活动管理员角色时，携带本人 `X-XCA-Expected-User` 请求 `GET /api/v1/gallery/audit` 应返回 `403`。
9. 全部符合审批结果后再恢复流量和计划任务。留存版本、健康状态、计数、备份校验值和审计关联记录，关闭维护会话。

## 故障与恢复

使用 [部署 CLI](updates.md) 时，先查 `status`、`history --json` 与原部署 ID。若已停服、迁移失败、库版本不明或留有锁，保持入口停写，不得重复运行 `up`、`migrate` 或自动恢复备份。按本节核对数据和权限，人工验收后才可用 `recover --deployment-id` 核销中断记录。该命令不修复数据库。

- `last_full_admin`：停止撤销、停用或成员状态转换。经批准建立另一位全局管理员并确认实际生效后，重新审查原变更。不能用暂停再恢复或补回普通角色恢复最高权限。
- `assignment_conflict`：核对历史、启用状态、成员状态和实际分配。无成员记录不符合日常授予条件。不得绕过 `pending`、`suspended` 或 `left`。HTTP 不公开受控 CLI 的详细诊断。
- 证明失效、邀请审批撤销或凭据丢失：核对邀请状态和审计，撤销仍有效的原邀请后重新审批。重新授予同名角色不能恢复旧审批。不要重发写请求或记录凭据。
- 超时、输出丢失、事务结果不明：只读核对版本、目标、每条分配和关联审计，不自动重试。迁移或健康检查失败保持停写，按需在受控会话检查 `schema_version`、`prod status` 和 `prod logs --tail 100`。`dirty`、结构不符或无法核实版本时不得执行恢复命令、改号、跳过迁移或启动旧程序。
- `prod down` 只停止项目，`rollback` 只切换镜像。存在带角色的邀请、Web 授予或撤销角色管理员的历史、`invitation_full_admin` 或 `rbac_full_admin` 证明记录时，[v12 回退](../../backend/migrations/000012_role_approvals.down.sql) 不允许退至 v11。已过期、撤销、使用的记录仍计入。没有上述记录也不能直接换回旧版，旧版不执行完整角色条件。存在成员邀请时同样不得退至 v10。
- 有签到节点或场次使用 8 至 14 秒换码间隔时，不允许退回 v12，已关闭的场次也计入。不得清除或修改历史以绕过限制。
- 账户或邀请的用户名含大写字母时，禁止从 v19 回退到 v18，历史邀请也计入。[个人资料回退限制](../../docs/architecture/backend-deployment.md#个人资料升级检查) 还保护成员档案状态、真实姓名和已填写的学院、专业及班级，回退不恢复原邮箱。
- [v20 退至 v19](../../backend/migrations/000020_gallery_rbac.down.sql) 会移除 `gallery.review` 并重建空的 `gallery.access`，不会还原旧授权。仅在另行审批的隔离实例演练，先核对 `gallery.app_role`，再核对作品、审核记录和空表的只读权限。继续退至 v17 会删除创意大厅三张表，须先保全数据并验证备份。
- [活动回退限制](../../docs/architecture/activities.md#运维与回退交接) 保护多分类关联、分类变更和节点删除审计。
- 封面异常时关闭相应用途的新上传，保留现有读取、权限核对、清理与私有卷。优先使用兼容 v25 的修复版本。数据库回退只在另行获批的隔离实例停写演练。
- GitHub 或 QQ 登录异常时先关闭对应入口，保留邮箱登录与解绑。[v25 退至 v24](../../backend/migrations/000025_github_oauth.down.sql) 要求 `oauth_bindings`、`oauth_flows`、`oauth_operation_effects` 为空，且没有 `oauth_github`、`oauth_qq` 会话或 `oauth_manage` 操作记录。已撤销的会话和未清理的过期流程也计入。任一记录存在时拒绝回退，保留 v25 和全部证明。不得删除记录绕过限制。
- 允许回退时，一步恢复 v24 约束，只清除 `github_manage` 和 `qq_manage` 临时证明，保留其他证明和非 OAuth 凭据。回退后不得继续使用 v25 的 API 和门户。镜像回滚不会执行此迁移。
- [v24 退至 v23](../../backend/migrations/000024_gallery_lifecycle.down.sql) 同时撤销角色与作品生命周期变更。存在任何 `content_admin` 分配或 `approval_content_id` 非空的邀请时禁止回退。迁移补授、已撤销分配和新签发的所有带角色邀请均计入，包括只预设成员管理员或活动管理员及已使用、已过期、已撤销的邀请。
- 回退至 v23 还要求 `gallery.author_actions` 和 `gallery.admin_purges` 为空，`public.passkey_step_up` 没有 `gallery_purge` 证明。所有投稿的 `revision_of`、`root_id`、`cover_source_id`、`purge_at` 和 `purged_at` 均须为空。不得删除记录或清空字段绕过检查，回退不能恢复已清空的内容或封面。
- [v23 退至 v22](../../backend/migrations/000023_totp.down.sql) 前，确认 `SELECT EXISTS (SELECT FROM public.totp_credentials) OR EXISTS (SELECT FROM public.activity_attendance WHERE verification_method IN ('qr_totp','code_totp'))` 返回 `f`。未确认的绑定和已撤销的签到也计入。不得删除凭据或改写签到历史来绕过检查。回退将保留原 TOTP 登录会话，但把认证方式置空，不改记为邮件 OTP 或 Passkey。
- `SELECT EXISTS (SELECT FROM media.images WHERE content_type='image/webp')` 返回 `t` 时，禁止 [v22 退至 v21](../../backend/migrations/000022_media_webp.down.sql)。所有状态均计入，包括过期、清理中和已删除的回执。不得删除记录、重编码或改写类型绕过检查。无 WebP 记录且获准回退时，核对 `check_media 21` 及旧文件和引用。
- 存在任何 `media.images` 记录时均禁止 [v21 退至 v20](../../backend/migrations/000021_media.down.sql)，包括已删除的记录。空库回退后核对创意大厅仍只能更新作品状态。
- 保全变更后的数据库、图片卷、邀请、审批、角色、成员、审计和配置。`restore --confirm` 拒绝非空目标，只在另行批准的隔离实例按 [恢复说明](updates.md#私有卷备份与恢复) 恢复并核对属主和运行权限。核对新写入、会话与撤销记录，防止重新启用旧凭据或已撤销权限。另行审批数据处置和切换，禁止直接覆盖正式新写入。数据库属主与主机管理员仍须独立管控，应用审计不能防止特权人员篡改。
