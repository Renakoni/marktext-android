# Android 编辑区的输入、选区与滚动

## 输入顺序与所有权

在“选区输入日志”打开时，按日志会话、挂载代号 `generation` 和递增的 `sequence` 排序。同一文稿重开也会分配新代号。固定事件名可区分键盘显隐、焦点、按键、组合、DOM 输入、Muya 选区和模型更新、原生菜单请求、工具条命令及实际滚动。只看事件顺序，避免按日志写入耗时推断先后。诊断默认关闭，不取按键值、候选词、正文、链接或剪贴板内容。字符数来自最近同步的文档统计，可能落后于 DOM。

移动 Chromium 下的可重复顺序见 [输入回归](../tests/e2e/mobile-ime-text-insert.spec.ts)。软键盘可能没有按键事件，各阶段之间允许多次更新。

```text
按键或输入法请求
  compositionstart    记住原段落和编辑前选区
  compositionupdate   输入法修改候选，可重复
  beforeinput → DOM 更新 → input
  compositionend      只提交一次
    ├─ 仍在原段落     走该块的正常输入处理，更新选区
    └─ 选区移走或消失  只同步原块，结束本次撤销记录，保留新选区
  模型更新 → json-change → 宿主同步文稿
  选区变化或可用高度收缩 → 判断是否跟随 → 容器实际滚动时记录 scroll
```

选区通知可能先于模型批次提交。工具条、窗口收缩和滚动也可独立发生。切换编辑面已经收尾时，迟到的 `compositionend` 不再修改新块。原块已不在当前文档时不能写回。源码输入由文本框持有。

## 系统菜单和视口

Android 的 `WindowInsets` 报告输入法显隐，系统浮动 ActionMode 保留拖柄与原生全选。自定义浮栏承接剪切、复制、粘贴和格式命令。监听和异步命令只在所属编辑器及操作仍有效时生效。已有 DOM 选区用 Muya 的 `adoptSelection` 接纳，避免重建 Android 拖柄。

| 场景 | 行为 |
| --- | --- |
| 系统菜单关闭 | 跨过原生完成后的绘制帧。仅当原生清空光标且没有新选区或新焦点，才恢复旧光标。 |
| 拖柄选区、输入法组合、只读或失焦 | 不主动滚动。组合提交后重新按折叠光标判断。 |
| 点击、键盘或底栏缩小可视区 | 只显示被裁掉的光标。收缩前光标已在屏外，保持手动翻阅的位置。 |
| 输入、软换行、撤销和粘贴 | 根据新的折叠光标保留上下余量。横屏短视口的余量最多占高度四分之一。 |

[光标几何 #150](https://github.com/Renakoni/marktext-android/issues/150) 中，Muya 的 `cursorCoords` 和 `getCaretRect()` 共用测量逻辑。软换行取最后一个矩形，空行回退到文本父元素。宿主的 `getEditorViewport(shell)` 返回容器与 `visualViewport` 的交集，`left`、`top`、`width`、`height` 均为 CSS 像素，和 `getBoundingClientRect()` 同坐标系。系统栏、应用栏和已缩小的窗口由实际布局反映，浮栏和链接菜单使用相同边界，不再减一次键盘高度。仅 `caretFollow` 执行输入跟随，阅读定位仍由原模块管理。

## 验证与回退

- [Muya 的组合归属用例](../third_party/muya/src/editor/__tests__/compositionOwner.spec.ts) 覆盖选区消失、移动、跨段和紧接输入的两步撤销。[表格用例](../third_party/muya/src/block/content/tableCell/__tests__/composeHandler.spec.ts) 同时模拟输入法保留和替换占位符。原有空格补偿针对 Safari 空单元格组合破坏表格，软换行补偿针对 Chromium 覆盖末尾换行。两者复用临时文本节点。分别在目标引擎去掉对应分支后，空表格、取消组合、末尾软换行和 emoji 均无回归，方可移除该分支。
- [移动光标用例](../tests/e2e/mobile-editor-caret-follow.spec.ts) 中，编辑壳缩到 240 CSS 像素时，基线最后一行超出底边约 211 像素。修复后光标留在可见区，手动上翻后继续收缩也不会跳回文末。另见 [跨段剪切、全选及粘贴](../tests/e2e/mobile-selection-toolbar.spec.ts) 和 [浮动键盘、底栏及焦点](../tests/e2e/mobile-editor-toolbar.spec.ts)。
- [拼写建议 #146](https://github.com/Renakoni/marktext-android/issues/146) 单独验证开启英文拼写检查时的候选替换和单次提交。CDP 驱动 Chromium 的组合流程，不代表 Android 词典或真实输入法建议面板。真机复核时记录系统、输入法与 WebView 版本，分别跑拼音连续选词、英文联想、浮动键盘、硬件键盘、横屏及辅助功能拖柄。
- [Android 显隐用例](../android/app/src/androidTest/java/io/github/renakoni/marktextandroid/ImeVisibilityInstrumentationTest.java) 覆盖 WebView 的监听器接管窗口边距。Android 15 模拟器上（API 35，WebView 124.0.6367.219，Gboard 14.2.09.629370537），按返回收起键盘，再展开格式栏，原来会重新弹出键盘。现在在 `dispatchApplyWindowInsets` 中读取显隐并继续交给 WebView 分发。复测时收到一次显示和一次隐藏，格式栏展开后键盘保持收起。
- 同一模拟器上，长按第二段再全选时，旧浮栏可能盖住第一段起点。WebView 发出 `contextmenu` 后在该点寻找编辑区，命中旧按钮会丢失系统拖柄。仅当编辑区事件的落点被浮栏覆盖时，让点击穿透到下一次浮栏定位。升级 WebView 后，先关闭这段处理。若浮栏遮住起点和未遮住起点时都能保留拖柄、跨段拖动并再次点击菜单，即可移除。
- 同一设备横屏时，Gboard 上方的 WebView 只剩 712 × 97 CSS 像素。原来的 60 像素顶栏和约 56 像素快捷条使正文高度归零。键盘可见时，高度不足以容纳展开面板就把命令排成一行，连一行正文都放不下时暂时隐藏底栏。收起键盘会恢复原面板。横竖屏切换时忽略中途为零的高度，以最近一次有效视口判断用户是否已手动翻页。
- 组合收尾、原生菜单生命周期、视口跟随、诊断和 Android 键盘显隐分别提交。只回退有问题的部分，诊断可直接在设置里关闭。没有新增厂商或系统版本特判。
