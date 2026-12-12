# Braze Canvas 功能验收复测

后续四项运行能力及 1,000 用户全局对照组的复测见 [Canvas 运行规则与全局对照组验收](../canvas-runtime-optimization-2026-12-12/report.md)。

2026-12-12 · 与 [原验收报告](../canvas-runtime-2026-12-12/report.md) 使用同一套 64 项观察点。原来存在差异的 **42 项全部通过**，原来的 **22 项正常对照继续通过**。逐项记录保留了原编号、修复前后实测值和可重跑脚本。 [42 项明细](changes.md) · [原始复测数据](observations.json)

## 运行规则

| 领域 | 本轮落地和验证 |
| --- | --- |
| 并行进入 | 真实运行中同一用户可同时持有多个购物旅程，零秒重入可保存。相同动作先推进最早匹配的未排名旅程。同 SKU 的重复匹配结束等待，其他 SKU 继续。 |
| Context、Connected Content | 动态 SKU 请求在 Worker 中执行。同一运行下游读取已保存的商品对象，失败变量保留原值。测试覆盖并发 Worker、单人重试和重试耗尽退出，其他用户可以先继续。 |
| 分流、退出、个人化 | Decision Split 和 Audience Paths 新增 Context Variable 筛选。Action Paths 与退出条件可以比较事件属性和本次旅程的变量。Action Paths 事件数据只传入第一条适用消息。 |
| 时间和归因 | 延时、预览与运行使用统一的时间解释。过去的延时日期、停用期间到期、用户时区和夏令时均按规则处理。最长路径与转化期限相加。 |
| 跨任务发送 | 上限 15 条频控规则，每条上限 100 条。工作区已有显式上限继续生效。优先级预测穿过确定步骤，并按消息竞争关系预留额度。API Campaign 命中免打扰时结束当次发送。 |
| Content Optimizer | 使用 7 天最低学习期、15 天无足够信号时给出调整建议、7 天发送归因和公开的渠道限制。发布后锁定组件与已有变体内容。停用或新增变体会使用新一轮数据学习，历史运行保留已分配的组合。 |

参照 [Context](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/context)、[Action Paths](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/action_paths)、[Delay](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/delay_step)、[Frequency Capping](https://www.braze.com/docs/user_guide/messaging/messaging_fundamentals/frequency_capping)、[Message Prioritization](https://www.braze.com/docs/user_guide/messaging/messaging_fundamentals/message_prioritization) 和 [Content Optimizer](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/content_optimizer_step)。

## 兼容性与运行配置

- 原 Canvas 触发接口继续接受 `userIds` 和 `properties`。扩展的 `recipients` 可逐人传 `context`，单用户档案暂缺时可在一小时内重试。旧格式重复提交仍返回本次进入 0 人。
- 新运行保存配置快照及规则版本。已有运行读取持久化图和配置，过期和重复投递防护同时生效。转化窗口扩展仅用于新版本快照。部分共享运行校验也会应用于在途步骤，双版本行为隔离尚未覆盖每个节点。
- Test Canvas 可传入口属性、Context、模拟取数响应。显式请求可以调用一个允许的 HTTPS URL。正式 Worker 的取数域名通过 `CANVAS_CONNECTED_CONTENT_ALLOWED_HOSTS` 配置，可为每个域名配置自己的 Authorization 值。测试使用临时数据库和假供应商回执。

## 二次对照发现

| 尚存差异或待验证点 | 当前依据 |
| --- | --- |
| Content Optimizer 的智能分配精度与分析界面 | 本地使用显著性加探索流量。Braze 未公开内部算法。步骤级变体报表及发布节点上完整的学习状态展示仍需补齐。 |
| Connected Content 高级调用 | 已实现 GET、POST、动态 URL、请求体、请求头、`:save`、模拟预览、允许清单及 5 次请求重试。Braze 的完整缓存选项，以及促销码等异常的额外节点级退避仍有差异。 |
| 工作区与渠道范围 | 公开规则内的能力上限由本地工作区配置控制。Braze 账户中的真实权限、分批开通和第三方回执尚待实测。 |
| 个性化配置边界 | 预览识别引用字段，并允许填入类型化 JSON 与取数响应。Braze 的逐变量预填控件仍有差异。 |

原始 64 项均有本地可重复验证。该数字覆盖本验收项目中的行为，产品其余模块和 Braze 私有算法需要独立证据。

## 自动化复测

| 测试 | 结果 |
| --- | --- |
| Node 全量回归 | 932 通过，0 失败，0 跳过 |
| 原始 Braze 规则对照 | 64 通过，0 项差异 |
| Python 预测与推荐模型 | 5 通过 |
| Next.js 生产构建 | 通过 |
| Git 空白检查 | 通过 |
| 独立 HTTP 脚本 | 21 个脚本。20 个通过，1 个在 1,000 用户规模下超时。超时脚本以 150 个初始用户另行复测通过 |
| 浏览器测试 | 7 个脚本通过。巡检 80 个页面和 13 个渠道入口，7 项工作区交互通过 |

[全量对照断言](../../../tests/canvas-braze-observations.test.mjs) · [购物车并行、取数重试和缺档重试集成测试](../../../tests/canvas-runtime-execution.test.mjs)

Node 版本使用 22.22.3。独立启动测试服务器时启用仓库中的 HTTP 模拟供应商，并为每个用例创建临时 SQLite 数据库。浏览器使用本机安装的 Chromium 内核浏览器，[验证记录](verification.json) 保留了每个独立测试的结果。
