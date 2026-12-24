# 门户图片入口核查与上传设计（2026-12-24）

Status: implemented locally, production verification pending

## 实施记录（2026-12-24）

以 `56f2642` 及本地后续变更为基线。作品和活动共用 [浏览器处理](../../../app/features/media/)、[Go 媒体服务](../../../backend/internal/media/) 与项目独立的 Docker 私有卷。新上传由 Go 重编码为 WebP。旧路径只读，兼容活动原值回传和作品原请求重放。不提供本机持久化投稿或对象存储回退。保留品牌资产、预设头像、主讲人文字头像与 Pulse 本机扫码。

[现行接口](../../../docs/architecture/backend.md#封面上传与读取) 与 [更新手册](../../../deploy/runbooks/updates.md) 记录容量、权限、配对备份、隔离恢复和开关策略。上线顺序允许门户先更新。后端发布后执行 `xca update`，默认不开启上传。预览环境完成代理与权限验收后按用途执行 `xca uploads`。

沿用此前 69 项定向验证作为基线。本轮另验证受影响的站点用例 25 项、真实后端浏览器用例 10 项、Go 集成及 [Docker 隔离恢复演练](../../../scripts/deploy/media-drill.mjs)。尚未操作正式环境，发布签名、实际代理限制、磁盘与生产数据须在部署时复核。

以下保留 `fd7f15f` 调研时的历史提案与原始验证范围。未采用的接口、存储建议和当时的文件状态仅供追溯。

## 已确认的范围（2026-12-24）

首版图片上传仅覆盖创意大厅作品封面和活动封面。个人头像和主讲人照片暂不开放上传。个人头像保留站内预设，待支持绑定 QQ、GitHub 后再由本人选择来源。活动主讲人使用 [文字头像规则](#头像与封面分开处理)。

## 封面上传提案

选择封面时只在本机预览，提交时由 Go 校验、重编码并写入私有对象存储，业务记录只引用图片标识。**上传成功不改变公开范围。**

以作品封面为例，投稿后只有作者和审核人能看。审核通过后访客可看，下架后访客再打开同一地址得到 `404`。三个阶段使用同一份文件，读取权限随作品状态变化。

核查基于 `main` 的 `fd7f15f`。下文的接口、存储方案、配额和保留时间均为提案。仓库没有可直接使用的图片存储配置，未核验线上资源，未更改运行行为。

## 入口核查

| 入口 | 当前行为与依据 | 建议 |
| --- | --- | --- |
| 创意大厅 `/showcase/submit` | [投稿表单](../../../app/features/vibe-hall/VibeSubmission.vue) 默认只收 `/vibe-thumbnails/` 下的路径。[Go 校验](../../../backend/internal/gallery/project.go) 检查格式和长度，不检查文件存在。当前 [静态目录](../../../public/vibe-thumbnails/) 只有 4 张页首插画 | 优先替换手填路径，封面仍可选。待审核的图片不能放入公开目录 |
| 本地评审 | 旧版选图后存入 IndexedDB（相关模块已移除）。[普通浏览器测试](../../../playwright.config.ts) 开启此模式，[应用默认关闭](../../../nuxt.config.ts) | 共用预览。本地评审不上传，正式模式不自动导入旧文件 |
| 作品展示与审核 | [卡片](../../../app/features/vibe-hall/ProjectCard.vue)、[投稿预览](../../../app/features/vibe-hall/VibeSubmitPreview.vue)、[审核页](../../../app/features/vibe-hall/GalleryReviews.vue) 已显示缩略图。“我的投稿”和 [详情弹窗](../../../app/features/vibe-hall/ProjectDetails.vue) 没有封面 | “我的投稿”补缩略图，详情和审核展示完整封面 |
| 活动封面 | [活动模型](../../../backend/internal/activity/domain/model.go) 与 [数据库](../../../backend/migrations/000010_activities.up.sql) 已有 `cover_url`，接受符合规则的 HTTPS 或 `/activities/`、`/brand/` 路径。[两个保存入口](../../../app/features/activity/editor.ts) 只回传原值。编辑弹窗没有选图，列表和详情没有渲染 | [基本信息](../../../app/components/activity/ActivityFormDialog.vue) 增加单图。接入 [活动列表](../../../app/components/activity/ActivityCenterView.vue)、[详情](../../../app/components/activity/ActivityDetailView.vue) 和管理预览，保留无图布局 |
| 个人头像 | [资料表单](../../../app/components/account/AccountProfileForm.vue) 仅编辑 5 种 `avatar_style`，初始化时隐藏。[身份卡](../../../app/components/account/AccountIdentity.vue) 使用预设，[侧栏和抽屉](../../../app/components/account/AccountShell.vue) 与 [后台概览](../../../app/components/admin/OverviewScreen.vue) 由姓名生成头像 | 保留预设，日后支持账户绑定时再提供头像来源选择 |
| 活动主讲人 | [主讲人编辑器](../../../app/components/activity/ActivitySpeakersFields.vue) 只在编辑期间暂存成员编号。[接口](../../../backend/api/openapi.yaml) 的 `ActivitySpeaker` 只保存姓名、角色和简介 | 保留文字头像，不按姓名匹配账户 |
| 活动介绍、回顾与资料 | [Markdown 解析器](../../../app/features/activity/markdown.ts) 没有图片节点，`![说明](地址)` 解析为感叹号和链接。[资料列表](../../../app/components/activity/ActivityResourceList.vue) 展示链接 | 配图另行扩展，资料继续只收链接。不得把任意外链转换为自动加载的图片 |
| XCA Pulse | [扫码器](../../../app/components/activity/PulseScanner.vue) 在本机解码相机画面或图片，只把识别结果送入签到流程。[投影二维码](../../../app/components/activity/PulseQRCode.vue) 由程序生成 | 保留本机处理，不上传或存档 |
| 维护者资产 | [关于学社横幅](../../../docs/architecture/site-shell/about.md) 由双语正文引用组织资产。[图片转发](../../../server/routes/media/remote.get.ts) 只为复制两张横幅服务。标识、页首插画、图标、入场天空和 [终端背景](../../../docs/architecture/terminal-extending.md) 由仓库或受信配置维护 | 保持现有维护方式，不接收用户上传 |

## 头像与封面分开处理

个人头像保留 `avatar_style`。日后支持绑定 QQ、GitHub 时，由本人在站内预设和已绑定来源中选择。两者均已绑定时可在 QQ 与 GitHub 之间切换，新绑定不自动覆盖当前选择。获取失败时临时显示预设，解绑当前来源时恢复预设。个人选择不自动用于活动主讲人或 [OIDC 声明](../../../docs/architecture/oidc.md)。

主讲人信息保存后无法区分外部主讲人和从成员中选择的主讲人。两者统一使用下表的文字规则，[活动详情](../../../app/components/activity/ActivityDetailView.vue) 和 [管理预览](../../../app/components/activity/ActivityAdminContent.vue) 保持一致。`UiAvatar` 的 `name` 保留全名，用 `fallback` 指定头像文字，旁边仍显示全名。无需新增接口或数据字段。

| 姓名 | 头像文字 | 规则 |
| --- | --- | --- |
| 张晓明、欧阳小雨 | 晓明、小雨 | 3–4 个汉字取末两字 |
| 王静、周 | 王静、周 | 1–2 个汉字保留全名 |
| Ada Lovelace、Alice | AL、AL | 拉丁字母姓名沿用组件默认缩写 |

姓名先去除首尾空白，按完整字符取字。职称放入角色字段，避免头像变成“教授”。其他格式沿用组件默认规则。

## 选择、预览和提交

复用 `@neoverse-ui/vue@0.6.1` 的 `UiFileUpload` 和 `UiImagePreview`。`app/features/media/` 负责选图和编码，业务模块负责草稿与提交。

| 用途 | 提交前看到的效果 | 建议传输上限 |
| --- | --- | --- |
| 作品封面 | 16∶9 完整封面，同时标出 [宽屏 8∶3、窄屏 16∶9](../../../app/features/vibe-hall/vibe-hall-layout.css) 的可见区域。居中裁切时宽屏保留中间约三分之二的高度 | 1280 × 720，768 KiB |
| 活动封面 | 16∶9，列表与详情采用相同取景。时间、地点等必要信息仍写入文字字段 | 1600 × 900，768 KiB |

1. 支持按钮点选、拖放或在选图区粘贴单图。沿用 5 MiB 选图上限和 PNG、JPEG、WebP、AVIF 格式，建议解码前限制在 2400 万像素以内。不支持时提示改用 JPEG、PNG。
2. 校正方向，按比例取景，支持键盘移动、缩放和重置。小图不放大。透明图保留 PNG，照片输出 JPEG。超限时调整质量或缩小尺寸。透明转实色须确认。动态图只取静态帧，预览显示实际结果。
3. 表单校验通过后依次显示上传、保存、成功或待审核状态。进度不可测时不显示百分比。选图失败不得静默改交旧图或无图。保存成功才替换原记录。
4. 上传和保存前分别 [核对账户](../../../app/features/vibe-hall/gallery.ts)。换图、取消、卸载时中止旧请求，忽略迟到结果，释放对象地址。新建活动沿用同账户内存草稿。退出、换号或失权清空文件和预览。正式模式不持久化本机文件。
5. 保存失败保留表单和有效图片标识，允许修正或移除后再提交。结果未知时先读回核对，不自动重发。同步中英文提示和替代文本，验证键盘、触屏、窄屏和减少动态效果。

## 同源传输与后端处理

浏览器通过 `/api/v1/` 发送处理后的二进制正文。[Nitro](../../../server/utils/backend-proxy.ts) 只转发，Nginx 校验代理来源，Go 负责业务、文件和读取权限。图片与原有 JSON 表单分开发送。禁止把文件编码进 JSON、提交远程下载地址或让浏览器指定对象键。

[正式](../../../deploy/nginx/api.xcac.net.conf.template) 和 [预览](../../../deploy/nginx/api.xca.shenshijun.space.conf.template) 模板限制请求体为 `1m`，[Go 默认值](../../../backend/internal/config/config.go) 为 1 MiB。[活动接口](../../../backend/internal/httpapi/activityhttp/handler.go) 还限制在 128 KiB 以内。单图压缩后独立上传能保留现有限制。代理超时为 15 秒，Go 依赖默认超时为 2 秒，读取请求体、处理图片和访问依赖需要分别计时。

原图留在本机。Go 只存重新编码的成品，浏览器不接触存储凭据。取图经 Go，需测量列表并发、流量和延迟。若要保留高清原件或批量上传，再评估短期授权直传与隔离复验。`public/`、Nitro 构建产物和 [只读 API 容器](../../../deploy/compose.yaml) 不存用户文件。

### 建议接口

路径均相对 `/api/v1`。`uploadId` 是浏览器为一次选图生成的随机 UUID，`image_id` 由 Go 生成。二者都不能代替授权。上传请求编号与作品投稿的 `requestId` 独立。

| 方法与路径 | 输入与结果 |
| --- | --- |
| `PUT /media/uploads/{purpose}/{uploadId}` | 用途限 `gallery-thumbnail` 和 `activity-cover`，分别用于投稿和新建活动。正文只接受 `image/jpeg` 或 `image/png` |
| `PUT /media/uploads/activity-cover/{activityId}/{uploadId}` | 既有活动必须使用此路径，后端把目标限定为该活动。只允许可编辑该活动的操作者 |
| `GET /media/uploads/{uploadId}` | 本人核对处理结果、是否已绑定、有效期。处理中返回 `202` 和 `Retry-After`，就绪返回图片标识及尺寸，不返回存储地址 |
| `DELETE /media/uploads/{uploadId}` | 本人放弃尚未绑定的图片，成功返回 `204`。已绑定返回 `409`，后续删除通过业务操作处理 |
| `GET /media/images/{imageId}` | 按下表复核业务记录，返回处理后的图片。未绑定、无权、过期、已删除或不存在统一返回 `404` |

同账户同编号首次成功返回 `201`，相同目标、用途和字节重放返回 `200` 与原回执，处理中返回 `202`，冲突或已过期返回 `409`。换图或重新裁切生成新编号。

```json
{
  "image_id": "1d797d86-108d-4da8-899d-bf672c161090",
  "state": "ready",
  "width": 1280,
  "height": 720,
  "bytes": 184320,
  "content_type": "image/jpeg",
  "expires_at": "2026-12-24T05:00:00Z"
}
```

### Go 处理顺序

1. 在 [Go 路由](../../../backend/internal/httpapi/router.go) 单列 `mediahttp`。写入核对唯一且匹配的 `Origin`、有效会话和 `X-XCA-Expected-User`。账户取自会话，预期账户只用于拒绝错号请求。按用途预检权限。现有 Nitro 与两个 Nginx 模板已转发这些头，投稿和活动服务端也需在绑定时核对预期账户。
2. 建议每账户每 10 分钟最多新上传 10 次，同时最多 3 个未绑定任务。另限可信来源和全站字节数，超限返回 `429` 和 `Retry-After`。按容器默认 256 MiB 内存，先限制每进程同时解码 2 张，压测后调整。
3. 校验 `Content-Length` 并用 `http.MaxBytesReader` 限制实际字节，取用途上限和服务配置较小值。拒绝空文件、混淆格式、SVG、动画容器、非预期编码和多文件。按文件签名、声明类型、`image.DecodeConfig` 及完整解码交叉核对，先限制宽、高、总像素和比例，再分配像素缓冲。忽略原始文件名，不接受客户端摘要作为验证结果。
4. 计算输入摘要，短事务预占上传编号和配额。并发同编号只准一个处理者。`internal/media` 使用 Go 标准库解码并重新编码，去除定位、拍摄设备和附加数据。复核输出类型、尺寸和字节上限。无需改变 [静态构建](../../../backend/Dockerfile) 的 `CGO_ENABLED=0`。约束依据见 [OWASP 文件上传指南](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html) 与 [Go 图片解码安全说明](https://pkg.go.dev/image#hdr-Security_Considerations)。
5. 以服务端生成且不可覆盖的对象键写入私有存储，确认成功后在短事务内复核操作者和处理状态，再标记就绪。读请求体、解码和访问对象存储期间均不占用业务行锁。若用户已取消或权限失效，丢弃结果并安排删除。
6. 沿用 `error.code`。`400` 参数错误，`401` 未登录，`403` 失权，`413` 超限，`415` 格式错误，`422` 解码或尺寸不合格，`503` 依赖不可用。前端兼容代理的非 JSON 错误。

## 绑定、读取与撤回

### 数据与事务

在 [现有迁移](../../../backend/migrations/) 之后追加迁移。核查时最新版本为 `000020`，实施时重新确认编号。不要改写历史迁移。

| 记录 | 建议字段与约束 |
| --- | --- |
| `media.images` | `id`、`owner_id`、`upload_id`、`purpose`、可空的 `target_activity_id`、输入摘要、对象键、成品类型、宽高、字节数、处理状态、创建和过期时间。`(owner_id, upload_id)` 唯一，对象键唯一。按状态和到期时间建清理索引 |
| `gallery.projects.thumbnail_image_id` | 可空、唯一、外键。原 `content.thumbnail` 只保留旧的静态路径，禁止与新引用并存。作品内容和封面随投稿固定，审核只改状态 |
| `activities.cover_image_id` | 可空、唯一、外键。与旧 `cover_url` 互斥。替换或移除与活动版本一起提交 |
| `media.deletions` | 记录待删对象键、最早执行时间、尝试次数和下次处理时间。对象键唯一，重复删除已不存在的文件视为成功 |

图片状态为 `processing → ready → bound → deleting → deleted`。失败、放弃或过期可提前转入 `deleting`。绑定后不可覆盖或转绑。公开性由业务实时决定。删除文件后仅保留审核与去重必需的元数据。

在原授权事务中，按既有锁顺序取得业务锁后再锁图片行，复核权限、本人、用途、目标及有效期。条件更新 `ready → bound`，只允许成功一次。引用、版本、审计和旧图清理任务同事务提交。失败保留旧图，新图到期前可重试。

| 业务写入 | 具体改动 |
| --- | --- |
| `POST /gallery/projects` | [有效成员](../../../backend/internal/authorization/gallery.go) 在 `GallerySubmission` 顶层可传 `thumbnailImageId`。与 `project.thumbnail` 互斥。先按作者和 `requestId` 核对已提交记录，包括图片标识。相同请求返回原作品 ID，换图复用旧请求编号返回 `409`。并发冲突后也要按相同条件复查，避免把重放误判为重复绑定 |
| `POST /admin/activities`、`PUT /admin/activities/{id}` | 新建要求全局 `activity.manage`，修改沿用 [受限句柄](../../../backend/internal/authorization/activity_handles.go) 和 [版本检查](../../../backend/internal/authorization/internal/activitysql/mutations.go)。无目标的图片仅用于新建，指定目标的图片仅用于该活动。归档后禁止修改。基本信息和议程资料两条保存路径都不能误删封面 |

活动写入建议增加可选的 `cover_change`。省略表示保留，`{"action":"set","image_id":"…"}` 表示替换，`{"action":"remove"}` 表示移除，禁止混用、空值和额外字段。旧客户端回传未变的 `cover_url` 或空值不能清掉新引用。保留旧数据和原有站内展示路径，停止新增任意外部封面地址，旧外链不由后端抓取或在新界面自动加载。

返回模型单独提供 `thumbnailImage` 和 `cover_image`，内容限定为图片标识、同源相对地址、尺寸与类型。读写模型分离，不把读取地址回填到原路径字段或放宽静态路径正则。投稿将新图片标识计入 [前端请求编号](../../../app/features/vibe-hall/VibeSubmission.vue) 与 [数据库去重比较](../../../backend/internal/gallery/store.go)，防止只换图时误用旧编号。

### 每次取图的权限

| 图片所处状态 | 能读取成品的人 |
| --- | --- |
| 正在上传、未绑定或清理中 | 无。本人用本机预览，故障核对只返回任务状态 |
| 作品 `pending` | 当前投稿人和仍有 `gallery.review` 权限的审核人，按 [本人投稿和待审核查询](../../../backend/internal/gallery/store.go) 判定 |
| 作品 `approved` | 公开。已通过作品换封面须重新投稿审核，不允许原地替换文件 |
| 作品 `rejected` 或 `withdrawn` | 撤销公开读取。提议仅投稿人在保留期内可看，之后只看记录与原因。原有公开静态路径无法按投稿撤回，敏感旧图需另行从源文件及缓存移除 |
| 活动封面 | 复用 [CanViewActivity](../../../backend/internal/activity/domain/policy.go) 和详情管理权限。草稿仅可管理者可见，其他状态遵循 `public`、`authenticated`、`member` 及管理范围。发布、收窄可见性或撤销负责人后重新判断。报名、历史凭证和投影令牌不能单独授权 |

Go 从当前业务引用查询权限，检查标识确实仍指向该图片，再从私有存储读取。返回精确的 `Content-Type`、`X-Content-Type-Options: nosniff` 和 `Cache-Control: no-store`，不重定向到可复用的存储链接。沿用两个代理的缓存限制。公开页按需加载，列表查询不内联图片字节。

审核前需能查看完整图片，不能只看裁切后的卡片。缺图时阻止通过带图投稿，允许退回。保留 [审核操作和状态](../../../backend/internal/gallery/store.go) 的同事务写入。复制图片链接只会得到同样受权限约束的地址。[上下文菜单](../../../app/features/context-menu/presentation/actions/image-menu.ts) 对本机预览不提供无效的 `blob:` 链接。下架可以阻断后续读取，不能收回已下载的副本。

### 回收与故障处理

- 建议处理任务 5 分钟超时，就绪后 1 小时未绑定即过期。放弃、替换或移除后立即禁止读取，事务提交后异步删除。退回和下架的作品封面建议保留 7 天供本人核对，争议保全和经确认的删除请求另行处理。最终期限以运营确认、双语文本和实际清理配置为准。
- 在存储写入前持久记录随机对象键。若写入后数据库更新失败，清理任务可按编号找到文件。清理按业务锁序复核未绑定、已解除引用或退回与下架保留期已满，再登记删除。保留历史外键时仅删除文件。清理和绑定只能一方成功。定期核对超时后才写入的对象，先隔离再清除。
- 存储故障时保留文字，显示封面占位。删除失败退避重试，积压告警。恢复备份后核对缺失、过期、已撤回和待删除对象，再开放读取。
- 生产与预览使用不同私有存储空间和凭据。服务端按环境和路径限制读、写、删权限。关闭公共读取和目录列举。监控请求耗时、拒绝原因、解码内存、字节量、读图失败和清理积压。日志和审计不记图片、原文件名、定位信息、Cookie、凭据或带签名地址。保留必要的操作者、业务标识、图片标识、动作与时间。

## 实施次序与验收

1. **作品封面先验证完整流程。** 先在 [OpenAPI](../../../backend/api/openapi.yaml) 定义二进制请求、响应、错误和业务字段，再生成类型。同步路由测试、数据库 [结构校验](../../../backend/migrations/schema_guard.go)、[运行角色授权](../../../deploy/scripts/lib/postgres.mjs) 和 [升级检查](../../../deploy/scripts/lib/database.mjs)。保持 `gallery.projects` 原有的新增和仅更新状态权限。先在预览环境核验私有存储、处理和清理，随后接投稿、审核、下架与重新投稿。
2. **再启用活动封面。** 每一类在服务端独立控制新上传入口。升级先兼容旧记录和缺省字段，再开放页面。回退先关新增，保留现有图片读取、权限检查和清理。已有图片时禁止直接删表回退。同步 [升级手册](../../../deploy/runbooks/production.md) 和数据恢复演练。
3. **正文配图单独评估。** 首版保留当前 Markdown 语法。若扩展配图，仅接受带替代文本的图片节点，引用当前活动绑定的图片。服务端校验引用集合、数量和总大小，保存时计算新增与移除，沿用活动可见性。
4. **开放真实上传前同步说明。** [隐私政策](../../../content/pages/legal/privacy/zh-CN.md) 目前说明投稿不上传图片、未提交内容仅留内存、头像限预设。[服务条款](../../../content/pages/legal/terms/zh-CN.md) 也有相应限制。按 [发布核对](../../../docs/architecture/site-shell/legal.md) 同步中英文、保留期、备份、服务商、公开范围、授权与删除流程，说明上传成功但保存失败时的临时保存。保留 Pulse 本机识别声明。

| 验收范围 | 必须观察的结果 |
| --- | --- |
| 文件与网络 | 真实 PNG、JPEG、WebP、AVIF 本机选择，透明、旋转、超大尺寸、小文件大像素、损坏、伪造类型、动画、超限和无长度正文均有明确结果。成品不含拍摄信息，拒绝输入不留下可读对象 |
| 身份与权限 | 两个账户交叉请求、切换会话、成员暂停、审核人失权、跨用途或跨活动引用均被拒绝。以匿名访问旧链接实测待审不可见、通过可见、下架后再次不可见 |
| 一致性 | 相同上传或投稿并发只产生一份结果，重复编号换图冲突。旧版本保存、审核失败、断网丢响应、存储成功后事务失败、清理并发均不破坏旧图或产生公开残留 |
| 业务回归 | 验证本地评审零上传，正式模式走真实 Go 和数据库。两种卡片比例、活动两个保存入口、个人头像与主讲人不触发上传、跨页和换号、二维码选图零上传、私有图复制后换号均有独立断言 |
| 部署 | 全新建库和 v20 升级、权限收敛、预览环境真实代理、768 KiB 边界、15 秒超时、并发内存、存储不可用、备份恢复和关闭新上传分别验证。核对 [EdgeOne Makers 不同运行环境的限制](https://pages.edgeone.ai/zh/document/billing-plan-comparison)，以实际部署路径和套餐复测 |

## 本次验证边界

- 用非空站内路径、HTTPS 地址和空值试验两个活动保存函数，均保留原值。直接调用 Markdown 解析器确认图片写法只产生文本和链接。五种预设均通过前端校验，远程图片地址被拒绝。
- 本地使用 `UiAvatar` 服务端渲染核对“张晓明”，默认显示“张晓”，传入 `fallback="晓明"` 后显示“晓明”，无障碍名称仍为全名。
- 以 [代理测试](../../../scripts/deploy/nitro-proxy.test.ts) 的本机 H3 转发方式连接回显上游，分别发送 77 字节 PNG 样本和 786432 字节二进制测试数据。两次请求与响应字节一致，会话、来源、预期账户和类型按预期透传，移除浏览器传入的 `Authorization`，回包为 `no-store`。大样本只测传输，未作图片解码。
- 本地 `check:fast`、OpenAPI 校验、相关 Go 单测、隔离 PostgreSQL 与 Mailpit 集成测试（含竞争检测）、34 项定向 Bun 测试、生产构建和 7 项定向浏览器用例通过。首次构建受无效 `HTTP_PROXY` 影响，仅清除验证子进程的代理变量后通过。
- 7 项用例覆盖本地缩略图、资料初始化与跨标签同步、活动编辑与展示、Pulse 本机识别。真实后端 `test:browser:passkey` 50 项通过，含 [投稿换号和跨标签退出](../../../tests/e2e/passkey/gallery-session.spec.ts)。现有正式投稿用例不传图片字节。
- 本次验证针对当前功能与本地代理。未验证新上传接口、真实存储、线上 Nginx 或 EdgeOne Makers，未执行完整门户 E2E、远端 CI 和人工视觉验收。
