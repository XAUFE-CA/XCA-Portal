# 隐私政策与服务条款

Status: adopted

本文描述 `/privacy` 与 `/terms` 的内容来源、生效状态、源码职责与发布前核对项。站点框架见 [站点框架](README.md)，页脚见 [页脚](footer.md)。

## 路由与内容

| 路由 | 内容来源 |
| --- | --- |
| `/privacy` | [中文隐私政策](../../../content/pages/legal/privacy/zh-CN.md) 与 [英文隐私政策](../../../content/pages/legal/privacy/en.md) |
| `/terms` | [中文服务条款](../../../content/pages/legal/terms/zh-CN.md) 与 [英文服务条款](../../../content/pages/legal/terms/en.md) |

[正文构建脚本](../../../scripts/build/portal-documents.ts) 校验 `document`、`locale`、`title`、`description`、`updated` 与 `status`。页面使用正文中的 `updated` 作为修订日期，不另设版本号。`status` 为 `draft` 时显示草案提示，为 `effective` 时声明生效。

## 源码职责

| 位置 | 职责 |
| --- | --- |
| [privacy.vue](../../../app/pages/privacy.vue)、[terms.vue](../../../app/pages/terms.vue) | 路由组合 |
| [useLegalDocument.ts](../../../app/composables/useLegalDocument.ts) | 按语言查询、设置 SEO、处理 404 与错误文本 |
| [LegalDocument.vue](../../../app/components/legal/LegalDocument.vue) | 标题、修订日期、草案提示与 Markdown 正文 |
| [legal.css](../../../app/assets/css/legal.css) | 阅读宽度、标题、列表与表格样式 |

## 内容边界

隐私政策只描述当前实现能够证明的处理活动：公开浏览与运行日志、账户与认证、个人资料、成员与部门、角色分配与操作审计、浏览器存储、邮件投递、终端输入、统一身份授权与外部资源请求。正文使用两级编号：一级为 `1.`，二级为 `1.1`；中英文保持相同章节与编号。正文前的 TL;DR 通过 MDC 的 `ui-card` 映射到 Neoverse-UI 的 `UiCard`，使用实体材质及组件默认样式，默认展开，不参与正式条款编号；摘要与正文在同一内容文件维护，修改条款时同步核对两种语言。

服务条款覆盖公开页面、终端、邀请账户、个人中心、管理后台、成员与权限以及统一身份授权。统一身份描述为门户向经审核登记的接入应用提供 OIDC 授权，不把应用登录等同于成员资格或系统权限，也不宣称门户接受第三方 OIDC 账户登录。Passkey 与 OIDC 是否启用取决于部署配置；文本按能力与部署条件描述，启用时以界面显示为准。

## 发布前核对

- 以双语正文为准，核对运营主体、联系方式、个人信息请求和账户注销渠道，以及日志与备份的实际保留期限。
- 对照 [个人资料的可见范围](../accounts.md#接口与数据边界)，区分授权管理人员可见的名单和公开页面、投影、导出及 OIDC 声明。不得用公开展示名代替真实姓名。
- 核对境外字体与资产请求的接收方、处理地点、合法依据与跨境处理安排。首屏自动加载不代表已取得单独同意。
- 启用 OIDC 时，按 [OIDC 运维说明](../oidc-operations.md) 核对 Issuer、客户端、密钥、后通道退出与代理日志。
- 同步中英文编号、`updated`、`status` 与 [页脚浏览器回归](../../../tests/e2e/site/site-footer.spec.ts)。改为草案时移除页脚入口。

## 验证

修改法律文本或页面后运行 `bun run format:check`、`bun run check:docs`、`bun run check:budgets`、`bun run typecheck` 与 `bun run build`。浏览器检查 `/privacy` 与 `/terms` 的中英文、简明摘要、修订日期、表格换行、404 与页脚入口。
