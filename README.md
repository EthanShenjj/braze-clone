# Braze Local Demo

一个可本地运行的 Braze 控制台交互复刻项目。界面保留英文，产品与渠道说明使用中文。它不会调用 Braze、APNs、FCM 或邮件服务商；拖拽邮件编辑器使用 Unlayer Email Builder，编辑时会连接 Unlayer 服务。Webhook 外联默认关闭，只有显式启用并加入主机白名单后才会发送。

## 启动

需要 Node.js 22（项目使用内置 `node:sqlite`）。

```bash
npm install
npm run dev
```

打开 `http://localhost:3000`。本地数据存储在 `.data/braze-local.sqlite`：Campaign、资源、1,000 个合成用户、消息事件、执行快照和审计记录在重启后仍会保留。通过 Demo Lab 的 **Reset sample data** 恢复种子数据。

### GrapesJS 邮件编辑器

邮件和邮件模板的 **Drag-and-drop editor** 使用项目内置的 GrapesJS 与 MJML，浏览器本地运行，不需要 Unlayer／Beefree 账户、Project ID 或 API Key。

右侧提供 CONTENT、ROWS、SETTINGS：基础／媒体／高级内容块、多列行布局、工作区 Content Blocks、内容属性和全局样式。保存时同时保存 GrapesJS 项目 JSON、MJML 和邮件 HTML；每个变体独立保存，模板应用到 Campaign 后可继续编辑。Liquid 变量和退订链接保留给当前邮件预览、测试和发送流程解析。

已有 GrapesJS 项目直接恢复。旧 Unlayer／Beefree 邮件使用其已导出的 HTML 作为一个 HTML 块导入，可编辑代码或添加新块；原设计 JSON 和迁移前 HTML 保留。此方式不逐块转换厂商的设计结构。只有设计 JSON、缺少 HTML 的旧邮件会阻止加载，避免覆盖成空白邮件。

Vercel Serverless 的 SQLite 文件在函数临时目录中，不同实例无法共享。Vercel 演示站默认把新建和从模板创建的 Canvas 草稿保存在当前浏览器的 `localStorage` 中。请使用同一站点、浏览器配置和工作区重新打开。清除站点数据会删除这些草稿。浏览器草稿不支持跨设备共享、服务端审批、运行模拟和正式启动。

本地、自托管和配置了工作区或 Webhook 权限的部署默认使用服务端存储。构建时可设置 `NEXT_PUBLIC_CANVAS_BROWSER_STORAGE=true` 或 `false` 显式选择存储方式，改动后需重新构建。需要可靠保存和多人协作时，请使用带持久卷的自托管服务或接入共享数据库。

## 当前可演示的闭环

1. 从 Campaigns 的创建菜单选择 13 个入口之一。
2. 编辑活动、内容、排期、受众和转化目标。
3. 预览并生成本地测试事件，保存草稿或模拟发布；发布会按受众、订阅状态和可达性生成本地回执。
4. 在活动列表中查看状态和发送量，在 Message Activity Log 与分析页查看同一批事件。
5. Canvas 草稿可保存和刷新恢复；模拟运行会记录用户节点路径，消息事件进入活动日志与报表。Demo Lab 可生成去重的打开/点击回执。
6. Search Users 可查询合成用户并修改本地订阅状态；Campaign 的可达人数会读取更新后的用户数据。

Canvas 的到期步骤可通过 Demo Lab 推进时钟后执行，也可通过 `npm run canvas:worker` 常驻调度；持久部署见 [自托管配置](docs/deployment/self-hosted-sqlite.md)。逐页功能修复及尚未完成的外部能力见[2026-10-27 功能修复记录](docs/workspace-function-repair-2026-10-27.md)。页面可进入和本地功能通过，不代表 Braze 全量功能或像素 1:1 验收通过。

### 本地触达与分群

- 启动开发服务时设置 `PUSH_TEST_GATEWAY_ENABLED=true`，并在 **App Settings** 注册测试应用。向 `POST /api/sdk` 传入应用的 `X-App-Identifier` 请求头和以下测试数据。支持 `iOS`、`Android` 和 `Web`。再次提交同一个设备 ID 可轮换 Token，传入同一个设备 ID 和 `enabled: false` 可停用设备。

  ```json
  {
    "external_id": "local-test-user",
    "push_device": { "id": "web-browser", "token": "local-test-token", "platform": "Web" }
  }
  ```

  对该用户运行 Push Campaign 或 Canvas，在 **Settings → Push Settings** 模拟送达、失败或打开回执。网关仅用于开发和测试，并将回执标记为测试事件。
- 在 **Frequency Capping Rules** 建立频控规则和消息类别，在 **Message Prioritization** 保存类别顺序。为适用的 Campaign 或 Canvas 开启优先级，并运行 `npm run canvas:worker` 处理待发送任务。用户同时命中多个已入队消息时，共享频控规则会为高优先级任务预留额度。
- 在 **Audience → Segment Extensions** 保存历史事件筛选条件，刷新后可在受众规则中引用已发布的成员快照。选择每日刷新时，Canvas worker 从 UTC 零点开始处理到期的扩展。

## 新增工作区功能

- Predictive Events：五步创建、Python LightGBM 真实训练、分数分析与导出、独立定时更新，并支持 Segment / Campaign / Canvas 预测筛选和用户画像。安装 Python 环境并运行常驻 Worker，详见 [LightGBM 配置与数据要求](docs/deployment/predictive-events-lightgbm.md)。
- Feature Flags：有序规则、稳定百分比分流、属性与用户资格检查。
- Landing Pages / Surveys：草稿、发布快照、公开访问页、邮件订阅同意与表单提交。
- 数据：CSV 校验和档案更新、手动数据同步、字段映射转换、用户事件与购买事件。
- 模板：Email、IAM、Webhook、Push、Banner、Canvas、邮件链接的专属编辑和应用流程。
- 分析：自定义事件、按币种收入、实际转化、渠道表现、保存报表与仪表盘组件。
- 管理：版本冲突检查、审批快照、Campaign / Canvas 限速、按渠道频控、事件导出与审计。

在 App Settings 注册应用后，应用标识可调用 `/api/sdk` 记录用户属性与会话，并获取 Feature Flags、Banners 和 Geofences。API Keys 在 APIs and Identifiers 中创建，只展示一次原始密钥；服务器保存哈希。REST 集成接口为 `/api/integration/users/track` 和 `/api/integration/feature-flags`，校验权限并拒绝已撤销的密钥。启用 SDK 必需认证时配置 `SDK_AUTH_SECRET`。

Cloud Data Ingestion 当前处理手动输入的 source rows；Currents 和 Data Sharing 当前支持实际数据快照下载。仓库连接器、外部事件流传输、身份提供商和生产调度需进一步接入。

## 安全边界

第三方消息渠道默认使用本地执行记录。Partner 的配置检查只检查服务端凭证是否存在；AI Agent 未配置时会明确报错，配置 `WORKSPACE_AI_ENDPOINT`、`WORKSPACE_AI_API_KEY` 和 `WORKSPACE_AI_MODEL` 后调用指定服务。Webhook 支持真实测试和投递，但采用安全关闭策略：

```bash
WEBHOOK_DELIVERY_ENABLED=true \
WEBHOOK_ALLOWED_HOSTS=hooks.example.com,api.example.com \
npm run dev
```

Webhook 只接受 HTTP/HTTPS 及标准端口 80/443；目标主机必须在 `WEBHOOK_ALLOWED_HOSTS`，并默认阻止私网、loopback 和 link-local 地址。仅在受控本地测试中可设置 `WEBHOOK_ALLOW_PRIVATE_HOSTS=true`。还可通过 `WEBHOOK_TIMEOUT_MS`、`WEBHOOK_MAX_ATTEMPTS` 和 `WEBHOOK_MAX_DELIVERIES_PER_RUN` 调整 120 秒超时、最多五次重试和单次发布上限。代码中的示例用户、地址和指标均为合成数据。

### Canvas 多渠道和 Webhook 凭据

在 Message 节点的 **Messaging channels** 中选择 **Add channel**。每个渠道保存各自的内容、变体和投递设置。**Test Canvas** 会列出各渠道的预览和发送结果。运行时各渠道独立排队，首次尝试发送后继续下一步，其余渠道仍按自己的计划执行。工作区的跨消息优先级排序只适用于符合条件的单渠道步骤。

配置服务端环境变量 `BRAZE_WEBHOOK_ACCESS`，并在 **Settings → Webhook Credentials** 输入管理员发放的访问令牌。JSON 数组的每项对应一个令牌。服务端记录令牌的 SHA-256 十六进制摘要及参与者在每个工作区的权限。令牌应为至少 32 个字符的随机 URL 安全字符串，可用 `openssl rand -hex 32` 生成。API 客户端可使用 `Authorization: Bearer …`。

```json
[
  {
    "tokenHash": "<管理员令牌的 SHA-256 摘要>",
    "workspaces": {"local": ["manage_app_group", "edit_canvases"]}
  },
  {
    "tokenHash": "<编辑者令牌的 SHA-256 摘要>",
    "workspaces": {"local": ["edit_campaigns", "edit_webhook_templates"]}
  }
]
```

- **Manage App Group** 可添加、编辑、删除凭据及选择现有凭据。
- **Edit Canvases / Edit Campaigns / Edit Webhook Templates** 可在各自模块选择凭据。发送测试分别要求 **Edit Canvases** 或 **Edit Campaigns**。
- 未获得对应权限的访问者看到隐藏后的 Webhook 凭据信息。未配置角色时，本地演示仍可使用不含保存凭据的 Webhook。
- 新建凭据时填写精确目标主机以及 `BRAZE_WEBHOOK_SECRET_` 开头的环境变量名。实际密钥由服务端读取，浏览器不会收到密钥值。

权限以此处的服务端配置为准。轮换或撤销访问时，更新令牌摘要并重启服务。


## 文档

- [页面与交互覆盖清单](docs/coverage-matrix.md)
- [本地架构与数据闭环](docs/architecture.md)
- [营销渠道配置与投递逻辑](docs/channel-delivery-logic.md)
- [浏览器回归测试](tests/README.md)
- Canvas 图校验：`npm run test:canvas`
- 工作区模型校验：`npm run test:workspace`
- 完整模型回归：`node --experimental-transform-types --test tests/*.test.mjs`
- 隔离数据库 API 回归：`python3 tests/workspace-api.py`

The local BrazeAI Suite includes Churn/Events predictions, four recommendation engines and Decisioning Studio Go/Pro. See [runtime and operations](docs/deployment/brazeai-suite.md) for algorithms, source mappings, UI flows and worker setup.
