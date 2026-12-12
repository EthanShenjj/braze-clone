# Canvas 与 Campaign 取数恢复及 Optimizer 验收

2026-12-12 · Next.js 16.3.5 · Node 22.22.3 · 生产构建 `pyXZ6ZkRT8UUFabW6mg6h`

**本地全量回归通过。1,000 用户全局对照组连续三次通过。** 四项功能均已接入，当前证据支持本地测试范围。真实供应商、跨主机缓存、Braze 租户权限和未公开算法仍不能判定 1:1 一致。

[上一轮报告](../canvas-runtime-optimization-2026-12-12/report.md) · [实施方案](../canvas-runtime-optimization-2026-12-12/next-round-plan.md) · [逐脚本结果及三轮耗时](verification.json) · [17 组真实环境验收用例](environment-checklist.md)

## 1. 结果总表

| 测试 | 本次最终结果 |
| --- | --- |
| Node 全量 | 957 通过，0 失败、0 跳过、0 取消。上轮 939 项，本轮新增 18 项 |
| [原 64 项规则对照](../../../tests/canvas-braze-observations.test.mjs) | 64 匹配，包括原 42 项差异和 22 项正常对照。该用例包含在 Node 计数中 |
| Python | 预测 3 项、推荐 2 项，全部通过 |
| HTTP | 原 21 个脚本全部通过。20 个常规脚本各一次，全局对照组连续三次，共 23 次执行 |
| 浏览器 | 11 个脚本全部通过，含 9 个常规脚本和 2 个补充脚本。另验邮件编辑器侧栏、Push 预览、IAM 测试入口、全局对照组取消、事件刷新、导入后检索。巡检 80 页、13 个渠道入口和 7 项工作区交互。未发现巡检范围内的 404、HTTP 失败、控制台报错或布局溢出 |
| 生产构建与空白检查 | Next.js 编译、类型检查和生产构建通过，`git diff --check` 通过 |

所有外部消息调用均使用模拟供应商或本地准备路径。浏览器覆盖 13 个渠道入口，真实渠道验收数量为 0。未读取真实账户和生产历史库。

## 2. 1,000 用户全局对照组

[原脚本](../../../tests/global-control-api.py) 在三个互相独立的临时数据库上串行执行。每次启动生产服务后先断言用户数等于 1,000，执行期间新增 100 人。三个进程依次结束后才启动下一轮，未开启压缩种子。总耗时含服务启动，单项最长值取自该轮请求记录。

| 次数 | 初始 / 新增 | 结果 | 总耗时 | 最长 Campaign 上线 | 最长 Canvas 上线 | 推进待发送任务 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| 1 | 1,000 / 100 | 通过 | 22.753 秒 | 3.182 秒 | 2.184 秒 | 5.034 秒 |
| 2 | 1,000 / 100 | 通过 | 22.422 秒 | 3.142 秒 | 2.189 秒 | 5.045 秒 |
| 3 | 1,000 / 100 | 通过 | 23.085 秒 | 3.639 秒 | 2.150 秒 | 5.343 秒 |

三轮平均 **22.753 秒**。上轮单次为 100.972 秒，当时有并行回归负载。本轮单独串行运行，负载条件不同，不能据此推断生产性能提升比例。

三轮均验证成员稳定、Campaign 与 Canvas 共用对照组、局部对照不重叠、任一豁免标签生效、可选标签范围、受众估算、退订保护、新用户加入、API 例外、Content Cards、待发送任务恢复、CSV、并发更新冲突和重建分组。

## 3. 四项交付及隐藏行为

下表按 [证据文件](verification.json) 中的重点 Node 断言分组，共选取 24 项。浏览器和 HTTP 证据独立计数。外部待验用例会交叉覆盖多个功能。

| 交付 | 重点通过 / 失败 | 已验证的行为 | 待外部复核 |
| --- | --- | --- | --- |
| 多层缓存 | 7 / 0 | 单次渲染复用、本机逐出、共享层命中和故障降级。工作区及认证隔离，短 TTL 不延长旧值，六类直接标识和仅含字段名的静态请求分开。1 MiB 以内可共享，超过 2 MiB 终止读取 | RT01、RT02 |
| Campaign 取数恢复 | 6 / 0 | 双 worker 竞争、超时和 429 耗尽、未知提交隔离、停发取消、已完成 POST 复用、不可重试状态和显式中止优先 | RT02、AC04 |
| Optimizer 跨步骤报表 | 6 / 0 | 两个 Canvas 三个步骤，组件名与变体 ID 重复仍分开。邮件有效点击 5/10 和 9/90 合计 **14/100**。Push 双设备去重、7 天边界、RCS 未知分母、团队可见性、编辑和删除分权 | RT03、AC01、AC02、AC06、CH01–CH04 |
| 用户级变体历史 | 5 / 0 | 30 天窗口，1,001 次邮件发送仅取 1,000 条，3 次打开单独保留。按原始身份查合并前的事件，倒序到达仍对应各次版本。脱敏档案隐藏正文和地址，WhatsApp 已读与 Push 打开分别记录 | RT03、AC03、AC05、CH02、CH05 |

### 缓存与重试

- [缓存实现](../../../lib/connected-content-cache.ts) 与 [缓存适配器](../../../lib/connected-content-layers.ts) 共用工作区、请求和有效凭据摘要。GET 默认 300 秒，POST 显式开启，支持 300–14,400 秒。直接标识、`:no_cache` 和未配置缓存的 POST 跳过共享存储。Canvas 诊断显示命中层、等待时间及绕过原因。终态诊断按 30 天清理，清理依赖运行时执行。对照 [Braze 缓存规则](https://www.braze.com/docs/user_guide/messaging/design_and_edit/personalize/connected_content/caching_responses)。
- [任务状态与租约](../../../lib/campaign-content-jobs.ts) 和 [发送入口](../../../lib/braze-store.ts) 保存初始用户、变体索引、模板、内容块、触发上下文及操作摘要。正式消息等待时释放临时频控预留。恢复重新走有效期、订阅、抑制、对照组、免打扰、限速及适用的优先级判断。上线结果含运行 ID 和等待人数，进度查询只读。
- 失败初次加最多 5 次重试，302、404、未启用重试的 500 和显式中止分别验证。失败时不覆盖原 `:save` 变量。实际测试发送的通用渲染路径支持取数重试，预览、IAM 和 Banner 不进入正式重试队列。对照 [Braze 重试规则](https://www.braze.com/docs/user_guide/messaging/design_and_edit/personalize/connected_content/connected_content_retries)。
- [故障注入](../../../tests/content-recovery.test.mjs) 在 A 第二次 503 后强制退出子进程，用两个进程重新打开同一 SQLite 库。A 共取数 3 次，最终只有一条 accepted 记录，带频控计数标记且变体索引不变。B 首轮已受理，模拟网关总计收到两次提交。另测过期持有者、已提交结果不明、6 次取数耗尽、等待期停发及第二个标签失败时首个 POST 的复用。[缓存边界用例](../../../tests/connected-content-cache.test.mjs)

### 报表与用户档案

- 进入 **Report Builder → Canvas Step with Canvas Optimizer**。支持手选同一或不同 Canvas 的步骤，Last sent 独立于 Show data for。按日期、时区、渠道、内容版本、组件或组合查看。服务端处理保存、重新打开、编辑、克隆、删除、分页和聚合 CSV。预览最多 50 行，运行每页 100 行。[报表接口](../../../app/api/reports/optimizer/route.ts) · [指标和 CSV](../../../lib/optimizer-report.ts) · [Braze Report Builder](https://www.braze.com/docs/user_guide/analytics/reports/report_builder)
- 两处分析按发送时间归组，跟踪随后 7 天互动。排除模拟、测试、种子、机器人及可识别退订点击。按渠道先合计分子和适用分母，同一发送不因拆成多个组件而重复进入总计。RCS 优化步骤限制 SMS 回落，已读开关不完整时保留数量和覆盖量，读率显示「—」。[指标实现](../../../lib/canvas-optimizer-analytics.ts) · [Braze Content Optimizer](https://www.braze.com/docs/user_guide/messaging/canvas/canvas_components/content_optimizer_step)
- 进入 **用户档案 → Messaging History → Send → Selected variants**，可展开步骤、版本和组件变体标识。有报表权限时可打开同一版本的 Content Analytics。档案按需读取，按渠道和事件类型分别限量，再筛选和分页。受理、发送与送达可对应同一 Send，独立回执保留。旧 Meta 数据仅在来源及供应商状态可确认时把 opened 映射到 read。[历史投影](../../../lib/message-history.ts) · [Braze 档案规则](https://www.braze.com/docs/user_guide/audience/manage_audience/user_profiles#messaging-history-tab)
- [浏览器端到端用例](../../../tests/optimizer-history-e2e.py) 使用隔离数据库的 101 条受理样本，断言预览 50 行、运行 100 + 1 行、CSV 101 条数据、越权拒绝、保存、档案展开和跳转。[角色与团队回归](../../../tests/optimizer-access.test.mjs) 覆盖混合团队、撤权、脱敏及克隆和删除分权。

## 4. 本轮回归发现并修复的问题

| 发现 | 修复与复验 |
| --- | --- |
| 注入时钟叠加实际批处理耗时导致同一时刻重复回源 | 区分实时取数与注入的测试时钟。Canvas 和 Campaign 共享场景恢复为一次请求 |
| 档案投影隐藏短信运行诊断，旧客户端无法读取 prepared | 档案单独读取正式消息。旧客户端的受权诊断路径保留原始受理和模拟准备状态，不计入 Optimizer |
| 新增发布限制误拦已获授权的 Active 写入 | 写入时分别核验管理和发送权限，标签管理与三轮全局对照均通过 |
| 没有取数任务的编辑页触发无效进度查询 | 只为相关 Campaign 查询进度，未指定运行且无待处理项时返回空状态，Webhook 浏览器回归通过 |

## 5. 与 Braze 仍有的差异及上线前提

1. **缓存部署方式有差异。** 默认本机使用进程 LRU，共享层使用 SQLite。可设置 `BRAZE_CC_HOST_URL`、`BRAZE_CC_HOST_TOKEN`、`BRAZE_CC_CLUSTER_URL`、`BRAZE_CC_CLUSTER_TOKEN` 接入两个独立的 Redis REST 服务，需支持命令数组和 EVAL。真实多机命中、故障切换、响应持久化关闭和逐出时刻待验。SQLite 本地模式会把有效期内的共享数据写盘，和 Braze 的内存缓存有区别。
2. **恢复协议为本地实现。** 2、4、8、16、32 秒为本地退避，到期后由受保护的 Campaign 调度入口领取，实际时间受调度频率影响。设置 `BRAZE_CC_DURABLE=0` 可停止创建新任务，保留旧任务消费。跨进程重读 POST 只对已确认幂等的 `BRAZE_CC_IDEMPOTENT_POST_HOSTS` 开放。提交结果不明时进入 Reconcile，仍需按供应商记录对账。测试发送的同步重试不具备正式队列的跨重启保证。混部升级、旧任务无可靠 ID、跨渠道提交中途崩溃和真实下周期边界仍须演练。
3. **统计和历史存在证据边界。** Braze 的私有学习算法、流量分配与淘汰阈值无法逐次复现。专项报表以手选步骤为范围，未接自动选源或定期分发。公司时区默认 UTC，可设 `BRAZE_COMPANY_TIMEZONE`。报告中 RCS 已读率只在分母可验证时显示，真实租户看板公式、迟到事件和 Content Cards 首次展示取数时机待对齐。历史数据仅按可确认的关联归因，缺少原始身份的旧记录标为未核实。无生产库权限证据，未知旧记录数记为未统计。
4. **权限与真实渠道需要外部验收。** 项目配置 `BRAZE_WORKSPACE_FEATURE_ACCESS` 后按工作区、授权范围与可选的 `teams` 映射检查本轮入口。未配置时保留本地演示行为，部署前须配置授权。脱敏路径对自定义属性采取整组隐藏，仍需和真实租户逐字段核对。真实邮件、推送、短信、RCS、WhatsApp、其他 SDK 和套餐权限的成功、拒绝与乱序证据见 [验收清单](environment-checklist.md)。

**发布判断**　可进入隔离工作区联调。真实渠道、权限和跨主机恢复尚未签收，当前结论不覆盖生产投递可靠性。
