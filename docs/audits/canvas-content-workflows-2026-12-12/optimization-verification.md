# Canvas AI、受众与内容协作实施验收

2026-12-12 · [实施方案](next-round-plan.md) · [上一轮交互验收](report.md)

| 项目 | 本轮交付 |
| --- | --- |
| 权限 | AI 接口校验工作区、团队、Canvas 和编辑权限。模拟测试验证无权、撤权和跨区请求不会触发模型。 |
| Canvas Email | 从空白邮件或现有邮件打开 Operator。预览当前稿和候选稿，分别应用主题和正文。拖拽稿支持应用主题和复制文案。 |
| Content Optimizer | 按文本组件生成候选，检查重复项、Liquid 和可用名额。保留原变体 ID，可以撤销本次添加。 |
| Segment Extensions | 统一创建入口支持行为条件、SQL 全量和 SQL 增量。预览计算成员变化。抽样结果明确标记范围，现有成员和游标保持原值。 |
| Agent Console | Canvas Step、Data 和 Catalog Agent 共用测试、运行记录与版本历史。恢复生成草稿，Canvas 生产执行使用已发布配置。生产日志记录来源、版本、耗时和输出类型。 |
| Report Builder | 手选固定来源，自动规则按标签、渠道和最近发送时间重新匹配。结果与 CSV 使用同一快照。支持即时、单次及循环调度。发送和下载复核权限。 |
| 关联 Message 与 Webhook | 检查关联 Campaign 版本后复制到独立步骤。多请求头凭据使用服务端环境变量引用，保留旧 Bearer、Basic 与单请求头兼容。 |
| 分享预览 | Email、Push 和 Content Block 生成独立的七天快照。使用样例资料。共享内容去掉跟踪链接和远程资源，保留工作区媒体库的合规图片或显示占位。 |

## 自动化回归

Node 22 全量 971 项通过，0 项失败。追加的 SQL 分群、报表调度与分享回归也通过。

```sh
PREDICTIVE_PYTHON="$PWD/.venv-predictive/bin/python" npm run test:all
npm run build
```

## 浏览器证据

- 英文 1440 × 900 下对比 AI 邮件。仅应用主题后，保存重开仍保留原正文和 Webhook。Test Canvas 可以从正常工具栏进入，邮件分享链接返回保存时的快照。 [Canvas 邮件截图](optimization-evidence/canvas-email-1440-en.png)
- Content Optimizer 的两个组件从 4 种组合增加到 6 种，撤销后恢复 4 种。已验证 Segment Extensions 的行为和 SQL 创建入口，以及 Agent 样例测试与版本历史入口。
- Report Builder 自动筛选、运行与下载入口可用。页面通过 1440、1024 和 768 CSS 像素宽度检查。中文路由检查覆盖导航和页面宽度，新增编辑器内的英文文案仍有待补译。 [英文 1440](optimization-evidence/report-builder-1440-en.png) · [中文 1440](optimization-evidence/report-builder-1440-zh.png) · [英文 1024](optimization-evidence/report-builder-1024-en.png) · [中文 768](optimization-evidence/report-builder-768-zh.png)
- 模拟邮件测试验证单次计划只提交一次，链接可下载，签发账户撤权后下载返回 404。SQL 测试使用模拟 Snowflake，核对预览后成员数和游标保持原值。

[可重跑的浏览器脚本](../../../tests/optimization-workflows.browser.py)

## 运行配置与验收边界

- AI 接入使用现有 `WORKSPACE_AI_ENDPOINT`、`WORKSPACE_AI_API_KEY` 与 `WORKSPACE_AI_MODEL`。开发回归可以启用 `BRAZE_ASSIST_TEST_MODE=1`。
- 报表邮件依赖现有计划任务 worker、Resend 配置和 `BRAZE_PUBLIC_URL`。一小时下载期限从供应商确认受理时计算。
- `BRAZE_OPTIMIZATION_PAUSED_WORKSPACES` 接受以逗号分隔的工作区 ID。可暂停相关生成、试跑、新报表、转换和分享创建。已有预览仍可按原期限访问。已有多请求头凭据继续按原规则投递。
- 本地与浏览器验收使用隔离数据库和模拟外部服务。真实供应商、真机 SDK、工作区实员角色和 Braze 同状态视觉对照仍待验收。项目沿用自身视觉设计。
