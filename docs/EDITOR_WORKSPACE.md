# 编辑工作区

打开文稿后，顶栏第一行显示文稿标题。轻触标题或更多按钮可查看完整标题、文件名、存储目标和当前状态。第二行在编辑时标出存储目标，进入阅读或源码时改为显示当前模式。警告可以换行，普通自动保存进度保持单行，避免按下链接后正文移动。

![文档操作面板改造前后和深色阅读视图](screenshots/workspace/modes.png)

## 状态与操作

| 状态 | 界面 | 离开或切换 |
| --- | --- | --- |
| 编辑 | Muya 可编辑，提供查找替换、目录和格式工具 | 可进入阅读或源码 |
| 阅读 | 只保留复制、链接、查找、大小写和目录 | 点铅笔或按系统返回恢复编辑 |
| 源码 | 文本框拥有 Markdown、光标和输入法，隐藏 Muya 工具、目录和查找 | 点铅笔或按系统返回交回光标与正文 |
| 查找 | 顶栏原地切换，保留计数和上下条。常规高度仍可用工具栏插入链接或表格 | 打开插入面板时关闭查找。系统返回先关查找，再退出内容模式 |
| 初始化失败 | 显示重试与返回，保留会话中的正文 | 重试仍失败时先保存一次性重载交接，交接失败则留在当前窗口 |

文件权限和内容模式分开判断。只读文件可以在内存中修改，也可以另存副本。阅读模式即使打开可写原件也禁止编辑。目录和选区继续使用当前编辑器的定位结果。切换文稿时由会话重置查询、面板、提示和原有来源，切换模式时保留编辑器外壳。

| 存储目标 | 写入结果 | 可执行操作 |
| --- | --- | --- |
| 本机草稿 | 写入失败时保留当前内容，禁用草稿时标为临时文稿 | 原地重试，或选择另存位置 |
| 设备原件 | 写回失败或只读时标明当前版本是否有恢复草稿 | 保存副本、保留恢复草稿或继续编辑 |
| 云盘文件 | 版本冲突时提示先另存再重新打开 | 使用同一份内容另存，保留原件 |
| 恢复草稿 | 标明来源，按独立草稿编辑 | 另存为文件 |

恢复提示只采用当前修订的写入结果。正文变化会清掉旧的保护结论。分享、PDF、剪贴板和另存反馈与原件保存结果分开。即便分享面板在退出确认出现后才打开，退出框仍显示写入失败的原因。原生能力不可用时隐藏相应操作。

![原件写入失败时，恢复草稿已保存、仅有内存正文和退出确认三种状态](screenshots/workspace/recovery.png)

## 返回与焦点

系统返回先处理媒体预览和另存流程。编辑器弹层沿用 `getAppBackButtonAction` 的同一结果，按外部文稿、原件退出、草稿退出、链接、表格、文档操作、目录的顺序处理。弹层关闭后才处理查找、展开工具栏和内容模式。外部文稿需要确认时，返回键保留当前正文，再按原队列处理下一份文稿。

窄于 360 CSS px 时目录收进文档操作面板。可用高度不超过 360 CSS px 时，查找期间暂时隐藏格式工具。此时若宽度达到 700 CSS px，查找与替换排成一行。更小的窗口允许长计数换行。

可用高度不超过 216 CSS px 且宽度达到 600 CSS px 时，保存警告会暂用标题位置。点更多按钮可查看完整标题、写入原因和恢复状态。大字或长译文超出空间时，顶栏和操作面板可分别滚动。

![横屏下查找替换、文档操作和加载失败的前后对比](screenshots/workspace/landscape.png)

## 设计依据

[Obsidian 的阅读与编辑模式](https://obsidian.md/help/edit-and-read)和 [Pages 的阅读视图](https://support.apple.com/zh-cn/guide/pages-iphone/tanecbb0c509/ios)用于核对阅读保护和返回编辑的路径。[Google 文档的 Android 查找替换](https://support.google.com/docs/answer/62754?co=GENIE.Platform%3DAndroid&hl=en-GB)用于核对匹配导航。[iA Writer 的 Android 菜单](https://ia.net/writer/support/editor/focus-mode/focus-mode-android)和 [Android 底部面板](https://developer.android.com/develop/ui/compose/components/bottom-sheets)用于比较常用入口与低频操作的位置。海玻璃沿用 [Liquid Glass 的层次原则](https://developer.apple.com/videos/play/wwdc2025/219/)，将透光效果留给操作区，正文使用实色纸面。

## 回归与回退

- S04 在 `mobile-workspace` 中阻止原件和恢复稿写入，再连续打开两份外部文稿。分别用系统返回和 Escape 保留原稿，确认退出源码后仍可撤销。
- S12 用 `mobile-reading-mode`、`mobile-source-mode`、`mobile-editor-search`、`mobile-editor-outline` 覆盖阅读、源码、查找和目录的交接。正文内链接在自动保存前后的纵向位置差需小于 2 CSS px。
- S15 用 `mobile-workspace` 验证键盘进入弹层、正反向循环焦点、另存失败后继续编辑，以及分享回调晚于退出提示。读屏检查还需在 Android 上开启 TalkBack 并放大字号，核对文稿、模式、失败原因和返回焦点。
- `mobile-editor-failure`、`mobile-draft-quota` 需使用开发服务器，分别拦截编辑器入口和访问草稿存储模块。
- `mobile-android-document-lifecycle`、`mobile-android-document-actions`、`mobile-cloud-account` 覆盖文件权限、取消、恢复与冲突另存。

回退时一起还原 F2 的组件、样式、文案和根组件接线，再撤回对应的结果通知接口。保留既有会话、修订检查、存储事务、外部请求队列与输入法处理。此项不改变正文、设置和存储格式。
