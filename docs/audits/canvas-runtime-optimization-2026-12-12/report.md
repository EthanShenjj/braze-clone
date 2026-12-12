# Canvas 运行规则与全局对照组验收

> **后续验收已完成。** [查看最新报告及三轮全局对照组结果](../canvas-runtime-recovery-2026-12-12/report.md) · [真实环境验收清单](../canvas-runtime-recovery-2026-12-12/environment-checklist.md)

2026-12-12 · 本次复测覆盖上轮遗留的四项改动，沿用原有 64 项规则对照。全局对照组恢复使用 1,000 个初始用户的原始规模。 [上轮验收](../canvas-runtime-retest-2026-12-12/report.md) · [64 项对照断言](../../../tests/canvas-braze-observations.test.mjs)

## 四项改动

| 项目 | 实现与验收证据 |
| --- | --- |
| Connected Content 缓存 | GET 默认 300 秒，POST 通过 `:cache_max_age` 启用缓存，支持 300–14,400 秒和 `:no_cache`。符合条件的 Campaign 和 Canvas 请求可以在同一工作区内复用。认证、工作区和请求内容分开计算缓存键。直接引用个人标识的请求在本次渲染内处理，超过 1 MiB 的响应跳过共享缓存。节点菜单可查看请求状态、耗时、尝试次数和缓存结果。 [Braze 缓存规则](https://www.braze.com/docs/user_guide/messaging/design_and_edit/personalize/connected_content/caching_responses) · [缓存回归](../../../tests/connected-content-cache.test.mjs) |
| Context 与 User Update 重试 | HTTP 调用保留 `:retry` 的 5 次上限。额外的节点重试覆盖暂时无可用促销码及可识别的临时渲染错误。按运行、用户和节点持久化重试，最多 13 次，退避从 2 秒起并封顶 5 分钟。测试分别覆盖补码后恢复、仅分配一个码和耗尽退出。 [Braze 节点重试](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/context#retry-behavior) · [运行集成回归](../../../tests/canvas-runtime-execution.test.mjs) |
| Content Optimizer 步骤分析 | 从节点操作菜单进入 Content Analytics。支持日期、内容版本、学习状态、按日发送分配、发布标记和组件／组合两张表。统计以发送事实与对应回执为准，优化指标在发送后 7 天内去重，历史版本可以单独筛选。 [Braze 步骤分析](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/content_optimizer_step#analytics) · [数据回归](../../../tests/canvas-optimizer-analytics.test.mjs) · [浏览器回归](../../../tests/canvas-content-analytics-e2e.py) |
| 在途运行版本 | 已有 v1/v2 运行使用原图和可用的配置快照。新 v3 运行在第一次评估消息节点时采用已发布内容；该节点一旦评估，后续延迟和重试继续使用已分配的定义与组合。发送仍然检查实时工作区频控、全局对照组和订阅资格。已验证修改前进入的旧运行和新运行并行。 [Braze 在途编辑规则](https://www.braze.com/docs/user_guide/messaging/canvas/faqs#how-does-editing-a-canvas-affect-users-already-in-the-canvas) · [运行版本回归](../../../tests/canvas-runtime-execution.test.mjs) |

## 1,000 用户全局对照组

**通过，含测试服务器启动共 100.972 秒。** 上轮同规模脚本超时，只在 150 个初始用户下完成复测。本轮首次非豁免 Canvas 启动耗时 7.193 秒，标签豁免 Canvas 启动耗时 21.150 秒，延迟 Canvas 启动耗时 7.450 秒，推进延迟任务耗时 11.460 秒。

脚本在第一次读取时断言数据库有 1,000 个用户，随后增加 100 个用户验证分桶。覆盖重复发送的稳定成员、全局与任务对照组交集、Campaign 和 Canvas 标签豁免、SMS 与 WhatsApp、邮件退订、受众预估、延迟发送前撤销豁免、CSV、报告及并发保存保护。 [复测脚本](../../../tests/global-control-api.py)

性能采样发现 Canvas 每次频控检查都重新读取标签在整个工作区的引用记录。运行时现在只查询标签定义，继续使用原有父子标签关系。Campaign 静态消息也跳过无关的 Liquid 数据准备。资源类型、Canvas 事件队列、运行记录与 SDK 消息查询补充了适用索引。

## 与 Braze 仍有差异

| 范围 | 差异与证据边界 |
| --- | --- |
| 缓存与诊断 | 本地使用 SQLite TTL 和请求租约，Braze 的多层缓存可提前驱逐。本地缓存额外按有效请求头及凭据隔离，HTTP 响应读取上限为 2 MiB，诊断面板显示经过收敛的请求元数据。Campaign 的 Connected Content 重试随发送任务执行，单次调用重试没有跨重启恢复。SDK Content Cards 的首次展示取数时机仍有差异。 [Braze 缓存架构与渲染流程](https://www.braze.com/docs/user_guide/messaging/design_and_edit/personalize/connected_content/caching_responses) |
| 节点重试 | 本地采用明确的 13 次上限及退避时钟。Braze 公布约 13 次额外重试，未公布完整错误分类或间隔。已验明的促销码和临时渲染故障可以恢复，其他供应商内部故障需单独对照。 [Braze Context 重试](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/context#retry-behavior) |
| 优化算法、报表与回执 | 本地使用显著性判定加探索流量，Braze 的模型权重与学习信号未公开。步骤级分析已可用，跨 Optimizer 步骤的 Report Builder 专项对比、用户 Messaging History 的变体展示以及 RCS 已开启读回执人群的分母口径仍有差异。 [Braze Optimizer 分析与跨步骤报表](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/content_optimizer_step#analytics) |
| 个性化测试 | 本地可输入类型化 JSON 和模拟取数响应，逐变量预填控件仍与 Braze 有差异。 [Braze Context 测试](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/context) |
| 在途兼容与真实服务 | 旧数据缺失原始快照时会使用现存配置作为回退。本轮验证同一服务内的规则版本隔离，未验证滚动部署期间不同代码版本的 worker 同时消费同一数据库。真实 Braze 账户权限、SDK 生命周期和供应商回执需要独立实测。 [Braze Canvas FAQ](https://www.braze.com/docs/user_guide/messaging/canvas/faqs) |

## 复测证据

| 测试 | 结果 |
| --- | --- |
| Node 全量回归 | 939 通过，0 失败，0 跳过 |
| Braze 规则对照 | 64 项匹配，含原先修复的 42 项和原有 22 项正常对照 |
| Python 预测与推荐模型 | 5 通过，0 失败 |
| 独立 HTTP 测试 | 21 个脚本通过，含 1,000 用户全局对照组 |
| 浏览器回归 | 8 个脚本通过。巡检 80 个页面、13 个渠道入口及 7 项工作区交互。新增 Content Analytics 菜单、报表、日期校验和工作区隔离测试通过 |
| Next.js 生产构建与 Git 空白检查 | 均通过 |

独立 HTTP 与浏览器测试使用各自的临时数据库和模拟供应商。性能数字包含本机测试负载，仅用于与同规模本地回归对照。 [逐项验证记录](verification.json)
