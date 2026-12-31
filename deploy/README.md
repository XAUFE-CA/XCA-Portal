# Go 后端部署手册

| 任务 | 操作手册 |
| --- | --- |
| 配置网络、数据库、证书、代理并验收 | [首次部署与上线验收](runbooks/first-deployment.md) |
| 为已有服务选版、审批、备份、更新或回滚 | [日常更新与中断恢复](runbooks/updates.md) |
| 正式库升级、初始化首位全局管理员或恢复权限 | [正式环境升级与管理员恢复](runbooks/production.md) |

本页汇总各环境共用的配置和命令。环境隔离、供应链和版本兼容条件见 [部署架构](../docs/architecture/backend-deployment.md)。本地开发环境见 [Go 后端](../docs/architecture/backend.md)。

正式门户使用 `portal.xcac.net`，由 EdgeOne Makers 同源代理至 `api.xcac.net`。`xca.shenshijun.space` 是过渡域名，正式 HTTPS 验收后再配置永久重定向。涉及实际云服务器、DNS、既有 PostgreSQL 配置、宝塔 Nginx 或真实凭据的操作，须先完成变更评审与授权。

**正式环境必须先按手册核对版本、停写和备份。** 下列预览示例不替代正式环境操作。`up` 仅接受空库或结构与权限核验通过的 v25，现有服务按 [更新手册](runbooks/updates.md) 使用 `xca update`。

从 v21 起只给 `api` 挂载按项目隔离的 [封面私有卷](runbooks/updates.md#私有卷与上传开关)。`GALLERY_UPLOADS_ENABLED` 和 `ACTIVITY_UPLOADS_ENABLED` 默认关闭。CLI 使用 `uploads` 管理开关和容量，跨版本更新自动停写并执行 [配对备份](runbooks/updates.md#私有卷备份与恢复)。

部署当前 API 前先 [迁移至 v25](runbooks/production.md#迁移至-v25)，即使不开启 TOTP、GitHub 或 QQ 登录也要执行。v25 支持两种登录方式和各自的绑定二次认证，不改已有会话。升级前须盘点 [角色分配与历史邀请](../docs/architecture/backend-deployment.md#邀请预设升级检查)，v24 只为原有效全局管理员补授内容管理员。迁移保留原作与审核历史，修订通过后沿用原公开地址。新上传的作品和活动封面保存为 WebP，v21 的 JPEG、PNG 文件和回执不转换。

## 自托管门户的本机验收

此流程只验收候选产物，不发布、不切换域名。正式选版使用[组合发布](runbooks/updates.md#自托管门户与组合发布)。先在仓库根目录运行 `bun run build` 和 `node scripts/build/smoke-nitro.mjs .output`。在 Linux 上用全新的目录打包，`REVISION` 必须是构建时的完整提交：

```sh
work=$(mktemp -d)
node deploy/scripts/portal-context.mjs .output "$work/context"
docker build --network none --build-arg XCA_PORTAL_REVISION="$REVISION" \
  --build-arg IMAGE_VERSION="sha-$(printf '%.12s' "$REVISION")" \
  -t xca-portal-frontend:verify "$work/context"
```

不得将仓库根目录作为构建上下文。[Compose 附加文件](compose.portal.yaml) 与后端定义共用项目名，只为 `portal` 设置镜像、回环端口、资源上限和索引策略，示例见环境模板的注释。检查端口占用后再选端口。禁止把整个后端环境文件传入容器。预览设置 `NUXT_SITE_NOINDEX=true`，正式设置为 `false`。

容器健康检查不替代页面验收。运行 `node scripts/deploy/verify-portal.mjs "$PORTAL_HOST_PORT" "$REVISION" noindex`，正式索引策略用 `index`。检查失败时保留原入口。另按[首次部署手册](runbooks/first-deployment.md)核对代理，不能把回环检查当作 EO 验收。

## 服务器受控目录规范

仓库内的 `deploy/` 仅存放无敏感信息的模板与工具，运行期密钥与证书存放在服务器仓库外目录：

| 路径 | 用途 | 权限要求 |
| --- | --- | --- |
| `/etc/xca/api-staging.env` | 预览环境运行与部署变量 | `0600`，仅部署用户可读 |
| `/etc/xca/api-staging.migrate.env` | 可选：拆分存放的 `MIGRATE_DATABASE_URL` | `0600`，仅发布阶段传入 |
| `/etc/xca/api-staging.oidc-ops.env` | OIDC 运维专用 `XCACTL_DATABASE_URL` | `0600`，仅运行 `xcactl oidc` 时传入 |
| `/etc/xca/api-staging.proxy.env` | EdgeOne Nitro 与 Nginx 共享的 `NUXT_BACKEND_PROXY_SECRET` | `0600`，不传入 Go 容器 |
| `/etc/xca/api-production.env` | 正式环境运行与部署变量 | `0600`，仅部署用户可读 |
| `/etc/xca/api-production.migrate.env` | 正式环境 `MIGRATE_DATABASE_URL` | `0600`，仅供受控部署入口读取 |
| `/etc/xca/pki/ca-private/ca.key` | 私有 CA 私钥（离线保存） | `0600`，**严禁挂载到容器** |
| `/etc/xca/pki/ca/postgres-ca.crt` | 私有 CA 公开证书（挂载至 Go 容器 `/etc/xca/certs/postgres-ca.crt:ro`） | `0644` |
| `/etc/xca/pki/postgres-tls/` | PostgreSQL 服务端证书 `server.crt`、`server.key` 与 `pg_hba.conf` | 目录 `0750`，`server.key` `0600` 属主 UID `999` |

## 1. 初始化环境与密钥

[deploy.mjs](scripts/deploy.mjs) 仅使用 Node 内置模块，兼容 Windows Docker Desktop、WSL 与 Linux。初始化具有幂等性，重复执行不会静默覆盖已有密钥、密码或配置：

```sh
# 交互式初始化 Staging（拆分迁移凭据与代理共享密钥）
node deploy/scripts/deploy.mjs init --env staging \
  --config-file /etc/xca/api-staging.env \
  --migrate-file /etc/xca/api-staging.migrate.env \
  --proxy-secret-file /etc/xca/api-staging.proxy.env \
  --ca-cert-path /etc/xca/pki/ca/postgres-ca.crt

# 非交互式自动化初始化（适合 CI 或隔离演练）
node deploy/scripts/deploy.mjs init --env staging --non-interactive \
  --config-file /etc/xca/api-staging.env \
  --migrate-file /etc/xca/api-staging.migrate.env \
  --proxy-secret-file /etc/xca/api-staging.proxy.env \
  --ca-cert-path /etc/xca/pki/ca/postgres-ca.crt \
  --trusted-proxy-cidrs 172.28.0.1/32
```

`TOTP_ENCRYPTION_KEY` 留空时关闭 TOTP。启用时，在预览和正式环境分别用密钥管理系统生成独立的 32 字节随机数，按标准 Base64 编码后写入受控的 API 配置文件。不得复用 OIDC 加密密钥、限流密钥或当前及历史邮件 OTP 密钥。仅 `api` 容器接收此配置。将密钥与数据库分开备份，恢复时使用原密钥。`--rotate-otp` 只轮换邮件 OTP 密钥；直接替换 TOTP 密钥会导致既有绑定无法解密。

同步更新同源入口的 `portal.js` 和 API 代理配置并重新加载 Nginx。确认 `/api/v1/auth/totp/login` 返回会话 Cookie。`/api/v1/auth/` 下的 `totp/email/verify`、`passkeys/email/verify` 和 `admin/email/verify` 成功时只返回各自的 `__Host-xca_totp_verify`、`__Host-xca_passkey_verify` 和 `__Host-xca_admin_verify`。账号安全与后台管理的邮箱验证均无须重新登录，各用途证明不能互用。禁止缓存认证响应或记录请求和响应正文。

密钥轮换（显式触发，`--rotate-otp` 自动将旧版本迁入 `OTP_PREVIOUS_HMAC_KEYS` 并递增版本号）：

```sh
node deploy/scripts/deploy.mjs init --env staging --non-interactive --rotate-otp --config-file /etc/xca/api-staging.env
node deploy/scripts/deploy.mjs init --env staging --non-interactive --rotate-rate-limit --config-file /etc/xca/api-staging.env
node deploy/scripts/deploy.mjs init --env staging --non-interactive --rotate-proxy-secret --config-file /etc/xca/api-staging.env --proxy-secret-file /etc/xca/api-staging.proxy.env
```

SMTP 服务商尚未确定前，保留 `SMTP_*` 的 `CHANGE_ME` 占位，不虚构凭据；确定后填入真实服务商主机、端口（`465` 对应 `implicit` 或 `587` 对应 `starttls`）、凭据与发件地址。

### GitHub OAuth 登录

默认关闭。开发、预览与正式环境分别登记仅供本门户登录的 [GitHub OAuth App](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app)，分开保管密钥和数据库。只访问 [公开信息](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps)，不申请邮箱、仓库或组织权限。不要复用曾申请其他权限的应用。

1. 将 Homepage URL 设为本环境的 `PUBLIC_ORIGIN`。Authorization callback URL 为 `PUBLIC_ORIGIN` 加 `/api/v1/auth/oauth/github/callback`。正式地址是 `https://portal.xcac.net/api/v1/auth/oauth/github/callback`，不是 API 域名。允许 Go 服务通过 HTTPS 访问 `github.com` 和 `api.github.com`。
2. 自托管门户同时更新 [门户模板](nginx/portal.conf.template) 和 [portal.js](nginx/portal.js)。Makers 回源使用对应的 [API 模板](#5-宝塔-nginx-与-edgeone-makers-配置)。校验配置后重新加载 Nginx。在所有代理、日志和追踪系统中禁用认证缓存，不记录查询串、请求或响应正文、Cookie、`Referer` 和 `Location`。核对 `no-store`、`no-referrer`，确认回调只向门户首页或账号安全页返回 `303`，不在回调中设置会话 Cookie。
3. 在仓库外权限为 `0600` 的 API 运行配置中同时填写 `GITHUB_OAUTH_CLIENT_ID` 和 `GITHUB_OAUTH_CLIENT_SECRET`。仅 `api` 容器接收这两项。不得将密钥放入门户、构建环境、命令行或工单。按维护流程停写、备份、校验配置并重建 API 容器。轮换时先验证新密钥，再在 GitHub 撤销旧密钥。
4. 先在预览环境用受控账户完成以下验收，再审批正式启用。暂停时同时清空两项并重建 API 容器，阻止新授权和未完成的流程。已有绑定仍可查看、验证并解除，邮箱登录不受影响。

#### GitHub 绑定验收

- 用邮箱验证码登录后，在账号安全页绑定 GitHub，核对真实 HTTPS 回调和拒绝授权两条路径。近期验证有效时不重复询问。退出后用 GitHub 登录，确认仅浏览账号安全页不会弹窗或发信。GitHub 登录本身不能证明有权变更绑定。
- 近期验证失效后发起绑定或解绑。收到 `403 step_up_required` 时应在当前页面弹出二次认证对话框，不要求退出。邮箱验证码始终可选，Passkey 和验证器应用动态码（TOTP）只在相应功能开启且当前账户已登记时可选。分别验证三种方式、取消、错误码和账号切换。只有验证成功才继续原操作一次。授权返回时证明已过期但流程仍有效的，也应在验证后继续完成绑定。
- 同源 `POST /api/v1/auth/oauth/github/step-up/options` 和 `POST /api/v1/auth/oauth/github/step-up/verify` 保留 `Origin`、`Content-Type`、Cookie 和 `X-XCA-Expected-User`，不传 `X-XCA-Auth-Operation`。申请邮件返回 `202` 和 `Retry-After`，获取 Passkey 挑战返回 `200`。验证成功返回 `204`，只设置 `__Host-xca_github_verify`（`Secure`、`HttpOnly`、`SameSite=Lax`、`Path=/`、无 `Domain`），时限取 `PASSKEY_RECENT_OTP_WINDOW`，默认 5 分钟。验证失败不得设置 Cookie。
- 用 GitHub 登录后在当前会话解绑，确认 `POST /api/v1/auth/oauth/unbind` 保留操作标识，`204` 响应可设置新的 `__Host-xca_session`。刷新后仍为同一账户，原绑定产生的旧会话及关联 OIDC 会话失效。另在暂停 GitHub 登录后验证仍能通过二次认证解绑。

### QQ OAuth 登录

QQ 互联网站应用默认关闭，与 GitHub 独立。门户仅用 **AppID 和该应用下的 OpenID** 识别绑定，不请求昵称、头像或其他个人资料，不按邮箱匹配，不创建账户或授予角色。更换 AppID 会改变身份范围，不能当作 AppKey 轮换。

1. 在 [QQ 互联](https://connect.qq.com/) 的网站应用中登记本环境的门户地址。回调地址为 `PUBLIC_ORIGIN` 加 `/api/v1/auth/oauth/qq/callback`，正式环境必须是 `https://portal.xcac.net/api/v1/auth/oauth/qq/callback`，不是 API 域名。允许 Go 服务通过 HTTPS 访问 `graph.qq.com`。
2. 审核期间保持正式配置为空。若控制台允许审核前测试，使用获准的测试 QQ 号，在受控入口按登记的 HTTPS 地址验收。预览环境使用独立应用、回调和数据库。若尚无测试资格，先验收关闭状态与代理规则，待获准后再做真实授权，不将代理演练当作授权成功。
3. 按 [GitHub OAuth 登录](#github-oauth-登录) 第 2 步更新对应代理和日志策略。Makers 同时发布新版 Nitro。禁止记录授权码、访问令牌、OpenID 和回调片段。
4. 停写并完成配对备份，在仓库外 `0600` 的 API 配置中将 `QQ_OAUTH_CLIENT_ID` 填为 AppID（1 至 20 位数字，不以 0 开头），`QQ_OAUTH_CLIENT_SECRET` 填为 AppKey。必须同时填写，不能加引号或空格。只有 `api` 容器接收，不写入前端、Makers、命令行、日志或工单。运行 `config`，通过后按手册重建 API 并执行 `check`。正式公开前须确认网站应用审核通过并完成上线审批。
5. 暂停时同时清空两项并重建 API。`GET /api/v1/auth/passkeys/capabilities` 仅在启用时返回 `qq: true`。停用后不能发起或完成授权，仍可查看绑定并验证后解绑，邮箱与 GitHub 登录不受影响。

#### QQ 绑定验收

- 先用已激活的受邀账户登录，在账号安全页绑定 QQ。近期独立验证失效时，在当前会话用邮箱验证码、已登记的 Passkey 或 TOTP 验证。分别检查拒绝、授权成功、返回后再验证、确认绑定。退出后通过 QQ 登录同一账户，核对 OIDC 登录后能继续原授权。未绑定的 QQ 不能登录。
- 核对 `POST /api/v1/auth/oauth/qq/start` 只设置 `__Host-xca_qq`。回调只返回门户首页或账号安全页的 `303`，片段以 `#qq=` 开头，不设置会话。`/api/v1/auth/oauth/qq/step-up/options` 和 `/verify` 遵循 [GitHub 绑定验收](#github-绑定验收) 的请求头、重发间隔和 Cookie 策略，验证成功只设置 `__Host-xca_qq_verify`，两种证明不能通用。
- 通过 QQ 登录后暂停入口，在当前会话独立验证并解绑。核对 `POST /api/v1/auth/oauth/unbind` 保留操作标识并可换发会话，旧绑定签发的门户及关联 OIDC 会话失效，其他登录方式不受影响。

## 2. 私有 PKI 与 PQC 证书管理

使用 `postgres:18.4` 内置 OpenSSL 3.5.6 生成并校验私有 CA 与数据库服务端证书（SAN 为 `DNS:postgresql_18_xca`）：

| Profile | 算法组合 | 实际安全等级 |
| --- | --- | --- |
| `ecdsa-p384`（默认） | ECDSA P-384 CA + ECDSA P-384 服务端证书 + `X25519MLKEM768` | 等级 2：混合后量子密钥交换 |
| `mldsa65-leaf` | ECDSA P-384 CA + ML-DSA-65 服务端叶证书 + `X25519MLKEM768` | 等级 2 过渡：混合密钥交换 + ML-DSA 握手认证 |
| `mldsa65-full` | ML-DSA-65 CA + ML-DSA-65 服务端叶证书 + `X25519MLKEM768` | 等级 3：Go 1.27 客户端受 `go.dev/issue/82536` 阻塞，暂作预留 |

```sh
# 幂等初始化（已有证书时不覆盖）
node deploy/scripts/deploy.mjs pki init --dir /etc/xca/pki --profile ecdsa-p384 --san postgresql_18_xca --days 90

# 服务端证书续期（自动备份旧叶证书后由既有 CA 续签）
node deploy/scripts/deploy.mjs pki renew --dir /etc/xca/pki --days 90

# PKI 备份与恢复
node deploy/scripts/deploy.mjs pki backup --dir /etc/xca/pki --out /etc/xca/backups/pki.tar.gz
node deploy/scripts/deploy.mjs pki restore --in /etc/xca/backups/pki.tar.gz --dir /etc/xca/pki --force
```

## 3. PostgreSQL 18.4 安全初始化与配置变更

1. 先执行逻辑备份并备份原有宝塔 Compose 文件（`/www/dk_project/dk_app/postgresql_18/postgresql_18_xca/docker-compose.yml`），严禁触碰原有持久化目录 `/www/dk_project/dk_app/postgresql_18/postgresql_18_xca/postgresql` 与既有 `xca` 数据库。
2. 幂等创建独立网络 `xca_net`、独立数据库 `xca_staging` 及分离的迁移角色（DDL）与运行角色（仅业务表 DML）：

```sh
node deploy/scripts/deploy.mjs pg-init \
  --config-file /etc/xca/api-staging.env \
  --migrate-file /etc/xca/api-staging.migrate.env \
  --container postgresql_18_xca-postgresql_18_xca-1 \
  --os-user postgres --admin-user "$PG_ADMIN_ROLE" --admin-database postgres \
  --backup-compose-file /www/dk_project/dk_app/postgresql_18/postgresql_18_xca/docker-compose.yml \
  --write-hba "/etc/xca/pg_hba.xca.$(date +%s).candidate.conf"
```

3. 审核 [compose.override.example.yaml](postgres/compose.override.example.yaml) 与 [pg_hba.tls.conf.example](postgres/pg_hba.tls.conf.example)。HBA 输出只写新候选文件，不覆盖或启用现用文件。共享实例须保留旧业务和管理规则，再经授权应用合并后的配置。详见 [创建预览数据库及独立权限角色](runbooks/first-deployment.md#5-创建预览数据库及独立权限角色)。

容器 OS 用户和数据库角色分别由 `--os-user` 与 `--admin-user` 指定，默认均为 `postgres`；宝塔实例的 `PG_ADMIN_ROLE` 按实例现有角色填写。初始化通过 `--admin-database` 显式连接管理数据库（默认 `postgres`）。备份与恢复也接收两个用户参数，连接目标业务数据库，不假定存在同名数据库。

## 4. 镜像发布、TLS/PQC 校验与运维

```sh
# 校验配置与 Compose 解析
node deploy/scripts/deploy.mjs config --config-file /etc/xca/api-staging.env --migrate-file /etc/xca/api-staging.migrate.env

# 构建或拉取镜像
node deploy/scripts/deploy.mjs build --tag ghcr.io/xaufe-ca/xca-portal-backend:<tag> --platform linux/amd64,linux/arm64 --push
node deploy/scripts/deploy.mjs pull --config-file /etc/xca/api-staging.env --migrate-file /etc/xca/api-staging.migrate.env

# 逻辑备份与恢复演练
node deploy/scripts/deploy.mjs backup --config-file /etc/xca/api-staging.env --migrate-file /etc/xca/api-staging.migrate.env --out /etc/xca/backups/xca_staging.dump
# Restore only into an isolated empty database on a separate host.
# 仅在独立恢复主机上使用隔离空库的配置，禁止覆盖来源库。
node deploy/scripts/deploy.mjs restore --config-file /etc/xca/restore/api.env --migrate-file /etc/xca/restore/migrate.env --in /etc/xca/backups/xca_staging.dump --sha256 "$DUMP_SHA" --pair-sha256 "$PAIR_SHA" --container "$RESTORE_PG" --confirm

# 启动（先执行 migrate up，失败则阻断 api；成功后等待 /readyz 变为 healthy）
node deploy/scripts/deploy.mjs up --config-file /etc/xca/api-staging.env --migrate-file /etc/xca/api-staging.migrate.env

# 在容器内直接验证实际 Go pgx TLS 1.3 与 PQC 密钥交换协商
node deploy/scripts/deploy.mjs verify-tls --config-file /etc/xca/api-staging.env --migrate-file /etc/xca/api-staging.migrate.env --require-tls13 --require-pqc-kex

# 状态、日志与普通门户账户邀请
node deploy/scripts/deploy.mjs status --config-file /etc/xca/api-staging.env --migrate-file /etc/xca/api-staging.migrate.env
node deploy/scripts/deploy.mjs logs --config-file /etc/xca/api-staging.env --migrate-file /etc/xca/api-staging.migrate.env --tail 100
node deploy/scripts/deploy.mjs xcactl --config-file /etc/xca/api-staging.env --migrate-file /etc/xca/api-staging.migrate.env -- create --allow-production --email member@example.com --login member-name --display-name Member --ttl 168h --operator shift-a --reason "Approved application"
```

`rollback --image` 与 `rollback --digest` 共用验签、迁移链比对、备份及健康检查。回滚不执行迁移、不回退数据库。停写并确认目标镜像兼容现有结构、个人资料与验证码用途、签到换码间隔、全部邀请与授权规则后才可执行，见 [升级与恢复限制](runbooks/production.md#故障与恢复)。

## 5. 宝塔 Nginx 与 EdgeOne Makers 配置

- 宝塔 Nginx：使用 [正式 API 模板](nginx/api.xcac.net.conf.template)，过渡实例使用 [预览 API 模板](nginx/api.xca.shenshijun.space.conf.template)。站点仅通过 HTTPS 开放 `/api/v1/`，拒绝明文请求与健康探针，禁用缓存，校验并剥离共享代理密钥。`log_format` 与 `map` 放在 `http` 上下文。`__ERROR_LOG__` 只记录脱敏后的 4xx 和 5xx 请求，站点不写可能含完整请求的原始错误日志。使用状态码与 Go 安全日志排障。
- EdgeOne Makers：从仓库根选择 Nuxt SSR 构建，使用 [edgeone.json](../edgeone.json)：`nodeVersion` 固定 24.18.0（平台预装版本），`installCommand` 用锁定版本 Bun 执行 `--frozen-lockfile --linker hoisted`，`buildCommand` 为 `npm run build`（只调用已安装的 `nuxt build`，不使用 npm 安装依赖）。不要使用 `nuxt generate`、纯静态预设，或仅上传 `.output/public`；由 Makers 的 Nuxt 适配流程接收服务端构建及静态资源。本地与 CI 的标准入口是 `node .output/server/index.mjs`。
- 构建时只需 Node、Bun、锁文件与源码；有 Git 提交信息时可输出公开页脚版本，无 Git 时可选 `GITHUB_SHA`。浏览器认证无需 `NUXT_PUBLIC_*`，浏览器只访问当前门户的 `/api/v1/`。
- 服务端运行时配置见 [门户环境变量示例](../.env.example)。在 Makers 正式环境私有配置中设置 `NUXT_BACKEND_API=https://api.xcac.net`、`NUXT_BACKEND_PROXY_SECRET`（与正式 Nginx 一致）、`NUXT_SITE_NOINDEX=false`。只有确认平台覆盖访客提供的 `eo-connecting-ip` 后才设置 `NUXT_TRUST_EDGEONE_IP=true`；上线前验证真实来源与限流分桶。运行时变量不写入构建命令、客户端或构建产物。
- Passkey 验证：Go 保持 `APP_ENV=production` 与原有 HTTPS、SMTP、数据库 TLS 及代理限制。使用 [正式 Go 模板](.env.production.example)，设置 `PUBLIC_ORIGIN=https://portal.xcac.net`、`WEBAUTHN_RP_ID=portal.xcac.net`、`WEBAUTHN_RP_NAME=XCA`；管理与登录按验收范围各自设为 `true`。在个人中心验证凭据管理，在首页终端验证登录。两项 Go 开关默认关闭；旧域名、预览和 localhost 的凭据不会迁移至正式 RP。

### 封面代理验收

确认 [Nuxt 适配](https://pages.edgeone.ai/zh/document/framework-nuxt) 后的实际请求路径与 [云函数限制](https://pages.edgeone.ai/document/cloud-functions)。云函数文档列出的请求和响应上限为 6 MB，默认执行时限 30 秒，仍须核对当前套餐、路由和站点规则。对 `/api/v1/` 禁用缓存、图片转换和重定向，拒绝直连绕过门户。

在预览站用真实会话上传 768 KiB 以内的二进制 JPEG 或 PNG。核对 Nitro 的 15 秒超时、Nginx 的 1 MiB 请求上限及 15 秒正文、上游读写超时。确认 `Origin`、`Cookie`、`X-XCA-Expected-User` 和 `Content-Type` 透传，不转发浏览器的 `Authorization` 或伪造代理头。验证响应含 `no-store`，未授权、待审核和下架后的匿名读取均为 `404`，公开时可读，活动可见性收窄后旧地址立即受限。关闭新上传后复核已有图片与清理。

## 6. OIDC 部署交接

默认将 `OIDC_ISSUER`、`OIDC_KEY_ENCRYPTION_KEY` 同时留空。启用前须获授权，在隔离副本演练备份、迁移至 v9 和恢复。预览与正式环境分别使用独立的客户端、密钥、数据库和回调地址。暂停与永久下线遵循[运维规程](../docs/architecture/oidc-operations.md)，不能直接清空运行配置。

- 在受控运行配置中将 `OIDC_ISSUER` 设为与 `PUBLIC_ORIGIN` 完全相同的 HTTPS 门户来源，不含路径、尾斜杠或默认端口。不得改为回源 API 地址。不要跨环境重定向协议、确认页或带授权参数的请求。
- `OIDC_KEY_ENCRYPTION_KEY` 使用密钥管理系统独立生成的 32 字节随机数，按标准 Base64 编码。不得复用任何当前或历史 HMAC 密钥。仅 `api` 与 `xcactl` 接收此配置。加密密钥与数据库分开备份，恢复时须匹配原 Issuer 和密钥。`rotate-key` 轮换签名密钥，不更换加密密钥。
- 由数据库管理员为每个环境单独创建无成员关系、无建库建表和角色管理权限的登录角色。按 [HBA 模板](postgres/pg_hba.tls.conf.example) 在拒绝规则前仅放行对应数据库、运维角色和实际容器子网的 `hostssl` 连接。迁移完成后在目标库执行以下预览环境授权示例。恢复不导入原授权，恢复后须重新审核并授予运维权限。

```sql
GRANT CONNECT ON DATABASE xca_staging TO xca_staging_oidc_ops;
GRANT USAGE ON SCHEMA public TO xca_staging_oidc_ops;
GRANT SELECT, INSERT, UPDATE ON public.oidc_clients, public.oidc_keys TO xca_staging_oidc_ops;
GRANT SELECT, UPDATE (state) ON public.oidc_provider TO xca_staging_oidc_ops;
GRANT SELECT (created_at, failed_at, delivered_at) ON public.oidc_outbox TO xca_staging_oidc_ops;
```

将运维角色的 `XCACTL_DATABASE_URL` 写到独立受控文件，仅在执行 `xcactl oidc` 时最后传入。与 API 使用相同数据库主机、端口和库名，连接参数仅含 `sslmode=verify-full` 与容器内 `sslrootcert` 路径。禁止借用迁移角色，禁止将运维凭据写入运行配置。

首次启用时先执行 `migrate`，再通过受控终端创建签名密钥，之后才启动 API。两个环境均按 `APP_ENV=production` 校验。以下为预览环境初始化示例，操作者和原因按实际审批填写：

```sh
node deploy/scripts/deploy.mjs xcactl \
  --config-file /etc/xca/api-staging.env \
  --migrate-file /etc/xca/api-staging.migrate.env \
  --config-file /etc/xca/api-staging.oidc-ops.env \
  -- oidc rotate-key --operator shift-a --reason "Approved issuer initialization" \
  --confirm rotate-key --allow-production
```

上线与恢复前核对以下条件：

- 停止应用和运维连接，直至恢复及权限修复成功。运行角色对 `audit_events` 只读，对 `oidc_audit` 无权限。对客户端和签名密钥表只允许读取及为行锁所需的不可变标识列更新权限，不得新增、删除或修改配置。只有触发器能写入新的退出通知。使用实际角色验证这些限制与审计追加，不用数据库属主代验。
- 将门户的 `/.well-known/openid-configuration` 和 `/.well-known/oauth-authorization-server` 交给 Nitro，分别转至 `/api/v1/oidc/` 下的同名资源。仅 `token`、`userinfo`、`revoke` 传递 `Authorization`，三者均不传 Cookie。核实代理原样返回重定向状态与 `Location`，不跟随跳转。确认 `/auth/consent` 与 `/auth/logout` 禁止缓存、发送来源地址和被嵌入。
- 在 EdgeOne、宝塔及所有日志采集处禁用协议与确认页缓存，不记录完整请求、查询参数、正文、凭据头、`Referer` 或 `Location`。核实错误页、调试、链路追踪和安全防护日志也遵守该限制。核对后通道退出目标的 HTTPS、证书、出站访问与失败重试，按 [OIDC 运维说明](../docs/architecture/oidc-operations.md) 演练恢复和应急撤销。

## GHCR 镜像保留

[GHCR portal retention](../.github/workflows/package-retention.yml) 分别审计 `xca-portal-backend` 和 `xca-portal-frontend`。每个包保留最近 10 个发布版本及最近 30 天有变动的版本；只考虑带 `sha-<12 位提交哈希>` 标签的发布，不清理无标签子清单、签名、证明和其他标签版本。

在仓库变量 `GHCR_PROTECTED_RELEASES` 中按 `40位发布提交@sha256:清单摘要` 登记正式、预览、待恢复及所有可回滚组合，空格、换行或逗号分隔。复用同一镜像的任一受保护清单均阻止删除。未接入组合发布的后端摘要另写入 `GHCR_PROTECTED_DIGESTS`。无法核对全部引用时保持只读。

先在仓库 Settings → Environments 中创建 `ghcr-retention`，限制为 `main`，添加 Required reviewers 并禁止管理员绕过审批。有两位或更多维护者时，启用 Prevent self-review。确认审批规则已保存、仓库对该 GHCR 包有 Admin 访问后，再设置仓库变量 `GHCR_RETENTION_APPLY_ENABLED=true`。没有 Required reviewers 时不要启用删除。

在 Actions 中手动运行工作流，勾选 `apply`，填入报告中已复核的 `frontend:VERSION_ID@sha256:DIGEST` 或 `backend:VERSION_ID@sha256:DIGEST`。每次仅限一个包，最多 10 个版本。按角色输入 `delete reviewed frontend versions` 或 `delete reviewed backend versions`。审查者在 `ghcr-retention` 环境审批。批准后重新读取元数据并校验 OCI 清单、平台和证明；任何不匹配都会停止，已删除的版本逐项记录。定时任务从不删除。
