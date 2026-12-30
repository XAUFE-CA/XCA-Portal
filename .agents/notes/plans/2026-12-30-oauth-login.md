# QQ、微信与 GitHub 登录接入计划

2026-12-30，方案草案。保留邀请制，先绑定后登录。门户作为 OAuth 客户端核实第三方身份，仍由 Go 签发门户会话。对外提供的 [OIDC 服务](../../../docs/architecture/oidc.md) 不变，三个平台不登记为门户的下游应用。

## 账户如何使用

| 场景 | 建议行为 |
| --- | --- |
| 首次绑定 | 用邮箱 OTP 登录，在个人中心“账号安全”选择平台。跳转前告知用途和读取范围，返回后显示当前门户用户名和平台，由本人确认绑定。 |
| 日常登录 | 在 [首页终端](../../../app/features/terminal/client-auth.ts) 执行 `login`，选择已启用的平台，授权成功后回到门户。已有会话不换号，邀请链接仍直接进入激活流程。 |
| 未绑定或账户不可用 | 不签发会话，统一提示“无法用此方式登录。请先用邮箱登录，在账号安全中检查绑定。”不暴露账户是否存在、是否停用或绑定归属，不自动发信。 |
| 更换或丢失第三方账户 | 通过邮箱 OTP 登录，确认解绑后才能重新绑定。无需访问原平台。平台暂停登录时仍可查看和解除绑定。 |

每个门户账户可同时绑定三个平台，每个平台最多一个账户。同一外部身份不能同时属于两个门户账户。禁止按邮箱、用户名、昵称或头像匹配，也不从第三方创建账户、激活邀请、修改资料或授予角色。成员资格和权限仍按 [账户规则](../../../docs/architecture/accounts.md) 判定。

绑定管理与“已授权应用”分开。首期不读取头像和昵称，不扩大登录权限来获取资料。后续头像选择遵循 [头像与封面分开处理](2026-12-24-image-uploads.md#头像与封面分开处理)，绑定不改变已有选择。

## 平台差异与提审条件

| 平台 | 服务端如何确认身份 | 上线前核对 |
| --- | --- | --- |
| QQ 互联网站应用 `qq` | 按 [授权码流程](https://wiki.connect.qq.com/使用authorization_code获取access_token) 换取令牌，调用 [OpenID 接口](https://wiki.connect.qq.com/获取用户openid_oauth2-0) 时指定 `fmt=json`，核对 `client_id` 后取 `openid`。使用 `AppID + openid`。 | 省略 `scope` 仍默认请求 `get_user_info`，不调用资料接口，不索取 QQ 号或 QQ 邮箱。核对备案、回调地址和受邀账户的审核路径。 |
| 微信开放平台网站应用 `wechat` | 按 [网站应用指南](https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_Login/Wechat_Login.html) 使用 `qrconnect` 和 `snsapi_login`。从服务端换码响应取 `openid`，使用 `AppID + openid`，不依赖 `unionid`。 | 按 [审核规范](https://developers.weixin.qq.com/doc/oplatform/Website_App/operation.html) 核实主体、备案、授权域名、网站应用和微信登录权限。覆盖电脑扫码和客户端快速确认。公众号内网页授权、小程序不共用此入口。 |
| GitHub OAuth App `github` | 使用专用应用，按 [Web 授权流程](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps) 强制 PKCE S256。每次换码后请求 `GET https://api.github.com/user`，取 [稳定数字 ID](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/best-practices-for-creating-an-oauth-app)，不用 `login`。 | 仅请求 [公开信息](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps)，不申请邮箱、仓库或组织权限。不复用曾请求更大权限的应用。 |

[QQ 审核规范](https://wiki.connect.qq.com/网站审核规范) 和 [入口规范](https://wiki.connect.qq.com/网站前端页面规范) 要求易于发现的标准标识。首页终端登录区提供可点击、可键盘操作的官方图标与文字，共用 `login` 的认证流程，不以纯文字命令代替。先向平台核实邀请制、先绑定后登录的审核方式。不为通过审核开放注册或绕过绑定。

微信拒绝授权时可能不回跳。浏览器返回后允许重新选择，不显示登录成功，不自动重新跳转。手机浏览器在同一设备上能否完成授权须真机验证，不把电脑扫码当作手机适配。无法使用时保留邮箱入口。

## 同源接口与跨页流程

建议在 [OpenAPI](../../../backend/api/openapi.yaml) 中定义 `/api/v1/auth/oauth` 下的接口。公开可用平台列表随现有登录能力查询返回，只反映部署开关。`GET /bindings` 仅向本人返回平台、绑定记录 ID、绑定时间和最近使用时间。三个开关独立，默认关闭。

1. `POST /{provider}/start` 明确区分登录和绑定。Go 检查登录时没有有效会话，绑定时验证本人会话、`X-XCA-Expected-User` 和近期邮箱 OTP。返回固定平台的授权地址，浏览器在当前标签页顶层跳转，不在门户加载平台脚本。
2. 为每次请求生成独立随机 `state` 和浏览器凭据。生产使用短时、仅限当前主机的 `Secure`、`HttpOnly`、`SameSite=Lax` Cookie。服务端按摘要关联平台、应用、用途、精确回调和过期时间，绑定另记发起账户和会话。流程上限建议 5 分钟，不延长原验证窗口。新流程使同一浏览器的旧流程失效。
3. `GET /{provider}/callback` 是跨站顶层返回，不依赖 `Origin` 验证身份。先核对平台、浏览器和 `state`，拒绝重复字段、过期、重放及同时包含 `code` 和 `error` 的响应。原子占用流程后再在数据库事务外换码，不持锁等待外站。结果不明不重试授权码。
4. 回调只登记短时结果，不签发门户会话、不绑定。用 `303` 清除查询参数，登录返回首页，绑定返回 `/account?section=security`。片段只带与浏览器关联的一次性随机句柄，读入后立即清除。拒绝任意返回地址。取消或失败不产生账户变更。
5. 返回后通过 [跨标签写入锁](../../../app/features/auth/session/write-coordination.ts) 提交同源 JSON `POST /finish`。登录复核仍为游客、账户启用且仍是原绑定，再消费结果和签发会话。绑定须本人确认，事务内再次检查原会话、账户、近期邮箱 OTP 和唯一约束。过期、退出、换号、解绑后重绑均不能沿用旧结果。
6. `POST /unbind` 按本人绑定记录 ID 操作，要求近期邮箱 OTP 和预期账户。解除映射、撤销经这条绑定签发的全部门户会话并记录变更，同一事务提交。沿用 [关联 OIDC 会话撤销](../../../backend/migrations/000008_oidc.up.sql)，保留邮箱和其他登录方式的会话。门户解绑不等于退出第三方平台或撤回其应用授权。

浏览器写请求按 [认证规则](../../../docs/architecture/backend.md) 检查唯一同源 `Origin`。离站期间不持有浏览器锁。登录完成使用新 `X-XCA-Auth-Operation` 和现有 `verify` 取消屏障。绑定管理也须处理响应丢失：取消先到则阻止提交，已提交的新绑定只补偿本次新增记录，解绑不得自动恢复。结果未确认前禁止后续身份写入，不靠自动重发恢复。

[现有 OIDC 返回逻辑](../../../app/components/home/useOidcLogin.ts) 等待本页登录完成，整页跳转后不能依赖原调用继续执行。发起时仅在门户内关联原请求句柄和浏览器，第三方不接收 OIDC 请求。只有本次登录成功且原交互仍有效才返回授权页，仍按原规则重新认证或确认。普通登录沿用 [首次填写资料](../../../app/plugins/profile-setup.client.ts) 规则，不能由其他标签页恢复的身份触发授权。

## 存储、访问与撤销

- PostgreSQL 分开保存绑定和短时流程。绑定记录使用独立 ID，对 `(provider, namespace, subject)` 和 `(user_id, provider)` 分别设置唯一约束。QQ、微信的 `namespace` 为对应 `AppID`，GitHub 为 `github.com`。解绑删除身份映射，新绑定生成新 ID。应用标识变更不得按相同昵称或邮箱迁移。
- 会话记录绑定来源 ID，扩展 `sessions.authentication_method` 为可区分的 `oauth_qq`、`oauth_wechat`、`oauth_github`。同步数据库约束、接口类型、[账户解析](../../../app/features/account/client.ts) 和双语显示。不能直接调用 [现有会话写入](../../../backend/internal/auth/session/session.go) 并传 `false`，该值会写成 `passkey`。
- 第三方登录不写 `otp_verified_at`，不能代替二次认证或 OIDC 重新认证。对外 `sub` 保持 `users.id`，不额外披露第三方标识，不把第三方登录标为 `otp` 或 `passkey`。
- 授权码、访问令牌和刷新令牌不入库、不进入前端状态。仅 Go 持有应用密钥和 PKCE 校验码。限制外站地址、重定向、超时和响应大小，按来源、平台及绑定账户限流。日志、错误和追踪不记录查询串、外站响应、Cookie、身份标识原文或密钥，尤其注意 QQ 和微信换码地址中的敏感参数。
- 按微信 [授权变更](https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_Login/authorization_change.html) 与 [消息推送](https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_Login/message_push.html) 单独接收平台通知，不接受浏览器会话作为证明。校验签名、应用和事件时序，去重后处理全部撤权或注销，删除对应映射并撤销关联会话。迟到通知不得删除重新授权后的新绑定。

## 实施与验收顺序

1. **登记应用，核实审核条件。** QQ、微信材料与 GitHub 开发并行准备。回调固定为 `PUBLIC_ORIGIN/api/v1/auth/oauth/{provider}/callback`，生产拟用 `https://portal.xcac.net`，不使用 API 主机。正式与测试应用、密钥和数据库分离。三个平台的实际审核状态与回调均未验证。
2. **先用 GitHub 验证完整流程。** 完成迁移、Go 认证与 HTTP 接口、终端登录、账号安全和会话展示。核对 [Nitro 代理](../../../server/utils/backend-proxy.ts) 和 [自托管代理](../../../deploy/nginx/portal.js)。后者当前会过滤新接口的 `Set-Cookie` 和 `Location`，只为发起、完成所需的 Cookie 和三个回调的同源 `303` 增加精确规则。验证 `no-store`、`no-referrer` 和查询脱敏。
3. **分别接入 QQ、微信。** 共用绑定、会话和取消逻辑。单独验证 QQ 的应用标识、官方入口和审核账户，微信的拒绝不回跳、扫码、快速确认和撤权通知。未核实两者的 PKCE 支持，不假设参数有效。按 [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700.html#section-2.1) 评估授权码注入风险，不能把 `state` 当作 PKCE 的等价替代。
4. **逐个平台启用。** 按 [发布核对项](../../../docs/architecture/site-shell/legal.md) 更新双语隐私政策、服务条款和授权提示，明确处理方、数据范围、保存与删除、跨境处理和退出差异。仅在对应平台通过审核、真实 HTTPS 回调与撤销验证后开放。关闭单个平台应阻止新发起和未完成的授权，不影响其他平台、邮箱恢复和本地解绑。

| 验收层级 | 通过条件 |
| --- | --- |
| Go 与 PostgreSQL | 并发争抢同一身份只有一个成功。回调重复、跨平台、换浏览器、换号、停用、授权超时、解绑竞争和迟到响应均不能误签会话。解绑只撤销对应来源。 |
| 浏览器与代理 | 从 [终端登录](../../../tests/e2e/site/auth-entry.spec.ts) 和 [个人中心](../../../tests/e2e/site/account-center.spec.ts) 覆盖中英文、键盘、窄屏、后退、刷新、多标签及响应丢失。验证邀请、首次资料、OIDC 返回和二次认证没有改变。 |
| 平台实测 | 三个平台分别用受控账户完成绑定、退出、再次登录、拒绝授权和解绑。核对 GitHub 改名或隐藏邮箱不影响身份，QQ 返回错误应用标识时拒绝，微信撤权通知重复或迟到时不误撤。自动化结果不替代平台验收。 |
