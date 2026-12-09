# D1 首次部署操作手册（Staging）

本手册面向 XCA-Portal 首次真实服务器部署（预览环境 `xca.shenshijun.space`），严格遵循最小权限、不可变镜像摘要、PostgreSQL TLS 1.3 + `X25519MLKEM768` 与不破坏既有宝塔数据的边界。命令默认在腾讯云 Ubuntu 26.04 LTS（`x86_64`）以具备 Docker 与 `/etc/xca` 权限的受控运维账号执行。

> 正式环境（`portal.xcac.net` / `api.xcac.net`）在 D1 阶段**不提前启动**，仅在预览环境完成完整验收后按相同流程启用。涉及修改既有 PostgreSQL Compose、宝塔 Nginx、DNS 与生产凭据前，须先取得服务器变更授权。

## 1. 检查服务器资源、工具链、端口与 Docker 网络

```sh
uname -m && lsb_release -ds && free -h && df -h / /www /etc
docker version && docker compose version && node -v
ss -tulnp | grep -E ':(80|443|8080|8081|35432|5432)\b' || true
docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Ports}}\t{{.Networks}}'
docker network ls
```

- 预期输出：`x86_64`、Docker Engine 含 Compose v2、Node.js >= 22；`127.0.0.1:8081` 未被占用；确认 `postgresql_18_xca-postgresql_18_xca-1` 当前位于 `baota_net`，记录现有端口映射（预期 `0.0.0.0:35432->5432/tcp`）。
- 失败处理：若 `127.0.0.1:8081` 已被占用，立即中止并查明进程，不终止无关服务或擅改端口。

## 2. 验证 GHCR 镜像拉取、Digest、签名及目标架构

从 GitHub Actions `backend-image-publish` 产物 `ghcr-release.json` 获取不可变摘要 `IMAGE_REF="ghcr.io/xaufe-ca/xca-portal-backend@sha256:<digest>"`：

```sh
export IMAGE_REF="ghcr.io/xaufe-ca/xca-portal-backend@sha256:<digest>"

# 如镜像仓库为私有，先使用最小只读 read:packages PAT 登录 GHCR
# echo "$GHCR_READ_TOKEN" | docker login ghcr.io -u <github-user> --password-stdin

# 校验无密钥 Sigstore Cosign 签名与 GitHub OIDC 发布来源
cosign verify \
  --certificate-identity-regexp '^https://github\.com/XAUFE-CA/XCA-Portal/\.github/workflows/quality\.yml@refs/heads/main$' \
  --certificate-oidc-issuer 'https://token.actions.githubusercontent.com' \
  "$IMAGE_REF"

# 校验 GitHub SLSA 构建来源证明（可选，已安装 gh CLI 时执行）
gh attestation verify "oci://${IMAGE_REF}" --repo XAUFE-CA/XCA-Portal

# 拉取并确认目标架构与非 root 用户
docker pull --platform linux/amd64 "$IMAGE_REF"
docker image inspect "$IMAGE_REF" --format 'arch={{.Architecture}} user={{.Config.User}} digest={{index .RepoDigests 0}}'
```

- 预期输出：`cosign verify` 通过；`arch=amd64 user=65532:65532` 且摘要与 `IMAGE_REF` 完全一致。
- 失败处理：签名校验失败、架构不符或摘要不匹配时立即停止部署，禁止回退到 `:latest` 或跳过校验。

## 3. 初始化部署配置、密钥与 PKI

在服务器拉取仓库代码至受控目录（例如 `/opt/xca-portal`），创建仓库外 `/etc/xca` 受控目录：

```sh
sudo install -d -m 0700 -o "$USER" -g "$USER" /etc/xca /etc/xca/backups
cd /opt/xca-portal

# 生成离线私有 CA 与 PostgreSQL 服务端证书（默认等级 2：ecdsa-p384 + X25519MLKEM768）
node deploy/scripts/deploy.mjs pki init \
  --dir /etc/xca/pki \
  --profile ecdsa-p384 \
  --san postgresql_18_xca \
  --days 90

# 确保 PostgreSQL 容器 UID 999 可只读访问 server.key，且 ca.key 严格留在离线目录
sudo chown 999:999 /etc/xca/pki/postgres-tls/server.key
sudo chmod 0600 /etc/xca/pki/postgres-tls/server.key /etc/xca/pki/ca-private/ca.key
sudo chmod 0644 /etc/xca/pki/ca/postgres-ca.crt /etc/xca/pki/postgres-tls/server.crt

# 备份初始 PKI（含 SHA-256 校验文件，权限 0600）
node deploy/scripts/deploy.mjs pki backup --dir /etc/xca/pki --out /etc/xca/backups/pki-initial.tar.gz

# 交互式初始化 Staging 环境（SMTP 密码输入无回显；服务商未定前留空保留占位）
node deploy/scripts/deploy.mjs init --env staging \
  --config-file /etc/xca/api-staging.env \
  --migrate-file /etc/xca/api-staging.migrate.env \
  --proxy-secret-file /etc/xca/api-staging.proxy.env \
  --ca-cert-path /etc/xca/pki/ca/postgres-ca.crt \
  --image "$IMAGE_REF"
```

- 预期输出：生成 `/etc/xca/api-staging.env`、`api-staging.migrate.env`、`api-staging.proxy.env`（全部 `0600`）与 `/etc/xca/pki/` 证书材料；重复执行不覆盖已有密钥。
- 恢复边界：`ca-private/ca.key` 严禁挂载至任何容器；若需回退 PKI，使用 `pki restore --in /etc/xca/backups/pki-initial.tar.gz --dir /etc/xca/pki --force`。

## 4. 备份并配置现有 PostgreSQL

变更既有 PostgreSQL 18.4 前，完整备份原有 Compose 配置并确认既有 `xca` 数据库与数据目录无损：

```sh
PG_DIR="/www/dk_project/dk_app/postgresql_18/postgresql_18_xca"
PG_CONTAINER="postgresql_18_xca-postgresql_18_xca-1"

# 核对既有数据库列表与 TLS 当前状态
docker exec -u postgres "$PG_CONTAINER" psql -U postgres -c '\l' -c 'SHOW ssl;'

# 对既有 xca 数据库做只读逻辑备份，绝不修改原数据目录
docker exec -u postgres "$PG_CONTAINER" pg_dump -U postgres -Fc xca > /etc/xca/backups/legacy-xca-pre-d1.dump
chmod 0600 /etc/xca/backups/legacy-xca-pre-d1.dump
sha256sum /etc/xca/backups/legacy-xca-pre-d1.dump > /etc/xca/backups/legacy-xca-pre-d1.dump.sha256

# 复制覆盖模板并核对服务名与路径（不触碰原有 postgresql 数据卷目录）
cp /opt/xca-portal/deploy/postgres/compose.override.example.yaml /etc/xca/postgres-override.yaml
```

- 预期输出：原 `xca` 数据库备份非空且有 `.sha256`；`/www/dk_project/dk_app/postgresql_18/postgresql_18_xca/postgresql` 原封不动。
- 恢复边界：若后续 PostgreSQL 启动异常，直接用备份的原 `docker-compose.yml`（不带 `-f /etc/xca/postgres-override.yaml`）执行 `docker compose up -d` 即可恢复原配置，数据卷不受影响。

## 5. 创建预览数据库及独立权限角色

```sh
cd /opt/xca-portal
node deploy/scripts/deploy.mjs pg-init \
  --config-file /etc/xca/api-staging.env \
  --migrate-file /etc/xca/api-staging.migrate.env \
  --container postgresql_18_xca-postgresql_18_xca-1 \
  --backup-compose-file /www/dk_project/dk_app/postgresql_18/postgresql_18_xca/docker-compose.yml \
  --write-hba /etc/xca/pki/postgres-tls/pg_hba.conf
```

- 预期输出：创建专用网络 `xca_net`、独立数据库 `xca_staging`、`xca_staging_migrator`（DDL 属主）、`xca_staging_app`（仅业务表 DML，已预先创建并撤销 `schema_migrations` 权限），同时生成收敛到 `xca_net` 精确子网的 `/etc/xca/pki/postgres-tls/pg_hba.conf`。
- 核对命令：检查 `pg_hba.conf` 中 `hostnossl` 全部为 `reject`、仅放行 `xca_net` 精确子网与对应角色；若宝塔旧应用需经 `baota_net` 访问既有 `xca` 库，按文件内注释追加精确 `baota_net` 子网规则。

## 6. 配置 TLS/PQC 与数据库网络隔离

```sh
# 查出 xca_net 网桥网关，写入 api-staging.env 的 TRUSTED_PROXY_CIDRS（精确 /32）
XCA_GW="$(docker network inspect xca_net --format '{{(index .IPAM.Config 0).Gateway}}')"
echo "xca_net gateway: ${XCA_GW}/32"

# 应用 PostgreSQL TLS 1.3 + X25519MLKEM768 + 去公网端口覆盖配置
cd /www/dk_project/dk_app/postgresql_18/postgresql_18_xca
docker compose -f docker-compose.yml -f /etc/xca/postgres-override.yaml config --quiet
docker compose -f docker-compose.yml -f /etc/xca/postgres-override.yaml up -d

# 确认公网 35432 映射已消失、TLS 1.3 与 X25519MLKEM768 生效、既有 xca 库仍在
ss -tulnp | grep ':35432\b' || echo "OK: 35432 not exposed"
docker exec -u postgres postgresql_18_xca-postgresql_18_xca-1 psql -U postgres \
  -c "SHOW ssl; SHOW ssl_min_protocol_version; SHOW ssl_groups;" -c '\l'
```

- 预期输出：`ssl=on`、`ssl_min_protocol_version=TLSv1.3`、`ssl_groups=X25519MLKEM768`、`35432` 不再监听公网，原 `xca` 与新 `xca_staging` 均正常列出。
- 更新 `/etc/xca/api-staging.env` 中的 `TRUSTED_PROXY_CIDRS=<宿主机 Nginx 出口网关 IP>/32`（可用 `docker network inspect xca_net` 网关确认，并经第 11 步实测校准）。

## 7. 配置 SMTP 服务及真实邮件投递

SMTP 服务商尚未最终确定；确定真实服务商后，填写 `/etc/xca/api-staging.env` 的以下字段（禁止回退 `mailpit`、回环地址或 `SMTP_TLS_MODE=none`）：

- `MAIL_TRANSPORT=smtp`
- `SMTP_HOST=<服务商真实 SMTP 主机>`
- `SMTP_PORT=465`（`SMTP_TLS_MODE=implicit`）或 `587`（`SMTP_TLS_MODE=starttls`）
- `SMTP_USERNAME=<真实发件账号>`
- `SMTP_PASSWORD=<真实发件授权码 / 密码>`（推荐再次执行 `deploy.mjs init --env staging --config-file /etc/xca/api-staging.env` 通过无回显交互写入）
- `MAIL_FROM=<与发件域 SPF/DKIM/DMARC 对齐的发件地址>`

核对云服务器安全组已放行出站 TCP `465` / `587` 端口，并在第 11 步通过真实邀请与 OTP 发送验证实际投递。

## 8. 执行数据库迁移并启动 Go API 容器

```sh
cd /opt/xca-portal

# 1. 校验结构化环境配置与 Compose 解析（自动剥离宿主机环境变量覆盖）
node deploy/scripts/deploy.mjs config \
  --config-file /etc/xca/api-staging.env \
  --migrate-file /etc/xca/api-staging.migrate.env \
  --require-digest

# 2. 在容器内验证真实 pgx TLS 1.3 + X25519MLKEM768 + verify-full 握手
node deploy/scripts/deploy.mjs verify-tls \
  --config-file /etc/xca/api-staging.env \
  --migrate-file /etc/xca/api-staging.migrate.env \
  --require-tls13 --require-pqc-kex

# 3. 迁移前对空库/既有库做逻辑备份（带完整性与 SHA-256 校验）
node deploy/scripts/deploy.mjs backup \
  --config-file /etc/xca/api-staging.env \
  --migrate-file /etc/xca/api-staging.migrate.env \
  --out /etc/xca/backups/xca_staging-pre-d1.dump

# 4. 启动服务（migrate 成功退出后才启动 api，并等待 /readyz healthy）
node deploy/scripts/deploy.mjs up \
  --config-file /etc/xca/api-staging.env \
  --migrate-file /etc/xca/api-staging.migrate.env \
  --require-digest

# 5. 检查本机回环健康状态与进程日志
node deploy/scripts/deploy.mjs status --config-file /etc/xca/api-staging.env --migrate-file /etc/xca/api-staging.migrate.env
curl -sf http://127.0.0.1:8081/healthz && curl -sf http://127.0.0.1:8081/readyz
```

- 预期输出：`verify-tls` 输出 `"pqc_level": "level_2_hybrid_kex"`；`migrate` 退出码 `0`；`api` 容器 `healthy`；`/healthz` 与 `/readyz` 返回 `200`。
- 失败处理：若 `migrate` 失败，Compose 自动阻断 `api` 启动；检查 `deploy.mjs logs` 并排查权限或数据库状态，禁止跳过迁移直接启动。若需版本回退，执行 `deploy.mjs rollback --config-file /etc/xca/api-staging.env --migrate-file /etc/xca/api-staging.migrate.env --image <previous-digest> --require-digest`。

## 9. 配置宝塔 Nginx、DNS 与 HTTPS

1. 为 `api.xca.shenshijun.space` 配置指向腾讯云服务器的 DNS A 记录，并通过宝塔面板申请有效公网 HTTPS 证书（Let's Encrypt）。
2. 复制 `/opt/xca-portal/deploy/nginx/api.xca.shenshijun.space.conf.template` 到宝塔独立站点配置，替换：
   - `__TLS_CERT_PATH__`、`__TLS_KEY_PATH__`
   - `__XCA_PROXY_SECRET__`（取自 `/etc/xca/api-staging.proxy.env` 的 `NUXT_BACKEND_PROXY_SECRET`）
   - `__ACCESS_LOG__`、`__ERROR_LOG__`
3. 校验并平滑重载 Nginx：

```sh
nginx -t && nginx -s reload
```

- 预期输出：未携带共享密钥直连 `https://api.xca.shenshijun.space/api/v1/auth/session` 返回 `403`；访问 `/healthz` 或 `/readyz` 返回 `404`；响应带 `X-Robots-Tag: noindex, nofollow, noarchive`。

## 10. 部署 EdgeOne Makers 前端

在 EdgeOne Makers 创建 Staging 项目并绑定预览域名 `xca.shenshijun.space`（确保在 Linux Node 环境构建，使 `better-sqlite3` 与云函数运行时 ABI 一致），配置服务端环境变量：

| 变量名 | Staging 取值 |
| --- | --- |
| `NUXT_BACKEND_API` | `https://api.xca.shenshijun.space` |
| `NUXT_BACKEND_PROXY_SECRET` | 与 `/etc/xca/api-staging.proxy.env` 一致的共享密钥 |
| `NUXT_TRUST_EDGEONE_IP` | `true` |
| `NUXT_SITE_NOINDEX` | `true` |
| `NUXT_PASSKEY_QA` | `false`（或不设置） |

> 未来切换至正式环境 `portal.xcac.net` 时：部署正式项目使用 `NUXT_BACKEND_API=https://api.xcac.net`、`NUXT_SITE_NOINDEX=false` 及独立生产共享密钥；上线并验收完成后，再将 `xca.shenshijun.space` 永久 301 重定向至 `portal.xcac.net` 并退役 `api.xca.shenshijun.space`。由于 `__Host-xca_session` 为 Host-only Cookie，切换域名后用户需在 `portal.xcac.net` 重新认证。

## 11. 完成真实环境安全、认证及功能验收

按序核对以下真实验收项（任何一项失败均不得宣布上线）：

1. **只读文件系统与前端渲染**：访问 `https://xca.shenshijun.space/` 与 `/about`，确认 `@nuxt/content`（`:memory:`）无 `EROFS` 报错；检查 `https://xca.shenshijun.space/robots.txt` 返回 `Disallow: /` 且响应头含 `X-Robots-Tag: noindex, nofollow, noarchive`。
2. **边缘入口与代理防绕过**：直接访问 `https://api.xca.shenshijun.space/api/v1/auth/session` 无密钥返回 `403`；访问 `/healthz` 与 `/readyz` 返回 `404`；通过浏览器/curl 携带伪造 `X-Forwarded-For` 与错误 `Origin` 访问写接口被拒绝（`403`）。
3. **EdgeOne `eo-connecting-ip` 实测**：在 EdgeOne 真实请求下触发限流或查验后端日志/数据库限流分桶，确认 `NUXT_TRUST_EDGEONE_IP=true` 能获取到真实客户端来源 IP 且不受客户端伪造头影响（本地无法证明该平台注入行为，必须在 D1 实测）。
4. **数据库最小权限实测**：使用 `xca_staging_app` 连接并确认对 `public.schema_migrations` 的查询与修改均被拒绝，且 `CREATE TABLE` 等 DDL 均被拒绝。
5. **端到端 1A 认证闭环**：
   - 执行 `deploy.mjs xcactl --config-file /etc/xca/api-staging.env --migrate-file /etc/xca/api-staging.migrate.env -- create --allow-production --email <tester@domain> --login <test-user> --display-name "Test User" --ttl 24h`（一次性令牌仅显示在终端，不落 Docker 日志）。
   - 在 `https://xca.shenshijun.space` 通过终端发起邀请激活，确认真实 SMTP 投递 6 位 OTP 邮件成功。
   - 完成验证码登录，核对浏览器 Cookie 为 `__Host-xca_session`（`Secure`、`HttpOnly`、`SameSite=Lax`、`Path=/`、无 `Domain`），认证响应含 `Cache-Control: no-store`。
   - 验证刷新保持登录与退出登录后会话失效。
6. **备份与恢复核验**：执行一次 `deploy.mjs backup` 确认备份校验通过，留存初始部署审计记录与当前运行镜像 Digest。
