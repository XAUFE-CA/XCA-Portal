# 测试注册表与执行计划

Status: adopted

本文件是测试层级、执行器与执行参数的唯一依据。`tests/`、`app/` 与 `scripts/` 中的测试文件是实际内容，[注册表检查](../../scripts/gates/check-test-registry.ts) 双向核对表格与仓库：表格声明的范围必须存在，仓库中的测试文件也必须登记。测试命令由 [执行计划](../../scripts/tests/test-plan.ts) 读取本表后生成，CI 调用同一入口。

[OIDC](../architecture/oidc.md) 使用 `backend/tools/oidcclient/` 独立客户端，不随正式镜像发布。Go 单测验证凭据、签名、客户端校验与退出重放防护；真实数据库集成覆盖 v7 至 v9 迁移、关联参数缺省与编码、重新认证用途隔离、授权码并发消费、GET 与 POST 过期退出提示、密钥轮换、暂停恢复、下线和后通道租约竞争与补偿。`tests/e2e/passkey/oidc*.spec.ts` 随 `bun --cwd=backend run test:browser:passkey` 启动独立的 Go 客户端（回环端口 `4114`）与两个临时登记，验证双应用、多设备、跨标签页的 Passkey 和主动 OTP 重新认证与退出隔离，不加入普通分片。使用 `--artifacts` 时仍需 Go 编译测试客户端。不得对凭据和回调录制 Trace、视频或截图。

[官方套件](https://openid.net/certification/connect_op_testing/) 在独立 TLS 网络使用静态机密客户端、发现元数据、授权码和默认响应模式。先执行 `oidcc-ensure-request-with-valid-pkce-succeeds`，以官方兑换、验签及声明检查为准。通过后再分组执行 Basic、Config 和退出计划。记录官方原始结果与人工证据，独立客户端、数据库和浏览器专项不能代替官方验收。专项通过不代表获得 OpenID 认证。

[作品投稿](../../tests/e2e/passkey/gallery-session.spec.ts) 和 [活动封面](../../tests/e2e/passkey/activity-cover.spec.ts) 使用真实 Go 后端。站点分片用受控响应覆盖没有图片能力的旧版本与关闭上传的版本。部署单测使用隔离配置和模拟服务。涉及迁移、卷和归档的修改另在仓库根目录运行 `node scripts/deploy/media-drill.mjs`。该演练要求本机已缓存 [测试镜像](../../backend/compose.test.yaml) 中的 PostgreSQL，使用两个断网容器，检查 v20 至 v25 升级、v25 退至 v24 后重新升级、证明用途约束、管理删除函数和审计表权限、缺图、配对校验、空目标与重复恢复保护，只回收本次创建的资源。

[GitHub 登录](../../backend/internal/auth/oauth/oauth_integration_test.go) 和 [QQ 登录](../../backend/internal/auth/oauth/qq_integration_test.go) 使用隔离的 PostgreSQL 和受控的平台响应，不使用真实凭据。核对 AppID 与 OpenID、两平台绑定并存、跨平台证明拒绝、取消与撤销范围。[迁移测试](../../backend/migrations/oauth_integration_test.go) 核对 v24 升至 v25 后的绑定、会话与二次认证约束，并验证[仅支持 GitHub 的开发库原地升级](../../backend/migrations/oauth_upgrade_integration_test.go)。存在 OAuth 绑定、流程、操作结果、会话或管理操作时须拒绝回退并保持 v25。允许退至 v24 时只清除 `github_manage` 和 `qq_manage` 临时证明，保留其他证明和非 OAuth 凭据。

[GitHub](../../tests/e2e/site/github-oauth.spec.ts) 与 [QQ](../../tests/e2e/site/qq-oauth.spec.ts) 浏览器用例核对登录选项、授权返回和账号安全页。绑定与解绑须覆盖邮箱验证码、已登记的 Passkey 和 TOTP、取消与失效、授权返回时再次验证，以及解除当前登录绑定时的会话替换。真实 HTTPS 回调须另按 [GitHub 绑定验收](../../deploy/README.md#github-绑定验收) 和 [QQ 绑定验收](../../deploy/README.md#qq-绑定验收) 核验。

[内容管理员永久删除作品](../../backend/migrations/gallery_admin_purge_integration_test.go) 使用隔离的 PostgreSQL 验证 v23 升级、运行角色权限、专用证明和审计记录的回退保护、名称精确匹配与历史版本清理。并发用例在原稿行锁释放后核对新提交的修订能阻止删除。

[验证器应用](../../tests/e2e/passkey/totp-security.spec.ts) 在隔离环境中验证绑定、跨标签页退出、动态码登录和恢复码解绑。Go 集成测试覆盖没有可用 Passkey 时的高风险验证、绑定等待期、近期邮箱验证、一次性消费和凭据撤销。

自托管门户使用 `node scripts/build/smoke-nitro.mjs .output` 核对开发代理和禁用代理两种模式。镜像启动后按 [本机验收](../../deploy/README.md#自托管门户的本机验收) 检查实际页面。`node scripts/deploy/nginx-drill.mjs` 单独演练 Nginx，核对 GitHub 和 QQ 绑定二次认证的请求头、邮件重发间隔、证明与会话 Cookie 的返回范围，不能代替真实 EO 和 Go 联调。

## 层级

| 层级 | 范围 | 执行器 |
| --- | --- | --- |
| unit | 单个模块或少量纯函数，不启动浏览器，不读取仓库外状态 | `bun test` |
| module | 跨模块、仓库数据、临时文件目录或模块导出的接口 | `bun test` |
| system | 生产构建上的浏览器行为 | `playwright test` |

图片基线与完整入场场景属于 system 层级，分别用 `snapshot` 与 `scene` 元数据标记。

Go 后端的单元测试、健康检查与认证响应对 OpenAPI 的校验由 `backend/` 内的 `go test ./...` 执行，不由门户测试注册表发现或计入浏览器分片。`bun run test:integration` 在独立 PostgreSQL 和 Mailpit 中运行带 `integration` 标签的迁移、邀请、验证码、限流、邮件、会话与认证接口测试，并开启 Go 竞争检测。该入口需要 Docker Compose、Go 和 C 工具链，使用固定回环端口 `15432`、`12526` 和 `18026`，仅回收本次创建的资源。真实浏览器、Nuxt 代理和 Go 服务的联合部署验证应单独运行，不由数据库集成测试代替。

Passkey 服务端测试使用受控认证器数据，由正式 WebAuthn 库解析和验证。登录测试使用临时私钥生成真实断言签名。PostgreSQL 用例覆盖挑战与凭据事务、近期 OTP、签名计数、匿名限流和取消竞争；HTTP 用例按 OpenAPI 校验启用和关闭状态。`--live` 保持 1A 邮件认证链路，浏览器 Passkey 与硬件验收留在独立阶段，不加入普通浏览器分片。

个人中心的状态、版本合并与客户端解析由 `app/features/account/` 的模块测试覆盖。`tests/e2e/site/account-center.spec.ts` 覆盖个人中心交互，`tests/e2e/site/account-profile.spec.ts` 覆盖学院与专业联动、班级编辑、换绑邮箱、验证码重发与冲突恢复。共享测试辅助位于 `tests/e2e/support/account-center.ts`。资料接口替身只验证浏览器交互，版本并发、验证码用途与消费、登录邮箱切换和迁移以隔离的 PostgreSQL 与 Mailpit 集成用例为准。

授权模块测试核对 [OpenAPI](../../backend/api/openapi.yaml) 中的全局目录示例、运行时权限解析及两种语言的角色名称。Go 集成测试从迁移后的 PostgreSQL 读取同一目录，验证实际角色、权限、作用域、成员资格和 Web 委派约束。事务测试使用数据库行锁或事务屏障确定先后顺序，覆盖撤销、成员状态、账户停用、会话时效和回滚。

[角色组](../architecture/authorization.md#角色组) 验收须区分单项角色与完整授权。隔离数据库核对空库初始化、v11 旧分配与受控恢复、v12 迁移、逐项审计、并发撤销和最后一位全局管理员保护。v24 只为原有效全局管理员补授内容管理员，其他旧分配不扩权。逐项撤销普通角色时检查角色管理员同时失效，恢复成员状态或重授普通角色均不能恢复角色管理权限或原审批。

[带角色的邀请](../architecture/admin.md#邀请和激活) 须验证越权、CLI 撤销和 OTP 降级均被拒绝，以及目标篡改、混合批量、四项原始分配中任一项撤销后重授、重复与并发激活以及任一步失败后的事务回滚。核对历史邀请可查询和撤销，旧单项与旧运营邀请按原集合激活，旧全局邀请不能激活。全局管理员邀请另一位全局管理员需走浏览器 Passkey 确认、受邀人激活和生效权限读取，不能只检查界面选项。

管理后台的导航、成员与邀请确认、记录校验和审计筛选归入 `app/features/admin/*.test.ts`。首页链接清理归入会话和终端模块。`tests/e2e/site/admin-access.spec.ts` 覆盖私人页面、窄屏导航、权限变化和过期响应。`tests/e2e/passkey/admin-*.spec.ts` 通过真实认证验证角色委派、邀请创建与激活、成员确认、部门归属和分域审计。含一次性链接的用例关闭自动录屏、截图与 Trace，不保留明文凭据。Go 集成测试覆盖 v5 至 v7 的迁移与回退、运行角色限制、并发邀请消费、目标绑定和审计故障回滚。

个人中心的角色展示、跨标签页通知和错误恢复由 `tests/e2e/site/account-permissions.spec.ts` 覆盖。`tests/e2e/passkey/permission-subject.spec.ts` 在隔离套件中使用两个经 Go 认证的账户，控制会话响应的交付时机，验证浏览器拒绝属于另一 Cookie 的成功权限响应。角色授予、撤销与不确定结果读取由 `app/features/authorization/` 的模块测试覆盖。

Passkey 浏览器用例归入 `tests/e2e/passkey/*.spec.ts`，使用 `playwright.passkey.config.ts` 与 `--passkey` 选择，入口 `bun run test:browser:passkey` 在 `backend/` 中执行。该入口准备 `localhost` 来源、隔离 PostgreSQL/Mailpit、Go API 与 Nuxt 生产预览，并通过 Playwright 虚拟认证器执行真实 `navigator.credentials.create()`/`get()`。测试失败时保留 `test-results/passkey` 的 Trace 与录像；每次用例重置隔离库中的认证状态，不清理开发数据库。虚拟认证器结果不代表真实平台认证器验收。

两个认证入口默认自行构建。加 `--artifacts` 时直接使用同平台解包后的 `.output/` 与 `backend/bin/`，运行产物中的迁移、邀请和 API 命令，不重新构建。Passkey 入口可追加 `--shard=N/M` 运行指定分片，省略时运行全部用例。CI 在独立运行器执行 1A 和每个 Passkey 分片，分片间不共享数据库、邮箱或浏览器状态。只有失败时上传 Playwright 证据，保留 3 天。证据可能包含本次运行的短时测试值，不使用生产数据、凭据或邮箱。

## 注册表

Scope 为仓库相对路径，可含 `*` 通配符。Args 记录该范围固定的执行器参数，当前没有按范围追加的参数。Metadata 为逗号分隔的属性，含义见下一节。

| Scope | Level | Runner | Args | Metadata |
| --- | --- | --- | --- | --- |
| app/features/account/*.test.ts | module | bun-test | — | — |
| app/features/activity/*.test.ts | unit | bun-test | — | — |
| app/features/admin/*.test.ts | module | bun-test | — | — |
| app/features/authorization/*.test.ts | module | bun-test | — | — |
| app/components/about/*.test.ts | unit | bun-test | — | — |
| app/components/home/*.test.ts | unit | bun-test | — | — |
| app/data/terminal/*.test.ts | module | bun-test | — | — |
| app/features/auth/passkey/*.test.ts | module | bun-test | — | — |
| app/features/auth/session/*.test.ts | module | bun-test | — | — |
| app/features/context-menu/core/*.test.ts | unit | bun-test | — | — |
| app/features/context-menu/presentation/actions/*.test.ts | module | bun-test | — | — |
| app/features/context-menu/presentation/interaction/*.test.ts | module | bun-test | — | — |
| app/features/intro/core/*.test.ts | unit | bun-test | — | — |
| app/features/intro/presentation/*.test.ts | unit | bun-test | — | — |
| app/features/intro/rendering/environment/*.test.ts | unit | bun-test | — | — |
| app/features/intro/rendering/scene/*.test.ts | unit | bun-test | — | — |
| app/features/media/*.test.ts | unit | bun-test | — | — |
| app/features/tagline-flame/core/*.test.ts | unit | bun-test | — | — |
| app/features/tagline-flame/rendering/*.test.ts | unit | bun-test | — | — |
| app/features/terminal/branding/*.test.ts | unit | bun-test | — | — |
| app/features/terminal/commands/*.test.ts | module | bun-test | — | — |
| app/features/terminal/commands/session/*.test.ts | module | bun-test | — | — |
| app/features/terminal/core/*.test.ts | module | bun-test | — | — |
| app/i18n/*.test.ts | module | bun-test | — | — |
| app/utils/copyright.test.ts | unit | bun-test | — | — |
| app/utils/glass-motion.test.ts | module | bun-test | — | — |
| scripts/build/build-info.test.ts | unit | bun-test | — | — |
| scripts/build/portal-documents.test.ts | module | bun-test | — | isolated |
| scripts/deploy/backend-scope.test.ts | module | bun-test | — | isolated |
| scripts/deploy/combination.test.ts | module | bun-test | — | isolated |
| scripts/deploy/database.test.ts | module | bun-test | — | isolated |
| scripts/deploy/deployment.test.ts | module | bun-test | — | isolated |
| scripts/deploy/media.test.ts | module | bun-test | — | isolated |
| scripts/deploy/deploy-env.test.ts | module | bun-test | — | isolated |
| scripts/deploy/deploy-security.test.ts | module | bun-test | — | isolated |
| scripts/deploy/nitro-proxy.test.ts | unit | bun-test | — | — |
| scripts/deploy/oci-layout.test.ts | module | bun-test | — | isolated |
| scripts/deploy/portal-image.test.ts | module | bun-test | — | isolated |
| scripts/deploy/portal-runtime.test.ts | module | bun-test | — | isolated |
| scripts/deploy/package-retention.test.ts | module | bun-test | — | — |
| scripts/deploy/release.test.ts | module | bun-test | — | — |
| scripts/gates/quality-cli.test.ts | module | bun-test | — | isolated |
| scripts/gates/quality.test.ts | module | bun-test | — | isolated |
| scripts/gates/run-gates.test.ts | module | bun-test | — | isolated |
| scripts/tests/test-registry.test.ts | unit | bun-test | — | — |
| tests/e2e/site/*.spec.ts | system | playwright | — | browser, scene |
| tests/e2e/home/*.spec.ts | system | playwright | — | browser, scene |
| tests/e2e/intro/*.spec.ts | system | playwright | — | browser, scene |
| tests/e2e/terminal/*.spec.ts | system | playwright | — | browser, scene |
| tests/e2e/live/*.spec.ts | system | playwright | — | browser, live |
| tests/e2e/passkey/*.spec.ts | system | playwright | --config=playwright.passkey.config.ts | browser, passkey |
| tests/e2e/visual/*.spec.ts | system | playwright | — | browser, snapshot |

## 元数据

| 名称 | 含义 | 机械核对 |
| --- | --- | --- |
| browser | 需要生产构建与无头 Chromium | Runner 必须为 `playwright` |
| isolated | 每个用例写独立临时目录，不读写共享状态 | 范围内文件包含 `mkdtempSync(` |
| scene | 包含 `@cinematic` 用例；依赖 GPU 完整场景或首页入场在时间上稳定完成，推送门禁排除，由 `--scene` 计划在有 GPU 的本地环境运行 | 范围内文件包含 `@cinematic` |
| snapshot | 与图片基线比对，基线属于渲染它的机器 | 文件包含 `toHaveScreenshot(`，且基线目录含 PNG |
| live | 真实 Go、PostgreSQL、Mailpit、Nuxt 同源代理与浏览器联合验证，不进入普通分片 | 用例名称包含 `@live-auth` |
| passkey | 隔离 `localhost` 来源、虚拟认证器、真实 Go/PostgreSQL/Nuxt 的 Passkey 链路；使用独立配置，不进入普通分片和 1A 链路 | 用例名称包含 `@live-passkey` |

属性与文件内容双向核对：声明了属性却没有对应证据会失败，出现证据却没有登记属性同样失败。

## 执行

| 命令 | 计划 |
| --- | --- |
| `bun run test` | unit 与 module，先读取注册表生成文件清单 |
| `bun run check:tests` | 只运行注册表一致性检查 |
| `bun run test:e2e` | 生产构建后运行 system，排除 `@cinematic` |
| `bun run test:scene` | 生产构建后运行 `@cinematic`，设置 `XCA_CINEMATIC=1` |
| `bun run test:visual` | 生产构建后只运行 `snapshot` 范围 |
| `bun run test:browser`（在 `backend/` 中执行） | 隔离启动真实依赖与 Go API，执行 `--live` 范围并回收自身资源 |
| `bun run test:browser:passkey`（在 `backend/` 中执行） | 使用独立 `localhost` 来源、虚拟认证器与隔离数据库执行 `--passkey` 范围，并回收自身资源 |

`bun scripts/tests/test-plan.ts list <层级>` 只打印文件与命令，`run <层级>` 执行。`--shard=N/M` 传给 Playwright，用于 CI 分片；`--ignore-snapshots` 与 `--update-snapshots` 原样传给 Playwright。`--scene` 只选择带 `scene` 元数据的范围，`--snapshot` 只选择带 `snapshot` 元数据的范围，`--no-snapshot` 排除该范围。`--live` 只选择独立的真实认证链路用例。`--passkey` 只选择 Passkey 虚拟认证器用例，与 `live`、场景、图片和分片互斥。两个范围都不进入普通浏览器分片；各自的入口负责创建和回收临时依赖。

CI 工作流不单独书写计划路径，通过 `bun run test:ci`、`bun run test:scene:ci` 与 `bun run test:visual:ci` 调用同一入口，用 `--` 追加分片与基线参数。推送门禁只执行不依赖 GPU 的用例；`@cinematic` 用例由本地 `bun run test:scene` 在具备 GPU 的环境验收，托管运行器的结果不作为依据。

## 浏览器回归

浏览器回归的观测约定、运行要求与结果记录见 [浏览器回归](browser-regression.md)。

## 维护

新增测试文件放入已登记的范围即被登记；新增目录、层级或执行器时，先在本表增加一行，否则 `check:tests` 失败。删除测试文件后同步删除没有文件的表格行，或改由合法通配符覆盖。执行器与检查器共用 [注册表模块](../../scripts/tests/test-registry.ts) 的解析与核对逻辑，不维护第二份清单。

门禁分级、规模阈值与 CI 决策见 [工程质量规则](../architecture/engineering-quality.md)。
