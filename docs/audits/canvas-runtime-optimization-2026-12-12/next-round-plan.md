# Canvas 与 Campaign 下一轮优化及验收方案

2026-12-12 · 研发与验收计划 · 本轮依据为项目代码、上轮实测和 Braze 公开手册。下文的缓存选型、恢复协议、里程碑与门槛是本项目的实施建议。

**目标**　取数服务抖动或发送进程重启时，单个收件人可独立恢复。运营可以从跨步骤报表追到具体发送，核实当时选中的变体和后续回执。

**基线**　上一轮 939 项 Node、5 项 Python、21 个 HTTP 脚本、8 个浏览器脚本通过，64 项原有对照全部匹配。1,000 用户全局对照组用时 100.972 秒，含服务启动。上轮使用模拟供应商。本轮新增要求从待验收开始计数。 [验收报告](report.md) · [逐项记录](verification.json)

## 交付顺序

| 优先级与阶段 | 责任范围 | 进入下一阶段的条件 |
| --- | --- | --- |
| P0 · 发送与权限基础 | 消息运行时、数据、权限 | 确定稳定发送标识、发送时快照、工作区及团队可见范围。准备两套工作区、测试账号和设备 |
| P0 · 可靠取数 | 运行时、任务调度 | 多层缓存与持久化重试可分别启用。双进程竞争、强制重启、缓存故障和停发通过 |
| P1 · 两个运营入口 | 分析服务、Report Builder、用户档案 | 基于同一批发送事实，单步分析、跨步结果、CSV、用户历史逐条核对。可与可靠取数并行开发 |
| 发布前 · 真实联调 | 渠道集成、账号管理员、测试 | 按工作区和渠道记录通过、失败、待外部条件、未开通。对声明支持的能力，须有成功与拒绝证据 |

## 1. Connected Content 多层缓存

**当前实现**　Campaign 渲染有进程内结果表，共享层使用 SQLite 存储响应和租约。Canvas 另在运行状态中存取请求和结果。直接给查询前加一层内存缓存，仍会让部分个人响应随旅程长期留存。 [共享缓存与渲染](../../../lib/connected-content-cache.ts) · [Canvas 取数](../../../lib/braze-store.ts#L3135) · [Liquid 参数](../../../lib/email-liquid.ts#L41)

**官方规则**　Braze 使用任务内存、本机和集群三层缓存，可能提前驱逐。GET 默认 300 秒，POST 需显式指定 `:cache_max_age`，范围 300–14,400 秒。超过 1 MB 跳过共享缓存。外部接口的 `:no_cache` 跳过共享层。直接引用个人标识的调用可在同一用户同一次发送中复用，间接赋值有不同的识别行为。 [Braze 缓存说明](https://www.braze.com/docs/user_guide/messaging/design_and_edit/personalize/connected_content/caching_responses)

| 层级 | 下一轮实现 | 验收方式 |
| --- | --- | --- |
| 单次发送 | 以工作区、逻辑发送、用户、渠道为边界，跨标题、正文和内容块复用允许缓存的结果。`:no_cache` 和未启用缓存的 POST 按出现位置区分，重放到同一位置只消费已完成结果 | 同一用户两字段、两次发送和两个用户分别计数。直接引用个人标识的结果不会被其他发送读到 |
| 本机 | 每台 worker 主机使用本机内存缓存服务，设置容量和逐出策略。进程内 LRU 仅作为单进程开发配置 | 同机双进程命中、强制逐出、进程重启。失去本机层时可向集群查询 |
| 集群 | 在共享缓存接口下接入配置独立的 Redis，关闭响应持久化，使用原子租约与持有者校验。保留现有 SQLite 适配器供单机环境和回滚使用 | 两台独立主机冷启动并发请求同一键，健康且租约有效时源站只收到一次请求。主机故障后能接管，原持有者迟到写入无效 |

- **键与过期**　所有层共用工作区、请求方法、最终 URL、内容类型、请求体及有效请求头与凭据的摘要。保留现有认证隔离。回填只继承剩余寿命，按原始获取时间和当前请求允许的最短期限判定。用实际取数时间计算，不用批次启动时间。配置失效、凭据轮换和域名停用立即阻止旧键复用。
- **数据边界**　普通响应可在有效期内复用。个人请求、禁用缓存请求及超限响应均不写本机和集群缓存。Canvas 异步任务只暂存恢复必需的信息，已消费的原始结果及时清理。用户显式保存的 Context 变量按既有旅程生命周期管理。保留本地 2 MiB 读取上限，分别验证 1 MB 附近的共享阈值和读取上限。
- **降级与诊断**　缓存不可用时限制同源并发，允许受控回源，丢失租约的 worker 放弃写入。诊断展示命中层、绕过原因、状态码、耗时和重试次数，仅存脱敏元数据，最长 30 天。监测每次发送的源站请求量、各层命中率、过期命中数和等待时间。
- **边界用例**　覆盖 299、300、14,400、14,401 秒，短 TTL 读取长 TTL 的值，跨 Campaign 和 Canvas、跨工作区、不同认证、请求体差异、无效响应和缓存服务断开。覆盖手册列出的六类直接标识、先赋值后引用及仅字段名含 `email` 的静态请求。 [现有回归](../../../tests/connected-content-cache.test.mjs)

## 2. Campaign 取数重试跨重启恢复

**当前实现**　`renderWithConnectedContent` 在发送进程中等待后重试。`launchCampaign` 逐人处理并在循环结束后写入已完成的运行。现有调度器会将成功返回的任务推进到下一发送周期，新增等待状态需要贯穿这三处。测试发送还需接入同一套取数规则。 [渲染循环](../../../lib/connected-content-cache.ts#L74) · [调度处理](../../../lib/braze-store.ts#L1587) · [正式发送](../../../lib/braze-store.ts#L2173) · [测试发送](../../../lib/braze-store.ts#L2411)

**重试规则**　正式与实际测试发送支持 `:retry`，预览、应用内消息和 Banner 不重试。网络错误、超时、5xx 和除 404 外的 4xx 最多追加 5 次。3xx 不跟随，404 和 3xx 均不重试。未启用重试或不可重试的 HTTP 失败按空值渲染，`:save` 不赋值。同一条件下显式中止优先。耗尽时中止该收件人的本条消息，等待任务排到队尾并继续遵守限速。 [Braze 重试规则](https://www.braze.com/docs/user_guide/messaging/design_and_edit/personalize/connected_content/connected_content_retries) · [HTTP 响应表](https://www.braze.com/docs/user_guide/messaging/design_and_edit/personalize/connected_content/making_an_api_call#http-response-behavior)

**建议的恢复协议**

运行状态依次为“已登记 → 取数中 → 可投递 → 已提交 → 已结算”。临时错误进入“等待重试”，到期后回到取数。收件人退出、中止和待核对分开记录。即时发送接口保留已有结果字段，另返回运行 ID 和等待人数。前端按运行 ID 刷新进度，刷新页面或重复查询都不能创建新发送。

1. **先记录再执行。** 为含取数的即时、定时、触发和多渠道发送建立持久化父运行与收件人任务。保存稳定发送 ID、渠道、原始用户、已选变体、模板及内容块版本、触发输入、测试标记。任务创建与发送人数上限预留同事务提交，故障恢复沿用首次分配。普通无取数消息沿用现有快速路径。
2. **失败立即让出 worker。** 以发送 ID、字段、标签位置和请求摘要定位取数操作，保存已尝试次数、到期时间、租约代次、错误类别和终态。首次加 5 次重试最多 6 次，建议沿用本地 2、4、8、16、32 秒退避。通过现有调度入口领取到期任务，页面显示等待人数、下次执行和最终中止原因。父运行在所有收件人终态之后结算，定时任务只创建一次下一周期。 [调度入口](../../../app/api/campaigns/process/route.ts)
3. **恢复时重新检查发送资格。** 只恢复到期或租约失效的任务，双 worker 原子领取，过期持有者不能提交。等待期间释放临时频控预留。重发前重新检查停发、有效期、订阅、抑制、全局对照组、优先级、免打扰与速率限制。沿用 API 触发在免打扰时跳过的规则。限速推迟不扣 HTTP 重试次数。
4. **划清取数与投递的边界。** 同一 POST 操作跨重启使用同一幂等键，重放渲染不会重复领码、创建正式追踪链接或重复计算频控。恢复记录只保留必要输入或受控引用。禁缓存响应丢失后允许重读幂等接口。若非幂等 POST 或渠道投递已提交但结果未知，先按幂等键或供应商消息 ID 对账。无法确认时标记待核对，禁止盲目重发。测试发送单独标记并排除在生产统计之外。
5. **兼容旧任务。** 新增任务版本和领取条件。先部署可识别新状态的消费者，再开启新写入。回退时关闭新任务创建，已入队任务继续由兼容消费者处理。旧任务没有可靠的投递标识时保留原状态并单列待核对。跨重启恢复和具体秒数是本地可靠性设计，官方公开了重试条件与次数。

| 故障注入 | 必须观察到的结果 |
| --- | --- |
| A 用户连续两次 503，在第二次后强制退出进程，重启两个 worker，第三次返回 200 | B 用户已正常发送。A 正好 3 次取数、1 次业务投递、1 次频控计数，变体不变 |
| 429 和超时交替，重试期间多次重启 | 最多 6 次取数，只有 1 次中止记录，0 次业务投递。后续周期正常运行 |
| 302、404、未带重试的 500、显式中止、预览与实际测试发送 | 请求次数、空值和最终消息状态逐项符合上方规则，测试发送不进入生产报表 |
| 一个消息有两个取数标签，第二个失败。等待时用户退订或任务停发 | 已成功操作无重复副作用，最终业务投递为 0。换成合法用户验证恢复后只发送一次 |
| 提交渠道后、落库前强制退出，或旧 worker 在租约过期后返回 | 可对账时恢复原结果。无法确认时进入待核对，重复回调只记一次 |

## 3. Content Optimizer 跨步骤报表

**现状与入口**　现有步骤面板按版本、组件和组合聚合。通用 Report Builder 取工作区事件后在浏览器分组。下一轮在 Report Builder 增加官方选项 **Canvas Step with Canvas Optimizer**，支持同一 Canvas 的多个步骤和不同 Canvas 的步骤。 [Braze 对比规则](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/content_optimizer_step#compare-steps-in-report-builder) · [报表入口](../../../app/ui/analytics-workspace.tsx#L25) · [现有聚合器](../../../lib/canvas-optimizer-analytics.ts)

**先建立两处共用的发送记录。** 对每次实际发送保留工作区、Canvas、运行、步骤、原始用户、渠道、逻辑发送 ID、供应商 ID 集合、发送时间、内容版本、组件与变体 ID 及当时的标识名称。分配后因免打扰而延迟的消息沿用已选组合。仅分配、排队、预览、测试、种子和被抑制的消息不计入发送。历史数据只按可唯一确认的运行或发送关系回填，无法唯一匹配的记录显示“变体未知”，单列数量。 [Braze 版本与延迟发送](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/content_optimizer_step#edit-a-launched-step) · [当前事实查询](../../../lib/braze-store.ts#L3537)

- **服务端查询**　共用单步的归因与指标函数，按工作区、Canvas、步骤、版本、组件和变体分组。一次批量查询所选步骤，先做访问控制，再做聚合。支持手选步骤、渠道、日期、版本、保存、重开、同工作区克隆及 CSV。旧报表继续按原类型读取。
- **日期和分页**　以公司时区展示，将边界转换为 UTC。区分筛选对象的 Last sent 与统计期间 Show data for。预览 50 行，运行后每页 100 行，CSV 导出完整结果。新增专项视图默认按发送日分组、追踪后续 7 天互动。用跨日、跨月、夏令时和截止日后回执在真实租户确认专项视图口径。 [Braze 报表规则](https://www.braze.com/docs/user_guide/analytics/reports/report_builder)
- **对账口径**　同一发送多设备只计一次。Email 支持打开和点击，排除机器人及识别出的退订点击。Push 支持打开，SMS/MMS 支持点击，RCS 支持已读或点击。按发送后的 7 天去重。先汇总分子和适用分母再计算比率。不同渠道的目标拆列，零分母显示“—”。RCS 优化步骤禁用 SMS 回落，已读回执开关未知时展示已读数与覆盖量，待核实分母才展示已读率。 [Braze 优化事件](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/content_optimizer_step#step-5-select-optimization-event) · [指标定义](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/content_optimizer_step#analytics)
- **验收样例**　构造两个 Canvas、三个步骤，重复使用组件名和变体 ID。两条邮件步骤分别发送 10 和 90 次，产生 5 和 9 次有效点击，汇总应为 14/100。第三个 Push 步骤向同一用户两台设备发送同一条消息，只计 1 次发送。分别核对停用变体、历史版本、第 7 天边界、事件乱序、重复回执及 101 行跨页导出。每个组件内的发送量之和等于步骤发送量，禁止再跨组件累加。 [已有步骤级测试](../../../tests/canvas-optimizer-analytics.test.mjs)

**发布门槛**　选择相同时间范围、时区和内容版本，单个步骤在两处的发送、打开、点击和已读计数逐项相等。CSV 与完整结果逐行匹配。以发送 ID 抽查用户时须位于档案 30 天窗口和条数上限内。对已知缺少关联的老数据，单独给出无法归因的发送量及占比。

## 4. 用户级变体历史

**产品行为**　在用户档案的 **Messaging History** 中，展开 Optimizer 的 **Send** 行即可看到该次发送的 Canvas、步骤、版本和每个组件选中的标识。有报表权限的用户可跳到同一版本的步骤分析。事件采用最近 30 天窗口，每个渠道的每种事件分别取最新 1,000 条后分页和筛选。合并前的事件继续归属原档案。 [Braze 用户历史](https://www.braze.com/docs/user_guide/audience/manage_audience/user_profiles#messaging-history-tab) · [变体展示位置](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/content_optimizer_step#view-variants-on-a-user-profile)

- **修正数据读取。** 当前档案先取全量消息，再由浏览器筛 30 天。改成打开标签页时按原始身份、工作区和时间在服务端查询。将供应商受理、发送及送达归到同一逻辑发送，生成一条可查询的 Send 行并保留独立回执。旧记录变体无法确认时保留发送事实。 [查询](../../../lib/braze-store.ts#L5107) · [界面](../../../app/ui/audience-user-search.tsx#L83)
- **保护历史归属。** 当前合并会重写 `message_events.user_id`。先保留不可变原始身份，既有运营聚合继续使用合并后的关系。历史界面按原始身份查询。对于已合并且缺少可靠来源的旧数据，标明归属不确定，不根据相同邮箱或电话推断用户。 [合并路径](../../../lib/braze-store.ts#L1155)
- **验收样例。** 同一用户同时进入两次，首次选择 A，发布后第二次选择 B，按相反顺序送达。两个 Send 行与步骤报表逐条一致。改名、停用、共享邮箱及账号合并之后仍正确。另造 1,001 次邮件发送和 3 次打开，期望分别显示 1,000 和 3 条。超出 30 天的事件退出列表，实际发送历史仍可用于授权的长期汇总。

## 5. 真实渠道回执验收

**准备与证据。** 选定有权限的预发布工作区、受控收件人和测试设备。关闭模拟供应商与测试网关，记录渠道配置版本、时区、发送环境和工作区。用实际测试发送验证链路，再用仅含受控用户的小范围正式发送验证报表。为每个用例保留脱敏后的逻辑发送 ID、供应商消息 ID、原始事件类型与事件时间、接收时间、项目事件、用户档案截图及报表行。真实渠道测试计划须在获得发送授权的环境执行。 [本地接入说明](../../../docs/native-messaging.md) · [Braze 测试发送](https://www.braze.com/docs/user_guide/messaging/messaging_fundamentals/sending_test_messages)

| 渠道 | 操作与取证 | 通过标准 |
| --- | --- | --- |
| Email | 用营销邮件供应商向受控邮箱发含正常链接和退订链接的消息。记录受理、送达、打开、两次点击、退订及供应商提供的退信测试。另对 Resend 事务邮件验证签名回调与退信抑制 | 供应商 ID 对应同一发送。正式追踪链接能归因，预览链接无效。重复点击、机器人及退订点击按 Optimizer 规则处理。事务邮件与营销邮件分别留证。 [邮件报表](https://www.braze.com/docs/user_guide/channels/email/reporting) |
| APNs、FCM、Web Push | 分别注册真实 iOS、Android 和浏览器安装。记录渠道返回 ID、前台实际展示及点击打开，核对 `/api/sdk/push-receipts`。同一用户绑定两台设备，另测权限关闭和令牌失效 | 逐设备可核对，逻辑发送去重。只收到供应商受理时记录受理。设备无法证明展示时标为未知。直接打开与推断打开分列。 [Push 指标](https://www.braze.com/docs/user_guide/channels/push/reporting) |
| SMS、MMS、RCS | 每个已开通的消息类型单独发送。核对供应商消息 ID、运营商确认、拒绝、短链点击。RCS 另测已读回执开、关、未知及建议回复，验证优化步骤的回落限制 | 缺少确认的消息保持待确认，拒绝与提交前失败可区分。在相同样本上分别核对步骤分析和渠道看板的已读率分母。若网关缺少可验证的状态回调，将接入列为阻塞项。 [短信报告](https://www.braze.com/docs/user_guide/channels/sms_mms_and_rcs/reporting) · [渠道看板](https://www.braze.com/docs/user_guide/analytics/dashboards/channel_performance/sms_mms_rcs) |
| WhatsApp | 用 Meta 批准模板、测试号码和已订阅收件人。记录消息 ID 与发送号码 ID，对照 `/api/webhooks/whatsapp`、`/api/messaging/whatsapp/status` 和档案。覆盖送达、已读、失败及关闭已读回执 | 先修正本地 `read` 写作 `opened` 的映射，兼容旧数据中来源为 Meta 且 `providerStatus=read` 的记录。重复回调只计一次，迟到的送达不能回退已读。关闭回执时保留未知。 [WhatsApp 报表](https://www.braze.com/docs/user_guide/channels/whatsapp/reporting) · [当前映射](../../../lib/native-whatsapp.ts#L156) · [历史筛选](../../../lib/audience-users-model.ts#L3) |
| 其他已开通渠道 | LINE、KakaoTalk 按供应商提供的事件逐项核对。应用内消息、Banner、Content Cards 验证 SDK 同步、展示及点击。Live Activities 用实机核对开始、更新、结束。Webhook 保存接收端请求 ID 与响应 | 每个渠道单列实际可观察事件。供应商受理、SDK 可用、设备展示和用户互动各有独立证据。以上渠道单列在渠道验收表，Optimizer 跨步统计限于其支持的渠道。 [LINE 报表](https://www.braze.com/docs/user_guide/channels/line/reporting) · [Live Activities](https://braze.com/docs/developer_guide/live_notifications/live_activities) |

**异常验收。** 对支持签名或安装凭证的回执，验证凭证有效、凭证无效、错误发送账户、重复事件和回执先于发送记录到达。按供应商、发送账户、消息 ID 和事件标识去重。无效事件不得改变状态或参与学习。用供应商原始事件时间判定 7 天窗口，单列延迟和未知归属。回放样本只证明处理逻辑，每个声明真实通过的渠道仍须有一条独立的线上测试链路。 [渠道回归基础](../../../tests/native-messaging.test.mjs)

**实测记录示例**　为每个渠道建立“成功、失败或拒绝、重复或乱序”三组样本。按约定的供应商回执期限复查，未收到的回执列为待确认。对于 RCS，分别记录发送、实际送达、已知开启、已知关闭、开关未知和已读数量。将同一批样本在 Braze 步骤面板、专项报表、渠道看板和项目各自对应视图中核算，记录每一处使用的分母。样本无法区分候选分母时继续标记为待实测。

## 6. 账户权限验收

**实测方式。** 在 Braze 记录套餐、工作区、团队、功能开通状态及有效权限。准备 A、B 两个工作区和两个团队，在同一工作区分别创建仅团队一可访问的报表和混合团队报表。使用不同测试身份分别操作 Braze 与项目，记录菜单状态、操作结果和数据范围。对项目还要直接调用对应 API，检查响应字段、导出内容与是否发生写入。 [Braze 权限表](https://www.braze.com/docs/user_guide/administer/global/user_management/permissions?sdktab=granular+permissions)

| 身份或条件 | 测试动作 | 预期结果 |
| --- | --- | --- |
| 报表只读 | 仅授予 View Dashboard Reports。查看、运行、尝试新建、编辑、克隆和删除 | 可查看与运行，写入和删除被拒。聚合 CSV 与用户级导出分别核对权限 |
| 报表编辑与删除 | 先追加 Edit Dashboard Reports，再追加 Delete Dashboard Reports | 前者解锁新建、修改和同工作区克隆，后者解锁删除。撤权后旧链接与会话再次请求按新权限制约 |
| 团队级可见性 | 以团队一用户查看手选单团队、混合团队、自动选择和渠道维度报表，测试列表、直达、导出 | 只有全部来源均可见的手选报表可访问。自动选择及受限维度报表隐藏。禁止通过已保存 ID 取回越权数据。 [Report Builder 团队规则](https://www.braze.com/docs/user_guide/analytics/reports/report_builder#team-permissions) |
| 档案脱敏与完整访问 | 已开通脱敏档案的工作区先授予 View User Profiles (PII Redacted)，再按需授予 View PII、View Custom Attributes Marked as PII 和 Export User Data | 逐项核对档案、变体标识、正文、收件地址、事件属性与下载。脱敏响应不包含明文地址、个人化正文或原始回执。用户导出另验工作区级权限。脱敏功能未开通时标记待开通 |
| Campaign 与 Canvas 操作员 | 分别测试 View、Edit、Launch 和启用审批后的 Approve and Deny。对草稿、发布、停用、恢复及实际测试发送逐一记录 | 查看、编辑、上线、审批按实际授予范围生效。测试发送单独核对租户规则。无权用户不能通过修改入口参数完成发布或发信 |
| 跨工作区、未登录与撤权 | 从 A 切换到 B，重复访问原步骤、报表、档案、诊断和 CSV。再测试过期会话与已撤销授权 | 服务端拒绝，返回约定的 401、403 或隐藏资源的 404，零跨区明细、零写入。REST 密钥另按工作区和端点范围验证。 [Braze API 权限](https://www.braze.com/docs/api/basics/) |
| 套餐与功能开通 | 在可用的 Free 和 Pro 工作区分别启动两个已连接的 Optimizer 步骤，再断开第一个并保存，验证已有用户继续执行 | Free 每工作区仅允许一个活跃步骤，断开后释放名额。Pro 可启动多个。只有单一套餐时，另一套餐单独列为待实测。 [套餐与断开步骤](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/content_optimizer_step) |

**项目改造。** 现有 `reports.read`、`reports.schedule`、`data.pii` 等权限可复用。为报表编辑和删除、用户档案脱敏、团队数据范围及发布动作补齐独立判断。步骤分析、取数诊断与用户详情路由当前主要核对资源工作区，需接入统一身份校验。保存、克隆、运行、CSV 和后台分发均在执行时核验访问范围，旧报表失去权限后暂停分发。 [工作区权限](../../../lib/workspace-feature-auth.ts) · [报表授权示例](../../../app/api/reports/engagement/route.ts) · [步骤接口](../../../app/api/canvases/[id]/steps/[nodeId]/content-analytics/route.ts) · [档案接口](../../../app/api/audience/users/[id]/route.ts)

## 7. 发布与复测

1. **先验证故障恢复。** 用临时持久数据库和两个独立进程注入故障，覆盖旧任务迁移、读写混部与回退。保留请求计数、幂等键摘要、租约代次和任务终态。发现重复业务投递、过期数据命中、跨工作区可见或撤权后可写，即暂停放量。
2. **再核对统计。** 新旧统计先并行只读计算，逐条解释差值。真实供应商先验收单一受控工作区，再按渠道放量。每条记录保留用例编号、构建版本、环境、权限、预期与实际、证据位置、结论和阻塞原因。未验证范围单独列出。
3. **全量回归。** 复跑全部 Node、Python、HTTP、浏览器、生产构建及原 64 项对照。新增跨进程、报表和档案浏览器测试。全局对照组仍以 1,000 人起步、途中追加 100 人，同规模连续 3 次记录耗时与业务断言，和上轮 100.972 秒并列展示。 [全局对照组脚本](../../../tests/global-control-api.py)
4. **验收报告。** 按四个交付项给出通过、失败与待外部验证数量。另列实际账号套餐、真实渠道覆盖、无法核实的旧数据量和剩余差异。Braze 私有流量模型、缓存提前驱逐的准确时刻、未公开的重试秒数，以及 Content Cards 首次展示取数时机继续单列。
