# 工作区组件与交互规范

本规范适用于管理后台。邮件正文、投递素材、设备预览和独立公开页面保留各自的设计语义。

## 样式来源

- 在 `app/workspace.css` 维护共享变量和后台基础样式。页面布局用 CSS Modules，新增样式优先复用变量。普通选择器可放在 `.page-content`、`.workspace-controls` 或工作区对话框中。
- 正文使用 `--ui-ink`，说明和快捷键使用 `--ui-muted`，边框用 `--ui-edge`，分隔线用 `--ui-divider`。保留 `--ui-focus` 键盘焦点环。普通文字与底色的目标对比度为 4.5∶1。
- 常用控件高度取 `--ui-control`（40px），分页等紧凑控件取 `--ui-compact`（34px）。圆角取 `--ui-radius`（6px），工具栏间距取 `--ui-gutter`（12px）。相邻小按钮应预留至少 24×24 CSS 像素的独立点击范围。
- 主操作用 `primary`，次要动作用 `secondary`。弹窗底部将关闭或取消与保存操作分开排列。图标按钮提供可读的本地化名称和禁用状态。

## 选项与表单

| 用途 | 首选组件 | 操作 |
| --- | --- | --- |
| 少量固定选项 | 带标签的原生 select | 保留系统键盘行为与移动端选择器。翻译显示名时显式保留 value |
| 搜索单选 | TagSingleSelect | 方向键移动，Home 和 End 跳转，Enter 或点击确认，Tab 移焦，Esc 收起 |
| 多选分群和分组数据 | CanvasSegmentPicker | 展示已选项、移除操作、分组和空态 |
| 标签筛选与新建 | TagPicker | 筛选时不新建。分配标签按权限控制新建 |
| 自定义事件或新增凭据 | TagSingleSelect 的 allowCustom 或 action | 可导航条目与状态播报使用同一份数据 |

- 自定义选择器使用 `usePickerPosition` 计算视口和滚动父元素的可用空间。导航时使用 `revealOption`，只滚动选项列表。输入框保持焦点，使用 `aria-activedescendant` 指向当前选项。
- 标签页使用 `Tabs`、`TabStrip` 或 `navigateTabs`。选中项可通过 Tab 进入，其余项用方向键访问。新增、切换渠道和其他工具放在 tablist 外。
- 对话框复用 `Modal`，自定义容器接入 `useDialogFocus`。初始焦点进入当前层，Tab 和 Shift+Tab 在该层循环。Esc 先关闭内部展开的控件。关闭后恢复到仍存在的触发控件。
- 编辑弹窗使用可比较的初始值，明确传入 dirty 和 busy。表单内部的关闭操作与遮罩、关闭按钮走同一放弃确认逻辑。已经用 `useUnsavedChanges` 的编辑器应避免重复注册。
- 新文案使用 `useUiText` 或 `translate`。保留用户输入、资源标识符、API 枚举和凭据环境变量名原值。中文使用 `zh-CN`。

## 布局与验收

工作区使用同一侧栏。表格容器设置 `min-width: 0`，宽表在容器内水平滚动。工具栏允许换行，选择器在可用宽度内伸缩。活动列表固定名称和操作列，在手机宽度让名称列随表格滚动。

以英文 1440×900 为主要检查环境，补测 1024×768、768×1024 和 390×844，并以中文重复。检查触发器、滚动边界、弹层和键盘焦点，确认文档宽度未意外超出视口。对截图中无法确定的行为单独做交互测试。

以下脚本需要本机 Chrome、Python Playwright 和指向独立临时数据库的本地服务。它们会创建草稿和测试资源。第二个脚本使用开发环境的 AI 模拟响应，启动开发服务时设置 `BRAZE_ASSIST_TEST_MODE=1`。可选设置 `BRAZE_TEST_SCREENSHOTS` 指定截图目录。

```sh
BRAZE_TEST_ORIGIN=http://127.0.0.1:3274 python3 tests/workspace-controls.browser.py
BRAZE_TEST_ORIGIN=http://127.0.0.1:3281 python3 tests/optimization-workflows.browser.py
```
