# 翻译规则

Status: adopted

适用范围：产品界面、终端文案与内容文件的中英文本。`docs/` 目前只维护中文，不提供英文对照。

## 界面与终端文案

[语言目录](../../app/i18n/catalogs.ts) 按模块合并 `zh-CN` 和 `en` 资源。每个模块的键和插值参数必须一致。新增或修改文案时同步两种语言，不在不同模块重复定义同一键。

| 内容 | 维护位置 |
| --- | --- |
| 通用界面、无障碍标签、首页 SEO 与终端提示 | [通用资源](../../app/i18n/locales/) |
| 管理后台框架、成员、邀请、角色与操作审计 | [管理资源](../../app/i18n/admin/) |
| 活动中心、活动管理与现场签到 | [活动资源](../../app/i18n/activity/) |
| Markdown 页面的正文、SEO 与横幅替代文本 | [页面内容](../../content/pages/) |

- 页面使用 `useSiteLocale().t()`，终端命令使用 `ctx.t()` 并通过 `summaryKey`、`usageKey` 提供帮助文案，不在组件硬编码文字。
- 语言选择保存在 `xca-locale` Cookie。默认中文，无效值回退中文，服务端首屏按已选语言渲染。
- 切换语言保留终端目录、输入草稿和命令历史。已有命令结果保留执行时的语言，新命令按当前语言执行。

## 内容文件

- `app/data/hero-subtitles.json` 按语言维护首页副标题轮播语句，是副标题文案的唯一来源，不携带强调标记。
- `app/data/terminal/manifest.ts` 维护虚拟工作区结构与文件清单，双语正文按语言分别存放于 `app/data/terminal/files/`，不区分语言的正文只有一份。成对正文按行对应：两种语言的行数、行类型、插值占位符与 `export` 指令逐行一致，段落不硬换行，折行由终端完成。译文基线记录在 `app/data/terminal/translation-baseline.json`，任一侧改字都会失配；完成翻译后运行 `bun run texts:stamp` 重新登记。
- 关于学社、创意大厅和法律文本按主题维护 `zh-CN.md` 与 `en.md`。构建时校验页面元信息，路由和正文位置见 [站点框架](../architecture/site-shell/README.md#页面与内容来源)。
- 页面按 `useSiteLocale().locale` 选取正文，服务端首屏与客户端切换使用同一语言状态。修改标题、章节、段落、链接和页面元信息只需修改对应 Markdown，不调整 Vue。

## 术语对应

- 译名以 [terms.md](terms.md) 为唯一来源。概念按中文规范词（如“会话”），代码类名保留英文（如 `Session`），材质名中英固定对应（极光玻璃 ↔ Aurora Glass）。
- 角色与角色组共用 [术语表](terms.md#术语表) 的中英名称。角色管理员只用于单项角色，授予全部角色时写全局管理员。邀请确认、详情与历史按实际角色集合展示，不把角色组当作独立角色，也不把旧邀请标为现行角色组。
- 缩写在两种语言中都写缩写，不展开全称。
- 中文文案用全角标点并遵循汉字间距规则，英文文案用半角标点，数字一律半角。

## 验证

- `bun test app` 覆盖 locale 键与插值一致性、终端成对正文的结构与译文基线（`app/data/terminal/text-sync.test.ts`），以及首页字标粒子几何（`app/components/home/particle-title.test.ts`）。
- 双语 E2E 覆盖切换、刷新、服务端渲染与虚拟文件读取（见 `tests/e2e/`）。
- 文档侧运行 `bun run format:check`、`bun run check:docs` 与 `bun run check:budgets`。
