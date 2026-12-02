# Predictive Events 功能还原方案

日期：2026-12-01。状态：用户已要求实现，并指定使用 LightGBM；按本地 / 自托管范围执行。

## 目标与约束

在当前 Braze Clone 中增加独立的事件预测模块，支持创建预测、检查历史数据、运行训练、查看分析、更新用户分数，以及在 Segment、Campaign 和 Canvas 中复用结果。用户没有 Braze 正式功能权限，因此以公开手册及其截图为交互依据，不访问未授权接口。

“还原”包含可操作的界面和实际的数据处理。Braze 公开了使用梯度提升决策树的算法家族，但未公开完整特征工程、参数、数据管道及服务端实现。本项目采用独立实现，界面、状态和公开业务规则对齐手册；预测效果、耗时和所有数值都来自本地引擎，不宣称与 Braze 模型完全相同。

本次范围是 Predictive Events，不同时新增 Predictive Churn、AI Item Recommendations 或真实消息发送。现有推荐模块继续保留。

## 研究依据

以下为 2026-12-01 核对的官方资料；产品事实与后文的项目实现选择分别说明。

1. [Predictive Events 概览](https://braze.com/docs/user_guide/brazeai/predictive_suite/predictive_events)：独立模型、梯度提升树、0–100 分数、三档类别、预览版限制。
2. [Create an event prediction](https://braze.com/docs/user_guide/brazeai/predictive_suite/predictive_events/creating_an_event_prediction)：五步创建，三种事件来源，最长 60 天，Full Filter Mode，草稿、训练、分数排期、两周重训练和归档。
3. [Predictive event analytics](https://www.braze.com/docs/user_guide/brazeai/predictive_suite/predictive_events/analytics)：20 桶分布、区间选择、预期命中、lift quality、相关行为表、档案及导出；历史目标事件通常需要至少 3,500 名用户。
4. [Segmentation filters](https://www.braze.com/docs/user_guide/audience/segments/segmentation_filters)：Event Likelihood Score、Event Likelihood Category，均需选择对应预测模型。
5. [Subscription upgrades use case](https://braze.com/docs/user_guide/brazeai/predictive_suite/predictive_events/use_case)：自定义事件预测与 Segment、Canvas Audience Paths 的使用闭环。
6. 已实际查看的[官方基础配置截图](https://www.braze.com/docs/assets/img/purchasePrediction/purchases_step1.png)：Prediction Basics、名称、可选描述。其余页面以公开页面截图及描述作为后续实现参考；不可验证的像素细节沿用项目现有设计系统。

产品合同概括：创建步骤为基础信息、事件、人群、更新排期、构建确认；来源包括 purchase、custom、order placed。正式版最多五个同时有效的模型，预览版一个。预览模型不参与消息定向，也不定期更新用户分数。归档停止更新，恢复后继续排期。训练与打分独立运行。[1][2]

分数采用 0–100，分析展示 20 桶及 Low / Medium / High 分类，支持区间选人、估计命中、质量和相关行为。官方给出 50、75 两个类别边界，但共享端点归属不够明确，采用下文的确定性定义。官方质量指标是 lift quality，不能用 ROC-AUC 的百分比冒充。[3]

## 已有代码与接入点

- `app/ui/workspace-pages.tsx`：Analytics 菜单目前没有事件预测入口。
- `app/ui/dashboard.tsx`：统一工作区页面分发，可挂载独立页面。
- `lib/navigation.ts`、`lib/audience-navigation.ts`：页面与工作区路由解析。
- `app/ui/audience-supporting-workspaces.tsx`：Predictive Events 卡片目前为 Braze 外链。
- `app/ui/audience-user-search.tsx`：Predictions 区域目前只展示普通用户属性。
- `lib/campaign-filter-catalog.ts`、`lib/audience-rule-schema.ts`、`app/ui/audience-rule-editor.tsx`：人群筛选目录、类型及编辑器。
- `lib/braze-store.ts`：工作区数据、用户、事件、消息历史、人群 SQL，以及 Campaign / Canvas 运行时。
- `scripts/canvas-worker.mjs`、`compose.yaml`：已有持久 SQLite 与常驻任务的运行方式，可增加独立预测 worker。

必须注意：`/engagement/predictions/:id/:workspace` 当前还被商品推荐详情使用，不能整体改成事件预测路由。

## 方案比较与推荐

| 方案 | 能力 | 代价与前提 |
| --- | --- | --- |
| A. 项目内训练与打分，推荐 | 全套界面、实际训练、分析与运营复用；复用 Node 22 和 SQLite | 使用项目实现的模型与评估，需要持久磁盘和后台 worker |
| B. 对接外部 ML 平台 | 同样的产品流程，训练与调度交给外部服务 | 需要选定服务、凭证、网络及预算，当前项目没有可直接复用的预测服务 |
| C. 界面演示 | 可演示配置、状态及明确标识的样例结果 | 无法满足实际事件训练、自动打分及真实运营筛选的目标 |

默认建议 A。该选择由实现方提出，仍待用户确认。后端保留模型引擎接口，未来可替换训练实现，但本次不增加外部服务依赖。

## 用户体验

### 入口与结构

```text
Analytics → Predictive Events
  ├─ 列表：Active / Draft / Archived，搜索，创建，重命名，归档 / 恢复
  ├─ Create Prediction → Event Prediction
  │    Basics → Event Tracking → Prediction Audience → Update Schedule → Build
  └─ 模型详情：训练 / 等待 / 失败状态，或 Analytics + Settings
       分数分布 → 选分区间 → 命中估计 → 质量 → 相关行为
       Create Segment / Create Campaign / Export Scores
```

界面继续使用英文，延续现有侧栏、表格、卡片、表单和紫色主按钮。优先还原资料可确认的结构与行为。列表及向导都支持直接 URL、刷新恢复、切换工作区、加载失败重试与未保存变更保护。

规范入口为 `/analytics/predictive-events?workspace=...`，详情及创建使用其子路径。兼容已观察到的原生列表路径 `/engagement/predictions/predictions/:workspace?modelType="purchase"`，并将现有外链改成本地入口；原有推荐详情路由不变。

### 五步向导

1. **Basics**：工作区内名称唯一、描述可选。Forward、Back、Build Now；Build Now 只跳到确认页，不立即训练。
2. **Event Tracking**：purchase / custom / order placed；custom 从本工作区事件目录选择。窗口为 1–60 整天。展示历史覆盖、正负样本、缺失数据及可构建性；错误定位到具体字段。
3. **Prediction Audience**：All Users 或复用现有 AND / OR 人群编辑器；显示实际人数。提示不要用目标事件结果排除训练样本；仍可在后续运营人群中排除已首充用户。需要历史重建的过滤器进入 Full Filter Mode。
4. **Update Schedule**：Daily / Weekly，时间和时区；Weekly 选择星期。界面分别展示下一次分数更新和模型重训练时间。排期选项及默认值为项目实现选择，待实现时继续核对公开截图。
5. **Build**：汇总名称、事件、窗口、人群、排期、数据条件。Save As Draft 不创建训练任务；Build Prediction 在服务端重新校验并入队。

Full Filter Mode 必须先保存人群及特征快照，再等待一个完整事件窗口收集标签。界面显示 collecting 和实际到期时间；不通过前端计时器伪造训练完成。首次只有一期成熟标签时，按用户隔离划分训练集与验证集，并明确显示为同期留出验证；不为满足时间外验证而额外等待第二个窗口。积累多期快照后再提供时间外验证，两种验证方式在质量报告中分别注明。

### 模型生命周期

- 产品状态：Draft、Collecting、Training、Active、Failed、Archived。
- 任务状态独立存储：Queued、Running、Succeeded、Failed、Canceled。
- 修改模型定义后需重新构建；旧的已发布分数不会被半成品覆盖。
- 初次训练失败显示实际错误并可返回编辑；重训练失败保留上一成功版本并标记更新时间及警告。
- 归档保留模型、运行记录及分析，停止所有后续自动工作；恢复时校验额度并重新安排到期任务。
- 有运营引用时，归档前展示影响范围。已归档或不存在的模型不可被新筛选选择；已有引用明确报错并阻止任务发布，恢复模型或移除筛选后继续。这一行为是项目的确定性处理规则。
- 正式模式五个额度由 Collecting / Training / Active 占用；Draft 不占用。预览模式限制一个有效模型。额度在事务内校验，不能通过并发构建或恢复绕过。
- Demo 使用隔离的合成样例与显式标识，不写入真实用户分数、不能用于运营筛选。预览模式使用实际数据但不定期更新或参与发送定向；分析页可演示其结果。

## 训练与打分的项目实现

### 数据与最低要求

使用同工作区的用户、`user-events` 和有效消息互动记录。识别购买对象、`ecommerce.order_placed`、会话与指定自定义事件；无效时间、未来事件、测试、模拟、机器人及其他工作区的数据不得进入正式训练。

真实数据模式默认采用官方资料所述的 3,500 名历史目标事件用户门槛，同时要求正负类别和可用于验证的成熟标签窗口。只有约 1,000 名用户的现有种子数据通常不能达到门槛，应明确显示数据不足。提供隔离 Demo 供完整流程体验；测试可使用独立夹具，不能从浏览器降低正式门槛。

数据门槛、规模上限和内存预算在服务端执行。资料中的一亿人是 Braze 的上限，不代表当前单机实现可以承载；本地规模超限应明确拒绝或分批执行，不静默抽样后展示全量结论。

### 防止历史回看泄漏

- 输入特征仅从观察时点之前的数据构建，标签来自观察时点之后、长度等于预测窗口的事件。
- 有足够可重建历史时，训练窗口早于验证窗口，训练和验证的标签区间不重叠；同一个用户可出现在不同时间窗口，但不使用用户 ID、邮箱或行号作为模型输入。
- Full Filter Mode 首次构建没有两期成熟标签时，使用一期快照的用户隔离、固定种子分层留出验证，同一用户不能跨训练 / 验证集合。验证样本不参与拟合、参数选择或阈值调优。记录 `validationMode` 为 `user_holdout` 或 `out_of_time`，分析页展示不同的证据范围，不能把前者标成时间外回测。若任一集合缺少正负类别则数据条件不成立。
- 会话、目标及其他事件的频次、最近发生时间，购买次数与金额，以及消息互动均从有时间戳的历史记录计算。
- 当前累计属性不能直接充当历史特征。没有历史版本的动态属性或复杂过滤器需要快照 / Full Filter Mode，不能把今天的值用于假装过去已知的训练数据。
- 稳定抽样、固定种子和模型版本使相同输入可复现。保留样本量、数据截止时间、特征定义及验证区间。

### 引擎、发布与指标

独立 Node 调度 worker 调用 Python 官方 LightGBM 包，使用 binary / GBDT 目标。通过有界 JSON 协议传递训练、验证和推断矩阵，保存 LightGBM 文本模型工件；不使用 pickle。Python 进程有超时、输出及线程限制。树深、轮数、学习率、特征预算由实现方根据夹具和运行性能确定并记录。结果是本地 LightGBM 模型估计，不是 Braze 私有模型输出。Python 依赖锁定在 requirements 文件，并纳入本地安装和自托管容器。

分数存储为 0–100 数值；不要把展示分数直接解释为已校准的百分比概率。内部预测概率、展示分数、类别、模型版本和打分时间分别存储。类别边界明确为 Low `[0,50)`、Medium `[50,75)`、High `[75,100]`，这是对官方共享端点的项目处理选择。

所有用户的新一代分数写完、验证成功后原子发布 generation；失败不得发布部分用户。新一代移除已不属于预测人群的用户，缺少分数使用 null，不能以 0 代替。

分析页使用真实验证结果计算：20 桶分布、三档人数、所选区间人数与比例、验证样本覆盖、估计真阳性 / 假阳性、lift quality、相关行为比值、最近训练 / 打分及下次执行时间。质量依据官方描述的平均提升相对随机和理想模型归一化实现，并公开具体公式与并列分数处理；若无法验证同一公式，标注为本地 lift quality，不冒充 Braze 数值。ROC-AUC 等额外诊断单独命名。

质量标签按官方区间显示 Poor / Fair / Good / Excellent；边界在实现中统一。无可用验证集或分母为零时显示不足 / 不适用，不填入默认优秀指标。后续真实结果回测只使用 `scoredAt + eventWindow <= now` 的成熟预测；长窗口尚未结束时不能当作没有完成事件，也不能提前报告真实结果回测。相关行为表按群体平均分数相对全体平均分数计算，在重训练后更新，与日常打分更新区分；只展示实际存在的属性 / 行为，并标明相关性含义。

本地训练实际完成即可切换详情，不刻意等待官方服务的分钟级耗时。不发送完成邮件，使用产品内通知；邮件通知仅在未来明确接入通知服务后提供。

## 存储、任务与调度

新增独立模型、模型版本、任务、分数及 Full Filter 快照表，包含 workspaceId、definitionRevision、generationId 和时间字段。模型参数及分数不通过通用资源 CRUD 写入，从而保持校验及版本发布的单一入口。

单独的 `predictive:worker` 处理任务，复用 Node 22.22.3+、现有 TypeScript resolver、SQLite WAL 与事务方式，避免将较重训练塞入 Canvas worker 或 HTTP 请求。

任务由数据库原子领取，记录租约及心跳；崩溃后可恢复，重复领取或超时旧任务不能覆盖新版本。归档、定义修改和新版本发布都验证模型 revision。训练计算不持有长写锁；工件及分数发布阶段短事务提交。

分数更新按用户设置排期，重训练每两周到期。重训练后立即生成一轮新分数并更新分析，日常打分复用已发布模型。按工作区 IANA 时区计算日期，明确处理夏令时；停机后补一次到期工作再安排未来时间，不无限重放历史任务。失败有有限重试与明确错误。

支持真实时间运行及测试用 `--once --at`；只有显式 POST 或 worker 可以改变模型 / 分数，GET 不触发训练。运行状态提供队列数、最后心跳和可执行性供页面展示。

## API 与运营联动

计划提供模型列表 / 详情 / 草稿保存、数据检查、构建、重训练、刷新分数、归档 / 恢复、分析、导出和运行状态接口。命令使用 POST，编辑携带 expectedUpdatedAt；未找到 404，参数错误 400，能力不足 403，版本 / 额度冲突 409。工作区校验覆盖模型、事件、人群、分数及导出，并沿用现有工作区能力模型，不借此声称项目已有完整身份认证。

增加两种一等筛选字段，而不是要求用户手工输入自定义属性：

- `Event Likelihood Score`：选择本工作区可用预测 + 数值比较 / 区间 / 有无分数。
- `Event Likelihood Category`：选择预测 + Low / Medium / High / 有无分数。

同一 evaluator 用于 Segment 计数、Campaign 受众预览与实际发送、Canvas 入场和 Audience Paths / Decision Split。服务端拒绝 Demo、Preview、跨工作区、归档、未成功构建或递归引用当前预测的定义。缺失分数的用户只匹配显式空值条件。目标模型的训练人群不能引用自己的预测结果。

分析页的 Create Segment 保存模型 ID + 所选区间；Create Campaign 创建带相同筛选的草稿，不直接发布消息。用户档案显示该工作区各模型的真实分数、类别、版本和更新时间。CSV 导出从同一代分数读取，包含预测名称、用户 ID、分数、类别及计算时间。

## 部署边界

推荐交付在本地 / 自托管环境完成持久化及自动训练、打分的闭环，并为 Compose 增加预测 worker 与健康检查。

当前 Vercel 实例默认将 SQLite 放在临时目录，且没有常驻预测 worker。该环境不能承诺模型持久化和定期执行；新页面应准确显示运行环境状态，不把一次函数执行误报为持续运行。本次不自动迁移现有全部业务数据库、不创建外部收费服务，也不在浏览器伪造持久化服务器模型。

如果本次目标要求现有 Vercel 域名也长期运行完整预测，需要先决定持久数据库与任务运行平台；这会扩大到部署架构改造，不能只靠一次重新部署解决。

## 验收与交付

1. 官方资料对照清单：每项功能标为文档确认、项目选择或尚不可验证，附页面截图来源。
2. 真实五步创建、保存与刷新恢复；合法 / 无效窗口、事件、人群、同名和并发额度检查。
3. 用独立历史事件夹具构建实际模型，验证未来事件与其他工作区不会影响训练；存在两类样本及成熟验证区间。
4. 任务确实执行、训练失败可重试、重启恢复、版本冲突 / 旧任务 fencing、原子分数代切换。
5. 分数 0 / 50 / 75 / 100、空值与分类边界；分布人数和所选区间一致，质量和估计来自真实验证记录。
6. Daily / Weekly、两周重训练、时区 / 夏令时、停机补跑、归档停止和恢复；Preview / Demo 不能运营定向。
7. Segment、Campaign、Canvas 共享筛选结果；档案和导出与模型详情一致，跨工作区访问失败。
8. 浏览器检查列表 → 配置 → 训练 → 分析 → 创建 Segment / Campaign → Canvas 分流，以及空态、错误态、键盘和响应式布局。
9. 相关回归、TypeScript、生产构建与部署配置检查。已有全量测试失败应复核并如实列出，不能声称全部通过。

交付是可运行的产品实现、专项测试、官方对照说明和运行文档。设计获批后再形成逐项实施计划与实现任务，不在此阶段修改产品代码。

## 待确认事项

默认按方案 A，在现有架构内交付本地 / 自托管可完整运行的版本，同时提供明确标识的演示数据体验；Vercel 长期在线运行所需的持久化与调度平台另行选定。请确认这个范围，或说明本次必须同时覆盖现有 Vercel 生产环境的长期运行。
