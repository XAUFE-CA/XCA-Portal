# XCA Portal 文档索引

Status: adopted

首次运行门户见 [项目说明](../README.md)。排查线上问题或准备发布时，先按 [部署手册](../deploy/README.md) 选择目标环境，不要照搬本地开发命令。

## 页面与交互

| 任务 | 文档 |
| --- | --- |
| 查找路由、页面正文、导航和页脚 | [站点框架](architecture/site-shell/README.md) · [法律文本](architecture/site-shell/legal.md) |
| 调整首屏加载、跳过或重播 | [首页入场](architecture/home-intro.md) · [入场场景](architecture/intro-scene.md) |
| 维护终端命令、会话和内置文件 | [终端扩展接口](architecture/terminal-extending.md) |
| 排查滚动、玻璃边缘和视图过渡 | [页面过渡与层级](architecture/site-shell/transitions.md) |
| 修改双语文案或字体 | [术语表](terminology/terms.md) · [翻译规则](terminology/translation.md) · [字体与资产](architecture/fonts.md) |

## 账户与业务

| 任务 | 文档 |
| --- | --- |
| 配置后端、调试登录或核对接口字段 | [Go 后端](architecture/backend.md) · [OpenAPI](../backend/api/openapi.yaml) |
| 区分用户名、真实姓名、成员资格和部门 | [账户、成员与个人中心](architecture/accounts.md) |
| 查询成员统计、邀请、角色与审计 | [管理后台](architecture/admin.md) · [全局角色与权限](architecture/authorization.md) |
| 管理活动、报名、签到与投影 | [活动中心与 XCA Pulse](architecture/activities.md) |
| 核对创意大厅投稿和审核资格 | [创意大厅](architecture/backend.md#创意大厅) |
| 接入应用或配置客户端和密钥 | [OIDC 协议](architecture/oidc.md) · [OIDC 运维](architecture/oidc-operations.md) |

## 检查与发布

- [工程质量规则](architecture/engineering-quality.md) 说明检查范围和规模限制。用例归属和执行入口见 [测试注册表](testing/README.md) 与 [浏览器回归](testing/browser-regression.md)。
- [部署架构](architecture/backend-deployment.md) 说明环境隔离和升级条件。实际操作按 [首次部署](../deploy/runbooks/first-deployment.md)、[日常更新](../deploy/runbooks/updates.md) 或 [正式环境升级与恢复](../deploy/runbooks/production.md) 执行。
- [架构决策](adr/) 记录方案取舍。标为 `historical` 的文档仅供追溯，现行行为以对应专题为准。新增文档见 [文档结构与写作规范](AGENTS.md)。
