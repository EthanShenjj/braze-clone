# Braze 对照核查 · Canvas 运行规则与跨渠道发送

2026-12-12 · 本地工作区基于 `6c607e8`，包含未提交改动。以已启用 Canvas Context 的工作区为参照。范围包括 Canvas 入口、变量、分流、等待、消息、退出、转化，及与 Campaign 共享的频控和消息优先级。

**最先处理同一用户多次进入、变量失败隔离、过期提醒、事件属性传递和转化窗口。** 这些差异会直接改变谁收到消息、何时收到、消息内容和报表结果。现有测试全部通过，仍能复现这些问题。

| 验证方式 | 结果 | 如何解读 |
| --- | --- | --- |
| 项目 Node 全量测试 | 928 通过，0 失败，0 跳过 | 其中另行复跑了 Canvas、频控、邮件 Liquid 等 285 项，两组数量有重叠。 |
| 针对文档的离线检查 | 64 个观察点，42 个有差异，22 个符合预期 | 含校验、运行、对照和前置条件。同一根因可影响多项，不能换算成产品复刻率。两次结果一致。 |
| 代码核对 | 见下文补充项 | 涵盖无法在现有界面配置的规则，未算入上述 42 项。 |

[复现脚本](probe.mjs) · [逐项预期与实测](observations.json)。下表序号按 JSON 中 `observations` 数组从 1 开始。Braze 侧使用各行链接的公开手册，未用线上账号做双端实发。项目侧用内存 SQLite、新建测试用户、模拟时间和本地执行器，未发送真实消息。`prepared` 只表示已生成消息内容。未改动产品逻辑。

## 1. 加购提醒最容易遇到的差异

假设同一用户 12 点加购 A，14 点加购 B，允许间隔 1 小时重入，两次均应等待 12 小时。14 点的实际结果只有 A 被保存。此时即使把下游库存和模板都配好，B 也没有独立旅程。两次运行均已结束后再进的验证无法覆盖这种情况。

| 顺序 | 官方规则与期望 | 本地结果及依据 |
| --- | --- | --- |
| 加购进入 | [重入](https://www.braze.com/docs/user_guide/messaging/messaging_fundamentals/re_eligibility)按每次进入开始计时。窗口到期即可再次进入，包括仍在等待的用户。 | **4、7、43**。API 和真实的本地加购事件入口都拦截并行进入。选择“最大旅程时长”时，1 小时流程已完成，2 小时后仍被隐藏的默认 3 天挡住。[入口判断](../../../lib/braze-store.ts#L3591) |
| 查询商品 | [Context](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/context)可通过 Connected Content 取数，转成对象再复用。 | **34、55**。只读预先注入的响应，无请求适配，离线拦截器记录到 0 次 fetch。单测已有对象时，`as_json_string` 仍得到 `[object Object]`，解析失败。[标签实现](../../../lib/email-liquid.ts#L40) · [变量赋值](../../../lib/braze-store.ts#L2919) |
| 更新变量 | [Context 异常规则](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/context#troubleshooting)要求无效更新保留旧值，其余变量继续，记录 Not Updated。`abort_message` 只跳过当前变量。 | **32、33、40、41**。数字类型不符或主动中断会抛错。两个用户一起触发，一个数量为 7、另一个为错误字符串，两人都未进入后续步骤。缺失字段渲染为空串时还会覆盖旧字符串。[求值](../../../lib/braze-store.ts#L2921) · [整批事务](../../../lib/braze-store.ts#L3584) |
| 判断库存 | [变量筛选](https://www.braze.com/docs/user_guide/messaging/design_and_edit/personalize/sources/context_variables#context-variable-filters)允许 Decision Split 和 Audience Paths 直接读取 `product.stock`，也可读取入口属性和 Agent 输出。 | **代码核对**。两个分支共用画像和分群查询，缺少本次旅程的变量来源、类型与字段路径。[筛选器](../../../app/ui/canvas-audience-definition.tsx#L7) · [分支执行](../../../lib/braze-store.ts#L3457) |
| 下单同款停止 | [Action Paths 和退出条件](https://www.braze.com/docs/user_guide/messaging/design_and_edit/personalize/sources/context_variables#for-action-paths-and-exit-criteria)支持事件属性与本次上下文或动作发生时的用户属性比较。 | **22–25**。固定 SKU 能区分同款和异款。当前只能填常量，把 Liquid 写进这个输入框也不会动态求值。退出事件复用相同匹配器。[条件编辑](../../../app/ui/canvas-property-filters.tsx#L8) · [运行匹配](../../../lib/canvas-runtime-model.ts#L83) · [退出判断](../../../lib/braze-store.ts#L3054) |
| 发送消息 | [官方变量语法](https://www.braze.com/docs/user_guide/messaging/design_and_edit/personalize/sources/context_variables)在各节点引用本次运行最新值，例如 `{{context.${product}.name}}`。 | **28–31、53、54**。入口和同一节点的后续变量读取官方语法为空。邮件主题和 Push 正文均得到 `A= B=Boots`，A 使用官方语法，B 使用本地 `canvas_context`。Webhook 则能读出覆盖后的 `TRAIL-01-3`。[消息编译](../../../lib/braze-store.ts#L2974) · [Webhook 合并](../../../lib/webhook-model.ts#L150) |

**并行进入后的去重规则也要一起实现。** [Braze Action Paths](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/action_paths#canvases-with-re-eligibility)关闭排名时，同一动作只推进最早的匹配记录，对匹配记录去重，不匹配的旅程继续等待。开启排名时，各次进入在各自窗口结束时独立结算。当前入口先排除了并行旅程，[事件循环](../../../lib/braze-store.ts#L3149)也没有按匹配记录选最早一次的逻辑。仅删除入口拦截会引入重复推进风险。

## 2. 时间、退出和转化

| 观察点 | Braze 规则 | 项目实测及影响 |
| --- | --- | --- |
| **2、8** | [Delay](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/delay_step)到达时已过指定日期应退出。停用期间到期，恢复后也不补发。 | 12 点进入一个截止 11 点的节点，立即生成后续 Push。等待 1 小时的旅程停用，2 小时后恢复也生成 Push。[过去时间被抬到当前时刻](../../../lib/canvas-step-model.ts#L56) · [恢复逻辑](../../../lib/braze-store.ts#L3974) |
| **9–11** | [个性化等待](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/delay_step#personalized-delays)保留 String 的时区偏移，Time 统一为 UTC。 | 带 `-08:00` 的日期字符串指定 10 点应在 18:00 UTC 继续，实际为 10:00 UTC。仅有 `time_zone=Asia/Shanghai` 时，用户当地 9 点的预览正确，运行时间是当地 17 点。[日期截断和字段读取](../../../lib/braze-store.ts#L3422) · [预览](../../../lib/canvas-preview.ts#L85) |
| **48** | [按用户本地时间进入](https://www.braze.com/docs/user_guide/messaging/canvas/create_a_canvas)需要在 UTC+13 对应计划时间和用户本地时间两次符合受众。 | 第一次检查时不符合，上海当地 9 点前才符合，项目仍进入。[调度扫描](../../../lib/braze-store.ts#L3648) |
| **12–15** | [转化事件](https://www.braze.com/docs/user_guide/messaging/messaging_fundamentals/conversion_events)按进入时间加最长路径、再加转化期限，排除个性化等待。退出后窗口仍可有效。 | 最长路径 48 小时、期限 24 小时，官方合计 72 小时。界面取较大值显示 48 小时，执行器只算 24 小时，第 60 小时下单未计入。5 秒 Action Paths 还被最长路径函数算成 432,000 秒。相同事件在有效窗口内重复发生能正确去重。[展示](../../../app/ui/canvas-conversions.tsx#L16) · [时长](../../../lib/canvas-builder-model.ts#L25) · [归因](../../../lib/canvas-conversion-model.ts#L10) |
| **17、18** | [事件属性](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/message_step#event-properties)只供 Action Paths 命中后的第一条适用消息读取，中间可经过普通节点。 | 下单带 `TRAIL-02`，预览的两条 Push 都能读到，运行时两条都为空。应仅第一条有值。[预览赋值](../../../lib/canvas-preview.ts#L98) · [运行只保存匹配事件 ID](../../../lib/braze-store.ts#L3363) · [消息入参](../../../lib/braze-store.ts#L3314) |
| **20、21** | [路径预览](https://www.braze.com/docs/user_guide/messaging/canvas/testing_canvases/preview_user_paths)中，所选动作同时满足退出条件时应结束。 | 同一订单既是分流条件也是退出条件。运行时正确终止，预览仍进入用户更新步骤。[预览循环](../../../lib/canvas-preview.ts#L60) · [运行顺序](../../../lib/braze-store.ts#L3134) |
| **16、19** | [Decision Split](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/decision_split)允许未接线的一侧自然退出。[Audience Paths](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/audience_paths)按顺序首个匹配，发布后顺序锁定。 | 仅连接 Yes 会被拒绝。已发布的受众组顺序反而可通过保存接口调整。[图校验](../../../lib/canvas-model.ts#L78) · [图保存](../../../lib/braze-store.ts#L2881) |
| **26、27、45–47** | [Action Paths](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/action_paths)的邮箱触发包含新增和更换。数组属性不参与变更触发。共享地址的邮件别名点击可以让至多 100 个同邮箱档案参与匹配。 | 更换已有邮箱未触发，数组变更却触发。两个同邮箱档案都在等待时，记录一次外部邮件别名点击，仅原档案通过。[画像事件](../../../lib/canvas-event-model.ts#L111) · [点击回执](../../../lib/braze-store.ts#L2480) |

## 3. 跨 Campaign 和 Canvas 的发送规则

| 观察点 | 官方要求 | 项目实测及影响 |
| --- | --- | --- |
| **59–62** | [消息优先级](https://www.braze.com/docs/user_guide/messaging/messaging_fundamentals/message_prioritization#evaluate-canvases)会从当前节点或未来定时入口向后推算。可穿过固定等待、Context、用户更新等节点，在分支按可能的渠道去重，遇到 Action Paths 等不确定节点暂停。 | 同一用户每天 1 条。低优先级 Campaign 13 点竞争时，项目能为 14 点的高优先级 Canvas Push 留出额度。只在等待和 Push 之间插入 Context，再评估就允许 Campaign 使用额度。[候选消息只查队列和直接下一步](../../../lib/braze-store.ts#L1264) |
| **63、64** | [同优先级裁决](https://www.braze.com/docs/user_guide/messaging/messaging_fundamentals/message_prioritization/faq)中，Canvas 优先先进入的一条，Campaign 优先重试窗口更早结束的一条。 | 12 点进入 A、14 点发，12 点半进入 B、13 点发。实测 B 可先占额度。共用算法按到期时刻与任务 ID 判定，Campaign 也缺少重试截止时刻比较。[优先级判定](../../../lib/frequency-capping-store.ts#L93) |
| **38、39** | [频控](https://www.braze.com/docs/user_guide/messaging/messaging_fundamentals/frequency_capping)公开上限为每工作区 15 条规则、每条最多 100 条消息。无用户时区时回退到工作区时区。 | 本地默认 10 条，可配置到 15。校验允许 101 条消息。代码显示无用户时区时使用 UTC，工作区非 UTC 时重置日界不同。[工作区上限](../../../lib/frequency-capping-store.ts#L13) · [条数校验](../../../lib/frequency-capping-model.ts#L57) · [时区](../../../lib/frequency-capping-store.ts#L137) |
| **49–52** | [免打扰](https://www.braze.com/docs/user_guide/messaging/messaging_fundamentals/quiet_hours)按用户当地时间判断。API 触发 Campaign 命中时取消当次，API 触发 Canvas 使用旅程设置。 | 仅给出 `time_zone`，上海 20 点命中 19–21 点禁发区间，预览跳过，Canvas 初次准备仍生成内容。普通队列稍后还会复查时区，无法据此断言真机收到。API 触发 Campaign 的任务实测又排队 15 分钟。[初次判断](../../../lib/braze-store.ts#L3285) · [队列复查](../../../lib/braze-store.ts#L3783) · [Campaign 延后](../../../lib/braze-store.ts#L1518) |
| **56–58** | [Content Optimizer](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/content_optimizer_step)至少学习 7 天，最迟第 15 天给出优化或调整建议。Push 优化打开，单个组件最多 5 个变体。 | 两个组合各 30 次曝光、均 0 打开就返回 `optimized`。Push 可以选点击，提交 6 个变体也通过组件校验。这里检查的是 Canvas 内容优化，Campaign 的 Winning Variant 和持续变体选流有独立实现。[决策算法](../../../lib/canvas-runtime-model.ts#L240) · [编辑器](../../../app/ui/canvas-optimizer-settings.tsx#L10) |

## 4. 其他边界和仅从实现确认的缺口

- **变量容量已复现，观察点 35–37、42。** [变量限制](https://www.braze.com/docs/user_guide/messaging/design_and_edit/personalize/sources/context_variables#considerations)要求每节点最多 10 个、名称最多 100 字符、定义最多 10,240 字符、合计最多 50 KB。现有[校验](../../../lib/canvas-step-model.ts#L86)已限制 10 个、重名和名称字符集，但接受 101 字符名称、10,241 字符定义，两个 30,000 字节变量也全部保存。[消息入口属性](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/message_step)上限同为 50 KB，本地接受 60,000 字节的入口字段。
- **入口配置与 API。** [官方收件人对象](https://www.braze.com/docs/api/objects_filters/recipient_object)可逐人传 `context`。[单收件人尚未建档](https://www.braze.com/docs/api/endpoints/messaging/send_messages/post_send_triggered_canvases)时有查找重试。本地[触发接口](../../../app/api/canvases/%5Bid%5D/trigger/route.ts#L7)使用 `userIds` 和一份共享 `properties`，服务端遇未知用户直接抛错。重入界面只提供小时和天，指定窗口要求正数，缺零秒即时重入。[入口配置](../../../app/ui/canvas-wizard.tsx#L287)
- **分流类型。** [上下文变量](https://www.braze.com/docs/user_guide/messaging/design_and_edit/personalize/sources/context_variables)可与静态值、另一个变量或自定义属性比较，嵌套属性类型不符应判为不匹配。节日生日可按年内日期，预约或到期日按绝对时间。入口属性允许手填，Context 与 Agent 输出可选。普通 Segment 不应直接读取某一次旅程的变量。[本地比较器](../../../lib/canvas-builder-model.ts#L37)按事件实际值推断类型，缺少动态右值和旅程绑定。
- **失败与重试。** [Context 的重试](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/context#retry-behavior)由 `:retry` 显式开启。404 或重定向保留旧值而不更新。可重试的调用重试最多 5 次，耗尽后 Context 和 User Update 退出，Message 取消当条并继续。项目缺这组状态、独立重试和变量级 Not Updated 统计。Webhook 发送重试不能覆盖这里的上游数据查询。[Liquid 标签](../../../lib/email-liquid.ts#L40)
- **动态时间和有效期。** [官方变量用法](https://www.braze.com/docs/user_guide/messaging/design_and_edit/personalize/sources/context_variables#using-context-variables)包括 Action Paths 的个性化窗口、站内消息和 Banner 的动态有效期。本地[监听窗口](../../../lib/canvas-runtime-model.ts#L167)用固定数值和单位，[SDK 消息](../../../lib/braze-store.ts#L1337)未按 Context 决定这两类有效期。[Delay](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/delay_step)还区分日历日和完整 24 小时，本地[时长列表](../../../lib/canvas-step-model.ts#L9)没有日历日。
- **测试用户和预览。** [官方路径预览](https://www.braze.com/docs/user_guide/messaging/canvas/testing_canvases/preview_user_paths#entry-properties-and-context-variables)能识别 Liquid 与分流中引用的字段，允许测试前注入嵌套值。当前[测试弹窗](../../../app/ui/canvas-test-dialog.tsx#L36)可传模拟事件和 Agent 结果，[测试接口](../../../app/api/canvases/%5Bid%5D/test/route.ts#L46)缺少独立的入口及变量预填。预览里 Context 求值错误可阻断整条路径。
- **频控时序与重试资格。** [Braze 先查频控](https://www.braze.com/docs/user_guide/messaging/messaging_fundamentals/frequency_capping#when-frequency-capping-is-checked)，未触顶才进入免打扰等待，实际发送再查。普通 Canvas 单渠道路径已有前置检查，部分[优先级投递](../../../lib/braze-store.ts#L3280)将首次准入推迟至队列，且 [Campaign 队列](../../../lib/braze-store.ts#L1518)先处理免打扰。[重试窗口](https://www.braze.com/docs/user_guide/messaging/messaging_fundamentals/message_prioritization#retry-windows)应短于最短重复发送间隔，带例外事件的动作 Campaign 不支持重试。本地[重试选项](../../../app/ui/frequency-capping-controls.tsx#L54)统一为 0–3 天，未见相应组合校验。
- **内容优化的发布与历史。** [官方发布后约束](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/content_optimizer_step)包括固定已有活跃变体内容、组件和优化目标，允许增删活跃状态并重新学习，保留旧报表。现有[图保存](../../../lib/braze-store.ts#L2881)缺少对应锁定，[结果聚合](../../../lib/braze-store.ts#L3185)按节点收集，未见按内容版本重置和发送后 7 天截断。此处只对照公开行为，不推断 Braze 内部算法。

## 5. 验收建议与复现

1. **先防错发和漏发。** 同一用户 A、B 两个 SKU 同时在途，购买 A 只影响 A。再加购 A，验证排名开关两种去重方式。过期、停用跨到期、缺少用户时区都应有明确结果。
2. **让各节点共享同一份运行数据。** 一次查商品，后续分流、邮件、Push、Webhook 均读取同一份结果。覆盖旧值、接口失败、类型错误、单变量中断和部分用户失败都要验证。分别断言预览与执行的路径、文案及退出原因。
3. **对齐统计和跨任务调度。** 把 48 小时路径加 24 小时转化期限的展示、实际归因与决策统一到 72 小时。把低优先级 Campaign 与高优先级 Canvas 分别放在直接消息、Context 过渡、分支和个性化等待场景，验证最后一个名额和重试日期。

本次已确认正常的对照包括指定窗口内拦截重入、先前等待结束后的再次进入、固定 SKU 匹配、Webhook 读取更新后的库存、真实退出优先于动作分流、有效窗口内去重、直接下一步高优先级消息预留额度。以上结果仅覆盖本报告列出的配置。未覆盖所有付费开关、所有渠道的第三方回执、线上 Braze 逐屏比对或完整的 HTTP 和浏览器端到端套件。

从仓库根目录使用 Node 22.22.3 运行。脚本输出 JSON，`matches` 表示实际值是否符合所列预期。脚本本身执行成功只代表采集完成。候选消息检查使用离线配置，仅调用额度判断，未启动外部发送。

```sh
node --conditions=react-server --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-transform-types --import ./scripts/register-runtime.mjs docs/audits/canvas-runtime-2026-12-12/probe.mjs
PREDICTIVE_PYTHON="$PWD/.venv-predictive/bin/python" npm run test:all
```
