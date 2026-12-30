# 站点框架

Status: adopted

- 全站交互：[导航与偏好控件](navigation.md)、[页脚](footer.md)、[上下文菜单](context-menu.md)、[过渡与层级](transitions.md)。
- 页面内容：[入场场景](../intro-scene.md)、[关于学社](about.md)、[法律文本](legal.md)。
- 开发与维护：[共享 UI 依赖](../engineering-quality.md#共享-ui-依赖)、[翻译规则](../../terminology/translation.md)。

## 页面与内容来源

| 路由 | 内容来源 |
| --- | --- |
| `/` | 首页组合；副标题轮播语句来自 `app/data/hero-subtitles.json` |
| `/about` | [中文 Markdown](../../../content/pages/about/zh-CN.md) 与 [英文 Markdown](../../../content/pages/about/en.md)，含正文、SEO 与横幅元信息 |
| `/showcase` | [中文 Markdown](../../../content/pages/vibe/zh-CN.md)、[英文 Markdown](../../../content/pages/vibe/en.md) 与 [作品分类](../../../content/vibe/catalogue.yml) |
| `/showcase/submit` | 填写并预览新作品；从“我的投稿”进入时编辑指定作品 |
| `/account?section=submissions` | [我的投稿](../accounts.md#个人中心)，查看审核进度、管理本人作品和回收站 |
| `/activities` | [活动中心](../activities.md)，按可见性提供活动信息和报名入口 |
| `/account` | [个人中心](../accounts.md#个人中心)，仅在浏览器确认登录后读取本人资料 |
| `/admin` | [管理后台](../admin.md#管理模块)，按权限提供管理入口 |
| `/admin/gallery-reviews` | 仅供内容管理员审核、下架及永久删除符合条件的[创意大厅作品](../backend.md#创意大厅) |
| `/privacy`、`/terms` | [隐私政策与服务条款的双语正文](legal.md#路由与内容) |

旧入口 `/vibe` 与 `/vibe/submit` 分别跳转到 `/showcase` 与 `/showcase/submit`。

整页加载失败时，门户显示终端回显、点阵状态码和对应说明，保留语言与主题设置。所有错误页都提供“返回首页”。401 提供登录入口，403 提供个人中心入口，404 和 501 可前往活动中心，超时或服务暂不可用时可手动刷新。未单独配置的 4xx 和 5xx 保留原状态码，分别显示请求错误和服务错误说明。

错误页不显示原始异常、堆栈或请求地址，不自动重试。页面内的表单和内容加载提示仍由各页面处理。请求未到达 Nuxt 时，浏览器或网关直接返回的错误不经过门户错误页。

登录后主导航在末尾追加“个人中心”标签。未登录时直接访问 `/account`，页面提供首页终端登录入口。

导航和终端跳转使用同一份路由配置。路由和数据调整时同步更新此表。

未确认时，使用默认布局的页面在打开或刷新时显示预览说明，提供学社群反馈提示和 GitHub Issue 入口，首页在入场结束或跳过后显示。确认、按 Escape 或点击遮罩关闭后在浏览器本地记录当前中英文文案的修订摘要，此后刷新、重新访问、站内切页和重播入场均不重复显示，公告文案变化后重新显示一次。关闭时保持弹窗挂载以播完共享出场动效，手机宽度改用轻微上浮与淡入替代缩放弹出，避免整宽面板突兀弹入。

## 源码职责

| 位置 | 职责 |
| --- | --- |
| [default.vue](../../../app/layouts/default.vue) | 页顶、页面容器与页脚组合 |
| [error.vue](../../../app/error.vue)、[状态配置](../../../app/config/errors.ts)、[点阵数字](../../../app/components/error/ErrorCode.vue) | 整页错误的说明、回显代号和恢复操作，文案见 [双语资源](../../../app/i18n/locales/) |
| [SitePreviewNotice.vue](../../../app/components/site/SitePreviewNotice.vue) | 门户预览说明与问题反馈入口 |
| [about.vue](../../../app/pages/about.vue)、[AboutSection.vue](../../../app/components/about/AboutSection.vue) | 按语言查询 Markdown、设置 SEO，组合玻璃卡片与主题横幅；查询失败时在站点外壳内呈现降级状态，保留导航 |
| [privacy.vue](../../../app/pages/privacy.vue)、[terms.vue](../../../app/pages/terms.vue)、[useLegalDocument.ts](../../../app/composables/useLegalDocument.ts) | 组合法律文本路由，按语言查询 Markdown、设置 SEO 与 404 |
| [LegalDocument.vue](../../../app/components/legal/LegalDocument.vue) | 法律文本标题、修订日期、状态提示、加载骨架与 Markdown 正文 |
| [SiteHeader.vue](../../../app/components/site/SiteHeader.vue) | 响应式导航、菜单与滚动定位 |
| [SiteHeaderNavigation.vue](../../../app/components/site/SiteHeaderNavigation.vue) | 导航项展示与跳转事件；已登录时追加个人中心标签并交给共享出现动效入场 |
| [SiteHeaderPreferences.vue](../../../app/components/site/SiteHeaderPreferences.vue) | 语言、主题分段控件 |
| [useAuthStatus.ts](../../../app/composables/useAuthStatus.ts) | 顶栏订阅共享会话快照，得出是否显示个人中心标签 |
| [SiteIcon.vue](../../../app/components/site/SiteIcon.vue) | 门户图标数据与 morphicons Vue 适配，统一线宽、连续变形和减少动态效果偏好 |
| [site.ts](../../../app/config/site.ts) | 标识、路由、导航与主题选项 |
| [useSiteTheme.ts](../../../app/composables/useSiteTheme.ts)、[useSiteLocale.ts](../../../app/composables/useSiteLocale.ts) | 主题与语言的公共状态 |
| [glass.client.ts](../../../app/plugins/glass.client.ts) | 唯一共享 Glass Renderer 的挂载、刷新与销毁 |
| [view-transition.client.ts](../../../app/plugins/view-transition.client.ts) | 路由视图过渡的共享节奏标记 |
| [portal-documents.ts](../../../scripts/build/portal-documents.ts)、[文档接口](../../../server/api/documents/) | 构建时校验并解析仓库内 Markdown，保留 MDC 与 Shiki 高亮，编入 Nitro；每份文档一次返回两种语言，不依赖 SQLite、运行时解析器或可写磁盘 |
| [大厅内容接口](../../../server/api/documents/vibe.get.ts) | 返回构建期校验的作品分类与双语页面信息，供大厅、作品提交页和后台审核页共用 |
| [SiteFooter.vue](../../../app/components/site/SiteFooter.vue) | 全站页脚：联合标识与标语、版权与作者署名、源码与文章许可、ICP 备案号、共享库署名与构建提交链接 |
| [build-info.ts](../../../scripts/build/build-info.ts) | 构建期读取 Git 提交并生成 commit 链接，无 Git 时按 CI 环境变量降级 |
| [copyright.ts](../../../app/utils/copyright.ts) | 版权年份区间规则 |
| [context-menu/](../../../app/features/context-menu/index.ts) | 上下文菜单负责区域监听、菜单项内容与复制反馈。面板由共享 `UiContextMenu` 绘制 |

## 验证

浏览器回归入口为 `tests/e2e/site/` 下的 `site-footer.spec.ts`、`site-footer-links.spec.ts`、`mobile-header.spec.ts`、`locale.spec.ts`、`scrollbar.spec.ts`、`neoverse-integration.spec.ts`、`preferences-refresh.spec.ts`、`header-edge-rim.spec.ts`、`header-layout-motion.spec.ts`、`about-skeleton.spec.ts`、`about-layout-reveal.spec.ts`、`site-transitions.spec.ts` 与 `route-interruptions.spec.ts`。覆盖导航及设置可达性、宽度变化、语言刷新、焦点恢复、主题与玻璃降级，以及顶栏底部圆角、玻璃边缘与外阴影、关于页分层破框与滚动渐出、内容加载骨架的状态与几何。个人中心标签的出现与消失由 `account-navigation.spec.ts` 覆盖。

偏好刷新回归逐帧检查服务端首屏与水合期间的选择与几何。过渡回归检查路由只截取正文、主题快照的反向接续、语言的共享淡化，以及控件伸缩期间的中间几何。

路由中断回归检查反向导航的实际画面、未完成的正文查询和被取消的快照。路由过渡回归检查来源页滚动后的快照几何与淡出终点帧，确认两侧画面停在各自页顶且旧快照不会在结束帧恢复不透明。它同时断言语言宽度动画期间只在进入快照的截取窗口暂停页头背景采样并保持底面不透明，快照就绪后恢复，退出快照与导航加载保持实时采样，普通路由不暂停。

整组导航回归使用真实鼠标切换中英文，按同一进度推进全部宽度动画，检查标识外壳起点、单向伸缩、终点及恢复自动宽度后的几何，防止越界回弹，并确认主导航在每个进度都停在顶栏中线上。减少动态效果时不启动视图过渡。层级回归在短视口滚动到底，检查终端卡片与页头重叠处命中页头。检查方式见 [工程质量规则](../engineering-quality.md#分级与执行责任)，检查结果与图片验收分别记录。
