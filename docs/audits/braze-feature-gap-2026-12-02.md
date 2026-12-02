# Braze 功能差距复核 · 2026-12-02

本轮以 `e5a76ae` 为基线，优先检查刚上线的 Predictive Suite、Item Recommendations 和 Decisioning Studio，再核对与这些能力直接相连的 Campaign、Canvas、数据接入和权限。Braze 侧以官方公开手册为准。当前账号没有展示的付费功能也纳入对标，但不据此判断账号权限。本轮检查源代码和上一轮部署验收记录，未运行真实投递或修改产品代码。

## 已上线的功能与运行边界

本地已经有两种 LightGBM 预测、四种推荐、Go/Pro 决策、队列、模型版本、预测筛选、Liquid 消费和决策反馈。Vercel 分支预览的四个页面及 API 已通过上一轮线上验收。该环境的 API 同时报出 `persistent: false` 或 `workerActive: false`。因此，把现有模型能力运行在持久化 Web 与 worker 上，是上线差距。运行要求见 [项目手册](../deployment/brazeai-suite.md) 和 [验收记录](../deployment/brazeai-suite-verification.md)。

## 功能差距

| 优先级 | 能力 | 当前项目 | 对标缺口及验收信号 |
| --- | --- | --- | --- |
| P0，上真实数据前 | 用户登录、工作区权限和脱敏审计 | 有用户管理页面、集成 API Key 和部分工作区筛选。查看 `app/api/workspace/[module]/route.ts`、`lib/integration-auth.ts` 和 `lib/workspace-service.ts`。 | 目录中的角色需要绑定实际登录身份并由服务端统一执行。训练、发布、导出、管理 Key 应有独立授权。用两个工作区验证越权读取、执行和导出均被拒绝，并留下操作记录。[Braze 权限集](https://braze.com/docs/user_guide/administer/global/user_management/permissions) |
| P0，上线 | 持久存储和真实事件反馈 | 本地的 ML、Canvas、Decisioning worker 已通过健康检查。Vercel 提供界面和 API 预览。消息执行器支持配置连接器，已验证本地测试回执。 | 用同一持久存储贯通四个服务；验证服务间共享模型、重启后任务继续、真实接收回执形成下一轮学习。真实渠道需按实际接入逐个验收。[本地部署配置](../deployment/self-hosted-sqlite.md) |
| P1 | Campaign 自动 A/B 择优 | 已有固定分流和 A/B 表单，`campaignFormCapabilities` 将 Optimize with BrazeAI 固定为不可用。Canvas Winning Paths 已有运行时。 | 单次活动先发送测试样本，再向剩余受众发获胜版本。持续活动根据成熟转化调整流量。报表记录分流、选胜依据与增益。[Optimize A/B tests with BrazeAI](https://www.braze.com/docs/user_guide/brazeai/intelligence_suite/variant_selection) |
| P1 | Go 素材组合及连续学习 | 每条 Action 固定组合主题、CTA、图和发送小时。发布新版本后，策略查询以版本 ID 为键，保留比较队列不能继承旧版策略状态。已有每日 AI/Random 信号，报表尚非完整 Email Performance。见 `lib/decisioning-model.ts`、`lib/decisioning-store.ts` 和 `lib/decisioning-service.ts`。 | 加入基础模板、独立素材组件、Campaign/Canvas 素材导入，兼容发布时复用未变化选项的学习状态。邮件效果与学习信号分开展示，覆盖按时间筛选的送达、退信、点击、退订。[Go 创意](https://braze.com/docs/user_guide/brazeai/decisioning_studio_go/creative_setup) · [Go 报表](https://braze.com/docs/user_guide/brazeai/decisioning_studio_go/reporting) |
| P1 | Pro 编排和仓库特征 | 已有 Email/SMS/Push/IAM 和 no-send、数值特征、预测和批量文件、收入/转化/数值目标。投递适配器生成专用 Campaign，见 `lib/decisioning-dispatch.ts`。 | 支持将 Action 映射到已有 API 触发的 Campaign/Canvas，可传创意上下文和决策 ID。让仓库特征与结果按计划同步，再验证经既有旅程投递和回写归因。[Pro 多渠道](https://www.braze.com/docs/user_guide/example_library/decisioning_studio/multi_channel) · [编排接入](https://braze.com/docs/user_guide/brazeai/decisioning_studio/orchestration_setup) |
| P1 | Connected Content | Liquid 可读取预先注入的 `__connectedContent`，当前代码只找到标签消费处，未找到实际请求适配。见 `lib/email-liquid.ts`。 | 在渲染时获取实时价格、库存或账户余额，并支持缓存、超时和备用内容。验收检查预览和正式模板使用同一个解析流程，并显示请求状态。[Connected Content](https://www.braze.com/docs/user_guide/messaging/design_and_edit/personalize/connected_content) |
| P1 | 智能发送时间和渠道 | 可用画像中的 `best_send_hour`，无值时用活动分布或默认时段；渠道筛选读取 `intelligent_channel`。代码扫描未找到持续生成这些画像字段的训练任务。见 `lib/campaign-scheduling.ts`、`lib/braze-store.ts`。 | 定期用真实互动数据计算时段和渠道偏好，给出冷启动要求、最低数据量、更新记录与可解释回退。[Intelligent Timing](https://www.braze.com/docs/user_guide/brazeai/intelligence_suite/intelligent_timing) · [BrazeAI 总览](https://www.braze.com/docs/user_guide/brazeai/) |
| P1 | 仓库同步和事件分发 | CDI 处理手动源行；Currents 和 Data Sharing 生成可下载快照。Technology Partners 的检查会明确报告外部连接未测试。见 `lib/workspace-service.ts`。 | 先接一个真实数仓，覆盖连接验证、表字段映射、增量游标、调度、错误重试。Currents 接一个真实事件目的地，验证增量写入、重复去除和失败恢复。[CDI 数据源](https://www.braze.com/docs/user_guide/data/unification/cloud_ingestion/sources) · [Currents](https://braze.com/docs/user_guide/data/distribution/braze_currents) |
| P2 | Canvas Content Optimizer | 已有手动组件变体、组合选择以及运行记录。生成建议按钮为禁用。见 `app/ui/canvas-optimizer-settings.tsx`、`lib/canvas-runtime-model.ts`。 | 支持带品牌约束的素材建议，以及能从共享组件和组合交互学习的持续流量分配，展示学习状态和组合表现。[Content Optimizer](https://www.braze.com/docs/user_guide/brazeai/content_optimizer) |
| P2 | Operator / Agent Console | 已有 Campaign、Canvas、Segment 等局部辅助和通用 Agent 记录。通用 Agent Run 的路径是调用配置的模型并保存结果。见 `lib/workspace-service.ts`。 | 补上版本化知识源、测试评估、运行时变量和结构化输出。可把已测试的 Agent 发布进 Canvas 或目录，并核对用量、评估结果和变更审核。[Operator 能力](https://www.braze.com/docs/user_guide/brazeai/operator/capabilities) · [Agent Console](https://www.braze.com/docs/user_guide/brazeai/agents) |
| P2 | 对外 REST API 和 MCP | 有鉴权的用户/事件入库、Feature Flag 读取和 Campaign 触发等 API。本轮未找到可对外提供的同级 MCP 入口。 | 优先补 Canvas 外部触发、状态查询和结果导出，提供可用的 API 文档与权限。真实数据访问控制就绪后再开放只读 MCP。[Braze API 目录](https://www.braze.com/docs/api/endpoints) · [BrazeAI 总览](https://www.braze.com/docs/user_guide/brazeai/) |

Predictive Suite 和 Item Recommendations 目前没有本轮确认的核心算法空缺。后续适合补训练完成通知、数据诊断和运营效果串联。推荐的 Recall/NDCG 反映离线排名质量。运营效果需要将展示的商品与测试组、点击和购买关联后衡量。

## 建议执行顺序

如果目标是**扩展可演示功能**，先做 Campaign Winning Variant，随后做 Go 的素材组件和策略延续，再做 Pro 绑定已有 Canvas。如果目标是**接真实客户和长期运行**，先完成持久化、授权和一个真实渠道的反馈闭环，再扩大模型和连接器范围。这一轮覆盖核心路径，未逐一验证所有扩展渠道、企业授权和附加产品。
