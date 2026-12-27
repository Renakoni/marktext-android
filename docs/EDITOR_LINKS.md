# 手机工具栏与链接

## 命令在哪里

按命令 ID 计数。切换分组、展开、收起和翻页属于导航控件。配置见 [mobileToolbarConfig.ts](../src/lib/mobileToolbarConfig.ts) 和 [selectionToolbar.ts](../src/features/editor/selectionToolbar.ts)。

| 位置 | 命令数 | 操作 |
| --- | --- | --- |
| 默认快捷条 | 6 | 撤销、粗体、斜体、下划线、无序列表、有序列表 |
| 自定义快捷条 | 1 + 所选项 | 撤销固定在首位。其余命令按用户顺序排列。隐藏底栏时保留这份配置 |
| 展开面板 | 2 + 当前组 | 顶部始终有撤销、重做。分组菜单有组名和说明。格式 6、段落 20、插入 4、Markdown 7 |
| 表格 | 7 个结构命令 | 上下插行、左右插列、删行、删列、删表。收起时另有撤销。离开表格恢复先前分组，用户在表格中手动换组时沿用新选择 |
| 编辑文字选区 | 3 或 4 项，另可自定义 | 剪切、复制、全选。剪贴板有内容时加粘贴。可设一行翻页或两行显示 |
| 阅读文字选区 | 2 | 复制、全选 |
| 长按放置光标 | 1 或 2 | 全选。编辑时剪贴板有内容才增加粘贴 |
| 编辑图片选区 | 2 | 剪切、复制。普通图片在阅读模式下点按预览，带链接的图片优先跟随链接 |

四个普通分组共 37 项，自定义快捷条和文字选区使用同一份命令清单。默认关闭 GitHub 提示块，隐藏段落组的 5 项，剩 32 项。再关闭美元符号公式时，Markdown 组还会隐藏行内和块级公式。设置变化只过滤当前可用操作，保留已保存的顺序。

## 触摸与焦点

确认框优先于活动面板，活动面板优先于文字或图片选区，最后才是光标链接。分组菜单展开时让出浮栏，收起后按当前选区重算。编辑器高度取自 `getEditorViewport`，系统已经压缩过的键盘空间只算一次。链接浮栏跟随光标所在行。选区完全滚出可见区时收起浮栏，滚回后恢复。

底栏按下前保留有效选区，避免 Android 点击工具栏时意外折叠选区。用户在正文重新点按、按方向键或输入时，丢弃上一次选区。打开链接或表格面板时记录编辑器实例、正文版本和范围。确认前先提交待处理输入。换稿、改文或原范围不再属于该编辑器时，关闭旧面板并保留现有正文。

同一篇示例文稿，窗口为 620 × 320 CSS 像素。

| 调整前，链接按钮压住了菜单 | 调整后，四个分组同时可见 |
| --- | --- |
| ![链接按钮盖住分组说明，首行被裁切](screenshots/links/groups-before.png) | ![分组按两列排列，完整显示组名与说明](screenshots/links/groups-landscape.png) |

## 链接样本

裸网址按 [GFM 自动链接扩展](https://github.github.com/gfm/#autolinks-extension-) 判断起点和尾部标点。行首、空白、`*`、`_`、`~`、左圆括号是合法起点。此项目也识别常见中文标点后的 HTTP(S) 网址，并把全角句读留在正文里。地址本身含此类标点时可用显式链接或尖括号指定范围。保留用户原文和已有的百分号转义。

| 输入 | 目标和边界 |
| --- | --- |
| `[文档](https://a.test/d)` | 目标是 `https://a.test/d`，显示文字为“文档” |
| `[说明][ref]`，另起一段定义 `[ref]: https://a.test/r` | 使用引用定义的目标 |
| `<https://a.test/a%20b>` | 保留 `%20`，不重复编码 |
| 行首或软换行后的 `https://a.test`，再用空格或制表符接 `www.b.test/page` | 两个独立目标，后者按 `http://www.b.test/page` 打开 |
| `资料：（https://a.test/指南），https://b.test。` | 两个目标，括号、逗号和句号都留在正文 |
| `(https://a.test/wiki/A_(B))(https://b.test/y)` | 成对的内部括号属于路径，外部括号分隔目标 |
| `https://a.test?q=a%20b&next=%2Fnotes#top` | 保留参数和片段。另测跨多行显示的长查询串 |
| `[![图](图源)](https://a.test/image)` | 阅读轻触或编辑时按住 Ctrl 或 ⌘ 点击打开外层链接。普通编辑点击仍选图 |
| `user@chat`、`@name`、`prefixedhttps://a.test` | 保持普通文字。裸邮件地址需要带点的域名 |
| 行内代码、代码块、源码文本框 | 点击不交给系统 |
| `./notes.md`、`#part`、空目标、`notes:chapter`、`https:notes.md` | 不交给系统，也不显示光标链接操作 |

编辑态遵循 `linkPopup`。阅读态单击等待 300 毫秒以区分双击。长按、拖选、滚动、目标变化或离开阅读态会取消待处理的跳转。外接键盘 Enter 在阅读态只响应首次按下。系统入口复查绝对目标，仅允许 `http`、`https`、`mailto`、`tel`。系统拒绝时可复制链接。复制失败不会显示成功标记，也不会改写保存状态。

| 阅读时系统拒绝打开，调整前没有提示 | 调整后可直接复制原地址 |
| --- | --- |
| ![点按链接后没有反馈](screenshots/links/copy-before.png) | ![无法打开链接，仍可复制地址](screenshots/links/copy-link.png) |

## 验证和回退

- `bareLinkTargets.spec.ts` 对照编辑分词范围、剪贴板 HTML 和导出 HTML。`autoLinkEncoding.spec.ts` 检查渲染目标与原文。`readOnly.spec.ts` 检查延迟点击的取消。
- S09 见 `mobile-editor-toolbar`、`mobile-selection-toolbar`、`mobile-ime-text-insert` 和 `mobile-editor-caret-follow`。检查输入、表格、快捷条、旧弹层和一次只出现一个选区菜单。
- S11 见 `mobile-link-overlay` 和 `mobile-reading-mode`。浏览器测试记录每次请求的完整目标序列，检测漏开、重复打开和误开。`externalLinks.test.ts` 检查系统接口拒绝与异常。
- 分词、渲染和导出边界可一起回退。阅读手势可单独回退。回退界面时先移除根组件接线，再回退浮栏与面板。保留 `getOpenableLinkTarget` 和 `openExternalUrl` 两处入口校验。无需迁移文稿或偏好。
