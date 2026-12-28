# 活动中心与 XCA Pulse

Status: adopted

活动中心提供公开活动、报名与候补、XCA Pulse 动态签到与投影，以及个人参与档案。活动管理沿用 [门户角色和权限](authorization.md#权限矩阵)，单个活动还可指定负责人。

## 领域模型、受限事务与迁移

`000010_activities` 在 `000009_oidc_correlation` 基线上增量引入活动表与架构指纹：

- `activities`、`activity_organizers`、`activity_registrations`：活动主体、分类、可见性与资格分离、线上入口策略、乐观锁 `version`、资源级负责人关系与确定性候补序列 `activity_registration_waitlist_seq`。
- `activity_checkpoints`、`activity_checkin_sessions`、`activity_checkin_challenges`、`activity_attendance`：多节点签到配置、服务端状态机（`open`/`paused`/`closed`）、摘要存储的动态挑战与不可物理删除的签到事实。
- `activity_projection_tokens`、`activity_exports`、`activity_audit_events`：带显式有效期（`expires_at`）、不可变触发器与生命周期自动撤销（活动完成/取消/归档、可见性收窄、签发者失权、轮换）的投影令牌，以及独立只追加 RLS 活动审计域（部署脚本 `deploy/scripts/lib/postgres.mjs` 同步将运行角色收敛为只读 `SELECT`）。
- 受限事务授权：`backend/internal/authorization` 暴露封闭的活动领域句柄（`ActivityPublicTx`、`ActivityProjectionTx`、`ActivityMemberReadTx`、`ActivityMemberWriteTx`、`ActivityAdminReadTx`、`ActivityAdminWriteTx`），`backend/internal/activity` 不持有 `pgx.Tx` 或 `*pgxpool.Pool`，SQL 收敛于 `authorization/internal/activitysql/`。句柄在回调结束后失效并具备粘性错误回滚，按固定无环锁序（账户 UUID 升序 → 会话 → 活动行 `FOR UPDATE` → 报名行）加锁并在提交前复核权限、成员资格、会话与证明。
- 句柄级强制二次认证：受限句柄仅提供明确的 `PublishActivity` 与 `CompleteActivity` 常规状态流转（不暴露通用 `TransitionActivity`），取消与归档只能经由专用高风险句柄执行；`CancelActivity`、`ArchiveActivity`、`AddOrganizer`、`RevokeOrganizer`、`ManualCheckIn`（显式绑定 `is_late` 布尔值，禁止缺失时隐式降级为 `false`）与 `RevokeAttendance` 均在受限句柄边界内按实际操作参数计算绑定摘要并一次性消费证明，同事务内禁止复用，且 `CreateActivity`、`ArchiveActivity`、`AddOrganizer`、`RevokeOrganizer` 强制校验全局作用域的活动管理员权限。

## 活动编辑

- 每个活动选择 1 至 12 个不同的分类。活动管理员可以新增分类或修改已有预设的中英文名称。名称公开，改名影响所有引用该分类的活动，不改变活动与分类的关联。按分类筛选时，活动包含该分类即可匹配。
- 日期和时间按浏览器本地时区填写。可以直接输入时分或使用时钟选择，结束时间必须晚于开始时间。
- 活动编辑弹窗负责基本信息、时间地点、报名设置与活动介绍。在活动管理详情的“议程与资料”中编辑主讲人（最多 24 位）、活动议程（最多 40 项）、相关资料（最多 30 条 HTTPS 链接）与活动回顾（Markdown）。议程可直接选用主讲人。归档后只能预览。
- 在同一标签页内切换站内页面，再返回活动管理时，同一账户仍有管理权限即可继续新建活动。取消、保存成功、退出、切换账户或失去权限后清除输入。输入仅暂存在内存，整页刷新或关闭标签页前应先保存。

### 主讲人姓名

添加主讲人前须取得本人同意。具备 `membership.read` 权限的管理员可搜索在籍成员，默认填入真实姓名，缺少时使用用户名，不带入部门、头衔或简介。活动保存当时确认的姓名，不保存成员编号，不随个人资料变更自动更新。

活动详情、议程与快览中的主讲人全名仅对已登录且可查看该活动的在籍成员显示。受邀注册、报名或管理角色不替代成员资格。其他访问者只能看到汉字姓氏（含常见复姓）和两个星号；单字姓名或无法识别姓氏时只返回星号。活动中心和详情页在回到前台时重新读取，登录期间每 30 秒复核一次；无权查看或读取失败时清除旧内容。

列表、搜索、详情、扫码、活动凭证和个人参与档案按当前身份展示。对外响应和现场投影中，服务端遮盖标题、主办方、地点、简介、议程、正文、回顾和节点等文字中完整匹配的主讲人和成员姓名，隐藏含姓名的资料和会议链接。搜索只计入遮盖后仍匹配的结果。发布前仍须核对图片、外部资料和变体写法。

### 活动封面

活动封面可选。选图后先在本机预览，保存时上传。新建活动仅能使用本人为新建活动上传的图片。编辑时，活动管理员或本活动的负责人须为该活动上传新图，不能引用其他活动或作品的图片。归档后不能修改封面。

- 基本信息和“议程与资料”保存时，省略 `cover_change` 即保留封面。旧客户端回传空的 `cover_url` 不会清除图片。禁止在创建或编辑时新增静态路径和外链。编辑时仅接受已保存的 `cover_url` 原值，服务端在锁定活动后比对。旧 HTTPS 地址不由服务端下载，页面不自动加载。旧后端的能力接口返回 `404` 时不发送 `cover_change`。
- `cover_change` 只接受 `{"action":"set","image_id":"…"}` 或 `{"action":"remove"}`。移除只用于已有活动。两种操作都要求 `X-XCA-Expected-User` 与会话账户一致，不能同时指定非空的 `cover_url`。
- 保存时在同一事务中核对活动权限与版本、绑定图片、记录活动审计并安排清理旧图。失败时原封面不变。版本冲突返回 `409 version_conflict`，图片不属于当前账户、用途或目标不符、过期或已绑定时返回 `409 activity_conflict`。

活动列表和详情的 `cover_image` 提供图片标识、同源地址、尺寸与类型。每次取图按活动当前的可见性和管理权限判断，报名记录、历史凭证和投影令牌不能单独授权。替换或移除后，原图地址不再可用。

## 状态机、容量与统计语义

- 活动生命周期由数据库触发器强制约束：`draft → published → completed → archived` 与 `published → cancelled → archived`，乐观锁冲突返回 `409 version_conflict`。
- 容量与候补一致性：禁止将容量缩减至低于当前有效报名人数；扩容、取消或管理员释放名额时按 `waitlist_seq` 顺序重新核验账户、成员与活动可见性后递补合法候补；新报名者与管理员 `AdjustRegistration` 均不得越过排在前方且具备资格的候补人员。
- 候补递补线性化语义：`PromoteEligibleWaitlisted` 在持有 `activities FOR UPDATE` 期间仅锁定候选报名行（`FOR UPDATE OF r`）而不反向锁 `users`，保证与成员暂停/账户停用无死锁；线性化点为 `READ COMMITTED` 下该查询读取最新已提交的 `users.status` 与 `memberships.status`：资格撤销先提交则跳过该候补，递补先提交则保留 `registered` 历史记录与名额占用，同时实时签到、可见性检查与 `LoadPulseStats` 立即排除失权成员。
- 签到统计语义：要求报名的节点按实时符合资格的有效报名人数计算 `eligible_count`、`pending_count`、`absent_count` 与 `attendance_rate`，签到未结束前将未到者计为 `pending_count`（`absent_count = 0`），结束后才计为最终缺席；不要求报名的开放节点将有界分母与签到率置为 `null`（前端显示不适用），绝不伪造百分比。

## 权限矩阵与统一资格规则

共享策略模块 `backend/internal/activity/domain/policy.go` 统一活动可见性、报名资格、签到资格、管理权限与本人历史档案访问：活动管理权限不自动等同于普通参与资格；未授权用户无法通过 `ResolveScanContext` 获取内部或草稿活动信息；持有二维码、口令或投影令牌不能替代可见性与参与资格；成员暂停或退出后失去内部活动与管理权限，但保留本人既有合法历史 Activity Pass 与 Passport。

| 权限或能力 | 游客 | 普通账户 | 在籍成员 | 活动负责人（所属活动） | 仅活动管理员 | 全局管理员 |
| --- | --- | --- | --- | --- | --- | --- |
| 浏览公开已发布活动 | 允许 | 允许 | 允许 | 允许 | 允许 | 允许 |
| 查看可见活动中的主讲人全名 | 否 | 否 | 允许 | 允许 | 允许 | 允许 |
| 浏览 `member` 可见活动及扫码上下文 | 否 | 否 | 允许 | 允许 | 允许 | 允许 |
| 报名或签到 `active_member` 活动 | 否 | 否 | 允许 | 需自身符合资格 | 需自身符合资格 | 需自身符合资格 |
| 创建新活动、分配或撤销负责人、归档 | 否 | 否 | 否 | 否 | 全局 | 全局 |
| 编辑、发布、完成、取消、报名调整、Pulse 控制与导出 | 否 | 否 | 否 | 仅所属活动 | 全局 | 全局 |
| 查看活动审计 | 否 | 否 | 否 | 仅所属活动 | 全局 | 全局 |
| 委派或撤销 `activity_admin` | 否 | 否 | 否 | 否 | 否 | 全局（二次认证） |

`membership_admin` 与 `content_admin` 本身不提供活动管理权限。两种 [角色组](authorization.md#角色组) 的活动管理权限均来自 `activity_admin`，Web 上仅全局管理员能委派或撤销该角色。取消、归档、增删负责人、人工补签与签到撤销均要求目标绑定的二次认证证明，优先使用 Passkey。

## 报名与签到名单

活动管理员和该活动的负责人可以在“活动管理”中选择活动，分别查看报名和签到记录。两份名单都使用 [管理名单的姓名规则](accounts.md#接口与数据边界)。报名调整和补签原因仅供授权管理与审计使用，个人报名、取消报名和活动详情均不返回操作原因。导出中的用户名和展示名两列均使用当前用户名，活动和节点标题、备注、补签与撤销原因中匹配的姓名会被遮盖。投影只显示汇总数据，不展示参与者姓名。

“签到名单”覆盖当前节点的有效和已撤销记录，显示签到方式、时间和迟到状态。`GET /api/v1/admin/activities/{id}/attendance` 按签到时间从新到旧返回，每页最多 50 条。用 `checkpoint_id` 筛选节点，`cursor` 取上一页末条记录的 ID。现场控制台仅显示所选节点最近 200 条记录。

### 人工补报名、补签与候选人搜索

界面统一从已有账户中按用户名、真实姓名搜索并选择目标，不要求操作者输入账户 UUID；选中后请求体仍使用服务端返回的 `user_id`：

- 现场控制台“签到记录”提供“人工补报名”和“补签”入口，补签锁定当前控制台所选节点。后台“活动管理”在“报名名单”提供“人工补报名”、在“签到名单”提供“人工补签”（可切换签到节点）及对有效记录的撤销。“负责人配置”同样通过候选人搜索添加负责人，仅全局 `activity.manage` 可用。
- 候选人搜索接口 `GET /api/v1/admin/activities/{id}/participant-candidates` 参数为 `scope`（`participant` 默认或 `organizer`）、`q`（可选，去空白后最多 64 字符且不含控制字符）、`checkpoint_id`（可选）、`limit`（1–50，默认 20）和 `cursor`。`participant` 范围要求调用者具备本活动 `activity.registration.manage`、`activity.attendance.manage` 或本活动有效负责人身份，不要求全局 `membership.read`；`organizer` 范围要求全局 `activity.manage`，且只返回账户正常且在籍的成员。响应包含 `login_name`、`real_name`、`is_active_member`、`eligible`（按活动可见性与参与资格实时计算）、可空 `registration_status` 和 `checked_in`，并返回 `Cache-Control: no-store`。
- 人工补报名复用 `PUT /api/v1/admin/activities/{id}/registrations/{userId}`，提交 `status=registered` 与审计原因，无需二次认证。活动须为 `published`，不受自助报名时间窗口限制。弹窗支持跨搜索、翻页多选与全选本页可选账户，单批最多 50 人。
- 补报名按选择顺序逐人提交，按每个来源每秒 6 次写入的限额控制间隔，不自动重试。遇到限流、未登录或管理权限失效时停止提交。已成功的报名保留，失败和未提交的账户留在选中列表中。
- 单人补签使用 `POST /api/v1/admin/activities/{id}/attendance/manual`，提交 `checkpoint_id`、`user_id`、`is_late`（显式布尔值）、`register`（默认 `false`）、`reason` 和 `step_up_id`。多人补签使用 `POST /api/v1/admin/activities/{id}/attendance/manual-batch`，以 `user_ids` 代替 `user_id`，请求数组长度为 1–50。成功时 `records` 按规范化账户 ID 升序返回，每个账户一条。
- 二次认证的 `user_ids` 仅用于 `purpose=activity_attendance_override` 且 `action=manual_batch`，不得同时指定 `user_id` 或 `attendance_id`。批量证明将排序去重后的账户列表、活动、节点、迟到标志、补报名标志和原因编码为独立的 JSON 字段。单人证明与批量证明分开绑定，撤销操作拒绝携带 `is_late`、`register` 或 `user_ids`。
- 补签仅允许 `published` 或 `completed` 活动。草稿返回 `404`，已取消或已归档返回冲突。事务锁定目标账户与活动后批量核验资格，不符合资格返回 `not_eligible`。
- 仅 `published` 活动允许为未报名者补报名。设置 `register=true` 时，批内未报名者与单人调整共用容量、候补顺序检查和报名写入逻辑。选中的候补每人只占一个名额，未选中的合格前序候补仍保留名额。
- 节点要求报名且存在未报名者时，未开启补报名返回 `registration_required`。开放节点仅关联当前有效的报名，历史报名不写入 `registration_id`。同一账户在同一节点的有效签到唯一，重复补签返回 `already_checked_in`。
- 批量补签在同一事务内消费一次证明、补报名、写入签到并逐人审计。任一环节失败时整批回滚。前端候选人状态仅作提示，最终以服务端事务为准。

## XCA Pulse 动态签到与投影

- 活动负责人和活动管理员可在“签到节点”或“现场控制台”为每个节点设置换码间隔。间隔默认 30 秒，可输入 8 到 120 之间的整数。二维码和口令同步更换。签到期间修改间隔，关闭签到后重新开启才生效，暂停后恢复仍沿用原间隔。
- 在“签到节点”中可以删除未使用的节点，也可以删除已有签到记录的节点。正在签到或已暂停的场次须先在“现场控制台”关闭。活动至少保留一个节点。已取消或归档的活动不允许修改节点。已有签到场次或签到记录的节点在编辑时只能调整换码间隔。
- 删除后不能恢复节点。原有场次和签到记录保留，但不再计入活动统计、个人参与档案、完成进度或导出结果。在“活动审计”中展开“删除签到节点”可查看节点和操作者的 ID。
- 动态二维码（`#pulse=` 片段，读取后立即 `replaceState` 清除）与 6 位易辨识手动口令在服务端使用常量时间比对校验，支持完整 `ceil(grace_seconds / rotation_seconds)` 回溯窗口（覆盖 `8–120s` 轮换与 `0–30s` 容错的全部组合）；暂停或关闭签到立即使全部旧挑战失效。
- 统一限流覆盖上下文查询、手动口令校验与最终签到提交，结合有界内存令牌桶（容量上限 `8192` 并按过期与最久未活跃驱逐）与 PostgreSQL `auth_rate_limits` 持久失败预算（兼容进程重启与多实例），区分无效尝试与校园网共享 NAT 出口下的正常签到吞吐；未登录游客不开放手动口令探测。
- 所有节点的自助签到均使用动态二维码或口令，不要求二次认证。提交时在同一事务内复核参与资格与动态挑战。历史记录和导出保留原签到方式。
- 投影大屏经由 `X-XCA-Pulse-Display`（Nitro 代理仅在 `/api/v1/activities/*/pulse/display` 透传）展示聚合统计，前端按 `projection_expired` / `projection_revoked` / 活动结束清晰提示。
- 活动中心和签到页均可扫码。用户主动开启相机或选择图片时，浏览器按需加载 `jsqr` 在本地识别，不上传画面或图片。仅接受本站活动签到链接，指定活动时还须匹配活动标识。扫码与口令均先由服务端校验，参与者核对活动、节点和账户后再确认签到。相机不可用时可选择图片，允许口令的节点也可手动输入。
- 二维码编码器 `app/features/activity/qr.ts` 不依赖解码器。单测使用 `jsqr` 对版本 1–10、Portal `#pulse=` URL、SVG 路径光栅化、投影对比度及 M 级纠错容损执行往返解码验证。
- 动态二维码和口令无法阻止实时转发，不能证明本人到场。签到不采集 GPS、人脸或设备指纹。

## 运维与回退交接

1. 接口契约与生成类型维护在 [OpenAPI](../../backend/api/openapi.yaml) 与 `backend/api/openapi.generated.ts`。
2. `migrate up` 会应用全部待执行迁移，不停在 v10。正式升级见 [邀请预设升级检查](backend-deployment.md#邀请预设升级检查)。`schemaGuard` 与后端启动期 `CheckActivitySchema` 均拒绝缺失投影令牌有效期字段或触发器的旧版 v10 与不兼容结构。仅当本地开发库仍处于可识别的旧版 v10 且无活动数据时，才可备份并确认活动表为空，执行受控 `migrate down --confirm`（旧 v10 → v9），再执行 `migrate up`。禁止直接改写 `schema_migrations` 或清空数据卷。
3. [迁移 000013](../../backend/migrations/000013_activity_rotation_and_profile.up.sql) 同时更新签到换码间隔和个人资料。签到节点和场次的间隔下限降至 8 秒，原有数据不变。只要有节点或场次使用不足 15 秒的间隔，即使场次已经关闭，也不能退回 v12。[回退检查](backend-deployment.md#个人资料升级检查) 同时保护学籍资料，不得为降级改写历史。
4. [迁移 000014](../../backend/migrations/000014_activity_categories.up.sql) 将原分类转为单项列表并建立双语预设；[迁移 000015](../../backend/migrations/000015_checkpoint_delete.up.sql) 增加节点删除审计。存在多分类活动或分类变更审计时不能退回 v13；存在节点删除审计时不能退回 v14。不得删除审计或修改活动以绕过限制。
5. [迁移 000017](../../backend/migrations/000017_checkpoint_history.up.sql) 支持删除有历史的签到节点。删除过有历史的节点后不能回退到 v16，否则已删除的节点会重新出现。不得清除场次、签到记录或审计以绕过限制。
6. 导出接口对公式注入前缀执行转义、通过 Nitro 保留 `Content-Disposition` 响应头，并在同一事务内写入 `activity.export.generated` 审计。
