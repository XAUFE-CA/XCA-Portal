# deploy 结构

修改本目录前读本文件。本目录维护 Go 后端的生产与预览环境容器部署配置、PostgreSQL 安全模板、宝塔 Nginx 模板及跨平台部署脚本，不存放真实凭据、私钥、证书或本地开发配置。

```text
deploy/
  AGENTS.md                  本文件：目录结构、文件职责与维护约束
  README.md                  部署操作手册、初始化、PQC PKI、回滚与运维命令
  compose.yaml               生产与预览共用的 Docker Compose 定义（api、migrate、xcactl、tls-probe）
  .env.staging.example       预览环境环境变量模板（xca_staging，不含真实凭据）
  .env.production.example    正式环境环境变量模板（预留，不含真实凭据）
  postgres/
    compose.override.example.yaml  既有 PostgreSQL 18.4 的独立网络、关公网端口与 TLS 1.3/PQC 覆盖模板
    pg_hba.tls.conf.example        强制 hostssl + scram-sha-256 的访问控制模板
    init-db.sql.template           幂等建库与迁移/运行最小权限角色 SQL 模板
  nginx/
    api.xca.shenshijun.space.conf.template  宝塔 Nginx 预览 API 上游站点模板
    api.xcac.net.conf.template              宝塔 Nginx 正式 API 上游站点模板（预留）
  scripts/
    deploy.mjs               统一跨平台部署入口（兼容 Windows、WSL 与 Linux）
    lib/
      env.mjs                环境文件幂等初始化、密钥生成、轮换与安全校验
      pki.mjs                基于 OpenSSL 3.5 的私有 CA、PQC 证书签发、续期与备份恢复
      postgres.mjs           独立网络创建、分权数据库初始化与逻辑备份恢复
```

## 约束

- 生产与预览环境共用 `compose.yaml`，通过独立 `COMPOSE_PROJECT_NAME`、环境变量文件、宿主机回环端口、数据库与 HMAC 密钥隔离。
- `compose.yaml` 保持 `APP_ENV=production` 与两个 Passkey 开关关闭，只复用外部 PostgreSQL 网络，不创建数据库或 Mailpit 容器。
- 宿主机端口映射固定绑定 `127.0.0.1`，不向公网网卡直接暴露 Go API；CA 私钥（`ca.key`）留在离线目录，严禁挂载至任何运行容器。
- 迁移任务与运行服务分别注入 `MIGRATE_DATABASE_URL` 与 `API_DATABASE_URL`；`api` 依赖 `migrate` 成功退出后才启动。
- 真实环境变量文件放在仓库外受控目录（例如 `/etc/xca/`）并限制权限为 `0600`。
- 新增部署脚本或模板须同步更新本目录树及 [Go 后端部署](../docs/architecture/backend-deployment.md)。
