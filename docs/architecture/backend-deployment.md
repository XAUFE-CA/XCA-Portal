# Go 后端部署

Status: adopted

本文描述 XCA-Portal 门户与 Go 认证后端的生产和预览环境部署架构、安全初始化、后量子密码学（PQC）评估、EdgeOne Makers 与宝塔 Nginx 联调及回滚约定。本地开发与配置项说明见 [Go 后端](backend.md)，操作手册与完整命令见 [deploy/README.md](../../deploy/README.md)，门禁规则见 [工程质量规则](engineering-quality.md)。

## 部署架构

- 前端：Nuxt 4 与 Nitro 部署至 EdgeOne Makers，经 `server/api/v1/[...path].ts` 将 `/api/v1/` 转发至 `NUXT_BACKEND_API`，不改变现有同源认证架构。
- 后端：Go 服务通过 Docker Compose 部署在腾讯云 Ubuntu 26.04 LTS（`x86_64`、4 核 4 GB、70 GB 磁盘）服务器，由既有宝塔 Nginx 终止公网 HTTPS 并反代至本机回环端口。
- 数据库：复用服务器既有 PostgreSQL 18.4 容器（`postgresql_18_xca-postgresql_18_xca-1`，数据目录 `/www/dk_project/dk_app/postgresql_18/postgresql_18_xca/postgresql`），优先通过独立 Docker 网络 `xca_net` 访问内部主机 `postgresql_18_xca:5432`，消除 `0.0.0.0:35432` 公网暴露并保留既有 `xca` 数据库。生产 Compose 不创建数据库或 Mailpit 容器。
- 环境映射：预览门户 `https://xca.shenshijun.space` 对应 `https://api.xca.shenshijun.space` 与 `127.0.0.1:8081`（数据库 `xca_staging`）；正式门户 `https://xcac.net` 对应 `https://api.xcac.net` 与 `127.0.0.1:8080`（数据库 `xca_production`，现阶段仅保留配置不提前启动）。

## 与本地开发的差异

| 项目 | 本地开发 | 预览与正式环境 |
| --- | --- | --- |
| 依赖入口 | `backend/compose.yaml` 启动本地 PostgreSQL 与 Mailpit | `deploy/compose.yaml` 接入独立外部网络 `xca_net` 与真实 SMTP |
| 数据库传输 | `sslmode=disable` | TLS 1.3 + `X25519MLKEM768` + `sslmode=verify-full&sslrootcert=/etc/xca/certs/postgres-ca.crt` |
| 邮件 | Mailpit，`SMTP_TLS_MODE=none` | 真实邮件服务商，`implicit` 或 `starttls`，需要凭据 |
| 来源与暴露 | `http://localhost:4100`；`127.0.0.1:8080` | HTTPS 公网来源；容器内 `0.0.0.0:8080`，宿主机仅映射 `127.0.0.1:8081` 或 `8080` |
| 代理链 | `TRUSTED_PROXY_CIDRS` 为回环地址 | 宿主机 Nginx 所在 Docker 网桥网关精确 `/32` 网段，禁止 `0.0.0.0/0` |
| 密钥与环境 | 本机 `backend/.env` | 仓库外 `0600` 受控文件，由 `deploy.mjs init` 幂等生成 |

`backend/compose.yaml` 只用于本地开发；预览与正式环境统一使用 `deploy/compose.yaml` 且强制 `APP_ENV=production`。

## 容器镜像

[backend/Dockerfile](../../backend/Dockerfile) 采用多阶段构建，[backend/.dockerignore](../../backend/.dockerignore) 使用白名单排除 `.env`、凭据、测试文件与本地工具：

- 构建阶段固定 `golang:1.27.4-alpine` 多架构 OCI 摘要（与 `backend/go.mod` 一致），执行 `go mod verify` 后静态编译 `api`、`migrate`、`xcactl`（`CGO_ENABLED=0`、`GOTOOLCHAIN=local`、`-mod=readonly`、`-trimpath`、`-buildvcs=false`）。
- 运行阶段固定 `gcr.io/distroless/static-debian13:nonroot` 多架构 OCI 摘要，包含系统公共 CA 证书（供外部 SMTP TLS 校验）、完整时区数据（`/usr/share/zoneinfo`）与非 root 用户 `65532:65532`，不含 shell 或包管理器。
- 三个二进制置于 `/usr/local/bin/`（归属 `0:0`、权限 `0555`），预建 `/etc/xca/certs` 挂载点；内置 `HEALTHCHECK` 调用 `/usr/local/bin/api --healthcheck=readyz`，支持只读根文件系统、`cap_drop: [ALL]`、`no-new-privileges:true` 与 `SIGTERM` 优雅退出。
- `api --tls-probe` 复用 `pgx` 连接逻辑输出协商后的 TLS 版本、密钥交换组、对称套件、证书算法与后量子安全等级，供 `deploy.mjs verify-tls` 验收。

## 后量子密码学（PQC）分级与实测结论

针对本仓库实际工具链（`PostgreSQL 18.4` 链接 `OpenSSL 3.5.6`，`Go 1.27.4` 与 `pgx/v5.13.0`）的实测分级如下，不混淆混合密钥交换与完整后量子认证：

| 等级 | 名称 | 实测状态 | 说明 |
| --- | --- | --- | --- |
| 等级 1 | 传统 TLS | 通过配置拒绝 | PostgreSQL 18.4 配置 `ssl_min_protocol_version=TLSv1.3` 与 `ssl_groups=X25519MLKEM768` 后拒绝 TLS 1.2 与纯传统密钥交换（如 `X25519`） |
| 等级 2 | 混合后量子密钥交换（默认） | 实测通过 | TLS 1.3 + `X25519MLKEM768`（CurveID `4588`）+ `TLS_AES_256_GCM_SHA384` + ECDSA P-384 私有 CA 与服务端证书；完整链与主机名验证通过 |
| 等级 2（过渡） | 混合密钥交换 + ML-DSA 叶认证 | 实测通过 | ECDSA P-384 CA 签发 `ML-DSA-65` 服务端叶证书；TLS 1.3 握手 `CertificateVerify` 使用 FIPS 204 `ML-DSA-65`，但证书链签名仍为 `ECDSA-SHA384`，不宣称为等级 3 |
| 等级 3 | 完整 PQC 密钥交换与认证 | 当前受阻塞 | `ML-DSA-65` CA 签发 `ML-DSA-65` 服务端证书时，Go 1.27 因 `go.dev/issue/82536` 在 `signature_algorithms_cert` 中省略 `ML-DSA`，导致 OpenSSL 3.5.6 按 RFC 8446 拒绝握手 |

部署工具 `deploy.mjs pki` 保持密码学敏捷性，支持 `ecdsa-p384`（默认等级 2）、`mldsa65-leaf`（等级 2 过渡）与 `mldsa65-full`（等级 3 预留，待 Go 后续版本恢复 `signature_algorithms_cert` 广播后无架构改造平滑切换）。CA 私钥（`ca.key`）留在离线目录，严禁挂载至 PostgreSQL 或 API 运行容器。

## PostgreSQL 18.4 安全隔离与迁移阻断

- 网络与暴露：经 [compose.override.example.yaml](../../deploy/postgres/compose.override.example.yaml) 将现有 PostgreSQL 18.4 持久化加入独立 `xca_net` 并清除 `0.0.0.0:35432` 公网映射，保留原数据目录与既有 `xca` 数据库。
- 访问控制：[pg_hba.tls.conf.example](../../deploy/postgres/pg_hba.tls.conf.example) 通过 `hostnossl all all all reject` 拒绝一切 TCP 明文连接，仅允许内部网络 `hostssl` + `scram-sha-256`。
- 最小权限与凭据分离：[init-db.sql.template](../../deploy/postgres/init-db.sql.template) 为 `xca_staging` 创建独立迁移角色（DDL）与运行角色（仅业务表 DML，并通过 `ALTER DEFAULT PRIVILEGES` 覆盖后续迁移表，撤销 `schema_migrations` 写权限）。`deploy/compose.yaml` 中 `migrate` 只接收 `MIGRATE_DATABASE_URL`，`api` 只接收 `API_DATABASE_URL`。
- 迁移阻断：`api` 声明 `depends_on: migrate: condition: service_completed_successfully`，任何迁移失败都会阻止新版本 `api` 启动。生产回滚只切换应用镜像摘要并依赖事先验证的逻辑备份恢复，不执行破坏性 `migrate down`。

## EdgeOne Makers 与宝塔 Nginx 联调

- `@nuxt/content` 只读文件系统适配：EdgeOne Makers 使用 `@edgeone/nuxt-pages` 将 Nitro 封装在 Node 云函数中运行，`nuxt.config.ts` 将生产 `@nuxt/content` SQLite 配置为 `filename: ":memory:"`，避免只读云函数目录触发 `EROFS`；原生依赖 `better-sqlite3` 必须在与运行环境一致的 Linux Node 主版本下构建，不上传 Windows 构建产物。
- EdgeOne 运行时兼容：`server/api/v1/[...path].ts` 兼容 `useNitroApp().localCall()`（无真实 `socket.remoteAddress` 时按 `NUXT_TRUST_EDGEONE_IP=true` 读取平台注入并经 `isIP()` 校验的 `eo-connecting-ip`，未开启时严格忽略客户端代理头）。
- 上游访问控制与可信代理链：Nitro 通过服务端私有变量 `NUXT_BACKEND_PROXY_SECRET` 附加 `X-XCA-Proxy-Secret`；宝塔 Nginx（模板见 [deploy/nginx/](../../deploy/nginx/api.xca.shenshijun.space.conf.template)）拒绝未携带有效密钥的公网直连（`403`）、仅放行 `/api/v1/`、阻断 `/healthz` 与 `/readyz`、禁止缓存、剥离共享密钥头并将单一已校验客户端 IP 写入 `X-Forwarded-For`。Go API 的 `TRUSTED_PROXY_CIDRS` 仅配置精确 Docker 网桥网关 `/32` 网段。
- Staging 索引与访问控制：Staging 设置 `NUXT_SITE_NOINDEX=true`，由 `server/middleware/staging-noindex.ts` 与 `server/routes/robots.txt.get.ts` 输出 `X-Robots-Tag: noindex, nofollow, noarchive` 与 `Disallow: /` 的 `/robots.txt`；Nginx API 站点同样附带 `X-Robots-Tag`。

## 凭据、密钥轮换与运行检查

- `APP_ENV` 在 `deploy/compose.yaml` 中固定为 `production`，两个 Passkey 开关固定为 `false`。
- `deploy.mjs init` 以 `0600` 权限幂等生成独立密钥与凭据，绝不静默覆盖既有密钥；OTP 密钥轮换按 `OTP_PREVIOUS_HMAC_KEYS` 过渡规则执行并重启确认就绪。
- 邀请通过 `deploy.mjs xcactl`（`ops` profile 且 `logging.driver: none`）生成，生产环境强制 `--allow-production`，一次性令牌不落盘到 Docker 日志。
- Go 日志输出 JSON 到标准错误，不记录连接串、密钥、验证码或请求正文；Compose 配置 `json-file` 轮换上限，数据库备份保留 30 天并滚动轮换，宿主机与 Nginx 访问及网络安全日志保留不少于 6 个月、其他运行日志保留 30 天，长期归档由部署方配置并验证。
- 涉及真实服务器、DNS、既有 PostgreSQL 配置、宝塔 Nginx 与生产凭据的变更，须先在隔离环境验收并提交明确变更计划取得授权后再执行。
