# 编辑、源码与阅读的内容交接

对照基线为 [Android 27c5aaa](https://github.com/Renakoni/marktext-android/commit/27c5aaaf80b077daba3e4755a9dd6acc8d6eee97) 和 [MarkText develop b354187](https://github.com/marktext/marktext/tree/b35418715b83cc1f83b66014a1d12c52886966fb)。Android 保留自己的 Muya 分支。下次同步时，按已合入 develop 的行为及后续修正一起复核，先检查本地是否已有等效实现。

## 何时取快照

- `editorSession.captureEditorSnapshot()` 返回冻结的正文快照。没有编辑器或提交队列时实例已被销毁，返回 `null`。空文稿的 `markdown` 为 `''`。Muya 单空段的 `'\n'` 沿用这个约定。
- `surface` 为 `editing`、`reading` 或 `source`。前两种读取同一棵树，源码直接读取当前实例的文本框。默认先刷新排队的操作。普通保存保留输入法的组合过程，`pendingComposition` 表示 Muya 仍有未提交的组合文字。切到源码或阅读前，`finishEditing()` 先把这部分文字从 DOM 提交到模型。
- 同一次挂载的首次快照为修订 0。两次取样之间正文有变化才增加 `revision`。只切换模式、折叠、移动光标不增加修订。重开时 `editorGeneration` 会变化。保存方应同时持有文档会话、目标和修订，写入第 7 版的结果只确认第 7 版。
- 现有 `getEditorMarkdownSnapshot(true)` 和 `syncDocumentFromEditor(markDirty, true)` 都走这条读取路径。后者返回带目标、编码和换行信息的文档状态。分享和 PDF 在等候草稿写入前分别复制输出设置，写草稿复用本次正文。PDF 固定文字方向与 Muya 渲染选项。
- 源码未改时直接恢复原选区。修改后整次交回构成一次撤销，按文本框原文映射光标。交回失败仍从文本框读取。换了编辑器后，旧文本框的输入和退出都不得修改新稿。

## 对照样本和上游差异

[共用样文](../tests/fixtures/editorMarkdown.ts) 启用脚注，沿用默认的中日韩强调开关。原文按 LF 进入 Muya，表格短分隔线会扩为三条短横并补齐列宽。源码首次显示的是此时的序列化结果。写盘前由 `prepareMarkdownForSave` 应用尾换行和 CRLF 选项，字符编码与 BOM 由文件写入方处理。

| 行为 | 已合入的参考改动 | 本地差异与验证 |
| --- | --- | --- |
| 模式交接 | 上游 [#5103](https://github.com/marktext/marktext/pull/5103)，Android [#182](https://github.com/Renakoni/marktext-android/pull/182) | Android 菜单可能先拿走选区。源码与阅读共用组合输入提交，撤销后从新树的两条路径恢复跨段选区。见 `editorHandoff.test.ts`、`sourceModeHandoff.spec.ts`。 |
| 阅读与复制 | 上游 [#5801](https://github.com/marktext/marktext/pull/5801)、[#5813](https://github.com/marktext/marktext/pull/5813)、[#6119](https://github.com/marktext/marktext/pull/6119) | 保留 Android 的可信点击与外部链接策略。折叠不影响全文，复制到末尾脚注时保留定义。见 `mobile-reading-mode`、`mobile-source-mode` 和 `editorHandoff.test.ts`。 |
| 中文强调与输出 | 上游 [#6020](https://github.com/marktext/marktext/pull/6020)、[#6021](https://github.com/marktext/marktext/pull/6021)，Android [#295](https://github.com/Renakoni/marktext-android/pull/295) | `cjkEmphasis` 默认开启，沿用现有分词。见 `strongCjkFlanking.spec.ts`、`pdfExportHtml.test.ts` 和 `currentDocumentPersistence.test.ts`。 |

## 仍直接使用 Muya 的位置

创建和销毁归 `editorRuntime` 与 `editorSession`。格式、段落和撤销走 `muyaMobileAdapter`。表格操作读取活动块，`selectionLifecycle` 管选区与剪贴板，`documentSearch` 使用历史分组，`documentOutline` 与 `resumePosition` 读取挂载和定位信息。链接命中、媒体预览和光标跟随仍需 WebView 的 DOM。改这些路径时同步验证触控、粘贴、复制和导出，避免在选区事件中读取整篇 Markdown。

浏览器覆盖的是桌面 Chromium 的移动端模拟。真实 Android 键盘下仍需验证组合输入时点开菜单、撤销和返回，另需用系统文件提供方验证实际编码与 BOM。
