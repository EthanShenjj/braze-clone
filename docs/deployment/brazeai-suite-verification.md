# BrazeAI Suite 验证记录

验证日期：2026-12-01（Asia/Shanghai）。本次实现覆盖八项能力，保留既有 Predictive Events 和所有原有未提交修改。功能和界面参考 [Braze 官方手册](https://www.braze.com/docs/user_guide/brazeai/item_recommendations)，本地算法及其差异见 [运行手册](brazeai-suite.md)。本记录描述实际观察结果。

## 实现范围

| 能力 | 实际运行的算法 | 已验证的链路 |
| --- | --- | --- |
| Predictive Events | LightGBM 二分类 | 历史特征、独立验证、模型保存/重载、分数、人群筛选、图表、导出 |
| Predictive Churn | LightGBM 二分类 | AND/OR 存在/缺失定义、活跃人群、成熟标签、月度更新、风险筛选 |
| AI Personalized | PyTorch CPU 双塔 embedding/MLP | 负采样训练、按时间验证、安全权重重载、个性排序和热门补充 |
| Most Popular | 六个自然月的互动计数 | 来源/属性映射、目录过滤、统计排序 |
| Most Recent | 用户与商品最后一次互动 | 去重、个人排序、热门补充 |
| Trending | 近14天与此前56天比较 | 增长公式、最小样本、目录过滤 |
| Decisioning Studio Go | LinUCB + 10% epsilon 探索 | 邮件动作、AI/Random、点击归因、成熟学习、策略重载 |
| Decisioning Studio Pro | 同一上下文学习器及扩展动作/特征 | 业务目标、批量特征、多渠道、预算、no-send、资格规则 |

模型算法不依赖 LLM 接口。Braze 的私有权重和内部算法未公开，本实现采用可解释的本地方案。

## 浏览器验收

使用独立 SQLite 和 `suite-acceptance` 测试空间；真实客户账号保持只读，外部消息投递关闭。推荐训练数据为32个测试用户、8件商品和384条带时间戳的实际入库测试互动。

- Most Popular：从界面完成三步创建、检查数据、由独立 ML worker 发布，预览显示实际目录字段及模型/排序代次。
- Personalized：实际 PyTorch 训练后 Active；验证集77条、训练集307条。用户0首位为 Studio Headphones，用户1首位为 Reading Lamp，排序存在个体差异。测试目录仅8件商品，Recall@8=100%不代表生产质量；NDCG@8=67.1%。
- Most Recent：预览按最后互动排序，当前用户的4件历史商品之外补充4件热门商品，明确报告 fallback。
- Trending：6件商品满足增长条件，预览报告0件 fallback。
- Churn：通过五步界面创建隔离 Demo，Monthly/day31持久化；真实 LightGBM 生成194个符合条件的风险分数。页面如实显示 ROC-AUC0.5/Poor，Demo 不可创建真实目标人群。
- Events：实际 LightGBM 的隔离 Demo 生成400个分数，显示验证集、分布、尚未成熟的未来结果及真实目标人群禁用状态。
- Go：创建两条人工编写动作、保存/发布、运行独立模拟器，显示128条模拟决策和90个合成奖励。模拟结果与实际人群和曝光分离。
- Pro：配置 Revenue/USD/7天、offer/item、批量数值特征及资格规则、no-send；CSV 导入后预览特征值0.8。测试空间启动后记录一条真实持久化的 Random/no_send 决策（概率0.5），随后暂停；报表显示27AI/5Random分母、0已确认曝光和不可用的 uplift。

集成审查后补充6项编辑器回归，覆盖当前 agent 范围、Paused 按钮限制、轮询期间并发编辑冲突及显式重载、首次构建失败后复用草稿、两种用户预览的身份变化和失败清理。编辑器测试控制 API fixture；运行时集成测试另行覆盖真实 SQLite、发布模型和本地 provider fixture。

## 持久化和执行事实

实际刷新 Personalized 模型时，版本 `b6b3cfa9-0246-448f-857c-69fb4d49f296` 保持不变，排序代次从 `c7db95a1-774b-482f-bbf9-c7216ce7fb3f` 更新为 `1588ea8e-0e7a-403c-a16d-16f8e0a20ee9`。刷新重新载入已保存的神经权重；相同输入排序一致，另起 Node 进程后读取结果完全一致。

分别启动 ML 与 Decisioning worker，实际完成处理轮次；CLI 健康检查在运行时返回0，SIGTERM退出0，停止后健康检查返回1。Web 使用持久化心跳显示离线。当前验收进程已在验证后停止。

Canvas 集成测试覆盖 Push/IAM 的推荐渲染，以及 Email 入队后刷新推荐代次再重试：同一逻辑 dispatch 保持原推荐选择，持久化 sample 只有一条。实际 provider fixture、SDK receipt、邮件 tracking token、全局频控和订阅检查均有覆盖。准备消息或可领取 IAM 不虚报为投递成功。

## 验证命令与限制

运行 Node22.22.3，Python环境实际版本为 LightGBM4.6.0、PyTorch2.9.0 CPU、NumPy2.1.3、safetensors0.6.2。

```sh
PREDICTIVE_PYTHON="$PWD/.venv-predictive/bin/python" ML_PYTHON="$PWD/.venv-predictive/bin/python" node --experimental-transform-types --test --test-concurrency=4 tests/*.test.mjs
.venv-predictive/bin/python tests/predictive-python.test.py
.venv-predictive/bin/python tests/recommendation-python.test.py
node node_modules/typescript/bin/tsc --noEmit --incremental false
npm run build
docker compose config
```

Python直接脚本运行结果：LightGBM3/3、PyTorch2/2通过。审查修正的运行时覆盖61/61，编辑器浏览器覆盖6/6通过。最终代码的全量 Node 回归842/842通过（0失败、0跳过），推荐委派边界21/21针对性测试通过；TypeScript和生产构建通过。生产服务在143ms启动，完成14项真实HTTP页面/API/预览/跨空间检查；另在浏览器确认发布后的推荐代次、Paused决策按钮禁用，以及不存在用户的两种预览清除旧结果。Next自动生成的临时构建路径已恢复。

Docker Compose 配置通过四个服务的共享卷、健康依赖和镜像目标校验；ML 镜像使用独立 tag，防止覆盖 Web 镜像。当前机器 Docker daemon 未启动，实际容器启动未经验证。外部 provider 凭证、生产数据规模和生产质量需在部署环境验证。真实模型构建有数据质量门槛；本地测试通过不保证业务效果。

## 本次采用的判断

以下按执行顺序记录，完整原始记录保留在本地 `.superpowers/sdd/2026-12-01-brazeai-suite/progress.md`。

1. 已批准的范围包含全部里程碑和本地实际算法，继续执行无须重复确认；若理解有误，会增加本地可撤销改动。
2. 保留当前分支和既有未提交 Events 修改，以工作区差异替代提交区间供审查；代价是审查证据需要本地保留。
3. 后端实现串行，主代理处理不同文件的界面/集成，只读审查可重叠；若边界划分有误，需要重新验证共享改动。
4. Braze 未公开算法采用透明的本地选择：Churn100/20类别门槛、双塔神经架构、上下文 Bandit；代价是无法宣称与其私有实现等效。
5. 推荐 Free/Pro 为部署方配置的 workspace 能力，草稿不能自提权限，本地默认 Pro；若部署配置不一致，Web 与 worker 的额度/计划可能不一致，手册要求统一。
6. no-send 使用固定0的消息可归因奖励且不计投递曝光；代价是本地 Pro 不估计“不发送”用户的自然转化反事实。
7. 保留本计划的忽略目录以保存未提交改动的基线和审查证据；代价是少量本地磁盘占用。
8. 完成后保留当前分支/工作区，按已批准范围不提交、不推送、不部署；代价是后续集成和部署由用户另行决定。

## 打包与运行时审查修正

额外审查发现并修正了构建文件追踪误含本地数据库、跨工作区诊断信息、历史截止时间影响租约、启动就绪状态和旧部署指令。重新生产构建后检查148份追踪清单：本地数据库/SQLite sidecar为0，所需LightGBM和推荐Python脚本完整；另检查146份服务追踪清单，本地凭据、虚拟环境和内部审查资料均为0。

worker 的健康检查现在区分 liveness 与 readiness。启动期间未就绪；故障详情留在操作日志，工作区页面只显示通用服务错误。一次性任务使用独立的进程健康文件，不覆盖 daemon 状态。预测数据截止时间与实际租约时钟分开。其他领域降级时，仍存活且具备PyTorch的ML worker继续接收神经任务；轻量Web可继续处理统计任务。

修正后再次验证实际模型刷新和进程重载，版本不变，新排序代次为 `0821f604-5666-42e3-b8b7-f5be9adfa1ea`；两个worker实际启动、健康检查、正常停止均通过。修正后的生产服务再次通过14项HTTP检查。

## 最终整体审查

整体审查发现的四个问题已修复，并通过复核。

- 未评分用户的预测分数保持 `null`，无法满足数值资格规则。实际得分为 0 的用户仍可匹配。策略向量在评分时使用配置的默认值。
- Pro 在发布及投递时执行与推荐相同的目录来源和库存检查。测试覆盖合成数据、配置库存字段及排程后库存变化。
- Canvas 的同一抽样投递在刷新和重建后继续使用同一批商品与顺序。如果目录发生变化、原商品失去资格，或旧记录只有随机种子而无法验证原结果，重试会停止渲染。代价是这些历史投递可能需要创建新投递。
- 决策 worker 持久化调度顺序，轮流处理有到期决策的 Agent。测试在固定时钟下验证了两个积压队列、单次限额为 1 和指定 Agent 的执行。

相关运行时测试 59/59 通过，其中 Canvas 推荐消费文件的扩展验证为 5/5。独立的现有消息、导航、短信和 Webhook 回归 34/34 通过。

最终生产构建通过，14 项本机 HTTP 验收通过。检查了 148 份生成的依赖追踪清单，本地数据库条目为 0，推理脚本完整。实际重启再次验证了模型权重重载、版本不变、新推荐代次 `559a9d65-dca1-4178-8232-6295eea3a024` 和两个 worker 的健康状态。已停止临时服务并恢复 Next.js 生成的配置路径。Docker Compose 配置检查通过，Docker daemon 未运行，容器启动未验证。
